import { readFile } from 'node:fs/promises';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';

const textFile = (name: string, content: string): { name: string; mimeType: string; buffer: Buffer } => ({ name, mimeType: 'text/plain', buffer: Buffer.from(content) });
const letter = textFile('letter.txt', 'Dear John,\n\nthank you for the book.\n\nGoodbye.');

const open = (page: Page, file: ReturnType<typeof textFile>) => page.locator('#file-input').setInputFiles(file);
const parts = (page: Page) => page.locator('#preview-segments li');
const voice = (page: Page) => page.getByRole('combobox', { name: /^Voice/ });
const createAudio = (page: Page) => page.getByRole('button', { name: 'Create audio' });
const getVoice = async (page: Page) => {
  await page.getByRole('button', { name: 'Download Kokoro voice' }).click();
  await expect(voice(page)).toBeEnabled();
};

let errors: Error[];
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(e));
  for (const [worker, standIn] of [['kokoro', 'fake-voice'], ['scan', 'fake-scanner']]) {
    await page.route(`**/${worker}.worker-*.js`, async (route) =>
      route.fulfill({
        contentType: 'text/javascript',
        headers: { 'Cross-Origin-Embedder-Policy': 'require-corp' },
        body: await readFile(new URL(`./${standIn}.js`, import.meta.url), 'utf8'),
      }),
    );
  }
  await page.route('https://huggingface.co/**', (route) => route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*' }, body: 'model' }));
  await page.goto('/');
});
test.afterEach(() => expect(errors).toEqual([]));

test('opens, replaces and removes a file', async ({ page }) => {
  await open(page, letter);
  await expect(page.locator('#drop-zone')).toBeHidden();
  await expect(page.getByRole('heading', { name: 'letter.txt' })).toBeVisible();
  await expect(parts(page)).toHaveText(['Dear John,', 'thank you for the book.', 'Goodbye.']);

  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Choose another file' }).click();
  await (await chooser).setFiles(textFile('other.md', 'Another one.'));
  await expect(page.getByRole('heading', { name: 'other.md' })).toBeVisible();
  await expect(parts(page)).toHaveText(['Another one.']);

  await page.getByRole('button', { name: 'Remove file' }).click();
  await expect(page.locator('#drop-zone')).toBeVisible();
  await expect(page.locator('#open-file')).toBeHidden();
});

test('opens a Word document, and explains one it cannot read', async ({ page }) => {
  const xml = '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>From Word.</w:t></w:r></w:p><w:p><w:r><w:t>Second.</w:t></w:r></w:p></w:body></w:document>';
  const word = (data: Uint8Array) => ({ ...textFile('essay.docx', ''), buffer: Buffer.from(data) });
  await open(page, word(zipSync({ 'word/document.xml': strToU8(xml) })));
  await expect(parts(page)).toHaveText(['From Word.', 'Second.']);
  await open(page, word(zipSync({ 'word/document.xml': strToU8('<broken') })));
  await expect(page.getByRole('alert')).toContainText("can't be read");
});

