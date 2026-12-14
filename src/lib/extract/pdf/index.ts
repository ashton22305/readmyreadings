import type { PDFPageProxy } from 'pdfjs-dist';
// The legacy build also runs in browsers a few years old; the default one needs the very latest.
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { toReading, type Reading } from '../../reading/types';
import { layOutPages, type PageText } from './layout';
import type { TextItem } from './lines';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

/** PDFs that have text in them: every piece of text on every page, put back into paragraphs. */
export async function extractPdf(fileName: string, data: ArrayBuffer): Promise<Reading> {
  const pages = await readPages(data);
  if (!pages.some((page) => page.items.length)) {
    throw new Error("This PDF has no text in it. It may be a scan, and those can't be read yet.");
  }
  return toReading(fileName, layOutPages(pages));
}

async function readPages(data: ArrayBuffer): Promise<PageText[]> {
  // Only the text is needed, so don't install fonts in the page or decode pictures.
  const task = pdfjs.getDocument({ data, disableFontFace: true, maxImageSize: 1, verbosity: pdfjs.VerbosityLevel.ERRORS });
  try {
    const pdf = await task.promise;
    const pages: PageText[] = [];
    // One page at a time, to keep memory low in long books.
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      pages.push(await readPage(page));
      page.cleanup();
    }
    return pages;
  } catch (cause) {
    const locked = cause instanceof Error && cause.name === 'PasswordException';
    throw new Error(locked ? 'This PDF has a password. Save a copy without one to open it here.' : "This PDF can't be read. It may be damaged.", { cause });
  } finally {
    await task.destroy();
  }
}

async function readPage(page: PDFPageProxy): Promise<PageText> {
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
    const [a, b, , , x, y] = pdfjs.Util.transform(viewport.transform, item.transform) as number[];
    items.push({
      text: spaceBefore ? ` ${item.str}` : item.str,
      x: x!,
      y: y!,
      width: item.width,
      size: item.height,
      angle: (Math.round(Math.atan2(b!, a!) / (Math.PI / 2)) * 90 + 360) % 360,
    });
    spaceBefore = false;
  }
  return { width: viewport.width, height: viewport.height, items };
}
