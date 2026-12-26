import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import { extractPdf } from '../src/lib/extract/pdf/index';
import { ScanNeededError } from '../src/lib/extract/options';
import type { PageText } from '../src/lib/extract/pdf/layout';
import { ScannerError } from '../src/lib/scan/scanner';
import type { ScannedLine } from '../src/lib/scan/read-page';

const mocks = vi.hoisted(() => ({
  getDocument: vi.fn(),
  transform: vi.fn(),
  withScanner: vi.fn(),
  layOutPages: vi.fn(),
  toPageText: vi.fn(),
  worker: { workerSrc: '' },
  ops: {
    paintImageXObject: 1,
    paintImageMaskXObject: 2,
    paintInlineImageXObject: 3,
    paintImageMaskXObjectGroup: 4,
    other: 99,
  },
}));

vi.mock('pdfjs-dist/legacy/build/pdf.mjs', () => ({
  GlobalWorkerOptions: mocks.worker,
  VerbosityLevel: { ERRORS: 0 },
  OPS: mocks.ops,
  Util: { transform: mocks.transform },
  getDocument: mocks.getDocument,
}));
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url', () => ({ default: 'worker-url' }));
vi.mock('pdfjs-dist/wasm/jbig2.wasm?url', () => ({ default: 'jbig2-url' }));
vi.mock('pdfjs-dist/wasm/openjpeg.wasm?url', () => ({ default: 'openjpeg-url' }));
vi.mock('pdfjs-dist/wasm/qcms_bg.wasm?url', () => ({ default: 'qcms-url' }));
vi.mock('../src/lib/scan/scanner', () => ({
  ScannerError: class ScannerError extends Error {},
  withScanner: mocks.withScanner,
}));
vi.mock('../src/lib/extract/pdf/layout', () => ({ layOutPages: mocks.layOutPages }));
vi.mock('../src/lib/scan/page-text', () => ({ toPageText: mocks.toPageText }));

type Matrix = [number, number, number, number, number, number];

interface FakePage {
  proxy: PDFPageProxy;
  viewport: Mock;
  text: Mock;
  operators: Mock;
  render: Mock;
  cleanup: Mock;
}

const makePage = ({
  items = [],
  operators = [],
  width = 600,
  height = 800,
}: { items?: unknown[]; operators?: number[]; width?: number; height?: number } = {}): FakePage => {
  const viewport = vi.fn(({ scale }: { scale: number }) => ({
    width: width * scale,
    height: height * scale,
    transform: [scale, 0, 0, scale, 0, 0],
  }));
  const text = vi.fn().mockResolvedValue({ items });
  const operatorList = vi.fn().mockResolvedValue({ fnArray: operators });
  const render = vi.fn(() => ({ promise: Promise.resolve() }));
  const cleanup = vi.fn();
  const proxy = {
    getViewport: viewport,
    getTextContent: text,
    getOperatorList: operatorList,
    render,
    cleanup,
  } as unknown as PDFPageProxy;
  return { proxy, viewport, text, operators: operatorList, render, cleanup };
};

const mockDocument = (pages: FakePage[], promise?: Promise<PDFDocumentProxy>) => {
  const getPage = vi.fn((number: number) => Promise.resolve(pages[number - 1]!.proxy));
  const pdf = { numPages: pages.length, getPage } as unknown as PDFDocumentProxy;
  const task = { promise: promise ?? Promise.resolve(pdf), destroy: vi.fn().mockResolvedValue(undefined) };
  mocks.getDocument.mockReturnValue(task);
  return { pdf, task, getPage, destroy: task.destroy };
};

