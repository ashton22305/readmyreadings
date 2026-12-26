import type { ScanFiles } from '../scan/scan-protocol';

export interface ExtractOptions {
  /** The model that reads scanned pages, if it's downloaded. */
  scanFiles?: ScanFiles | undefined;
  /** Called before each page is read: first every page's text, then each scanned page with the scan model. */
  onProgress?: (done: number, total: number, stage: 'page' | 'scan') => void;
  signal?: AbortSignal;
}

/** The file is a scan, and the model that reads scans isn't ready yet. */
export class ScanNeededError extends Error {
  override message = 'This PDF is a scan. It will be read as soon as “Scanned pages” under Models has downloaded.';
}
