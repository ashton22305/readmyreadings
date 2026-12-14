import { describe, expect, it } from 'vitest';
import { joinContinuation, planReading, relevantOptions, scriptToText } from '../src/lib/reading/plan';
import { DEFAULT_READING_OPTIONS, type ReadingOptions, type SourceDocument } from '../src/lib/reading/types';

const doc: SourceDocument = {
  fileName: 'chapter.pdf',
  blocks: [
    { id: 'h1', kind: 'page-header', text: 'Journal of Examples, Vol. 3', page: 1 },
    { id: 't', kind: 'heading', text: 'Introduction', page: 1 },
    { id: 'p1', kind: 'paragraph', text: 'Reading aloud is an old practice that sur-', page: 1, footnoteRefs: ['1'] },
    { id: 'f1', kind: 'footnote', text: 'See Smith, 1999.', footnoteId: '1', page: 1 },
    { id: 'n1', kind: 'page-number', text: '1', page: 1 },
    { id: 'h2', kind: 'page-header', text: 'Journal of Examples, Vol. 3', page: 2 },
    { id: 'p2', kind: 'paragraph', text: 'vived the printing press.', page: 2 },
    { id: 'p3', kind: 'paragraph', text: 'A second paragraph.', page: 2, footnoteRefs: ['2'] },
    { id: 'f2', kind: 'footnote', text: 'Another note.', footnoteId: '2', page: 2 },
    { id: 'c1', kind: 'caption', text: 'Figure 1: A reader.', page: 2 },
    { id: 's2', kind: 'heading', text: 'Methods', page: 2 },
    { id: 'p4', kind: 'paragraph', text: 'We listened.', page: 2 },
  ],
};

const opts = (o: Partial<ReadingOptions> = {}): ReadingOptions => ({ ...DEFAULT_READING_OPTIONS, ...o });

describe('planReading', () => {
  it('never reads page headers or page numbers', () => {
    const script = planReading(doc, opts());
    const text = scriptToText(script);
    expect(text).not.toContain('Journal of Examples');
    expect(script.skipped.map((s) => s.blockId)).toEqual(expect.arrayContaining(['h1', 'h2', 'n1']));
  });

  it('joins a paragraph split across pages and repairs the hyphenated word', () => {
    const script = planReading(doc, opts());
    const body = script.segments.find((s) => s.sourceBlockIds.includes('p1'));
    expect(body?.text).toBe('Reading aloud is an old practice that survived the printing press.');
    expect(body?.sourceBlockIds).toEqual(['p1', 'p2']);
  });

  it('inline: reads a footnote right after the whole paragraph citing it', () => {
    const kinds = planReading(doc, opts({ footnotes: 'inline' })).segments.map((s) => s.text);
    expect(kinds).toEqual([
      'Introduction',
      'Reading aloud is an old practice that survived the printing press.',
      'Footnote 1: See Smith, 1999.',
      'A second paragraph.',
      'Footnote 2: Another note.',
      'Methods',
      'We listened.',
    ]);
  });

  it('end-of-section: holds footnotes until the next heading', () => {
    const texts = planReading(doc, opts({ footnotes: 'end-of-section' })).segments.map((s) => s.text);
    expect(texts.indexOf('Footnote 1: See Smith, 1999.')).toBe(texts.indexOf('Methods') - 2);
    expect(texts.indexOf('Footnote 2: Another note.')).toBe(texts.indexOf('Methods') - 1);
    expect(texts.indexOf('A second paragraph.')).toBeLessThan(texts.indexOf('Footnote 1: See Smith, 1999.'));
  });

  it('skip: reads no footnotes and records why', () => {
    const script = planReading(doc, opts({ footnotes: 'skip' }));
    expect(script.segments.some((s) => s.kind === 'footnote')).toBe(false);
    expect(script.skipped.find((s) => s.blockId === 'f1')?.reason).toMatch(/footnote/i);
  });

  it('reads captions and headings only when asked', () => {
    const off = planReading(doc, opts({ readCaptions: false, readHeadings: false }));
    expect(off.segments.some((s) => s.kind === 'caption' || s.kind === 'heading')).toBe(false);
    const on = planReading(doc, opts({ readCaptions: true }));
    expect(on.segments.some((s) => s.text === 'Figure 1: A reader.')).toBe(true);
  });

  it('reads uncited footnotes at the end instead of dropping them', () => {
    const script = planReading(
      { fileName: 'x', blocks: [{ id: 'p', kind: 'paragraph', text: 'Body.' }, { id: 'f', kind: 'footnote', text: 'Orphan.', footnoteId: '9' }] },
      opts(),
    );
    expect(script.segments.map((s) => s.text)).toEqual(['Body.', 'Footnote 9: Orphan.']);
  });

  it('does not merge a new sentence that happens to follow an unfinished line', () => {
    const script = planReading(
      { fileName: 'x', blocks: [{ id: 'a', kind: 'paragraph', text: 'A list of things' }, { id: 'b', kind: 'paragraph', text: 'Then a new start.' }] },
      opts(),
    );
    expect(script.segments).toHaveLength(2);
  });
});

describe('relevantOptions', () => {
  it('lists only the options for kinds of text in the document', () => {
    expect([...relevantOptions(doc)].sort()).toEqual(['footnotes', 'readCaptions', 'readHeadings']);
    const slides: SourceDocument = { fileName: 'x', blocks: [{ id: 'n', kind: 'speaker-notes', text: 'Say hello.' }] };
    expect([...relevantOptions(slides)]).toEqual(['readSpeakerNotes']);
  });

  it('lists none for plain paragraphs, page numbers or empty blocks', () => {
    const plain: SourceDocument = {
      fileName: 'x',
      blocks: [
        { id: 'p', kind: 'paragraph', text: 'Body.' },
        { id: 'n', kind: 'page-number', text: '1' },
        { id: 'h', kind: 'heading', text: ' ' },
      ],
    };
    expect(relevantOptions(plain).size).toBe(0);
  });
});

describe('joinContinuation', () => {
  it('repairs words hyphenated at a line break, and adds a space otherwise', () => {
    expect(joinContinuation('sur-', 'vived')).toBe('survived');
    expect(joinContinuation('the', 'end')).toBe('the end');
    expect(joinContinuation('pre-', 'Columbian')).toBe('pre- Columbian');
  });
});
