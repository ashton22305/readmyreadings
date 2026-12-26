import type { Reading } from '../reading/types';
import type { ExtractOptions } from './options';
import { detectFormat, INPUT_FORMATS } from './formats';
import { decodeText, extractPlainText } from './text';

export class UnsupportedFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsupportedFormatError';
  }
}

/** Anything with a name, a type and readable contents; a browser `File` qualifies. */
export interface InputFile {
  name: string;
  type: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** "Try a .txt, .md, or .docx file.", with every format that can be read. */
function suggestion(): string {
  const ready = INPUT_FORMATS.filter((f) => f.status === 'ready').flatMap((f) => f.extensions.slice(0, 1));
  return `Try a ${new Intl.ListFormat('en', { type: 'disjunction' }).format(ready)} file.`;
}

export async function extractDocument(file: InputFile, options?: ExtractOptions): Promise<Reading> {
  const format = detectFormat(file.name, file.type);
  if (!format) {
    throw new UnsupportedFormatError(`Can't read "${file.name}". ${suggestion()}`);
  }
  if (format.status !== 'ready') {
    throw new UnsupportedFormatError(`${format.label} files aren't supported yet. ${suggestion()}`);
  }
  switch (format.id) {
    case 'text':
    case 'markdown':
      return extractPlainText(file.name, decodeText(new Uint8Array(await file.arrayBuffer())));
    case 'pdf': {
      const { extractPdf } = await import('./pdf');
      return extractPdf(file.name, await file.arrayBuffer(), options);
    }
    case 'docx': {
      const { extractDocx } = await import('./docx');
      return extractDocx(file.name, new Uint8Array(await file.arrayBuffer()));
    }
    case 'epub': {
      const { extractEpub } = await import('./epub');
      return extractEpub(file.name, new Uint8Array(await file.arrayBuffer()));
    }
    case 'slides': {
      const { extractSlides } = await import('./slides');
      return extractSlides(file.name, new Uint8Array(await file.arrayBuffer()));
    }
    default:
      throw new UnsupportedFormatError(`${format.label} files aren't supported yet. ${suggestion()}`);
  }
}
