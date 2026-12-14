import { DOMParser } from '@xmldom/xmldom';
import { strToU8, zipSync } from 'fflate';
import { beforeAll, describe, expect, it } from 'vitest';
import { extractEpub } from '../src/lib/extract/epub';

// Browsers have this built in; Node doesn't.
beforeAll(() => Object.assign(globalThis, { DOMParser }));

const page = (body: string) => `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Not read</title></head><body>${body}</body></html>`;
/** A book with these pages, listed in the package in reverse so that only the spine gives the right order. */
const epub = (pages: Record<string, string>, more: Record<string, string> = {}) => {
  const names = Object.keys(pages);
  const files: Record<string, string> = {
    'META-INF/container.xml': '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/book.opf"/></rootfiles></container>',
    'OEBPS/book.opf': `<package xmlns="http://www.idpf.org/2007/opf"><manifest>${names
      .map((n, i) => `<item id="p${i}" href="${encodeURI(n)}"/>`)
      .reverse()
      .join('')}</manifest><spine>${names.map((_, i) => `<itemref idref="p${i}"/>`).join('')}</spine></package>`,
    ...Object.fromEntries(names.map((n) => [`OEBPS/${n}`, pages[n]!])),
    ...more,
  };
  return zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])));
};
const read = (body: string) => extractEpub('a.epub', epub({ 'a.xhtml': page(body) })).segments.map((s) => s.text);

describe('extractEpub', () => {
  it("reads the pages in the book's order", () => {
    const book = epub({ 'z one.xhtml': page('<h1>One</h1><p>First.</p>'), 'text/a.xhtml': page('<p>Second.</p>') });
    expect(extractEpub('a.epub', book)).toEqual({
      fileName: 'a.epub',
      segments: [
        { id: 's1', text: 'One' },
        { id: 's2', text: 'First.' },
        { id: 's3', text: 'Second.' },
      ],
    });
  });

  it('starts a paragraph at each block and keeps inline text together', () => {
    expect(read('<div>Loose <b>bo</b>ld<sup>1</sup><p>A<br/>b\n  c</p>after</div><ul><li>x</li><li>y</li></ul><table><tr><td>1</td><td>2</td></tr></table>')).toEqual([
      'Loose bold1', 'A b c', 'after', 'x', 'y', '1', '2',
    ]);
  });

  it('leaves out what is not text on the page', () => {
    expect(read('<p>Shown<script>x()</script><style>p{}</style><span hidden="hidden">no</span></p><p><ruby>漢<rp>(</rp><rt>kan</rt><rp>)</rp></ruby></p>')).toEqual(['Shown', '漢']);
  });

  it('does not read pictures listed as pages', () => {
    const opf = '<package><manifest><item id="i" href="a.jpg" media-type="image/jpeg"/><item id="p" href="p.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="i"/><itemref idref="p"/></spine></package>';
    const book = epub({ 'a.jpg': 'JFIF', 'p.xhtml': page('<p>Text.</p>') }, { 'OEBPS/book.opf': opf });
    expect(extractEpub('a.epub', book).segments.map((s) => s.text)).toEqual(['Text.']);
  });

  it('opens books with encrypted fonts but not with encrypted pages', () => {
    const encrypted = (uri: string) =>
      epub({ 'a.xhtml': page('<p>Text.</p>') }, { 'META-INF/encryption.xml': `<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><e:EncryptedData xmlns:e="http://www.w3.org/2001/04/xmlenc#"><e:CipherData><e:CipherReference URI="${uri}"/></e:CipherData></e:EncryptedData></encryption>` });
    expect(extractEpub('a.epub', encrypted('OEBPS/font.otf')).segments).toHaveLength(1);
    expect(() => extractEpub('a.epub', encrypted('OEBPS/a.xhtml'))).toThrow(/copy-protected/);
  });

  it('explains files it cannot read', () => {
    expect(() => extractEpub('a.epub', strToU8('not a zip'))).toThrow(/can't be read/);
    expect(() => extractEpub('a.epub', zipSync({ a: strToU8('b') }))).toThrow(/can't be read/);
  });
});
