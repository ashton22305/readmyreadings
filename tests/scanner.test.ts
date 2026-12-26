import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FromScanWorker, ScanFiles, ToScanWorker } from '../src/lib/scan/scan-protocol';
import { Scanner, ScannerError, withScanner } from '../src/lib/scan/scanner';

const files: ScanFiles = {
  find: new ArrayBuffer(1),
  read: new ArrayBuffer(2),
  settings: new ArrayBuffer(3),
};

/** A worker that records requests and lets each test choose the messages it receives. */
class FakeWorker extends EventTarget {
  static instances: FakeWorker[] = [];
  static get last(): FakeWorker {
    return this.instances.at(-1)!;
  }

  readonly url: URL;
  readonly options: WorkerOptions | undefined;
  sent: { message: ToScanWorker; transfer: Transferable[] }[] = [];
  terminated = false;

  constructor(url: URL, options?: WorkerOptions) {
    super();
    this.url = url;
    this.options = options;
    FakeWorker.instances.push(this);
  }

  postMessage(message: ToScanWorker, transfer: Transferable[] = []) {
    this.sent.push({ message, transfer });
  }

  reply(data: FromScanWorker) {
    this.dispatchEvent(new MessageEvent('message', { data }));
  }

  fail(message: string) {
    const event = new Event('error');
    Object.defineProperty(event, 'message', { value: message });
    this.dispatchEvent(event);
  }

  terminate() {
    this.terminated = true;
  }
}

function startScanner() {
  const result = Scanner.start(files);
  return { result, worker: FakeWorker.last };
}

function image(): ImageBitmap {
  return {} as ImageBitmap;
}

afterEach(async () => {
  if (vi.isFakeTimers()) {
    await vi.runAllTimersAsync();
    vi.useRealTimers();
  }
  vi.unstubAllGlobals();
  FakeWorker.instances = [];
});

describe('Scanner', () => {
  it('correlates page answers and transfers each image without the real worker', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const { result, worker } = startScanner();

    expect(worker.url.pathname).toMatch(/scan\.worker\.ts$/);
    expect(worker.options).toEqual({ type: 'module' });
    expect(worker.sent).toEqual([{ message: { type: 'load', files }, transfer: [] }]);
    worker.reply({ type: 'ready' });
    const scanner = await result;

    const firstImage = image();
    const secondImage = image();
    const firstRead = scanner.read(firstImage);
    const secondRead = scanner.read(secondImage);
    expect(worker.sent.slice(1)).toEqual([
      { message: { type: 'page', id: 1, image: firstImage }, transfer: [firstImage] },
      { message: { type: 'page', id: 2, image: secondImage }, transfer: [secondImage] },
    ]);

    const firstLines = [{ text: 'first', x0: 0, y0: 0, x1: 10, y1: 10 }];
    const secondLines = [{ text: 'second', x0: 1, y0: 2, x1: 3, y1: 4 }];
    worker.reply({ type: 'ready' });
    worker.reply({ type: 'page', id: 99, lines: [] });
    worker.reply({ type: 'page', id: 2, lines: secondLines });
    await expect(secondRead).resolves.toEqual(secondLines);
    worker.reply({ type: 'page', id: 1, lines: firstLines });
    await expect(firstRead).resolves.toEqual(firstLines);

    scanner.dispose();
    expect(worker.terminated).toBe(true);
  });

  it('reports a load error and disposes a scanner that did not start', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const { result, worker } = startScanner();
    worker.reply({ type: 'load-error', message: 'missing model' });

    await expect(result).rejects.toBeInstanceOf(ScannerError);
    await expect(result).rejects.toThrow('The scanned pages could not be read: missing model');
    expect(worker.terminated).toBe(true);
  });

  it('reports a page error as a ScannerError', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const { result, worker } = startScanner();
    worker.reply({ type: 'ready' });
    const scanner = await result;
    const reading = scanner.read(image());

    worker.reply({ type: 'page-error', id: 1, message: 'bad page' });
    await expect(reading).rejects.toBeInstanceOf(ScannerError);
    await expect(reading).rejects.toThrow('The scanned pages could not be read: bad page');
  });

  it("doesn't fail a page because of another page's error", async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const { result, worker } = startScanner();
    worker.reply({ type: 'ready' });
    const scanner = await result;
    const first = scanner.read(image());
    const second = scanner.read(image());

    worker.reply({ type: 'page-error', id: 1, message: 'bad page' });
    worker.reply({ type: 'page', id: 2, lines: [] });
    await expect(first).rejects.toThrow('bad page');
    await expect(second).resolves.toEqual([]);
  });

  it('reports worker errors, including the fallback message', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const { result, worker } = startScanner();
    worker.reply({ type: 'ready' });
    const scanner = await result;

    const firstRead = scanner.read(image());
    worker.fail('worker crashed');
    await expect(firstRead).rejects.toThrow('The scanned pages could not be read: worker crashed');

    const secondRead = scanner.read(image());
    worker.fail('');
    await expect(secondRead).rejects.toThrow('The scanned pages could not be read: the reader could not be started.');
  });
});

