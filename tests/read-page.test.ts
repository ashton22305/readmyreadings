import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Box } from '../src/lib/scan/boxes';
import type { ScanModels } from '../src/lib/scan/read-page';

const mocks = vi.hoisted(() => ({
  findLines: vi.fn(),
  decodeLine: vi.fn(),
}));

vi.mock('../src/lib/scan/boxes', () => ({ findLines: mocks.findLines }));
vi.mock('../src/lib/scan/letters', () => ({ decodeLine: mocks.decodeLine }));

interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}
type PixelProvider = (width: number, height: number) => Pixels;

const solidPixels = (
  width: number,
  height: number,
  rgba: [number, number, number, number] = [0, 0, 0, 255],
): Pixels => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set(rgba, i);
  return { data, width, height };
};

class FakeContext {
  readonly canvas: FakeOffscreenCanvas;
  readonly resetTransform = vi.fn();
  readonly fillRect = vi.fn();
  readonly setTransform = vi.fn();
  readonly drawImage = vi.fn();
  readonly getImageData = vi.fn((_x: number, _y: number, width: number, height: number) =>
    FakeOffscreenCanvas.pixelProvider(width, height),
  );
  fillStyle = '';
  imageSmoothingQuality = 'low';

  constructor(canvas: FakeOffscreenCanvas) {
    this.canvas = canvas;
  }
}

class FakeOffscreenCanvas {
  static instances: FakeOffscreenCanvas[] = [];
  static nullContext = false;
  static pixelProvider: PixelProvider = (width, height) => solidPixels(width, height);

  width: number;
  height: number;
  readonly context = new FakeContext(this);
  readonly contextOptions: unknown[] = [];

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    FakeOffscreenCanvas.instances.push(this);
  }

  getContext(kind: string, options?: unknown) {
    expect(kind).toBe('2d');
    this.contextOptions.push(options);
    return FakeOffscreenCanvas.nullContext ? null : this.context;
  }
}

const image = (width: number, height: number) =>
  ({ width, height }) as CanvasImageSource & { width: number; height: number };
const box = (x0: number, x1: number, y0 = 0, y1 = 48): Box => ({ x0, x1, y0, y1 });

function makeModels() {
  const find = vi.fn(async (_input: Float32Array, _dims: number[]) => ({
    data: new Float32Array(),
    dims: [1, 3, 32, 32],
  }));
  const read = vi.fn(async (_input: Float32Array, dims: number[]) => {
    const count = dims[0]!;
    return { data: new Float32Array(count), dims: [count, 1, 1] };
  });
  const models: ScanModels = { find, read, letters: ['a'] };
  return { models, find, read };
}

// Dynamic import is intentional: resetting modules gives each test a fresh canvas cache.
async function loadReadPage() {
  return (await import('../src/lib/scan/read-page')).readPage;
}

