/**
 * The local models the site can run in the browser.
 *
 * Nothing here is downloaded until the user presses its download button.
 * Entries marked `available: false` are slots for models not wired up yet.
 */
export type ModelTask = 'document' | 'ocr' | 'speech';

export interface ModelEntry {
  id: string;
  task: ModelTask;
  name: string;
  description: string;
  /** Download size in megabytes, once a model is chosen. */
  sizeMB?: number;
  available: boolean;
  /** Whether the user can choose to run it on the CPU or the GPU. */
  chooseDevice?: boolean;
}

export const MODEL_TASK_LABELS: Record<ModelTask, string> = {
  document: 'Reading order',
  ocr: 'Text recognition',
  speech: 'Speech',
};

export const MODEL_CATALOG: ModelEntry[] = [
  {
    id: 'document-model',
    task: 'document',
    name: 'Document model',
    description: 'Finds footnotes, page headers and the order a person would read a page in. Needed for PDFs and slides.',
    available: false,
  },
  {
    id: 'ocr-model',
    task: 'ocr',
    name: 'Text recognition model',
    description: 'Reads text out of images and scanned pages.',
    available: false,
  },
  {
    id: 'speech-model',
    task: 'speech',
    name: 'Kokoro voice',
    description: 'Turns the reading into a natural-sounding English voice.',
    // The 8-bit model for WebAssembly; the page shows the WebGPU size when it can use the GPU.
    sizeMB: 92,
    available: true,
    chooseDevice: true,
  },
];
