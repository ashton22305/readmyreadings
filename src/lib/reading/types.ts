/**
 * The structure every extractor produces, whatever the input format.
 *
 * Extractors (plain text today; PDF, DOCX, slides and images later through a
 * document-understanding model) label each block with what it *is* on the
 * page. The reading planner then decides what a human reader would actually
 * say aloud, and in what order.
 */
export type BlockKind =
  | 'heading'
  | 'paragraph'
  | 'list-item'
  | 'quote'
  | 'caption'
  | 'footnote'
  | 'page-header'
  | 'page-footer'
  | 'page-number'
  | 'speaker-notes'
  | 'unknown';

export interface SourceBlock {
  id: string;
  kind: BlockKind;
  text: string;
  /** 1-based page (or slide) the block came from, when known. */
  page?: number;
  /** Footnote markers referenced from inside this block, e.g. ["1", "2"]. */
  footnoteRefs?: string[];
  /** For `footnote` blocks: the marker this footnote answers to. */
  footnoteId?: string;
}

export interface SourceDocument {
  fileName: string;
  title?: string;
  blocks: SourceBlock[];
}

export type FootnoteMode = 'skip' | 'inline' | 'end-of-section';

export interface ReadingOptions {
  /** skip: never read. inline: read right after the paragraph that cites it. end-of-section: read before the next heading. */
  footnotes: FootnoteMode;
  readHeadings: boolean;
  readCaptions: boolean;
  readSpeakerNotes: boolean;
}

export const DEFAULT_READING_OPTIONS: ReadingOptions = {
  footnotes: 'inline',
  readHeadings: true,
  readCaptions: false,
  readSpeakerNotes: false,
};

export type SegmentKind = 'heading' | 'body' | 'footnote' | 'caption' | 'speaker-notes';

export interface ReadingSegment {
  id: string;
  kind: SegmentKind;
  text: string;
  /** Source blocks merged into this segment (a paragraph split across pages becomes one segment). */
  sourceBlockIds: string[];
}

export interface SkippedBlock {
  blockId: string;
  kind: BlockKind;
  text: string;
  reason: string;
}

/** What will be read aloud, in order, plus what was left out and why. */
export interface ReadingScript {
  fileName: string;
  title?: string;
  segments: ReadingSegment[];
  skipped: SkippedBlock[];
}
