import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadScanModel } from '../src/lib/scan/model';

type ModelName = 'find' | 'read' | 'settings';

const MODEL_SIZES = { find: 1_780_590, read: 4_462_639, settings: 55_571 };
const TOTAL_SIZE = MODEL_SIZES.find + MODEL_SIZES.read + MODEL_SIZES.settings;
const encoder = new TextEncoder();
const encode = (value: string) => encoder.encode(value);

const modelName = (input: RequestInfo | URL): ModelName => {
  const url = input instanceof Request ? input.url : input.toString();
  if (url.includes('det_onnx')) return 'find';
  if (url.includes('inference.yml')) return 'settings';
  return 'read';
};

const streamResponse = (chunks: Uint8Array<ArrayBuffer>[], init?: ResponseInit) =>
  new Response(
    new ReadableStream<Uint8Array<ArrayBuffer>>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        controller.close();
      },
    }),
    init,
  );

const expectBytes = (buffer: ArrayBuffer, expected: Uint8Array) => {
  expect(new Uint8Array(buffer)).toEqual(expected);
};

const downloadMock = (chunks: Partial<Record<ModelName, Uint8Array<ArrayBuffer>[]>> = {}) =>
  vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const name = modelName(input);
    return streamResponse(chunks[name] ?? [encode(name)]);
  });

const useCache = (
  cached: Partial<Record<ModelName, string>> = {},
  options: { openFails?: boolean; putFails?: boolean } = {},
) => {
  const match = vi.fn(async (input: RequestInfo | URL) => {
    const value = cached[modelName(input)];
    return value === undefined ? undefined : new Response(encode(value));
  });
  const put = vi.fn(async (_input: RequestInfo | URL, _response: Response) => {
    if (options.putFails) throw new Error('cache put failed');
  });
  const open = vi.fn(async () => {
    if (options.openFails) throw new Error('cache open failed');
    return { match, put };
  });
  vi.stubGlobal('caches', { open });
  return { match, put, open };
};

afterEach(() => vi.unstubAllGlobals());

