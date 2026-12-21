import { beforeEach, describe, expect, it, vi } from 'vitest';
import { extractDocument, UnsupportedFormatError } from '../src/lib/extract';
import { extractDocx } from '../src/lib/extract/docx';
import { extractEpub } from '../src/lib/extract/epub';
import { ScanNeededError, type ExtractOptions } from '../src/lib/extract/options';
import { extractPdf } from '../src/lib/extract/pdf';
import { extractSlides } from '../src/lib/extract/slides';

vi.mock('../src/lib/extract/pdf', () => ({ extractPdf: vi.fn() }));
vi.mock('../src/lib/extract/docx', () => ({ extractDocx: vi.fn() }));
vi.mock('../src/lib/extract/epub', () => ({ extractEpub: vi.fn() }));
vi.mock('../src/lib/extract/slides', () => ({ extractSlides: vi.fn() }));

const file = (name: string, content = '', buffer = new ArrayBuffer(0)) => ({
  name,
  type: '',
  text: vi.fn(async () => content),
  arrayBuffer: vi.fn(async () => buffer),
});

const binaryFile = (name: string, bytes: number[]) => {
  const buffer = new ArrayBuffer(bytes.length);
  new Uint8Array(buffer).set(bytes);
  return { input: file(name, '', buffer), buffer };
};

const readingFor = (fileName: string) => ({ fileName, segments: [{ id: 's1', text: `Extracted ${fileName}` }] });

beforeEach(() => {
  vi.resetAllMocks();
});

describe('extractDocument document dispatch', () => {
  it.each([
    { name: 'notes.txt', content: 'Hello there.', paragraphs: ['Hello there.'] },
    { name: 'notes.md', content: '# Title\n\nA paragraph.', paragraphs: ['# Title', 'A paragraph.'] },
  ])('reads $name files', async ({ name, content, paragraphs }) => {
    const input = file(name, content);

    const reading = await extractDocument(input);

    expect(reading.fileName).toBe(name);
    expect(reading.segments.map((segment) => segment.text)).toEqual(paragraphs);
    expect(input.text).toHaveBeenCalledTimes(1);
    expect(input.arrayBuffer).not.toHaveBeenCalled();
  });

  it('passes PDF bytes and options to the PDF extractor', async () => {
    const { input, buffer } = binaryFile('scan.pdf', [1, 2, 3]);
    const options: ExtractOptions = { onProgress: vi.fn(), signal: new AbortController().signal };
    const reading = readingFor('scan.pdf');
    vi.mocked(extractPdf).mockResolvedValue(reading);

    await expect(extractDocument(input, options)).resolves.toBe(reading);

    expect(extractPdf).toHaveBeenCalledTimes(1);
    const [fileName, data, forwardedOptions] = vi.mocked(extractPdf).mock.calls[0]!;
    expect(fileName).toBe('scan.pdf');
    expect(data).toBe(buffer);
    expect(forwardedOptions).toBe(options);
    expect(input.arrayBuffer).toHaveBeenCalledTimes(1);
    expect(input.text).not.toHaveBeenCalled();
  });

  it('converts DOCX bytes for the DOCX extractor', async () => {
    const { input, buffer } = binaryFile('document.docx', [4, 5, 6]);
    const reading = readingFor('document.docx');
    vi.mocked(extractDocx).mockReturnValue(reading);

    await expect(extractDocument(input)).resolves.toBe(reading);

    expect(extractDocx).toHaveBeenCalledTimes(1);
    const [fileName, bytes] = vi.mocked(extractDocx).mock.calls[0]!;
    expect(fileName).toBe('document.docx');
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes.buffer).toBe(buffer);
    expect(Array.from(bytes)).toEqual([4, 5, 6]);
    expect(input.arrayBuffer).toHaveBeenCalledTimes(1);
    expect(input.text).not.toHaveBeenCalled();
  });

  it('converts EPUB bytes for the EPUB extractor', async () => {
    const { input, buffer } = binaryFile('book.epub', [7, 8, 9]);
    const reading = readingFor('book.epub');
    vi.mocked(extractEpub).mockReturnValue(reading);

    await expect(extractDocument(input)).resolves.toBe(reading);

    expect(extractEpub).toHaveBeenCalledTimes(1);
    const [fileName, bytes] = vi.mocked(extractEpub).mock.calls[0]!;
    expect(fileName).toBe('book.epub');
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes.buffer).toBe(buffer);
    expect(Array.from(bytes)).toEqual([7, 8, 9]);
    expect(input.arrayBuffer).toHaveBeenCalledTimes(1);
    expect(input.text).not.toHaveBeenCalled();
  });

  it('converts slideshow bytes for the slides extractor', async () => {
    const { input, buffer } = binaryFile('deck.pptx', [10, 11, 12]);
    const reading = readingFor('deck.pptx');
    vi.mocked(extractSlides).mockReturnValue(reading);

    await expect(extractDocument(input)).resolves.toBe(reading);

    expect(extractSlides).toHaveBeenCalledTimes(1);
    const [fileName, bytes] = vi.mocked(extractSlides).mock.calls[0]!;
    expect(fileName).toBe('deck.pptx');
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes.buffer).toBe(buffer);
    expect(Array.from(bytes)).toEqual([10, 11, 12]);
    expect(input.arrayBuffer).toHaveBeenCalledTimes(1);
    expect(input.text).not.toHaveBeenCalled();
  });

  it('propagates extractor failures', async () => {
    const { input } = binaryFile('broken.pdf', [1]);
    const failure = new Error('Could not read PDF');
    vi.mocked(extractPdf).mockRejectedValue(failure);

    await expect(extractDocument(input)).rejects.toBe(failure);
  });
});

describe('extractDocument format errors', () => {
  it('rejects unknown formats with an unsupported format error', async () => {
    const input = file('mystery.exe');

    await expect(extractDocument(input)).rejects.toMatchObject({
      name: 'UnsupportedFormatError',
      message: 'Can\'t read "mystery.exe". Try a .txt, .md, .pdf, .docx, .pptx, or .epub file.',
    });
    expect(input.text).not.toHaveBeenCalled();
    expect(input.arrayBuffer).not.toHaveBeenCalled();
  });

  it('explains which formats are not ready yet', async () => {
    await expect(extractDocument(file('photo.png'))).rejects.toMatchObject({
      name: 'UnsupportedFormatError',
      message: "Image files aren't supported yet. Try a .txt, .md, .pdf, .docx, .pptx, or .epub file.",
    });
  });

  it('constructs unsupported format errors', () => {
    const error = new UnsupportedFormatError('No reader');

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('UnsupportedFormatError');
    expect(error.message).toBe('No reader');
  });

  it('constructs scan-needed errors', () => {
    const error = new ScanNeededError();

    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe(
      'This PDF is a scan. It will be read as soon as “Scanned pages” under Models has downloaded.',
    );
  });
});
