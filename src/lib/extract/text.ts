import { toReading, type Reading } from '../reading/types';

/**
 * The text in a file, which doesn't say how its letters are stored. Notepad has saved files as UTF-16 (which starts
 * with a mark) and as Windows-1252, where anything but plain English letters isn't valid UTF-8.
 */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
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
    .split(/\n\s*\n/)
    .map((p) => p.trim().replace(/\s*\n\s*/g, ' '));
  return toReading(fileName, paragraphs);
}