describe('withScanner', () => {
  it('reuses a scanner across overlapping users and cleans it up after idle time', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('Worker', FakeWorker);
    const { promise: firstCanFinish, resolve: releaseFirst } = Promise.withResolvers<undefined>();
    let firstScanner: Scanner | undefined;

    const first = withScanner(files, async (scanner) => {
      firstScanner = scanner;
      await firstCanFinish;
      return 'first';
    });
    const second = withScanner({ ...files, find: new ArrayBuffer(4) }, async (scanner) => {
      expect(scanner).toBe(firstScanner);
      return 'second';
    });
    expect(FakeWorker.instances).toHaveLength(1);
    FakeWorker.last.reply({ type: 'ready' });
    await vi.advanceTimersByTimeAsync(0);

    await expect(second).resolves.toBe('second');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(FakeWorker.last.terminated).toBe(false);

    releaseFirst(undefined);
    await expect(first).resolves.toBe('first');
    await vi.advanceTimersByTimeAsync(29_999);
    expect(FakeWorker.last.terminated).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeWorker.last.terminated).toBe(true);

    const third = withScanner(files, async (scanner) => scanner);
    expect(FakeWorker.instances).toHaveLength(2);
    FakeWorker.last.reply({ type: 'ready' });
    await expect(third).resolves.toBeInstanceOf(Scanner);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(FakeWorker.instances[1]!.terminated).toBe(true);
  });

  it('keeps the shared scanner when user code fails with another error', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('Worker', FakeWorker);
    const first = withScanner(files, async () => {
      throw new Error('user failed');
    });
    FakeWorker.last.reply({ type: 'ready' });
    await expect(first).rejects.toThrow('user failed');

    const second = withScanner(files, async (scanner) => scanner);
    expect(FakeWorker.instances).toHaveLength(1);
    await expect(second).resolves.toBeInstanceOf(Scanner);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(FakeWorker.last.terminated).toBe(true);
  });

  it('invalidates a ScannerError without invalidating a newer shared scanner', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('Worker', FakeWorker);
    const { promise: firstCanFinish, resolve: releaseFirst } = Promise.withResolvers<undefined>();
    const { promise: secondCanFinish, resolve: releaseSecond } = Promise.withResolvers<undefined>();

    const first = withScanner(files, async () => {
      await firstCanFinish;
      throw new ScannerError('first failed');
    });
    const second = withScanner(files, async () => {
      await secondCanFinish;
      throw new ScannerError('second failed');
    });
    const firstRejection = expect(first).rejects.toThrow('first failed');
    const secondRejection = expect(second).rejects.toThrow('second failed');
    const worker = FakeWorker.last;
    worker.reply({ type: 'ready' });
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeWorker.instances).toHaveLength(1);

    releaseFirst(undefined);
    await firstRejection;
    await vi.advanceTimersByTimeAsync(0);
    expect(worker.terminated).toBe(true);

    releaseSecond(undefined);
    await secondRejection;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(FakeWorker.instances).toHaveLength(1);

    const third = withScanner(files, async (scanner) => scanner);
    expect(FakeWorker.instances).toHaveLength(2);
    FakeWorker.last.reply({ type: 'ready' });
    await expect(third).resolves.toBeInstanceOf(Scanner);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(FakeWorker.instances[1]!.terminated).toBe(true);
  });

  it('cleans up a failed shared start without leaving an idle scanner', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('Worker', FakeWorker);
    const loading = withScanner(files, async () => 'unused');
    const worker = FakeWorker.last;
    worker.reply({ type: 'load-error', message: 'no model' });

    await expect(loading).rejects.toBeInstanceOf(ScannerError);
    expect(worker.terminated).toBe(true);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(FakeWorker.instances).toHaveLength(1);
  });
});
