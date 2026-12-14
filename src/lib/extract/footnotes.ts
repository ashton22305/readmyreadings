import type { SourceBlock } from '../reading/types';

/** "[1] text", "[a] text", "[^note]: text". Other words in brackets, like "[Applause]", aren't markers. */
const FOOTNOTE_START = /^\[(?:\^([^\]\s]+)|(\d{1,3}[a-z]?|[a-z]))\]:?\s+(?=\S)/;
const MARKER = /\s*\[(\^?)([^\]\s]+)\](?!:)/g;

/** The footnotes in a chunk of text that starts with one, or undefined if it doesn't. Each starts on its own line. */
export function splitFootnotes(chunk: string): { footnoteId: string; text: string }[] | undefined {
  const notes: { footnoteId: string; text: string }[] = [];
  for (const line of chunk.split('\n')) {
    const start = FOOTNOTE_START.exec(line.trim());
    if (start) notes.push({ footnoteId: (start[1] ?? start[2])!, text: line.trim().slice(start[0].length) });
    else if (!notes.length) return undefined;
    else notes[notes.length - 1]!.text += ` ${line.trim()}`;
  }
  return notes;
}

/**
 * Take footnote markers out of the text and record the ones that cite a footnote in this document.
 * Markers with no footnote are removed only if they can't be words: "[^x]" and "[12]" go, "[sic]" stays.
 */
export function linkFootnotes(blocks: SourceBlock[]): SourceBlock[] {
  const known = new Set(blocks.map((b) => b.footnoteId).filter((id) => id !== undefined));
  return blocks.map((block) => {
    if (block.kind === 'footnote') return block;
    const refs: string[] = [];
    const text = block.text
      .replace(MARKER, (match, caret: string, id: string) => {
        if (known.has(id)) refs.push(id);
        else if (!caret && !/^\d{1,3}$/.test(id)) return match;
        return '';
      })
      .trim();
    return { ...block, text, ...(refs.length ? { footnoteRefs: refs } : {}) };
  });
}