const textItem = (str: string, transform: Matrix = [1, 0, 0, 1, 10, 20]) => ({ str, transform, width: 12, height: 10 });
const pdfData = new ArrayBuffer(8);
const scanFiles = { find: new ArrayBuffer(0), read: new ArrayBuffer(0), settings: new ArrayBuffer(0) };
const scannedLine: ScannedLine = { text: 'Scanned text', x0: 100, x1: 500, y0: 200, y1: 220 };
const canvas = { width: 0, height: 0 };
const image = { width: 100, height: 100 } as unknown as ImageBitmap;
const createElement = vi.fn(() => canvas);
const createImageBitmap = vi.fn();
const scanner = { read: vi.fn() };

interface DecoderFactory {
  fetch({ filename }: { filename: string }): Promise<Uint8Array>;
}
interface DocumentOptions {
  BinaryDataFactory: new () => DecoderFactory;
  data: ArrayBuffer;
  disableFontFace: boolean;
  useWorkerFetch: boolean;
  verbosity: number;
}
const documentOptions = () => mocks.getDocument.mock.calls[0]![0] as DocumentOptions;

beforeEach(() => {
  for (const mock of [
    mocks.getDocument,
    mocks.transform,
    mocks.withScanner,
    mocks.layOutPages,
    mocks.toPageText,
    scanner.read,
    createElement,
    createImageBitmap,
  ]) {
    mock.mockReset();
  }
  canvas.width = canvas.height = 0;
  createElement.mockReturnValue(canvas);
  createImageBitmap.mockResolvedValue(image);
  scanner.read.mockResolvedValue([]);
  mocks.transform.mockImplementation((viewport: Matrix, item: Matrix) => {
    const [a, b, c, d, e, f] = viewport;
    const [g, h, i, j, k, l] = item;
    return [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];
  });
  mocks.layOutPages.mockImplementation((pages: PageText[]) =>
    pages.flatMap((page) => page.items.map((item) => item.text)),
  );
  mocks.toPageText.mockImplementation(
    (lines: ScannedLine[], width: number, height: number, scale: number): PageText => ({
      width,
      height,
      wholeLines: true,
      items: lines.map((line) => ({
        text: line.text,
        x: line.x0 / scale,
        y: line.y0 / scale,
        width: (line.x1 - line.x0) / scale,
        size: 10,
        angle: 0,
      })),
    }),
  );
  mocks.withScanner.mockImplementation(async (_files: unknown, use: (reader: typeof scanner) => Promise<unknown>) =>
    use(scanner),
  );
  vi.stubGlobal('document', { createElement });
  vi.stubGlobal('createImageBitmap', createImageBitmap);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('extractPdf', () => {
  it('reads text pages in order, reports progress, and cleans up', async () => {
    const first = makePage({ items: [textItem('First')] });
    const second = makePage({ items: [textItem('Second', [1, 0, 0, 1, 20, 30])] });
    const { getPage, destroy } = mockDocument([first, second]);
    const onProgress = vi.fn();

    const reading = await extractPdf('book.pdf', pdfData, { onProgress });

    expect(reading).toEqual({
      fileName: 'book.pdf',
      segments: [
        { id: 's1', text: 'First' },
        { id: 's2', text: 'Second' },
      ],
    });
    expect(onProgress.mock.calls).toEqual([
      [0, 2, 'page'],
      [1, 2, 'page'],
    ]);
    expect(getPage.mock.calls).toEqual([[1], [2]]);
    expect(first.cleanup).toHaveBeenCalledTimes(1);
    expect(second.cleanup).toHaveBeenCalledTimes(1);
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(mocks.getDocument).toHaveBeenCalledWith({
      data: pdfData,
      disableFontFace: true,
      useWorkerFetch: false,
      BinaryDataFactory: expect.any(Function) as unknown,
      verbosity: 0,
    });
    expect(mocks.worker.workerSrc).toBe('worker-url');
  });

  it('skips marked content, handles whitespace, and transforms text positions and angles', async () => {
    const page = makePage({
      items: [
        { type: 'marked-content' },
        textItem(' '),
        textItem('Hello'),
        textItem(''),
        textItem(' '),
        textItem('\t'),
        textItem('world', [0, 1, -1, 0, 30, 40]),
        textItem('!', [-1, 0, 0, -1, 50, 60]),
        textItem('?', [0, -1, 1, 0, 70, 80]),
      ],
    });
    mockDocument([page]);

    await extractPdf('book.pdf', pdfData);

    const pages = mocks.layOutPages.mock.calls[0]![0] as PageText[];
    expect(pages).toHaveLength(1);
    expect(pages[0]!.items).toEqual([
      { text: ' Hello', x: 10, y: 20, width: 12, size: 10, angle: 0 },
      { text: ' world', x: 30, y: 40, width: 12, size: 10, angle: 90 },
      { text: '!', x: 50, y: 60, width: 12, size: 10, angle: 180 },
      { text: '?', x: 70, y: 80, width: 12, size: 10, angle: 270 },
    ]);
    expect(page.cleanup).toHaveBeenCalledTimes(1);
  });

  it('reports no text when empty pages contain no pictures', async () => {
    const first = makePage({ items: [textItem(''), textItem(' ')] });
    const second = makePage({ operators: [mocks.ops.other] });
    const { destroy } = mockDocument([first, second]);

    await expect(extractPdf('blank.pdf', pdfData)).rejects.toThrow('No text was found in this PDF.');
    expect(first.operators).toHaveBeenCalledTimes(1);
    expect(second.operators).toHaveBeenCalledTimes(1);
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['paintImageXObject', mocks.ops.paintImageXObject],
    ['paintImageMaskXObject', mocks.ops.paintImageMaskXObject],
    ['paintInlineImageXObject', mocks.ops.paintInlineImageXObject],
    ['paintImageMaskXObjectGroup', mocks.ops.paintImageMaskXObjectGroup],
  ])('recognizes %s as an unread scan', async (_name, operator) => {
    const picture = makePage({ operators: [operator] });
    const text = makePage({ items: [textItem('Text')] });
    mockDocument([picture, text]);

    const reading = await extractPdf('mixed.pdf', pdfData);

    expect(reading.hasUnreadScans).toBe(true);
    expect(reading.segments).toEqual([{ id: 's1', text: 'Text' }]);
    expect(picture.operators).toHaveBeenCalledTimes(1);
  });

  it('asks for the scan model when every page is empty and one has a picture', async () => {
    const picture = makePage({ operators: [mocks.ops.paintImageXObject] });
    const later = makePage();
    mockDocument([picture, later]);

    await expect(extractPdf('scan.pdf', pdfData)).rejects.toBeInstanceOf(ScanNeededError);
    expect(later.operators).not.toHaveBeenCalled();
  });

  it.each([
    { width: 1000, height: 500, scale: 200 / 72, canvasWidth: 2778, canvasHeight: 1389 },
    { width: 10000, height: 5000, scale: 2800 / 10000, canvasWidth: 2801, canvasHeight: 1401 },
  ])('renders and reads a $width by $height scan page', async ({ width, height, scale, canvasWidth, canvasHeight }) => {
    const page = makePage({ width, height });
    const { destroy } = mockDocument([page]);
    let renderedSize: { width: number; height: number } | undefined;
    page.render.mockImplementation(({ canvas: target }: { canvas: typeof canvas }) => {
      renderedSize = { width: target.width, height: target.height };
      return { promise: Promise.resolve() };
    });
    scanner.read.mockResolvedValue([scannedLine]);
    const onProgress = vi.fn();

    const reading = await extractPdf('scan.pdf', pdfData, { scanFiles, onProgress });

    expect(onProgress.mock.calls).toEqual([
      [0, 1, 'page'],
      [0, 1, 'scan'],
    ]);
    expect(renderedSize).toEqual({ width: canvasWidth, height: canvasHeight });
    expect(createElement).toHaveBeenCalledWith('canvas');
    expect(createImageBitmap).toHaveBeenCalledWith(canvas);
    expect(scanner.read).toHaveBeenCalledWith(image);
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
    expect(mocks.toPageText).toHaveBeenCalledWith([scannedLine], width, height, scale);
    expect(reading.segments).toEqual([{ id: 's1', text: 'Scanned text' }]);
    expect(page.cleanup).toHaveBeenCalledTimes(2);
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('preserves ScannerError and cleans up the scan page', async () => {
    const page = makePage();
    const { destroy } = mockDocument([page]);
    const failure = new ScannerError('reader failed');
    scanner.read.mockRejectedValue(failure);

    await expect(extractPdf('scan.pdf', pdfData, { scanFiles })).rejects.toBe(failure);
    expect(page.cleanup).toHaveBeenCalledTimes(2);
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('reports no text when the scanner returns no lines', async () => {
    const page = makePage();
    mockDocument([page]);

    await expect(extractPdf('scan.pdf', pdfData, { scanFiles })).rejects.toThrow('No text was found in this PDF.');
    expect(scanner.read).toHaveBeenCalledTimes(1);
  });

  it('stops on abort, rethrows AbortError, and removes the listener', async () => {
    const page = makePage();
    const { destroy } = mockDocument([page]);
    const controller = new AbortController();
    const remove = vi.spyOn(controller.signal, 'removeEventListener');
    const onProgress = vi.fn(() => {
      controller.abort();
    });

    await expect(
      extractPdf('scan.pdf', pdfData, { scanFiles, signal: controller.signal, onProgress }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(destroy).toHaveBeenCalledTimes(2);
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
    expect(scanner.read).not.toHaveBeenCalled();
    expect(page.cleanup).toHaveBeenCalledTimes(1);
  });

  it('explains password-protected PDFs and destroys the task', async () => {
    const cause = new Error('encrypted');
    cause.name = 'PasswordException';
    const { destroy } = mockDocument([], Promise.reject(cause));

    await expect(extractPdf('locked.pdf', pdfData)).rejects.toMatchObject({
      message: 'This PDF has a password. Save a copy without one to open it here.',
      cause,
    });
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('wraps damaged documents and non-Error failures', async () => {
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- a rejection that isn't an Error is what's tested
    const { destroy } = mockDocument([], Promise.reject('not a pdf'));

    await expect(extractPdf('damaged.pdf', pdfData)).rejects.toMatchObject({
      message: "This PDF can't be read. It may be damaged.",
      cause: 'not a pdf',
    });
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('cleans up the page when text extraction fails', async () => {
    const page = makePage();
    const cause = new Error('bad content');
    page.text.mockRejectedValue(cause);
    const { destroy } = mockDocument([page]);

    await expect(extractPdf('damaged.pdf', pdfData)).rejects.toMatchObject({
      message: "This PDF can't be read. It may be damaged.",
      cause,
    });
    expect(page.cleanup).toHaveBeenCalledTimes(1);
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('fetches included picture decoders and rejects unknown names', async () => {
    const page = makePage({ items: [textItem('Text')] });
    mockDocument([page]);
    await extractPdf('book.pdf', pdfData);
    const factory = new (documentOptions().BinaryDataFactory)();
    const fetchMock = vi.fn().mockImplementation(async () => ({
      arrayBuffer: async () => Uint8Array.of(1, 2, 3).buffer,
    }));
    vi.stubGlobal('fetch', fetchMock);

    for (const [filename, url] of [
      ['jbig2.wasm', 'jbig2-url'],
      ['openjpeg.wasm', 'openjpeg-url'],
      ['qcms_bg.wasm', 'qcms-url'],
    ] as const) {
      await expect(factory.fetch({ filename })).resolves.toEqual(Uint8Array.of(1, 2, 3));
      expect(fetchMock).toHaveBeenLastCalledWith(url);
    }
    await expect(factory.fetch({ filename: 'unknown.wasm' })).rejects.toThrow("unknown.wasm isn't included");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
