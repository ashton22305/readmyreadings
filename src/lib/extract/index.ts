import type { SourceDocument } from '../reading/types';
import { detectFormat, INPUT_FORMATS } from './formats';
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

/** "Try a .txt or .md file." */
function suggestion(): string {
  const ready = INPUT_FORMATS.filter((f) => f.status === 'ready').map((f) => f.extensions[0]);
  return `Try a ${ready.join(' or ')} file.`;
}

export async function extractDocument(file: InputFile): Promise<SourceDocument> {
  const format = detectFormat(file.name, file.type);
  if (!format) {
    throw new UnsupportedFormatError(`Can't read "${file.name}". ${suggestion()}`);
  }
  if (format.status !== 'ready') {
    throw new UnsupportedFormatError(`${format.label} files aren't supported yet. ${suggestion()}`);
  }
  switch (format.id) {
    case 'text':
      return extractPlainText(file.name, await file.text());
    case 'markdown': {
      // The parser is only downloaded when a Markdown file is opened.
      const { extractMarkdown } = await import('./markdown');
      return extractMarkdown(file.name, await file.text());
    }
    default:
      throw new UnsupportedFormatError(`${format.label} files aren't supported yet. ${suggestion()}`);
  }
}
