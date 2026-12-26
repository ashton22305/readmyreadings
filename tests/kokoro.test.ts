import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FromWorker, ToWorker } from '../src/lib/tts/kokoro-protocol';
import { BadOutputError, KokoroEngine } from '../src/lib/tts/kokoro';
import { isPlausibleAudio } from '../src/lib/tts/kokoro-protocol';

/** Stands in for the model's worker: answers each request the way the real one does. */
class FakeWorker extends EventTarget {
  static last: FakeWorker;
  sent: ToWorker[] = [];
  terminated = false;
  constructor() {
    super();
    FakeWorker.last = this;
  }
  postMessage(msg: ToWorker) {
    this.sent.push(msg);
    if (msg.type === 'load') {
      this.reply({ type: 'progress', progress: { status: 'progress', file: 'model.onnx', loaded: 50, total: 100 } });
      this.reply({ type: 'ready', voices: [{ id: 'af_heart', name: 'Heart (American, female)', language: 'en-us' }] });
    }
  }
  reply(msg: FromWorker) {
    queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data: msg })));
  }
  terminate() {
    this.terminated = true;
  }
}

afterEach(() => vi.unstubAllGlobals());

describe('KokoroEngine', () => {
  it('loads with progress, then matches each answer to its request', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const progress: (number | undefined)[] = [];
    const engine = await KokoroEngine.load('wasm', (f) => progress.push(f));
    expect(progress).toEqual([0.5]);
    expect(engine.voices().map((v) => v.id)).toEqual(['af_heart']);
    expect(engine.sampleRate).toBe(24000);

    const worker = FakeWorker.last;
    const first = engine.synthesize('One.', { voiceId: 'af_heart', speed: 1 });
    const second = engine.synthesize('Two.', { voiceId: 'af_heart', speed: 1.5 });
    expect(worker.sent.slice(1)).toEqual([
      { type: 'speak', id: 1, text: 'One.', voiceId: 'af_heart', speed: 1 },
      { type: 'speak', id: 2, text: 'Two.', voiceId: 'af_heart', speed: 1.5 },
    ]);
    worker.reply({ type: 'speak-error', id: 2, message: 'boom' });
    worker.reply({ type: 'audio', id: 1, samples: new Float32Array([0.5]) });
    await expect(first).resolves.toEqual(new Float32Array([0.5]));
    await expect(second).rejects.toThrow('boom');
  });

  it('tells the worker to stop when cancelled', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const engine = await KokoroEngine.load('wasm');
    const controller = new AbortController();
    const speaking = engine.synthesize('Long text.', { voiceId: 'af_heart', speed: 1 }, controller.signal);
    controller.abort();
    await expect(speaking).rejects.toThrow();
    expect(FakeWorker.last.sent.at(-1)).toEqual({ type: 'cancel', id: 1 });
  });

  it('stops the worker and fails waiting requests when disposed', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const engine = await KokoroEngine.load('webgpu');
    expect(FakeWorker.last.sent[0]).toEqual({ type: 'load', device: 'webgpu' });
    const speaking = engine.synthesize('Text.', { voiceId: 'af_heart', speed: 1 });
    engine.dispose();
    await expect(speaking).rejects.toThrow(/stopped/);
    expect(FakeWorker.last.terminated).toBe(true);
  });

  it('fails waiting and later requests when the worker crashes', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const crashes: Error[] = [];
    const engine = await KokoroEngine.load('wasm', undefined, (error) => crashes.push(error));
    const speaking = engine.synthesize('Text.', { voiceId: 'af_heart', speed: 1 });
    FakeWorker.last.dispatchEvent(Object.assign(new Event('error'), { message: 'Out of memory' }));
    await expect(speaking).rejects.toThrow('stopped working: Out of memory');
    await expect(engine.synthesize('More.', { voiceId: 'af_heart', speed: 1 })).rejects.toThrow('stopped working');
    expect(crashes).toHaveLength(1);
    expect(FakeWorker.last.terminated).toBe(true);
  });

  it('reports a model that fails to load and stops the worker', async () => {
    class FailingWorker extends FakeWorker {
      override postMessage(msg: ToWorker) {
        if (msg.type === 'load') this.reply({ type: 'load-error', message: 'no network' });
      }
    }
    vi.stubGlobal('Worker', FailingWorker);
    await expect(KokoroEngine.load('wasm')).rejects.toThrow(/could not be loaded: no network/);
    expect(FakeWorker.last.terminated).toBe(true);
  });
});

describe('isPlausibleAudio', () => {
  it('accepts speech-like samples and rejects garbage', () => {
    expect(isPlausibleAudio(new Float32Array([0, 0.41, -0.3]))).toBe(true);
    // What a Radeon gave with the unmodified model: a peak of 4e21.
    expect(isPlausibleAudio(new Float32Array([0.1, 4.2e21]))).toBe(false);
    expect(isPlausibleAudio(new Float32Array([0.1, Number.NaN]))).toBe(false);
    expect(isPlausibleAudio(new Float32Array([]))).toBe(false);
  });
});

describe('KokoroEngine on a GPU that gives garbage', () => {
  it('fails with BadOutputError so the page can fall back to the CPU', async () => {
    class GarbageWorker extends FakeWorker {
      override postMessage(msg: ToWorker) {
        if (msg.type === 'load') this.reply({ type: 'load-error', message: 'noise', badOutput: true });
      }
    }
    vi.stubGlobal('Worker', GarbageWorker);
    await expect(KokoroEngine.load('webgpu')).rejects.toBeInstanceOf(BadOutputError);
    vi.unstubAllGlobals();
  });
});
