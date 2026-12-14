/** Messages between the page and the worker that reads scanned pages. */
import type { ScannedLine } from './read-page';

/** The downloaded files: one model finds lines of text, and the other reads them. */
export interface ScanFiles {
  find: ArrayBuffer;
  read: ArrayBuffer;
  settings: ArrayBuffer;
}

export type ToScanWorker = { type: 'load'; files: ScanFiles } | { type: 'page'; id: number; image: ImageBitmap };

export type FromScanWorker =
  | { type: 'ready' }
  | { type: 'load-error'; message: string }
  | { type: 'page'; id: number; lines: ScannedLine[] }
  | { type: 'page-error'; id: number; message: string };
