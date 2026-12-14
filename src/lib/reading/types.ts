/** One paragraph of a reading, spoken in one go. */
export interface ReadingSegment {
  id: string;
  text: string;
}

/** An open file: its text as written, in order. Extractors make these, whatever the file type. */
export interface Reading {
  fileName: string;
  segments: ReadingSegment[];
}
