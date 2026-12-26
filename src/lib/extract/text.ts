import { toReading, type Reading } from '../reading/types';

/** Which kind of UTF-16 a file is, going by the mark it starts with. */
export function utf16Kind(bytes: Uint8Array): string | undefined {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
  return undefined;
}

/**
 * The text in a file, which doesn't say how its letters are stored. Notepad has saved files as UTF-16 (which starts
 * with a mark) and as Windows-1252, where anything but plain English letters isn't valid UTF-8.
 */
export function decodeText(bytes: Uint8Array): string {
  const utf16 = utf16Kind(bytes);
  if (utf16) return new TextDecoder(utf16).decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** Plain text: blank lines separate paragraphs, and lines wrapped within one are joined. The words are left as written. */
export function extractPlainText(fileName: string, content: string): Reading {
  const paragraphs = content
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .split(/\n{2,}/)
    .map((p) => p.trim().replaceAll('\n', ' '));
  return toReading(fileName, paragraphs);
}
