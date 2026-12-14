import type {
  ReadingOptions,
  ReadingScript,
  ReadingSegment,
  SegmentKind,
  SkippedBlock,
  SourceBlock,
  SourceDocument,
} from './types';

const PAGE_FURNITURE = new Set(['page-header', 'page-footer', 'page-number']);
const BODY_KINDS = new Set(['paragraph', 'list-item', 'quote', 'unknown']);

/** Text that ends mid-sentence, so a following block may continue it. */
function endsMidSentence(text: string): boolean {
  return !/[.!?:;"'”’)\]]\s*$/.test(text.trim());
}

function startsLowercase(text: string): boolean {
  return /^[a-z]/.test(text.trim());
}

/** Join two pieces of one paragraph, repairing a word hyphenated across the break. */
export function joinContinuation(a: string, b: string): string {
  const left = a.trimEnd();
  const right = b.trimStart();
  if (/[A-Za-z]-$/.test(left) && /^[a-z]/.test(right)) {
    return left.slice(0, -1) + right;
  }
  return `${left} ${right}`;
}

/**
 * Decide what a human reader would say aloud, and in what order.
 *
 * - Page headers, footers and page numbers are never read.
 * - A paragraph broken across a page (or around a footnote) is read as one.
 * - Footnotes are skipped, read right after the paragraph citing them, or
 *   held until the end of the section, per `options.footnotes`.
 */
export function planReading(doc: SourceDocument, options: ReadingOptions): ReadingScript {
  const segments: ReadingSegment[] = [];
  const skipped: SkippedBlock[] = [];
  const footnotes = new Map<string, SourceBlock>();
  const footnotesUsed = new Set<string>();
  let sectionFootnotes: SourceBlock[] = [];
  let lastBody: ReadingSegment | undefined;
  let pendingInline: SourceBlock[] = [];

  for (const block of doc.blocks) {
    if (block.kind === 'footnote' && block.footnoteId) footnotes.set(block.footnoteId, block);
  }

  const skip = (block: SourceBlock, reason: string) =>
    skipped.push({ blockId: block.id, kind: block.kind, text: block.text, reason });

  const push = (kind: SegmentKind, text: string, ids: string[]) => {
    const segment: ReadingSegment = { id: `s${segments.length + 1}`, kind, text, sourceBlockIds: ids };
    segments.push(segment);
    return segment;
  };

  const pushFootnote = (fn: SourceBlock) => {
    if (footnotesUsed.has(fn.id)) return;
    footnotesUsed.add(fn.id);
    const label = fn.footnoteId ? `Footnote ${fn.footnoteId}: ` : 'Footnote: ';
    push('footnote', label + fn.text.trim(), [fn.id]);
  };

  /** Inline footnotes wait until the paragraph citing them is complete. */
  const flushInline = () => {
    for (const fn of pendingInline) pushFootnote(fn);
    pendingInline = [];
  };

  const flushSection = () => {
    flushInline();
    for (const fn of sectionFootnotes) pushFootnote(fn);
    sectionFootnotes = [];
  };

  const collectRefs = (block: SourceBlock) => {
    for (const ref of block.footnoteRefs ?? []) {
      const fn = footnotes.get(ref);
      if (!fn || options.footnotes === 'skip') continue;
      if (options.footnotes === 'inline') pendingInline.push(fn);
      else sectionFootnotes.push(fn);
    }
  };

  for (const block of doc.blocks) {
    const text = block.text.trim();
    if (!text) continue;

    if (PAGE_FURNITURE.has(block.kind)) {
      skip(block, 'Page furniture is not read aloud');
      continue;
    }

    if (block.kind === 'footnote') {
      if (options.footnotes === 'skip') skip(block, 'Footnotes are set to skip');
      // Otherwise read where it is cited; never here at the bottom of the page.
      continue;
    }

    if (block.kind === 'heading') {
      flushSection();
      lastBody = undefined;
      if (options.readHeadings) push('heading', text, [block.id]);
      else skip(block, 'Headings are set to skip');
      continue;
    }

    if (block.kind === 'caption') {
      if (options.readCaptions) push('caption', text, [block.id]);
      else skip(block, 'Captions are set to skip');
      continue;
    }

    if (block.kind === 'speaker-notes') {
      if (options.readSpeakerNotes) push('speaker-notes', text, [block.id]);
      else skip(block, 'Speaker notes are set to skip');
      continue;
    }

    if (BODY_KINDS.has(block.kind)) {
      const continues =
        block.kind === 'paragraph' &&
        lastBody !== undefined &&
        endsMidSentence(lastBody.text) &&
        startsLowercase(text);

      if (continues && lastBody) {
        lastBody.text = joinContinuation(lastBody.text, text);
        lastBody.sourceBlockIds.push(block.id);
      } else {
        flushInline();
        lastBody = push('body', text, [block.id]);
      }
      collectRefs(block);
      continue;
    }
  }

  flushSection();

  // Footnotes nobody cited are read at the very end, rather than dropped silently.
  if (options.footnotes !== 'skip') {
    for (const fn of footnotes.values()) pushFootnote(fn);
    for (const block of doc.blocks) {
      if (block.kind === 'footnote' && !block.footnoteId && block.text.trim()) pushFootnote(block);
    }
  }

  return { fileName: doc.fileName, title: doc.title, segments, skipped };
}

/** The reading options that change anything for this document: those for kinds of text it contains. */
export function relevantOptions(doc: SourceDocument): Set<keyof ReadingOptions> {
  const kinds = new Set(doc.blocks.filter((b) => b.text.trim()).map((b) => b.kind));
  const relevant = new Set<keyof ReadingOptions>();
  if (kinds.has('footnote')) relevant.add('footnotes');
  if (kinds.has('heading')) relevant.add('readHeadings');
  if (kinds.has('caption')) relevant.add('readCaptions');
  if (kinds.has('speaker-notes')) relevant.add('readSpeakerNotes');
  return relevant;
}

/** The script as plain text: what will be spoken, one segment per paragraph. */
export function scriptToText(script: ReadingScript): string {
  return script.segments.map((s) => s.text).join('\n\n') + '\n';
}
