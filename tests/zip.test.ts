import { DOMParser } from '@xmldom/xmldom';
import { strToU8, zipSync } from 'fflate';
import { beforeAll, describe, expect, it } from 'vitest';
import { isOldOrLocked, officeLinks, parseXml, resolvePath, unzip } from '../src/lib/extract/zip';

beforeAll(() => Object.assign(globalThis, { DOMParser }));

describe('ZIP helpers', () => {
  it('filters unwanted entries and recognizes old or locked signatures', () => {
    const bytes = zipSync({ 'a.txt': strToU8('a'), 'b.txt': strToU8('bb') });
    expect(Object.keys(unzip(bytes, ['a.txt']))).toEqual(['a.txt']);
    expect(isOldOrLocked(Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0))).toBe(true);
    expect(isOldOrLocked(new Uint8Array())).toBe(false);
    expect(isOldOrLocked(Uint8Array.of(0xd0))).toBe(false);
  });

  it('resolves and decodes links while preserving malformed escapes', () => {
    expect(resolvePath('word/document.xml', 'images/a%20b.png')).toBe('word/images/a b.png');
    expect(resolvePath('word/document.xml', 'bad%')).toBe('word/bad%');
  });

  it('parses XML and rejects malformed documents', () => {
    expect(parseXml(strToU8('<root><child/></root>')).localName).toBe('root');
    expect(() => parseXml(strToU8('<root>'))).toThrow();
  });

  it('omits missing relationships and handles external or incomplete links', () => {
    expect(officeLinks(zipSync({}), '')).toEqual([]);
    const rels = `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="/word/document.xml"/>
      <Relationship Id="r2" Type="external" TargetMode="External" Target="https://example.com"/>
      <Relationship/>
    </Relationships>`;
    expect(officeLinks(zipSync({ '_rels/.rels': strToU8(rels) }), '')).toEqual([
      { id: 'r1', type: 'officeDocument', path: 'word/document.xml' },
      { id: '', type: '', path: '' },
    ]);
  });
});
