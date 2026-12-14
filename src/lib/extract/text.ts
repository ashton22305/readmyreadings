import type { SourceBlock, SourceDocument } from '../reading/types';

/**
 * Plain text and Markdown: blank lines separate blocks, and "# " marks a
 * heading. The words themselves are left as written.
 */
export function extractPlainText(fileName: string, content: string): SourceDocument {
  const chunks = content
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((c) => c.trim())
    .filter(Boolean);

  let title: string | undefined;
  const blocks: SourceBlock[] = chunks.map((chunk, i) => {
    const id = `b${i + 1}`;
    const oneLine = chunk.replace(/\s*\n\s*/g, ' ');

    const heading = /^#{1,6}\s+(.+)$/.exec(oneLine);
    if (heading) {
      title ??= heading[1];
      return { id, kind: 'heading', text: heading[1] };
    }
    return { id, kind: /^([-*+]|\d+[.)])\s+/.test(oneLine) ? 'list-item' : 'paragraph', text: oneLine };
  });

  return { fileName, title, blocks };
}