describe('loadScanModel', () => {
  it('downloads every file when Cache Storage is unavailable', async () => {
    vi.stubGlobal('caches', undefined);
    const fetchMock = downloadMock({
      find: [encode('find-'), encode('one')],
      read: [encode('read-'), encode('two')],
      settings: [encode('settings-'), encode('three')],
    });
    vi.stubGlobal('fetch', fetchMock);

    const files = await loadScanModel();

    expectBytes(files.find, encode('find-one'));
    expectBytes(files.read, encode('read-two'));
    expectBytes(files.settings, encode('settings-three'));
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls.map(([input]) => modelName(input))).toEqual(['find', 'read', 'settings']);
    for (const [, init] of fetchMock.mock.calls) expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('returns cached files without downloading or writing them again', async () => {
    const cache = useCache({ find: 'cached find', read: 'cached read', settings: 'cached settings' });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const files = await loadScanModel();

    expectBytes(files.find, encode('cached find'));
    expectBytes(files.read, encode('cached read'));
    expectBytes(files.settings, encode('cached settings'));
    expect(cache.open).toHaveBeenCalledWith('scan-model');
    expect(cache.match).toHaveBeenCalledTimes(3);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(cache.put).not.toHaveBeenCalled();
  });

  it('uses cache hits and downloads only the missing files', async () => {
    const cache = useCache({ find: 'cached find' });
    const fetchMock = downloadMock({ read: [encode('fresh read')], settings: [encode('fresh settings')] });
    vi.stubGlobal('fetch', fetchMock);

    const files = await loadScanModel();

    expectBytes(files.find, encode('cached find'));
    expectBytes(files.read, encode('fresh read'));
    expectBytes(files.settings, encode('fresh settings'));
    expect(cache.match).toHaveBeenCalledTimes(3);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.map(([input]) => modelName(input))).toEqual(
      expect.arrayContaining(['read', 'settings']),
    );
    expect(cache.put).toHaveBeenCalledTimes(2);
    expect(cache.put.mock.calls.map(([input]) => modelName(input))).toEqual(
      expect.arrayContaining(['read', 'settings']),
    );
  });

  it('downloads every file when opening the cache fails', async () => {
    const cache = useCache({}, { openFails: true });
    const fetchMock = downloadMock();
    vi.stubGlobal('fetch', fetchMock);

    const files = await loadScanModel();

    expectBytes(files.find, encode('find'));
    expectBytes(files.read, encode('read'));
    expectBytes(files.settings, encode('settings'));
    expect(cache.open).toHaveBeenCalledWith('scan-model');
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(cache.match).not.toHaveBeenCalled();
    expect(cache.put).not.toHaveBeenCalled();
  });

  it('returns downloaded files when writing to the cache fails', async () => {
    const cache = useCache({}, { putFails: true });
    const fetchMock = downloadMock();
    vi.stubGlobal('fetch', fetchMock);

    const files = await loadScanModel();

    expectBytes(files.find, encode('find'));
    expectBytes(files.read, encode('read'));
    expectBytes(files.settings, encode('settings'));
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(cache.put).toHaveBeenCalledTimes(3);
  });

  it('rejects an HTTP error response', async () => {
    useCache({ read: 'cached read', settings: 'cached settings' });
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      streamResponse([encode('failure')], { status: 503 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(loadScanModel()).rejects.toThrow('The download failed (503). Try again.');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(modelName(fetchMock.mock.calls[0]![0])).toBe('find');
  });

  it('rejects a successful response with no body', async () => {
    useCache({ read: 'cached read', settings: 'cached settings' });
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(null, { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(loadScanModel()).rejects.toThrow('The download failed (200). Try again.');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reports cumulative progress, counting cached files, and caps it at one', async () => {
    useCache({ find: 'cached find', settings: 'cached settings' });
    const largeChunk = new Uint8Array(TOTAL_SIZE);
    const fetchMock = downloadMock({ read: [encode('abc'), largeChunk] });
    vi.stubGlobal('fetch', fetchMock);
    const onProgress = vi.fn();

    const files = await loadScanModel(onProgress);

    expectBytes(files.find, encode('cached find'));
    expectBytes(files.settings, encode('cached settings'));
    expect(files.read.byteLength).toBe(TOTAL_SIZE + 3);
    expect(new Uint8Array(files.read).slice(0, 3)).toEqual(encode('abc'));
    expect(onProgress.mock.calls.map(([fraction]) => fraction as number)).toEqual([
      MODEL_SIZES.find / TOTAL_SIZE,
      (MODEL_SIZES.find + MODEL_SIZES.settings) / TOTAL_SIZE,
      (MODEL_SIZES.find + MODEL_SIZES.settings + 3) / TOTAL_SIZE,
      1,
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('aborts sibling downloads when one file fails', async () => {
    vi.stubGlobal('caches', undefined);
    const signals: AbortSignal[] = [];
    const aborted: ModelName[] = [];
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const name = modelName(input);
      if (name === 'find') return Promise.resolve(streamResponse([encode('failure')], { status: 500 }));
      const signal = init?.signal;
      if (!signal) throw new Error('missing abort signal');
      signals.push(signal);
      const { promise, reject } = Promise.withResolvers<Response>();
      const rejectOnAbort = () => {
        aborted.push(name);
        reject(signal.reason);
      };
      if (signal.aborted) rejectOnAbort();
      else signal.addEventListener('abort', rejectOnAbort, { once: true });
      return promise;
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(loadScanModel()).rejects.toThrow('The download failed (500). Try again.');
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(signals).toHaveLength(2);
    expect(signals.every((signal) => signal.aborted)).toBe(true);
    expect(aborted).toEqual(expect.arrayContaining(['read', 'settings']));
  });
});
