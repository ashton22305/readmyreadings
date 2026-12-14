import type { BlockKind, SourceBlock, SourceDocument } from '../reading/types';

const FOOTNOTE_LINE = /^\[\^?(\w+)\]:?\s+(.+)$/s; // "[1] text", "[^1]: text"
const FOOTNOTE_REF = /\[\^?(\w+)\](?!:)/g;
const PAGE_NUMBER = /^(page\s+)?\d+(\s+of\s+\d+)?$/i;
const BULLET = /^[-*+•]\s+/;
const LIST_ITEM = /^([-*+•]|\d{1,3}[.)])\s+/;

const joinLines = (text: string) => text.replace(/\s*\n\s*/g, ' ').trim();

/** Label a paragraph that is really a footnote or a page number, and take footnote markers out of the text. */
export function labelText(kind: BlockKind, text: string): Omit<SourceBlock, 'id'> {
  if (kind === 'paragraph') {
    const footnote = FOOTNOTE_LINE.exec(text);
    if (footnote) return { kind: 'footnote', text: footnote[2]!, footnoteId: footnote[1]! };
    if (PAGE_NUMBER.test(text)) return { kind: 'page-number', text };
  }
  const refs = [...text.matchAll(FOOTNOTE_REF)].map((m) => m[1]!);
  return {
    kind,
    text: text.replace(FOOTNOTE_REF, '').replace(/\s{2,}/g, ' ').trim(),
    ...(refs.length ? { footnoteRefs: refs } : {}),
  };
}

/** The items of a list, each with its wrapped lines; or undefined if the chunk isn't a list. */
function splitList(chunk: string): string[] | undefined {
  const lines = chunk.split('\n').map((l) => l.trim());
  if (!LIST_ITEM.test(lines[0]!)) return undefined;
  const items: string[] = [];
  for (const line of lines) {
    if (LIST_ITEM.test(line)) items.push(line.replace(BULLET, ''));
    else items[items.length - 1] += ` ${line}`;
  }
  return items;
}

/**
 * Plain text: blank lines separate blocks. Recognises "# " headings, lists,
 * bracketed footnotes ("[1] ..." or "[^1]: ...") with their in-text markers,
 * and lines that are only a page number. Everything else is read as written.
 */
export function extractPlainText(fileName: string, content: string): SourceDocument {
  const chunks = content
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((c) => c.trim())
    .filter(Boolean);

  let title: string | undefined;
  const blocks: SourceBlock[] = [];
  const push = (block: Omit<SourceBlock, 'id'>) => blocks.push({ id: `b${blocks.length + 1}`, ...block });

  for (const chunk of chunks) {
    const heading = /^#{1,6}\s+(.+)$/.exec(joinLines(chunk));
    const items = splitList(chunk);
    if (heading) {
      title ??= heading[1];
      push({ kind: 'heading', text: heading[1]! });
    } else if (items) {
      for (const text of items) push(labelText('list-item', text));
    } else {
      push(labelText('paragraph', joinLines(chunk)));
    }
  }

  return { fileName, title, blocks };
}
