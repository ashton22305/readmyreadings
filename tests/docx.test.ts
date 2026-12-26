import { DOMParser } from '@xmldom/xmldom';
import { strToU8, zipSync } from 'fflate';
import { beforeAll, describe, expect, it } from 'vitest';
import { extractDocx } from '../src/lib/extract/docx';

// Browsers have this built in; Node doesn't.
beforeAll(() => Object.assign(globalThis, { DOMParser }));

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const MC = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
const docx = (body: string, name = 'word/document.xml', more: Record<string, Uint8Array> = {}) =>
  zipSync({
    [name]: strToU8(
      `<?xml version="1.0"?><w:document xmlns:w="${W}" xmlns:mc="${MC}"><w:body>${body}</w:body></w:document>`,
    ),
    ...more,
  });
const r = (text: string) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`;
const p = (...runs: string[]) => `<w:p>${runs.join('')}</w:p>`;
const read = (body: string) => extractDocx('a.docx', docx(body)).segments.map((s) => s.text);

describe('extractDocx', () => {
  it('reads paragraphs in order, joining their runs and leaving out empty ones', () => {
    const reading = extractDocx(
      'a.docx',
      docx(p(r('Dear '), r('John,')) + p() + p(r('thank you &amp; goodbye [1].')) + p(r('1984'))),
    );
    expect(reading).toEqual({
      fileName: 'a.docx',
      segments: [
        { id: 's1', text: 'Dear John,' },
        { id: 's2', text: 'thank you & goodbye [1].' },
        { id: 's3', text: '1984' },
      ],
    });
  });

  it('turns tabs and line breaks into spaces, and keeps special hyphens', () => {
    expect(
      read(
        p(
          '<w:r><w:t>a</w:t><w:tab/><w:t>b</w:t><w:br/><w:t>c</w:t><w:noBreakHyphen/><w:t>d</w:t><w:softHyphen/><w:t>e</w:t></w:r>',
        ),
      ),
    ).toEqual(['a b c-de']);
  });

  it('reads tables row by row, and text inside links, fields and content controls', () => {
    const cell = (t: string) => `<w:tc>${p(r(t))}</w:tc>`;
    expect(
      read(
        `<w:tbl><w:tr>${cell('A')}${cell('B')}</w:tr><w:tr>${cell('C')}</w:tr></w:tbl>${p(
          `<w:hyperlink>${r('link')}</w:hyperlink>`,
          '<w:r><w:instrText> PAGE </w:instrText></w:r>',
          r(' 7'),
        )}<w:sdt><w:sdtContent>${p(r('control'))}</w:sdtContent></w:sdt>`,
      ),
    ).toEqual(['A', 'B', 'C', 'link 7', 'control']);
  });

  it('reads the document as it stands after tracked changes, without hidden text', () => {
    const hidden = (val: string) => `<w:r><w:rPr><w:vanish${val}/></w:rPr><w:t>hidden</w:t></w:r>`;
    expect(
      read(
        p(
          `<w:ins>${r('new ')}</w:ins>`,
          '<w:del><w:r><w:delText>old </w:delText></w:r></w:del>',
          `<w:moveFrom>${r('from ')}</w:moveFrom>`,
          `<w:moveTo>${r('to')}</w:moveTo>`,
          hidden(''),
        ) + p(hidden(' w:val="0"')),
      ),
    ).toEqual(['new to', 'hidden']);
  });

  it('reads a text box once, as its own paragraph', () => {
    const box = (t: string) => `<w:txbxContent>${p(r(t))}</w:txbxContent>`;
    expect(
      read(
        p(
          r('Before '),
          `<w:r><mc:AlternateContent><mc:Choice>${box('boxed')}</mc:Choice><mc:Fallback>${box('boxed')}</mc:Fallback></mc:AlternateContent></w:r>`,
          r('after.'),
        ),
      ),
    ).toEqual(['Before after.', 'boxed']);
  });

  it('finds the main part when it has another name', () => {
    const rels = `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="/word/document2.xml"/></Relationships>`;
    const file = docx(p(r('Found.')), 'word/document2.xml', { '_rels/.rels': strToU8(rels) });
    expect(extractDocx('a.docx', file).segments[0]?.text).toBe('Found.');
  });

  it('explains files it cannot read', () => {
    const damaged = /can't be read/;
    expect(() => extractDocx('a.docx', strToU8('not a zip'))).toThrow(damaged);
    expect(() => extractDocx('a.docx', zipSync({ 'other.xml': strToU8('<a/>') }))).toThrow(damaged);
    expect(() => extractDocx('a.docx', docx('<w:p>'))).toThrow(damaged);
    expect(() => extractDocx('a.docx', Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0, 0xa1))).toThrow(
      /password or is in the old \.doc format/,
    );
  });
});
