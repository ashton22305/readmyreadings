import type { SourceBlock, SourceDocument } from '../reading/types';

const FOOTNOTE_LINE = /^\[\^?(\w+)\]:?\s+(.+)$/s; // "[1] text", "[^1]: text"
const FOOTNOTE_REF = /\[\^?(\w+)\](?!:)/g;
const PAGE_NUMBER = /^(page\s+)?\d+(\s+of\s+\d+)?$/i;

/**
 * Plain text and Markdown: blank lines separate blocks. Recognises Markdown
 * headings, bracketed footnotes ("[1] ..." or "[^1]: ...") with their in-text
 * markers, and lines that are only a page number.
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

    const footnote = FOOTNOTE_LINE.exec(oneLine);
    if (footnote) {
      return { id, kind: 'footnote', text: footnote[2], footnoteId: footnote[1] };
    }

    if (PAGE_NUMBER.test(oneLine)) {
      return { id, kind: 'page-number', text: oneLine };
    }

    const refs = [...oneLine.matchAll(FOOTNOTE_REF)].map((m) => m[1]);
    const text = oneLine.replace(FOOTNOTE_REF, '').replace(/\s{2,}/g, ' ').trim();
    const kind = /^([-*+]|\d+[.)])\s+/.test(oneLine) ? 'list-item' : 'paragraph';
    return { id, kind, text, ...(refs.length ? { footnoteRefs: refs } : {}) };
  });

  return { fileName, title, blocks };
}