beforeEach(() => {
  vi.resetModules();
  mocks.findLines.mockReset().mockReturnValue({ angle: 0, boxes: [] });
  mocks.decodeLine.mockReset().mockReturnValue({ text: '', sure: 0 });
  FakeOffscreenCanvas.instances = [];
  FakeOffscreenCanvas.nullContext = false;
  FakeOffscreenCanvas.pixelProvider = (width, height) => solidPixels(width, height);
  vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('readPage', () => {
  it('scales and rounds the page and skips reading when no lines are detected', async () => {
    const readPage = await loadReadPage();
    const { models, find, read } = makeModels();
    const source = image(3200, 100);

    await expect(readPage(source, models)).resolves.toEqual([]);

    expect(FakeOffscreenCanvas.instances).toHaveLength(1);
    const page = FakeOffscreenCanvas.instances[0]!;
    expect([page.width, page.height]).toEqual([1600, 64]);
    expect(page.context.drawImage).toHaveBeenCalledWith(source, 0, 0, 1600, 64);
    expect(page.contextOptions).toEqual([{ willReadFrequently: true }]);
    expect(find).toHaveBeenCalledWith(expect.any(Float32Array), [1, 3, 64, 1600]);
    expect(mocks.findLines).toHaveBeenCalledWith(expect.any(Float32Array), 1600, 64, 2, 100 / 64);
    expect(read).not.toHaveBeenCalled();
  });

  it('trims accepted text and filters blank or low-confidence lines', async () => {
    const readPage = await loadReadPage();
    const boxes = [box(0, 48), box(100, 148), box(200, 248), box(300, 348)];
    mocks.findLines.mockReturnValue({ angle: 0, boxes });
    const decoded = [
      { text: '  first  ', sure: 0.5 },
      { text: '   ', sure: 0.99 },
      { text: 'low confidence', sure: 0.49 },
      { text: ' second ', sure: 0.51 },
    ];
    mocks.decodeLine.mockImplementation(() => decoded[mocks.decodeLine.mock.calls.length - 1]!);
    const { models, read } = makeModels();

    await expect(readPage(image(32, 32), models)).resolves.toEqual([
      { ...boxes[0]!, text: 'first' },
      { ...boxes[3]!, text: 'second' },
    ]);

    expect(read).toHaveBeenCalledTimes(1);
    expect(read.mock.calls[0]![1]).toEqual([4, 3, 48, 320]);
    expect(mocks.decodeLine).toHaveBeenCalledTimes(4);
  });

  it('sorts lines by width and reads them in batches of six', async () => {
    const readPage = await loadReadPage();
    const widths = [700, 100, 500, 200, 600, 300, 400];
    const boxes = widths.map((width) => box(0, width));
    mocks.findLines.mockReturnValue({ angle: 0, boxes });
    let decoded = 0;
    mocks.decodeLine.mockImplementation(() => ({ text: `line ${decoded++}`, sure: 1 }));
    const { models, read } = makeModels();

    const result = await readPage(image(32, 32), models);

    expect(result.map((line) => line.x1)).toEqual([100, 200, 300, 400, 500, 600, 700]);
    expect(result.map((line) => line.text)).toEqual([
      'line 0',
      'line 1',
      'line 2',
      'line 3',
      'line 4',
      'line 5',
      'line 6',
    ]);
    expect(read.mock.calls.map((call) => call[1])).toEqual([
      [6, 3, 48, 600],
      [1, 3, 48, 700],
    ]);
    expect(mocks.decodeLine).toHaveBeenCalledTimes(7);
  });

  it('clamps line widths and grows the reusable line canvas', async () => {
    const readPage = await loadReadPage();
    const narrow = box(0, 0, 0, 100);
    const wide = box(0, 100, 0, 1);
    mocks.findLines.mockReturnValue({ angle: 0, boxes: [wide, narrow] });
    const { models, read } = makeModels();

    await readPage(image(32, 32), models);

    expect(read.mock.calls[0]![1]).toEqual([2, 3, 48, 3200]);
    expect(FakeOffscreenCanvas.instances).toHaveLength(2);
    const line = FakeOffscreenCanvas.instances[1]!;
    expect(line.width).toBe(3200);
    expect(line.height).toBe(48);
    expect(line.context.getImageData.mock.calls.map((call) => call.slice(2))).toEqual([
      [1, 48],
      [3200, 48],
    ]);
  });

  it('reuses the page canvas, grows it, and never shrinks it', async () => {
    const readPage = await loadReadPage();
    const { models } = makeModels();

    await readPage(image(20, 10), models);
    const page = FakeOffscreenCanvas.instances[0]!;
    expect([page.width, page.height]).toEqual([32, 32]);

    await readPage(image(100, 200), models);
    expect(FakeOffscreenCanvas.instances).toHaveLength(1);
    expect([page.width, page.height]).toEqual([96, 192]);

    await readPage(image(32, 32), models);
    expect(FakeOffscreenCanvas.instances).toHaveLength(1);
    expect([page.width, page.height]).toEqual([96, 192]);
  });

  it('rejects when a canvas cannot provide a 2d context', async () => {
    const readPage = await loadReadPage();
    const { models } = makeModels();
    FakeOffscreenCanvas.nullContext = true;

    await expect(readPage(image(32, 32), models)).rejects.toThrow('No canvas to draw the page on');
  });

  it('normalizes RGBA pixels into blue, green, and red model planes', async () => {
    const readPage = await loadReadPage();
    const detected = box(0, 48);
    mocks.findLines.mockReturnValue({ angle: 0, boxes: [detected] });
    FakeOffscreenCanvas.pixelProvider = (width, height) =>
      height === 32 ? solidPixels(width, height, [10, 20, 30, 0]) : solidPixels(width, height, [0, 64, 255, 123]);
    const { models, find, read } = makeModels();
    let pageInput: Float32Array | undefined;
    let lineInput: Float32Array | undefined;
    find.mockImplementation(async (input: Float32Array) => {
      pageInput = input;
      return { data: new Float32Array(), dims: [1, 3, 32, 32] };
    });
    read.mockImplementation(async (input: Float32Array, dims: number[]) => {
      lineInput = input;
      return { data: new Float32Array(dims[0]!), dims: [dims[0]!, 1, 1] };
    });

    await readPage(image(32, 32), models);

    const plane = 32 * 32;
    expect(pageInput![0]).toBeCloseTo(30 / 255 / 0.225 - 0.406 / 0.225, 6);
    expect(pageInput![plane]).toBeCloseTo(20 / 255 / 0.224 - 0.456 / 0.224, 6);
    expect(pageInput![2 * plane]).toBeCloseTo(10 / 255 / 0.229 - 0.485 / 0.229, 6);

    const linePlane = 48 * 320;
    expect(lineInput![0]).toBeCloseTo(1, 6);
    expect(lineInput![linePlane]).toBeCloseTo(64 / 127.5 - 1, 6);
    expect(lineInput![2 * linePlane]).toBeCloseTo(-1, 6);
    expect(lineInput![48]).toBe(0);
  });
});
