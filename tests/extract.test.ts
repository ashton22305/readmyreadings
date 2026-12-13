import { describe, expect, it } from 'vitest';
import { extractDocument, UnsupportedFormatError } from '../src/lib/extract';
import { acceptAttribute, detectFormat } from '../src/lib/extract/formats';
import { extractPlainText } from '../src/lib/extract/text';

const file = (name: string, content = '', type = '') => ({ name, type, text: async () => content });

describe('extractPlainText', () => {
  it('labels headings, footnotes, page numbers and citations', () => {
    const doc = extractPlainText(
      'notes.md',
      '# Title\n\nFirst paragraph cites a source.[1]\nIt wraps lines.\n\n- a list item\n\n[1] The source.\n\n12\n',
    );
    expect(doc.title).toBe('Title');
    expect(doc.blocks).toEqual([
      { id: 'b1', kind: 'heading', text: 'Title' },
      { id: 'b2', kind: 'paragraph', text: 'First paragraph cites a source. It wraps lines.', footnoteRefs: ['1'] },
      { id: 'b3', kind: 'list-item', text: '- a list item' },
      { id: 'b4', kind: 'footnote', text: 'The source.', footnoteId: '1' },
      { id: 'b5', kind: 'page-number', text: '12' },
    ]);
  });

  it('understands Markdown footnote syntax', () => {
    const doc = extractPlainText('a.md', 'Claim.[^n]\n\n[^n]: Evidence.');
    expect(doc.blocks[0]).toMatchObject({ text: 'Claim.', footnoteRefs: ['n'] });
    expect(doc.blocks[1]).toMatchObject({ kind: 'footnote', footnoteId: 'n', text: 'Evidence.' });
  });
});

describe('extractDocument', () => {
  it('reads .txt files', async () => {
    const doc = await extractDocument(file('a.TXT', 'Hello there.'));
    expect(doc.blocks).toHaveLength(1);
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
