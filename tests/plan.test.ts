import { describe, expect, it } from 'vitest';
import { planReading, scriptToText } from '../src/lib/reading/plan';
import type { SourceDocument } from '../src/lib/reading/types';

const doc: SourceDocument = {
  fileName: 'letter.txt',
  title: 'A letter',
  blocks: [
    { id: 'b1', kind: 'heading', text: 'A letter' },
    { id: 'b2', kind: 'paragraph', text: 'Dear John,' },
    { id: 'b3', kind: 'paragraph', text: 'thank you for the book [sic].[1]' },
    { id: 'b4', kind: 'list-item', text: '- one' },
    { id: 'b5', kind: 'paragraph', text: '1984' },
    { id: 'b6', kind: 'paragraph', text: '[1] See Smith.' },
  ],
};

describe('planReading', () => {
  it('reads everything as written, in order, without joining or dropping anything', () => {
    const script = planReading(doc, { readHeadings: true });
    expect(script.segments.map((s) => s.text)).toEqual(doc.blocks.map((b) => b.text));
    expect(script.segments.map((s) => s.kind)).toEqual(['heading', 'body', 'body', 'body', 'body', 'body']);
    expect(script.skipped).toEqual([]);
    expect(script).toMatchObject({ fileName: 'letter.txt', title: 'A letter' });
  });

  it('leaves out only the headings when they are turned off, and lists them', () => {
    const script = planReading(doc, { readHeadings: false });
    expect(script.segments.map((s) => s.text)).toEqual(doc.blocks.slice(1).map((b) => b.text));
    expect(script.skipped.map((b) => b.text)).toEqual(['A letter']);
  });
});

describe('scriptToText', () => {
  it('puts a blank line between parts', () => {
    expect(scriptToText(planReading({ fileName: 'x', blocks: doc.blocks.slice(1, 3) }, { readHeadings: true }))).toBe(
      'Dear John,\n\nthank you for the book [sic].[1]\n',
    );
  });
});
