/**
 * Draws the site's PNG images from public/favicon.svg and the site's own fonts and colours.
 * Run it after changing any of those: node scripts/make-images.mjs
 */
import { readFile, writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const file = (path) => new URL(`../${path}`, import.meta.url);
const base64 = async (path) => (await readFile(file(path))).toString('base64');
const icon = await readFile(file('public/favicon.svg'), 'utf8');
const serif = await base64('node_modules/@fontsource/young-serif/files/young-serif-latin-400-normal.woff2');
const sans = await base64('node_modules/@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2');

const browser = await chromium.launch();
const draw = async (width, height, html, omitBackground = false) => {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.setContent(
    `<style>*{margin:0;box-sizing:border-box}svg{display:block;width:100%;height:100%}</style>${html}`,
  );
  await page.evaluate(() => document.fonts.ready);
  const png = await page.screenshot({ omitBackground });
  await page.close();
  return png;
};

// iOS rounds the corners itself and shows see-through ones as black, so this one fills its square.
await writeFile(file('public/apple-touch-icon.png'), await draw(180, 180, icon.replace('rx="14"', '')));

// An .ico can hold a PNG as it is: a 6-byte header, a 16-byte entry, then the picture.
const small = await draw(48, 48, icon, true);
const header = Buffer.alloc(22);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(1, 4);
header.writeUInt8(48, 6);
header.writeUInt8(48, 7);
header.writeUInt16LE(1, 10);
header.writeUInt16LE(32, 12);
header.writeUInt32LE(small.length, 14);
header.writeUInt32LE(header.length, 18);
await writeFile(file('public/favicon.ico'), Buffer.concat([header, small]));

await writeFile(
  file('public/preview.png'),
  await draw(
    1200,
    630,
    `<style>
      @font-face { font-family: 'Young Serif'; src: url(data:font/woff2;base64,${serif}) }
      @font-face { font-family: Figtree; font-weight: 300 900; src: url(data:font/woff2;base64,${sans}) }
      body { height: 630px; background: #203a2a; color: #f1f5ee; display: flex; align-items: center; gap: 72px; padding: 0 88px }
      .icon { flex: none; width: 300px; height: 300px }
      h1 { font: 400 76px/1.1 'Young Serif'; white-space: nowrap }
      p { font: 500 40px/1.35 Figtree; color: #d6e0cf; margin-top: 28px }
    </style>
    <div class="icon">${icon}</div>
    <div><h1>ReadMyReadings</h1><p>Turn PDFs, Word files and ebooks into audio.</p></div>`,
  ),
);
await browser.close();
