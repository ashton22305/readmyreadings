import { DOMParser } from '@xmldom/xmldom';
import { strToU8, zipSync } from 'fflate';
import { beforeAll, describe, expect, it } from 'vitest';
import { extractEpub } from '../src/lib/extract/epub';

// Browsers have this built in; Node doesn't.
beforeAll(() => Object.assign(globalThis, { DOMParser }));

const page = (body: string) =>
  `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Not read</title></head><body>${body}</body></html>`;
/** A book with these pages, listed in the package in reverse so that only the spine gives the right order. */
const epub = (pages: Record<string, string | Uint8Array>, more: Record<string, string> = {}) => {
  const names = Object.keys(pages);
  const files: Record<string, string | Uint8Array> = {
    'META-INF/container.xml':
      '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/book.opf"/></rootfiles></container>',
    'OEBPS/book.opf': `<package xmlns="http://www.idpf.org/2007/opf"><manifest>${names
      .map((n, i) => `<item id="p${i}" href="${encodeURI(n)}"/>`)
      .reverse()
      .join('')}</manifest><spine>${names.map((_, i) => `<itemref idref="p${i}"/>`).join('')}</spine></package>`,
    ...Object.fromEntries(names.map((n) => [`OEBPS/${n}`, pages[n]!])),
    ...more,
  };
  return zipSync(
    Object.fromEntries(
      Object.entries(files).map(([name, value]) => [name, typeof value === 'string' ? strToU8(value) : value]),
    ),
  );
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
    expect(
      read(
        '<div>Loose <b>bo</b>ld<sup>1</sup><p>A<br/>b\n  c</p>after</div><ul><li>x</li><li>y</li></ul><table><tr><td>1</td><td>2</td></tr></table>',
      ),
    ).toEqual(['Loose bold1', 'A b c', 'after', 'x', 'y', '1', '2']);
  });

  it('leaves out what is not text on the page', () => {
    expect(
      read(
        '<p>Shown<script>x()</script><style>p{}</style><span hidden="hidden">no</span></p><p><ruby>漢<rp>(</rp><rt>kan</rt><rp>)</rp></ruby></p>',
      ),
    ).toEqual(['Shown', '漢']);
  });

  it('leaves out page numbers, notes and the markers that point to them', () => {
    expect(
      read(
        '<p xmlns:epub="http://www.idpf.org/2007/ops">Before<span epub:type="pagebreak">12</span> it<a epub:type="noteref" href="#n1">1</a> was<sup><a href="n.xhtml#n2">[2]</a></sup> so<a href="#n3"><sup>*</sup></a>, see <a href="#c4">4</a> and x<sup>2</sup>.</p>' +
          '<aside role="doc-footnote"><p>A note.</p></aside>',
      ),
    ).toEqual(['Before it was so, see 4 and x2.']);
  });

  it('does not read pictures listed as pages', () => {
    const opf =
      '<package><manifest><item id="i" href="a.jpg" media-type="image/jpeg"/><item id="p" href="p.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="i"/><itemref idref="p"/></spine></package>';
    const book = epub({ 'a.jpg': 'JFIF', 'p.xhtml': page('<p>Text.</p>') }, { 'OEBPS/book.opf': opf });
    expect(extractEpub('a.epub', book).segments.map((s) => s.text)).toEqual(['Text.']);
  });

  it('opens books with encrypted fonts but not with encrypted pages', () => {
    const encrypted = (uri: string) =>
      epub(
        { 'a.xhtml': page('<p>Text.</p>') },
        {
          'META-INF/encryption.xml': `<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><e:EncryptedData xmlns:e="http://www.w3.org/2001/04/xmlenc#"><e:CipherData><e:CipherReference URI="${uri}"/></e:CipherData></e:EncryptedData></encryption>`,
        },
      );
    expect(extractEpub('a.epub', encrypted('OEBPS/font.otf')).segments).toHaveLength(1);
    expect(() => extractEpub('a.epub', encrypted('OEBPS/a.xhtml'))).toThrow(/copy-protected/);
  });

  it('explains files it cannot read', () => {
    expect(() => extractEpub('a.epub', strToU8('not a zip'))).toThrow(/can't be read/);
    expect(() => extractEpub('a.epub', zipSync({ a: strToU8('b') }))).toThrow(/can't be read/);
  });

  it('decodes UTF-16 and declared page encodings with a fallback', () => {
    const utf16 = (text: string, bigEndian = false) => {
      const little = Buffer.from(text, 'utf16le');
      if (!bigEndian) return Uint8Array.from([0xff, 0xfe, ...little]);
      const big = new Uint8Array(little.length);
      for (let i = 0; i < little.length; i += 2) {
        big[i] = little[i + 1]!;
        big[i + 1] = little[i]!;
      }
      return Uint8Array.from([0xfe, 0xff, ...big]);
    };
    const source = page('<p>Wide text</p>');
    expect(extractEpub('a.epub', epub({ 'a.xhtml': utf16(source) })).segments.map((s) => s.text)).toEqual([
      'Wide text',
    ]);
    expect(extractEpub('a.epub', epub({ 'a.xhtml': utf16(source, true) })).segments.map((s) => s.text)).toEqual([
      'Wide text',
    ]);
    const declared = Buffer.from(`<?xml version="1.0" encoding="latin1"?>${page('<p>Café</p>')}`, 'latin1');
    expect(extractEpub('a.epub', epub({ 'a.xhtml': declared })).segments.map((s) => s.text)).toEqual(['Café']);
    const invalid = Buffer.from(`<?xml version="1.0" encoding="not-a-codec"?>${page('<p>Fallback</p>')}`);
    expect(extractEpub('a.epub', epub({ 'a.xhtml': invalid })).segments.map((s) => s.text)).toEqual(['Fallback']);
  });

  it('handles a missing package path and missing page references', () => {
    const noPackage = epub(
      { 'a.xhtml': page('<p>Text</p>') },
      {
        'META-INF/container.xml':
          '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile/></rootfiles></container>',
      },
    );
    expect(() => extractEpub('a.epub', noPackage)).toThrow(/can't be read/);
    const opf =
      '<package><manifest><item id="missing"/><item id="absent" href="absent.xhtml"/><item id="p" href="a.xhtml"/></manifest><spine><itemref idref="missing"/><itemref idref="absent"/><itemref idref="p"/></spine></package>';
    const book = epub({ 'a.xhtml': page('<p>Text</p>') }, { 'OEBPS/book.opf': opf });
    expect(extractEpub('a.epub', book).segments.map((s) => s.text)).toEqual(['Text']);
    const missingOnly = epub(
      {},
      {
        'OEBPS/book.opf':
          '<package><manifest><item id="missing" href="missing.xhtml"/></manifest><spine><itemref idref="missing"/></spine></package>',
      },
    );
    expect(() => extractEpub('a.epub', missingOnly)).toThrow(/can't be read/);
  });

  it('ignores an encryption reference without a URI', () => {
    const book = epub(
      { 'a.xhtml': page('<p>Text</p>') },
      {
        'META-INF/encryption.xml':
          '<encryption><e:CipherReference xmlns:e="http://www.w3.org/2001/04/xmlenc#"/></encryption>',
      },
    );
    expect(extractEpub('a.epub', book).segments).toHaveLength(1);
  });
});
