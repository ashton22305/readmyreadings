import { describe, expect, it } from 'vitest';
import { extractDocument, UnsupportedFormatError } from '../src/lib/extract';
import { acceptAttribute, detectFormat } from '../src/lib/extract/formats';
import { decodeText, extractPlainText } from '../src/lib/extract/text';

const file = (name: string, content = '', type = '') => ({
  name,
  type,
  arrayBuffer: async () => new TextEncoder().encode(content).buffer,
});

describe('decodeText', () => {
  it.each([
    ['UTF-8', [0x63, 0x61, 0x66, 0xc3, 0xa9], 'café'],
    ['UTF-8 with a mark at the start', [0xef, 0xbb, 0xbf, 0x68, 0x69], 'hi'],
    ['UTF-16, as Notepad saved it', [0xff, 0xfe, 0x68, 0, 0xe9, 0], 'hé'],
    ['UTF-16, big end first', [0xfe, 0xff, 0, 0x68, 0, 0xe9], 'hé'],
    ['Windows-1252 quotes', [0x49, 0x74, 0x92, 0x73], 'It’s'],
  ])('reads %s', (_, bytes, text) => {
    expect(decodeText(Uint8Array.from(bytes))).toBe(text);
  });
});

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
    await expect(extractDocument(file('photo.png'))).rejects.toThrow(
      "Image files aren't supported yet. Try a .txt, .md, .pdf, .docx, .pptx, or .epub file.",
    );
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
