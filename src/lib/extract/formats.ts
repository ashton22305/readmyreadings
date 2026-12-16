/**
 * Every input format the site knows about, and whether it can be read yet.
 * The file picker's `accept` list and the format table on the page both come from here.
 */
export type FormatStatus = 'ready' | 'planned';

export interface InputFormat {
  id: string;
  label: string;
  extensions: string[];
  mimeTypes: string[];
  status: FormatStatus;
  /** What reading this format needs, shown to the user. */
  note: string;
}

export const INPUT_FORMATS: InputFormat[] = [
  {
    id: 'text',
    label: 'Plain text',
    extensions: ['.txt'],
    mimeTypes: ['text/plain'],
    status: 'ready',
    note: 'Read directly. No model needed.',
  },
  {
    id: 'markdown',
    label: 'Markdown',
    extensions: ['.md', '.markdown'],
    mimeTypes: ['text/markdown'],
    status: 'ready',
    note: 'Read directly. No model needed.',
  },
  {
    id: 'pdf',
    label: 'PDF',
    extensions: ['.pdf'],
    mimeTypes: ['application/pdf'],
    status: 'ready',
    note: 'Read directly, if it has text. No model needed.',
  },
  {
    id: 'docx',
    label: 'Word document',
    extensions: ['.docx'],
    mimeTypes: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    status: 'ready',
    note: 'Read directly. No model needed.',
  },
  {
    id: 'slides',
    label: 'Slideshow',
    extensions: ['.pptx', '.odp'],
    mimeTypes: [
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'application/vnd.oasis.opendocument.presentation',
    ],
    status: 'ready',
    note: 'Read directly. No model needed.',
  },
  {
    id: 'epub',
    label: 'EPUB',
    extensions: ['.epub'],
    mimeTypes: ['application/epub+zip'],
    status: 'ready',
    note: 'Read directly. No model needed.',
  },
  {
    id: 'image',
    label: 'Image',
    extensions: ['.png', '.jpg', '.jpeg', '.webp'],
    mimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
    status: 'planned',
    note: 'Needs the text-recognition model.',
  },
];

/** The file picker's `accept` list: only the formats that can be read now, so the picker doesn't offer the rest. */
export function acceptAttribute(formats: InputFormat[] = INPUT_FORMATS.filter((f) => f.status === 'ready')): string {
  return formats.flatMap((f) => [...f.extensions, ...f.mimeTypes]).join(',');
}

export function detectFormat(fileName: string, mimeType = ''): InputFormat | undefined {
  const lower = fileName.toLowerCase();
  return (
    INPUT_FORMATS.find((f) => f.extensions.some((ext) => lower.endsWith(ext))) ??
    INPUT_FORMATS.find((f) => mimeType !== '' && f.mimeTypes.includes(mimeType))
  );
}
