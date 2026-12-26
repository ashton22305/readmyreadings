import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
// The legacy build also runs in browsers a few years old; the default one needs the very latest.
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import jbig2Url from 'pdfjs-dist/wasm/jbig2.wasm?url';
import openjpegUrl from 'pdfjs-dist/wasm/openjpeg.wasm?url';
import qcmsUrl from 'pdfjs-dist/wasm/qcms_bg.wasm?url';
import { toReading, type Reading } from '../../reading/types';
import { toPageText } from '../../scan/page-text';
import { ScannerError, withScanner } from '../../scan/scanner';
import { ScanNeededError, type ExtractOptions } from '../options';
import { layOutPages, type PageText } from './layout';
import type { TextItem } from './lines';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

/** pdf.js asks for its picture decoders by name. They're loaded only when a page needs one, as scans often do. */
const DECODERS: Record<string, string> = {
  'jbig2.wasm': jbig2Url,
  'openjpeg.wasm': openjpegUrl,
  'qcms_bg.wasm': qcmsUrl,
};
class BinaryDataFactory {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    const url = DECODERS[filename];
    if (!url) throw new Error(`${filename} isn't included`);
    return new Uint8Array(await (await fetch(url)).arrayBuffer());
  }
}

/** Dots per inch to draw a scanned page at, and the most dots along its longest side. */
const SCAN_DPI = 200;
const MAX_SIDE = 2800;

/** PDFs: the text on every page, put back into paragraphs. Pages that are only pictures are read with `options.scanFiles`, if they're given. */
export async function extractPdf(fileName: string, data: ArrayBuffer, options: ExtractOptions = {}): Promise<Reading> {
  options.signal?.throwIfAborted();
  // Only the text is needed, so don't install fonts in the page.
  const task = pdfjs.getDocument({
    data,
    disableFontFace: true,
    useWorkerFetch: false,
    BinaryDataFactory,
    verbosity: pdfjs.VerbosityLevel.ERRORS,
  });
  const stop = () => void task.destroy();
  options.signal?.addEventListener('abort', stop, { once: true });
  try {
    const pdf = await task.promise;
    const { pages, hasUnreadScans } = await readPages(pdf, options);
    if (!pages.some((page) => page.items.length)) {
      if (hasUnreadScans) throw new ScanNeededError();
      throw new NoTextError();
    }
    return { ...toReading(fileName, layOutPages(pages)), ...(hasUnreadScans ? { hasUnreadScans } : {}) };
  } catch (cause) {
    options.signal?.throwIfAborted();
    throw explain(cause);
  } finally {
    options.signal?.removeEventListener('abort', stop);
    await task.destroy();
  }
}

/** What to tell the reader about a PDF that couldn't be opened. */
function explain(cause: unknown): Error {
  if (cause instanceof ScanNeededError || cause instanceof NoTextError || cause instanceof ScannerError) return cause;
  if (cause instanceof Error && cause.name === 'PasswordException') {
    return new Error('This PDF has a password. Save a copy without one to open it here.', { cause });
  }
  return new Error("This PDF can't be read. It may be damaged.", { cause });
}

/** The text on every page, with the scanned ones read by the scan model if it's there. */
async function readPages(
  pdf: PDFDocumentProxy,
  options: ExtractOptions,
): Promise<{ pages: PageText[]; hasUnreadScans: boolean }> {
  const pages: PageText[] = [];
  // One page at a time, to keep memory low in long books.
  for (let number = 1; number <= pdf.numPages; number++) {
    options.onProgress?.(number - 1, pdf.numPages, 'page');
    pages.push(await withPage(pdf, number, readText));
  }
  const withoutText = pages.flatMap((page, i) => (page.items.length ? [] : [i]));

  if (withoutText.length && options.scanFiles) {
    await withScanner(options.scanFiles, async (scanner) => {
      for (const [done, i] of withoutText.entries()) {
        options.signal?.throwIfAborted();
        options.onProgress?.(done, withoutText.length, 'scan');
        pages[i] = await withPage(pdf, i + 1, async (page) => {
          const { image, scale } = await draw(page);
          const { width, height } = page.getViewport({ scale: 1 });
          return toPageText(await scanner.read(image), width, height, scale);
        });
      }
    });
    return { pages, hasUnreadScans: false };
  }
  for (const i of withoutText) if (await withPage(pdf, i + 1, hasPicture)) return { pages, hasUnreadScans: true };
  return { pages, hasUnreadScans: false };
}

class NoTextError extends Error {
  override message = 'No text was found in this PDF.';
}

async function withPage<T>(pdf: PDFDocumentProxy, number: number, use: (page: PDFPageProxy) => Promise<T>): Promise<T> {
  const page = await pdf.getPage(number);
  try {
    return await use(page);
  } finally {
    page.cleanup();
  }
}

/** Whether there's a picture on the page, rather than nothing at all. */
async function hasPicture(page: PDFPageProxy): Promise<boolean> {
  const { fnArray } = await page.getOperatorList();
  const { paintImageXObject, paintImageMaskXObject, paintInlineImageXObject, paintImageMaskXObjectGroup } = pdfjs.OPS;
  return fnArray.some((op) =>
    [paintImageXObject, paintImageMaskXObject, paintInlineImageXObject, paintImageMaskXObjectGroup].includes(op),
  );
}

async function draw(page: PDFPageProxy): Promise<{ image: ImageBitmap; scale: number }> {
  const size = page.getViewport({ scale: 1 });
  const scale = Math.min(SCAN_DPI / 72, MAX_SIDE / Math.max(size.width, size.height));
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  await page.render({ canvas, viewport }).promise;
  const image = await createImageBitmap(canvas);
  // Safari keeps a canvas's memory for a while unless it's emptied.
  canvas.width = canvas.height = 0;
  return { image, scale };
}

async function readText(page: PDFPageProxy): Promise<PageText> {
  const viewport = page.getViewport({ scale: 1 });
  const { items: found } = await page.getTextContent();
  const items: TextItem[] = [];
  let spaceBefore = false;
  for (const item of found) {
    if (!('str' in item)) continue;
    if (!item.str.trim()) {
      spaceBefore ||= item.str !== '';
      continue;
    }
    const [a, b, , , x, y] = pdfjs.Util.transform(viewport.transform, item.transform) as [
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    items.push({
      text: spaceBefore ? ` ${item.str}` : item.str,
      x,
      y,
      width: item.width,
      size: item.height,
      angle: (Math.round(Math.atan2(b, a) / (Math.PI / 2)) * 90 + 360) % 360,
    });
    spaceBefore = false;
  }
  return { width: viewport.width, height: viewport.height, items };
}
