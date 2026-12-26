import type { ScanFiles } from './scan-protocol';

/**
 * PaddleOCR's smallest models (PP-OCRv6 tiny, Apache-2.0), pinned to the versions this code was written for:
 * read-page.ts repeats how each one expects its picture, from the models' own settings.
 */
const HUB = 'https://huggingface.co/PaddlePaddle';
const URLS: Record<keyof ScanFiles, string> = {
  find: `${HUB}/PP-OCRv6_tiny_det_onnx/resolve/2ba1506c0380b8f0b03dd142459aac66d4421f6c/inference.onnx`,
  read: `${HUB}/PP-OCRv6_tiny_rec_onnx/resolve/2612ab37152ae0a677521bae4e1e3d4fb4cf7c30/inference.onnx`,
  settings: `${HUB}/PP-OCRv6_tiny_rec_onnx/resolve/2612ab37152ae0a677521bae4e1e3d4fb4cf7c30/inference.yml`,
};
/** Sizes in bytes, for showing progress. */
const SIZES: Record<keyof ScanFiles, number> = { find: 1_780_590, read: 4_462_639, settings: 55_571 };
const CACHE = 'scan-model';

/** Download the files, or take them from the browser's cache, reporting progress from 0 to 1. */
export async function loadScanModel(onProgress?: (fraction: number) => void): Promise<ScanFiles> {
  // Where the browser doesn't allow a cache, such as on a page without HTTPS, the files are downloaded each visit.
  const cache = typeof caches === 'undefined' ? undefined : await caches.open(CACHE).catch(() => undefined);
  const total = Object.values(SIZES).reduce((a, b) => a + b, 0);
  let loaded = 0;
  // When one file fails, stop the others, so they don't go on reporting progress after the failure.
  const stop = new AbortController();
  const load = async (name: keyof ScanFiles): Promise<ArrayBuffer> => {
    const url = URLS[name];
    const cached = await cache?.match(url);
    if (cached) {
      loaded += SIZES[name];
      onProgress?.(Math.min(1, loaded / total));
      return cached.arrayBuffer();
    }
    const response = await fetch(url, { signal: stop.signal });
    if (!response.ok || !response.body) throw new Error(`The download failed (${response.status}). Try again.`);
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      stop.signal.throwIfAborted();
      chunks.push(value);
      loaded += value.length;
      onProgress?.(Math.min(1, loaded / total));
    }
    const file = new Blob(chunks);
    await cache?.put(url, new Response(file)).catch(() => undefined);
    return file.arrayBuffer();
  };
  const all = Promise.all([load('find'), load('read'), load('settings')]);
  all.catch(() => {
    stop.abort();
  });
  const [find, read, settings] = await all;
  return { find, read, settings };
}
