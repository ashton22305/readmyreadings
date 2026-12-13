/**
 * Where a model runs. WebGPU can be much faster; WebAssembly works everywhere.
 * WebAssembly uses several CPU threads when the page is cross-origin isolated,
 * which public/coi-serviceworker.js arranges on GitHub Pages.
 */
export type Device = 'webgpu' | 'wasm';

let detected: Promise<Device> | undefined;

export function detectDevice(): Promise<Device> {
  detected ??= (async () => {
    try {
      const gpu = (globalThis.navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
      if (gpu && (await gpu.requestAdapter())) return 'webgpu';
    } catch {
      // Fall through to WebAssembly.
    }
    return 'wasm';
  })();
  return detected;
}

/** Progress as Transformers.js reports it while downloading files. */
export interface FileProgress {
  status: string;
  file?: string;
  loaded?: number;
  total?: number;
}

/** Adds up per-file download progress into one fraction. */
export class DownloadTracker {
  private files = new Map<string, { loaded: number; total: number }>();

  update(p: FileProgress): number | undefined {
    if (!p.file) return this.fraction();
    if (p.status === 'progress' && p.total) this.files.set(p.file, { loaded: p.loaded ?? 0, total: p.total });
    if (p.status === 'done') {
      const f = this.files.get(p.file);
      if (f) f.loaded = f.total;
    }
    return this.fraction();
  }

  fraction(): number | undefined {
    let loaded = 0;
    let total = 0;
    for (const f of this.files.values()) {
      loaded += f.loaded;
      total += f.total;
    }
    return total ? loaded / total : undefined;
  }
}

/** Whether every URL is already in the browser's cache from an earlier download. */
export async function allCached(cacheName: string, urls: string[]): Promise<boolean> {
  if (typeof caches === 'undefined') return false;
  try {
    const cache = await caches.open(cacheName);
    for (const url of urls) {
      if (!(await cache.match(url))) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * How many threads WebAssembly models should use: one per two logical cores
 * (roughly one per physical core), at most 8. One without cross-origin
 * isolation, because threads need SharedArrayBuffer.
 */
export function wasmThreads(): number {
  if (!globalThis.crossOriginIsolated) return 1;
  const cores = globalThis.navigator?.hardwareConcurrency ?? 1;
  return Math.max(1, Math.min(8, Math.ceil(cores / 2)));
}