/** A one-page PDF, with these drawing instructions. */
function pdf(content: string) {
  const objects = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 800]/Contents 4 0 R/Resources<</Font<</F 5 0 R>>>>>>',
    `<</Length ${content.length}>>stream\n${content}\nendstream`,
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
  ];
  let file = '%PDF-1.4\n';
  const offsets = objects.map((object, i) => {
    const offset = file.length;
    file += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(offset).padStart(10, '0')} 00000 n \n`;
  });
  return Buffer.from(`${file}xref\n0 6\n0000000000 65535 f \n${offsets.join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${file.length}\n%%EOF`);
}

test('opens a PDF, and explains an empty and a damaged one', async ({ page }) => {
  const paper = (buffer: Buffer) => ({ ...textFile('paper.pdf', ''), mimeType: 'application/pdf', buffer });
  await open(page, paper(pdf('BT /F 12 Tf 50 700 Td (First paragraph.) Tj 0 -40 Td (Second one.) Tj ET')));
  await expect(parts(page)).toHaveText(['First paragraph.', 'Second one.']);
  await open(page, paper(pdf('')));
  await expect(page.getByRole('alert')).toContainText('No text was found');
  await open(page, paper(Buffer.from('not a PDF')));
  await expect(page.getByRole('alert')).toContainText("can't be read");
  await expect(parts(page)).toHaveCount(2);
});

test('reads a scan once its model is downloaded', async ({ page }) => {
  const scan = pdf('q 500 0 0 700 50 50 cm BI /W 1 /H 1 /CS /G /BPC 8 ID x EI Q');
  await open(page, { name: 'scan.pdf', mimeType: 'application/pdf', buffer: scan });
  await expect(page.getByRole('alert')).toContainText('This PDF is a scan.');
  await page.getByRole('button', { name: 'Download Scanned pages' }).click();
  // It opens by itself. The page is 600 by 800 points, drawn at 200 dots an inch.
  await expect(parts(page)).toHaveText(['Scanned page 1.', 'It is 1667 by 2223.']);
  await expect(page.locator('#error')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Ready Scanned pages' })).toBeDisabled();
});

test('keeps the last file chosen when an earlier one is slower to open', async ({ page }) => {
  await page.evaluate(() => {
    const read = File.prototype.text;
    File.prototype.text = async function () {
      if (this.name === 'slow.txt') await new Promise((resolve) => setTimeout(resolve, 500));
      return read.call(this);
    };
  });
  await open(page, textFile('slow.txt', 'Slow.'));
  await open(page, textFile('quick.txt', 'Quick.'));
  await expect(parts(page)).toHaveText(['Quick.']);
  await page.waitForTimeout(700);
  await expect(parts(page)).toHaveText(['Quick.']);
});

test('opens an EPUB, even with pages that are not strict XHTML', async ({ page }) => {
  const xhtml = (body: string) => strToU8(`<html xmlns="http://www.w3.org/1999/xhtml"><head><title/></head><body>${body}</body></html>`);
  const book = zipSync({
    'META-INF/container.xml': strToU8('<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>'),
    'book.opf': strToU8('<package><manifest><item id="a" href="a.xhtml"/><item id="b" href="b.html"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>'),
    'a.xhtml': xhtml('<p>Strict page.</p>'),
    'b.html': strToU8('<html><body><p>Loose&nbsp;page.<br>With a break.<p>Second.</body></html>'),
  });
  await open(page, { ...textFile('book.epub', ''), buffer: Buffer.from(book) });
  await expect(parts(page)).toHaveText(['Strict page.', 'Loose page. With a break.', 'Second.']);
});

test('opens a slideshow', async ({ page }) => {
  const content =
    '<o:document-content xmlns:o="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:d="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:t="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><o:body><o:presentation><d:page><d:frame><t:p>First slide.</t:p></d:frame></d:page><d:page><t:p>Second slide.</t:p></d:page></o:presentation></o:body></o:document-content>';
  await open(page, { ...textFile('talk.odp', ''), buffer: Buffer.from(zipSync({ 'content.xml': strToU8(content) })) });
  await expect(parts(page)).toHaveText(['First slide.', 'Second slide.']);
});

test('opens a file dropped on the page', async ({ page }) => {
  const data = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['Dropped.'], 'dropped.txt', { type: 'text/plain' }));
    return transfer;
  });
  await page.dispatchEvent('body', 'drop', { dataTransfer: data });
  await expect(parts(page)).toHaveText(['Dropped.']);
});

test('keeps the open file when another one is not supported', async ({ page }) => {
  await open(page, letter);
  await open(page, { ...textFile('program.exe', 'x'), mimeType: 'application/octet-stream' });
  await expect(page.getByRole('alert')).toContainText('Can\'t read "program.exe"');
  await expect(parts(page)).toHaveCount(3);
});

test('needs a voice and a file before making audio', async ({ page }) => {
  await expect(createAudio(page)).toBeDisabled();
  await open(page, letter);
  await expect(createAudio(page)).toBeDisabled();
  await expect(voice(page)).toBeDisabled();
  await getVoice(page);
  await expect(createAudio(page)).toBeEnabled();
  await page.getByRole('button', { name: 'Remove file' }).click();
  await expect(createAudio(page)).toBeDisabled();
});

test('the predicted length follows the speed', async ({ page }) => {
  await open(page, textFile('long.txt', 'word '.repeat(155 * 4)));
  await expect(page.getByText('About 4 min of audio')).toBeVisible();
  await page.getByRole('slider', { name: /^Speed/ }).fill('2');
  await expect(page.getByText('About 2 min of audio')).toBeVisible();
});

test('makes audio that plays and downloads', async ({ page }) => {
  await open(page, letter);
  await getVoice(page);
  await createAudio(page).click();
  const player = page.locator('#audio-player');
  await expect(player).toBeVisible();
  // Three paragraphs of one second, with two pauses of 0.6 s.
  await expect.poll(() => player.evaluate((a: HTMLAudioElement) => a.duration)).toBeCloseTo(4.2, 1);

  const save = async (format: string) => {
    await page.getByLabel('File format').selectOption(format);
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download', exact: true }).click()]);
    return { name: download.suggestedFilename(), data: await readFile(await download.path()) };
  };
  const wav = await save('wav');
  expect(wav.name).toBe('letter.wav');
  expect(wav.data.length).toBe(44 + 4.2 * 24_000 * 2);
  const mp3 = await save('mp3');
  expect(mp3.name).toBe('letter.mp3');
  expect(mp3.data.length).toBeGreaterThan(10_000);
  const m4b = await save('m4b');
  expect(m4b.data.toString('latin1', 4, 8)).toBe('ftyp');
  expect((await save('txt')).data.toString()).toBe('Dear John,\n\nthank you for the book.\n\nGoodbye.\n');
});

test('cancels, and recovers when the voice fails', async ({ page }) => {
  await getVoice(page);
  await open(page, textFile('slow.txt', 'One.\n\nwait'));
  await createAudio(page).click();
  await expect(parts(page).nth(1)).toHaveAttribute('data-state', 'current');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(createAudio(page)).toBeEnabled();
  await expect(page.locator('#output')).toBeHidden();

  await open(page, textFile('bad.txt', 'fail'));
  await createAudio(page).click();
  await expect(page.getByRole('alert')).toHaveText('The voice failed.');
  await expect(createAudio(page)).toBeEnabled();
});

test('has no accessibility problems that can be found automatically', async ({ page }) => {
  const check = async () => expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => [v.id, v.nodes.map((n) => n.html)])).toEqual([]);
  await check();
  await open(page, letter);
  await getVoice(page);
  await createAudio(page).click();
  await expect(page.locator('#output')).toBeVisible();
  await check();
});

test('fits a phone screen', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 });
  await open(page, textFile(`${'a-long-file-name-'.repeat(5)}.txt`, 'word '.repeat(100)));
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});
