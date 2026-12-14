/** What an extractor produces from a file: its text in order, with headings marked. */
export type BlockKind = 'heading' | 'paragraph' | 'list-item';

export interface SourceBlock {
  id: string;
  kind: BlockKind;
  text: string;
}

export interface SourceDocument {
  fileName: string;
  title?: string;
  blocks: SourceBlock[];
}

export interface ReadingOptions {
  readHeadings: boolean;
}

export const DEFAULT_READING_OPTIONS: ReadingOptions = {
  readHeadings: true,
};

export type SegmentKind = 'heading' | 'body';

export interface ReadingSegment {
  id: string;
  kind: SegmentKind;
  text: string;
}

/** What will be read aloud, in order, plus what the listener chose to leave out. */
export interface ReadingScript {
  fileName: string;
  title?: string;
  segments: ReadingSegment[];
  skipped: SourceBlock[];
}
