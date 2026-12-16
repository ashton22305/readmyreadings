/**
 * The local models the site runs in the browser. Both download (or load from the browser's cache)
 * as soon as the page opens.
 */
export interface ModelEntry {
  id: string;
  name: string;
  /** Download size in megabytes. The page shows the speech model's real size once it knows whether it can use the GPU. */
  sizeMB: number;
}

export const MODEL_CATALOG: ModelEntry[] = [
  { id: 'speech-model', name: 'Voice', sizeMB: 92 },
  { id: 'scan-model', name: 'Scanned pages', sizeMB: 6 },
];
