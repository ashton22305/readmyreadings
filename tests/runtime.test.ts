import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MODEL_CATALOG } from '../src/lib/models/catalog';

async function loadRuntime() {
  // Fresh module instances are required to reset detectDevice's promise cache.
  return import('../src/lib/models/runtime');
}

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('detectDevice', () => {
  it('uses WebAssembly when WebGPU is absent', async () => {
    vi.stubGlobal('navigator', {});
    const { detectDevice } = await loadRuntime();

    await expect(detectDevice()).resolves.toBe('wasm');
  });

  it('uses WebGPU for a truthy adapter and caches the promise', async () => {
    const requestAdapter = vi.fn().mockResolvedValue({});
    vi.stubGlobal('navigator', { gpu: { requestAdapter } });
    const { detectDevice } = await loadRuntime();

    const first = detectDevice();
    expect(detectDevice()).toBe(first);
    await expect(first).resolves.toBe('webgpu');
    expect(requestAdapter).toHaveBeenCalledTimes(1);
  });

  it('uses WebAssembly for a falsy adapter', async () => {
    const requestAdapter = vi.fn().mockResolvedValue(null);
    vi.stubGlobal('navigator', { gpu: { requestAdapter } });
    const { detectDevice } = await loadRuntime();

    await expect(detectDevice()).resolves.toBe('wasm');
  });

  it('uses WebAssembly when adapter request rejects', async () => {
    const requestAdapter = vi.fn().mockRejectedValue(new Error('unavailable'));
    vi.stubGlobal('navigator', { gpu: { requestAdapter } });
    const { detectDevice } = await loadRuntime();

    await expect(detectDevice()).resolves.toBe('wasm');
  });

  it('uses WebAssembly when adapter request throws', async () => {
    const requestAdapter = vi.fn().mockImplementation(() => {
      throw new Error('unavailable');
    });
    vi.stubGlobal('navigator', { gpu: { requestAdapter } });
    const { detectDevice } = await loadRuntime();

    await expect(detectDevice()).resolves.toBe('wasm');
  });
});

describe('DownloadTracker', () => {
  it('has no fraction while empty', async () => {
    const { DownloadTracker } = await loadRuntime();
    const tracker = new DownloadTracker();
    expect(tracker.fraction()).toBeUndefined();
  });

  it('ignores progress without a file', async () => {
    const { DownloadTracker } = await loadRuntime();
    const tracker = new DownloadTracker();

    expect(tracker.update({ status: 'progress', loaded: 10, total: 20 })).toBeUndefined();
  });

  it('ignores files with a zero total', async () => {
    const { DownloadTracker } = await loadRuntime();
    const tracker = new DownloadTracker();

    expect(tracker.update({ status: 'progress', file: 'zero', loaded: 10, total: 0 })).toBeUndefined();
  });

  it('treats a missing loaded amount as zero', async () => {
    const { DownloadTracker } = await loadRuntime();
    const tracker = new DownloadTracker();

    expect(tracker.update({ status: 'progress', file: 'model', total: 4 })).toBe(0);
  });

  it('aggregates file progress and preserves it for unrelated updates', async () => {
    const { DownloadTracker } = await loadRuntime();
    const tracker = new DownloadTracker();

    expect(tracker.update({ status: 'progress', file: 'a', loaded: 1, total: 2 })).toBe(0.5);
    expect(tracker.update({ status: 'progress', file: 'b', loaded: 3, total: 4 })).toBeCloseTo(2 / 3);
    expect(tracker.update({ status: 'complete', file: 'ignored', loaded: 100, total: 100 })).toBeCloseTo(2 / 3);
    expect(tracker.update({ status: 'progress' })).toBeCloseTo(2 / 3);
  });

  it('marks a known file as fully loaded when done', async () => {
    const { DownloadTracker } = await loadRuntime();
    const tracker = new DownloadTracker();

    tracker.update({ status: 'progress', file: 'model', loaded: 1, total: 2 });
    expect(tracker.update({ status: 'done', file: 'model' })).toBe(1);
  });

  it('ignores done for an unknown file', async () => {
    const { DownloadTracker } = await loadRuntime();
    const tracker = new DownloadTracker();

    expect(tracker.update({ status: 'done', file: 'unknown' })).toBeUndefined();
  });
});

describe('wasmThreads', () => {
  it('uses one thread without cross-origin isolation', async () => {
    vi.stubGlobal('crossOriginIsolated', false);
    vi.stubGlobal('navigator', { hardwareConcurrency: 32 });
    const { wasmThreads } = await loadRuntime();

    expect(wasmThreads()).toBe(1);
  });

  it('uses one thread when navigator is missing', async () => {
    vi.stubGlobal('crossOriginIsolated', true);
    vi.stubGlobal('navigator', undefined);
    const { wasmThreads } = await loadRuntime();

    expect(wasmThreads()).toBe(1);
  });

  it('uses one thread when core count is missing', async () => {
    vi.stubGlobal('crossOriginIsolated', true);
    vi.stubGlobal('navigator', {});
    const { wasmThreads } = await loadRuntime();

    expect(wasmThreads()).toBe(1);
  });

  it('rounds the core count up', async () => {
    vi.stubGlobal('crossOriginIsolated', true);
    vi.stubGlobal('navigator', { hardwareConcurrency: 5 });
    const { wasmThreads } = await loadRuntime();

    expect(wasmThreads()).toBe(3);
  });

  it('enforces the minimum of one thread', async () => {
    vi.stubGlobal('crossOriginIsolated', true);
    vi.stubGlobal('navigator', { hardwareConcurrency: 0 });
    const { wasmThreads } = await loadRuntime();

    expect(wasmThreads()).toBe(1);
  });

  it('enforces the maximum of eight threads', async () => {
    vi.stubGlobal('crossOriginIsolated', true);
    vi.stubGlobal('navigator', { hardwareConcurrency: 32 });
    const { wasmThreads } = await loadRuntime();

    expect(wasmThreads()).toBe(8);
  });
});

describe('MODEL_CATALOG', () => {
  it('contains the local model entries', () => {
    expect(MODEL_CATALOG).toEqual([
      { id: 'speech-model', name: 'Voice', sizeMB: 92 },
      { id: 'scan-model', name: 'Scanned pages', sizeMB: 6 },
    ]);
  });
});
