import type { ReadingOptions, ReadingScript, ReadingSegment, SourceBlock, SourceDocument } from './types';

/**
 * What will be read aloud: the document's text as written, in its own order.
 * The only thing left out is headings, when the listener turns them off.
 */
export function planReading(doc: SourceDocument, options: ReadingOptions): ReadingScript {
  const segments: ReadingSegment[] = [];
  const skipped: SourceBlock[] = [];
  for (const block of doc.blocks) {
    if (block.kind === 'heading' && !options.readHeadings) skipped.push(block);
    else segments.push({ id: `s${segments.length + 1}`, kind: block.kind === 'heading' ? 'heading' : 'body', text: block.text });
  }
  return { fileName: doc.fileName, title: doc.title, segments, skipped };
}

/** The script as plain text: what will be spoken, one segment per paragraph. */
export function scriptToText(script: ReadingScript): string {
  return script.segments.map((s) => s.text).join('\n\n') + '\n';
}
