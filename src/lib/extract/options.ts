import type { ScanFiles } from '../scan/scan-protocol';

export interface ExtractOptions {
  /** The model that reads scanned pages, if it's downloaded. */
  scanFiles?: ScanFiles;
  /** Called before each scanned page is read. */
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
}

/** The file is a scan, and the model that reads scans isn't downloaded. */
export class ScanNeededError extends Error {
  message = 'This PDF is a scan. Download “Scanned pages” under Models to read it.';
}
