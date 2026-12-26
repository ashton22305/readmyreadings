import type { ScannedLine } from './read-page';
import type { FromScanWorker, ScanFiles, ToScanWorker } from './scan-protocol';

/** How long an unused reader is kept before its memory is freed. */
const IDLE_MS = 30_000;

let shared: Promise<Scanner> | undefined;
let users = 0;
let idle: ReturnType<typeof setTimeout> | undefined;

/** Free a reader's memory. One that never started has nothing to free. */
function stop(scanner: Promise<Scanner>): void {
  scanner
    .then((s) => {
      s.dispose();
    })
    .catch(() => undefined);
}

/**
 * Use the reader for scanned pages, starting it if it isn't running. It's kept for a while afterwards:
 * Chromium crashes if several are started one after another, because it's slow to take back their memory.
 */
export async function withScanner<T>(files: ScanFiles, use: (scanner: Scanner) => Promise<T>): Promise<T> {
  clearTimeout(idle);
  users++;
  const current = (shared ??= Scanner.start(files));
  try {
    return await use(await current);
  } catch (err) {
    // It may be broken, so the next file gets a new one.
    if (err instanceof ScannerError && shared === current) {
      shared = undefined;
      stop(current);
    }
    throw err;
  } finally {
    if (--users === 0) {
      idle = setTimeout(() => {
        if (shared) stop(shared);
        shared = undefined;
      }, IDLE_MS);
    }
  }
}

export class ScannerError extends Error {}

/** Reads the text in pictures of pages, one at a time, in a Web Worker. */
export class Scanner {
  private nextId = 1;
  private constructor(private worker: Worker) {}

  static async start(files: ScanFiles): Promise<Scanner> {
    const scanner = new Scanner(new Worker(new URL('./scan.worker.ts', import.meta.url), { type: 'module' }));
    try {
      await scanner.ask({ type: 'load', files }, (msg) => msg.type === 'ready');
      return scanner;
    } catch (err) {
      scanner.dispose();
      throw err;
    }
  }

  async read(image: ImageBitmap): Promise<ScannedLine[]> {
    const id = this.nextId++;
    const answer = await this.ask({ type: 'page', id, image }, (msg) => msg.type === 'page' && msg.id === id, [image]);
    return answer.type === 'page' ? answer.lines : [];
  }

  dispose(): void {
    this.worker.terminate();
  }

  private ask(
    message: ToScanWorker,
    isAnswer: (msg: FromScanWorker) => boolean,
    transfer: Transferable[] = [],
  ): Promise<FromScanWorker> {
    return new Promise((resolve, reject) => {
      const done = new AbortController();
      const fail = (reason: string) => {
        done.abort();
        reject(new ScannerError(`The scanned pages could not be read: ${reason}`));
      };
      this.worker.addEventListener(
        'message',
        ({ data: msg }: MessageEvent<FromScanWorker>) => {
          // Another file's page may be waiting too; its failure isn't this one's.
          if (msg.type === 'page-error' && message.type === 'page' && msg.id !== message.id) return;
          if (msg.type === 'load-error' || msg.type === 'page-error') {
            fail(msg.message);
            return;
          }
          if (!isAnswer(msg)) return;
          done.abort();
          resolve(msg);
        },
        { signal: done.signal },
      );
      this.worker.addEventListener(
        'error',
        (e) => {
          fail(e.message || 'the reader could not be started.');
        },
        { signal: done.signal },
      );
      this.worker.postMessage(message, transfer);
    });
  }
}
