/** One paragraph of a reading, spoken in one go. */
export interface ReadingSegment {
  id: string;
  text: string;
}

/** An open file: its text, in order. Extractors make these, whatever the file type. */
export interface Reading {
  fileName: string;
  segments: ReadingSegment[];
  /** Some pages are scans that weren't read, because the model for them isn't downloaded. */
  hasUnreadScans?: boolean;
}

/** A reading made of these paragraphs, leaving out empty ones. */
export function toReading(fileName: string, paragraphs: string[]): Reading {
  // Soft hyphens only show where a word may be split.
  const texts = paragraphs.map((text) => text.replaceAll('\u00AD', '')).filter(Boolean);
  return { fileName, segments: texts.map((text, i) => ({ id: `s${i + 1}`, text })) };
}
