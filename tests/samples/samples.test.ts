import { readdirSync, readFileSync } from 'node:fs';
import { DOMParser } from '@xmldom/xmldom';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { extractDocument } from '../../src/lib/extract';
import { ScanNeededError } from '../../src/lib/extract/options';

// In Node, pdf.js runs its worker in the same thread, and needs the file's real place instead of a web address.
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url', () => ({
  default: import.meta.resolve('pdfjs-dist/legacy/build/pdf.worker.min.mjs'),
}));

// Browsers have this built in; Node doesn't.
beforeAll(() => Object.assign(globalThis, { DOMParser }));

const files = new URL('./files/', import.meta.url);
const open = async (name: string) => {
  const bytes = Uint8Array.from(readFileSync(new URL(name, files)));
  const reading = await extractDocument({ name, type: '', arrayBuffer: () => Promise.resolve(bytes.buffer) });
  return reading.segments.map((segment) => segment.text);
};

/** Files that can't be read, and why. */
const UNREADABLE = ['scan.pdf', 'password.pdf'];

describe('real files', () => {
  it.each(readdirSync(files).filter((name) => !UNREADABLE.includes(name)))('%s reads as expected', async (name) => {
    // To accept a change on purpose, run `npx vitest run -u` and look over the difference.
    await expect(`${(await open(name)).join('\n\n')}\n`).toMatchFileSnapshot(`./expected/${name}.txt`);
  });

  it('scan.pdf, which is only a picture, asks for the scan model', async () => {
    await expect(open('scan.pdf')).rejects.toBeInstanceOf(ScanNeededError);
  });

  it('password.pdf says that it has a password', async () => {
    await expect(open('password.pdf')).rejects.toThrow('This PDF has a password.');
  });
});
