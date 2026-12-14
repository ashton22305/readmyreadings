import { describe, expect, it } from 'vitest';
import { extractDocument, UnsupportedFormatError } from '../src/lib/extract';
import { acceptAttribute, detectFormat } from '../src/lib/extract/formats';
import { extractMarkdown } from '../src/lib/extract/markdown';
import { extractPlainText } from '../src/lib/extract/text';

const file = (name: string, content = '', type = '') => ({ name, type, text: async () => content });

describe('extractPlainText', () => {
  it('labels headings, footnotes, page numbers and citations', () => {
    const doc = extractPlainText(
      'notes.txt',
      '# Title\n\nFirst paragraph cites a source.[1]\nIt wraps lines.\n\n- a list item\n\n[1] The source.\n\n12\n',
    );
    expect(doc.title).toBe('Title');
    expect(doc.blocks).toEqual([
      { id: 'b1', kind: 'heading', text: 'Title' },
      { id: 'b2', kind: 'paragraph', text: 'First paragraph cites a source. It wraps lines.', footnoteRefs: ['1'] },
      { id: 'b3', kind: 'list-item', text: 'a list item' },
      { id: 'b4', kind: 'footnote', text: 'The source.', footnoteId: '1' },
      { id: 'b5', kind: 'page-number', text: '12' },
    ]);
  });

  it('understands Markdown footnote syntax in plain text', () => {
    const doc = extractPlainText('a.txt', 'Claim.[^n]\n\n[^n]: Evidence.');
    expect(doc.blocks[0]).toMatchObject({ text: 'Claim.', footnoteRefs: ['n'] });
    expect(doc.blocks[1]).toMatchObject({ kind: 'footnote', footnoteId: 'n', text: 'Evidence.' });
  });
});

const brief = (blocks: { kind: string; text: string }[]) => blocks.map((b) => [b.kind, b.text]);

describe('plain text', () => {
  const text = (content: string) => extractPlainText('a.txt', content).blocks;

  it('keeps words in brackets that are not footnote markers', () => {
    expect(brief(text('He said it was there [sic] today.[2]\n\n[Applause] Thank you.'))).toEqual([
      ['paragraph', 'He said it was there [sic] today.'],
      ['paragraph', '[Applause] Thank you.'],
    ]);
  });

  it('separates list items and footnotes on consecutive lines', () => {
    expect(brief(text('- one\n  wrapped\n- two\n\n1. first\n2. second\n\n[1] Note one\nwrapped.\n[2] Note two.'))).toEqual([
      ['list-item', 'one wrapped'],
      ['list-item', 'two'],
      ['list-item', '1. first'],
      ['list-item', '2. second'],
      ['footnote', 'Note one wrapped.'],
      ['footnote', 'Note two.'],
    ]);
  });

  it('leaves symbols alone, since they may not be formatting', () => {
    expect(brief(text('Use 2 * 3 * 4 and snake_case_names.\n\n> 5 is a lot'))).toEqual([
      ['paragraph', 'Use 2 * 3 * 4 and snake_case_names.'],
      ['paragraph', '> 5 is a lot'],
    ]);
  });
});

describe('extractMarkdown', () => {
  const md = (content: string) => extractMarkdown('a.md', content);

  it('reads links as their text and drops inline formatting', () => {
    const [p] = md('A [link](https://example.com/a?b=1), **bold**, *it*, ~~old~~, `code[1]`, [ref][x] and [sic].\n\n[x]: https://example.com').blocks;
    expect(p).toEqual({ id: 'b1', kind: 'paragraph', text: 'A link, bold, it, old, code[1], ref and [sic].' });
  });

  it('skips front matter, taking the title from it', () => {
    const doc = md('---\ntitle: "My Essay"\nauthor: A\n---\n\n# Start\nText under it.');
    expect(doc.title).toBe('My Essay');
    expect(brief(doc.blocks)).toEqual([['heading', 'Start'], ['paragraph', 'Text under it.']]);
  });

  it('makes each list item, quote and table row its own part', () => {
    const doc = md('- a\n- b\n  - c\n\n3. x\n4. y\n\n> Quoted\n> line.\n\n| h | i |\n|---|---|\n| 1 | 2 |');
    expect(brief(doc.blocks)).toEqual([
      ['list-item', 'a'],
      ['list-item', 'b'],
      ['list-item', 'c'],
      ['list-item', '3. x'],
      ['list-item', '4. y'],
      ['quote', 'Quoted line.'],
      ['unknown', 'h, i'],
      ['unknown', '1, 2'],
    ]);
  });

  it('links footnotes in both styles and removes their markers', () => {
    const doc = md('Claim [^n]. Another [1], a source [2].\n\n[^n]: Evidence *here*.\n\n[1] Plain note.\n\n[2]: https://example.com');
    expect(doc.blocks[0]).toMatchObject({ text: 'Claim. Another, a source.', footnoteRefs: ['n', '1'] });
    expect(doc.blocks.slice(1)).toMatchObject([
      { kind: 'footnote', footnoteId: 'n', text: 'Evidence here.' },
      { kind: 'footnote', footnoteId: '1', text: 'Plain note.' },
    ]);
  });

  it('treats image descriptions as captions, and leaves out HTML tags and comments', () => {
    const doc = md('![A chart](c.png)\n\n<!-- hidden -->\n\n<div>Shown</div>\n\nOne<br>two <b>three</b>.\n\n---\n\n12');
    expect(brief(doc.blocks)).toEqual([
      ['caption', 'A chart'],
      ['paragraph', 'Shown'],
      ['paragraph', 'One two three.'],
      ['page-number', '12'],
    ]);
  });
});

describe('extractDocument', () => {
  it('reads .txt files', async () => {
    const doc = await extractDocument(file('a.TXT', 'Hello there.'));
    expect(doc.blocks).toHaveLength(1);
  });

  it('reads .md files as Markdown', async () => {
    const doc = await extractDocument(file('a.md', 'Some **bold** text.'));
    expect(doc.blocks[0]?.text).toBe('Some bold text.');
  });

  it('explains which formats are not ready yet', async () => {
    await expect(extractDocument(file('paper.pdf'))).rejects.toThrow("PDF files aren't supported yet. Try a .txt or .md file.");
    await expect(extractDocument(file('x.exe'))).rejects.toBeInstanceOf(UnsupportedFormatError);
  });
});

describe('formats', () => {
  it('detects by extension, then by MIME type', () => {
    expect(detectFormat('deck.pptx')?.id).toBe('slides');
    expect(detectFormat('scan', 'image/png')?.id).toBe('image');
    expect(detectFormat('mystery')).toBeUndefined();
  });

  it('builds the file picker accept list', () => {
    expect(acceptAttribute()).toContain('.pdf');
    expect(acceptAttribute()).toContain('text/plain');
  });
});
