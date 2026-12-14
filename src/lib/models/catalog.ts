/**
 * The local models the site can run in the browser.
 *
 * Nothing here is downloaded until the user presses its download button.
 */
export interface ModelEntry {
  id: string;
  name: string;
  /** Download size in megabytes. */
  sizeMB: number;
  /** Whether the user can choose to run it on the CPU or the GPU. */
  chooseDevice?: boolean;
}

export const MODEL_CATALOG: ModelEntry[] = [
  {
    id: 'speech-model',
    name: 'Kokoro voice',
    // The 8-bit model for WebAssembly; the page shows the WebGPU size when it can use the GPU.
    sizeMB: 92,
    chooseDevice: true,
  },
  {
    id: 'scan-model',
    name: 'Scanned pages',
    sizeMB: 6,
  },
];
