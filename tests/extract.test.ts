import { describe, expect, it } from 'vitest';
import { extractDocument, UnsupportedFormatError } from '../src/lib/extract';
import { acceptAttribute, detectFormat } from '../src/lib/extract/formats';
import { extractPlainText } from '../src/lib/extract/text';

const file = (name: string, content = '', type = '') => ({ name, type, text: async () => content });

describe('extractPlainText', () => {
  it('marks headings and lists, and leaves the words as written', () => {
    const doc = extractPlainText(
      'notes.md',
      '# Title\n\nIt was there [sic] once.[1]\nIt wraps lines.\n\n- a list item\n\n[1] The source.\n\n1984\n',
    );
    expect(doc.title).toBe('Title');
    expect(doc.blocks).toEqual([
      { id: 'b1', kind: 'heading', text: 'Title' },
      { id: 'b2', kind: 'paragraph', text: 'It was there [sic] once.[1] It wraps lines.' },
      { id: 'b3', kind: 'list-item', text: '- a list item' },
      { id: 'b4', kind: 'paragraph', text: '[1] The source.' },
      { id: 'b5', kind: 'paragraph', text: '1984' },
    ]);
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
