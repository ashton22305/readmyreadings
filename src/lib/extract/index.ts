import type { SourceDocument } from '../reading/types';
import { detectFormat } from './formats';
import { extractPlainText } from './text';

export class UnsupportedFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsupportedFormatError';
  }
}

/** Anything with a name, a type and readable text; a browser `File` qualifies. */
export interface InputFile {
  name: string;
  type: string;
  text(): Promise<string>;
}

export async function extractDocument(file: InputFile): Promise<SourceDocument> {
  const format = detectFormat(file.name, file.type);
  if (!format) {
    throw new UnsupportedFormatError(`"${file.name}" is not a format ReadMyReadings recognises.`);
  }
  if (format.status !== 'ready') {
    throw new UnsupportedFormatError(`${format.label} files can't be read yet. ${format.note}`);
  }
  switch (format.id) {
    case 'text':
    case 'markdown':
      return extractPlainText(file.name, await file.text());
    default:
      throw new UnsupportedFormatError(`${format.label} files can't be read yet.`);
  }
}
