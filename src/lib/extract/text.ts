import type { Reading } from '../reading/types';

/** Plain text: blank lines separate paragraphs, and lines wrapped within one are joined. The words are left as written. */
export function extractPlainText(fileName: string, content: string): Reading {
  const paragraphs = content
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((p) => p.trim().replace(/\s*\n\s*/g, ' '))
    .filter(Boolean);
  return { fileName, segments: paragraphs.map((text, i) => ({ id: `s${i + 1}`, text })) };
}
