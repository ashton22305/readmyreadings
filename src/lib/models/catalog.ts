/**
 * The local models the site can run in the browser.
 *
 * Nothing here is downloaded until the user presses its download button.
 * No real models are wired up yet: every entry is a placeholder slot,
 * marked `available: false`, so the page can show where they will go.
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
    name: 'Speech model',
    description: 'Turns the reading into a natural-sounding voice.',
    available: false,
  },
];
