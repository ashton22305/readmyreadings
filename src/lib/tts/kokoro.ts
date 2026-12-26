import { DownloadTracker, type Device } from '../models/runtime';
import type { SpeechEngine, SpeechOptions, Voice } from './engine';
import { KOKORO_SAMPLE_RATE, type FromWorker, type ToWorker } from './kokoro-protocol';

/** The model loaded but its output was garbage, as happens on some GPUs. */
export class BadOutputError extends Error {
  override name = 'BadOutputError';
}

/**
 * Kokoro, an 82M-parameter English voice model, running in a Web Worker.
 * Use `KokoroEngine.load` to download (or read from the browser's cache) and
 * start the model.
 */
export class KokoroEngine implements SpeechEngine {
  id = 'kokoro';
  name = 'Kokoro';
  sampleRate = KOKORO_SAMPLE_RATE;

  private stopped: Error | undefined;
  private nextId = 1;
  private pending = new Map<number, { resolve: (s: Float32Array) => void; reject: (e: Error) => void }>();

  private constructor(
    private worker: Worker,
    private voiceList: Voice[],
    onStop?: (error: Error) => void,
  ) {
    // Such as running out of memory. Nothing more will be answered, so don't leave requests waiting.
    worker.addEventListener('error', (event) => {
      // It's handled here, so it isn't an error of the page too.
      event.preventDefault();
      const reason = event.message ? `: ${event.message}` : '';
      const error = new Error(`The speech model stopped working${reason}. Load it again under Models.`);
      this.stop(error);
      onStop?.(error);
    });
    worker.addEventListener('message', (event: MessageEvent<FromWorker>) => {
      const msg = event.data;
      if (msg.type !== 'audio' && msg.type !== 'speak-error') return;
      const request = this.pending.get(msg.id);
      if (!request) return;
      this.pending.delete(msg.id);
      if (msg.type === 'audio') request.resolve(msg.samples);
      else request.reject(new Error(msg.message));
    });
  }

  /**
   * Start the worker and load the model, reporting the download as a fraction from 0 to 1.
   * `onStop` is called if the model crashes later on; the engine can't be used after that.
   */
  static load(
    device: Device,
    onProgress?: (fraction: number | undefined) => void,
    onStop?: (error: Error) => void,
  ): Promise<KokoroEngine> {
    const worker = new Worker(new URL('./kokoro.worker.ts', import.meta.url), { type: 'module' });
    const tracker = new DownloadTracker();
    return new Promise((resolve, reject) => {
      const fail = (message: string, badOutput = false) => {
        worker.terminate();
        reject(badOutput ? new BadOutputError(message) : new Error(message));
      };
      const onMessage = (event: MessageEvent<FromWorker>) => {
        const msg = event.data;
        if (msg.type === 'progress') onProgress?.(tracker.update(msg.progress));
        else if (msg.type === 'ready') {
          worker.removeEventListener('message', onMessage);
          worker.removeEventListener('error', onError);
          resolve(new KokoroEngine(worker, msg.voices, onStop));
        } else if (msg.type === 'load-error') {
          if (msg.badOutput) fail(msg.message, true);
          else fail(`The speech model could not be loaded: ${msg.message}`);
        }
      };
      const onError = (e: ErrorEvent) => {
        fail(e.message || 'The speech model could not be started.');
      };
      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onError);
      worker.postMessage({ type: 'load', device } satisfies ToWorker);
    });
  }

  /** Stop the worker and free the model's memory. Requests still waiting fail. */
  dispose(): void {
    this.stop(new Error('The speech model was stopped.'));
  }

  private stop(error: Error): void {
    this.stopped = error;
    this.worker.terminate();
    for (const request of this.pending.values()) request.reject(error);
    this.pending.clear();
  }

  voices(): Voice[] {
    return this.voiceList;
  }

  synthesize(text: string, options: SpeechOptions, signal?: AbortSignal): Promise<Float32Array> {
    signal?.throwIfAborted();
    if (this.stopped) return Promise.reject(this.stopped);
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        this.pending.delete(id);
        this.worker.postMessage({ type: 'cancel', id } satisfies ToWorker);
        reject(signal?.reason instanceof Error ? signal.reason : new DOMException('Cancelled', 'AbortError'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.pending.set(id, {
        resolve: (s) => {
          signal?.removeEventListener('abort', onAbort);
          resolve(s);
        },
        reject: (e) => {
          signal?.removeEventListener('abort', onAbort);
          reject(e);
        },
      });
      this.worker.postMessage({
        type: 'speak',
        id,
        text,
        voiceId: options.voiceId,
        speed: options.speed,
      } satisfies ToWorker);
    });
  }
}
