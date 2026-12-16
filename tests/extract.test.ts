import { describe, expect, it } from 'vitest';
import { extractDocument, UnsupportedFormatError } from '../src/lib/extract';
import { acceptAttribute, detectFormat } from '../src/lib/extract/formats';
import { extractPlainText } from '../src/lib/extract/text';

const file = (name: string, content = '', type = '') => ({ name, type, text: async () => content, arrayBuffer: async () => new TextEncoder().encode(content).buffer });

describe('extractPlainText', () => {
  it('splits paragraphs at blank lines and leaves the words as written', () => {
    const reading = extractPlainText(
      'notes.md',
      '# Title\r\n\r\nDear John,\n\nit was there [sic] once.[1]\n  It wraps lines.\n\n\n- a list item\n\n1984\n\n[1] The source.\n',
    );
    expect(reading.fileName).toBe('notes.md');
    expect(reading.segments).toEqual([
      { id: 's1', text: '# Title' },
      { id: 's2', text: 'Dear John,' },
      { id: 's3', text: 'it was there [sic] once.[1] It wraps lines.' },
      { id: 's4', text: '- a list item' },
      { id: 's5', text: '1984' },
      { id: 's6', text: '[1] The source.' },
    ]);
  });
});

describe('extractDocument', () => {
  it('reads .txt files', async () => {
    const reading = await extractDocument(file('a.TXT', 'Hello there.'));
    expect(reading.segments).toHaveLength(1);
  });

  it('explains which formats are not ready yet', async () => {
    await expect(extractDocument(file('photo.png'))).rejects.toThrow("Image files aren't supported yet. Try a .txt, .md, .pdf, .docx, .pptx, or .epub file.");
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
    expect(acceptAttribute()).not.toContain('.png');
  });
});
