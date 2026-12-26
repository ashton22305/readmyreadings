import { DOMParser } from '@xmldom/xmldom';
import { strToU8, zipSync } from 'fflate';
import { beforeAll, describe, expect, it } from 'vitest';
import { extractSlides } from '../src/lib/extract/slides';

// Browsers have this built in; Node doesn't.
beforeAll(() => Object.assign(globalThis, { DOMParser }));

const zip = (files: Record<string, string>) =>
  zipSync(Object.fromEntries(Object.entries(files).map(([n, t]) => [n, strToU8(t)])));
const texts = (file: Uint8Array) => extractSlides('a', file).segments.map((s) => s.text);

const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS = `xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${R}" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"`;
const rels = (links: [string, string, string][]) =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${links.map(([id, type, target]) => `<Relationship Id="${id}" Type="${R}/${type}" Target="${target}"/>`).join('')}</Relationships>`;
const p = (text: string) => `<a:p><a:r><a:t>${text}</a:t></a:r></a:p>`;
/** A PowerPoint file. Its slides are stored in reverse, so that only the slide list gives the right order. */
const pptx = (...slides: { body: string; show?: string; more?: Record<string, string> }[]) => {
  const file = (i: number) => `slide${slides.length - i}.xml`;
  return zip({
    '_rels/.rels': rels([['r1', 'officeDocument', 'ppt/presentation.xml']]),
    'ppt/presentation.xml': `<p:presentation ${NS}><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="s${i}"/>`).join('')}</p:sldIdLst></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': rels(slides.map((_, i) => [`s${i}`, 'slide', `slides/${file(i)}`])),
    ...Object.fromEntries(
      slides.map((s, i) => [
        `ppt/slides/${file(i)}`,
        `<p:sld ${NS}${s.show ? ` show="${s.show}"` : ''}><p:cSld><p:spTree>${s.body}</p:spTree></p:cSld></p:sld>`,
      ]),
    ),
    ...Object.fromEntries(slides.flatMap((s) => Object.entries(s.more ?? {}))),
  });
};

describe('PowerPoint', () => {
  it('reads the slides in order, leaving out hidden ones', () => {
    expect(
      texts(pptx({ body: p('One') + p('') + p('One more') }, { body: p('Hidden'), show: '0' }, { body: p('Two') })),
    ).toEqual(['One', 'One more', 'Two']);
  });

  it('joins runs, and reads groups, tables and alternatives once', () => {
    const body =
      '<p:grpSp><p:sp><p:txBody><a:p><a:r><a:t>a</a:t></a:r><a:br/><a:r><a:t>b</a:t></a:r><a:r><a:t>c</a:t></a:r></a:p></p:txBody></p:sp></p:grpSp>' +
      `<a:tbl><a:tr><a:tc>${p('1')}</a:tc><a:tc>${p('2')}</a:tc></a:tr></a:tbl>` +
      `<mc:AlternateContent><mc:Choice>${p('new')}</mc:Choice><mc:Fallback>${p('old')}</mc:Fallback></mc:AlternateContent>`;
    expect(texts(pptx({ body }))).toEqual(['a bc', '1', '2', 'new']);
  });

  it('leaves out the footer, slide number and date', () => {
    const shape = (type: string, text: string) =>
      `<p:sp><p:nvSpPr><p:nvPr><p:ph type="${type}"/></p:nvPr></p:nvSpPr><p:txBody>${p(text)}</p:txBody></p:sp>`;
    const body = shape('title', 'Title') + shape('ftr', 'Footer') + shape('sldNum', '3') + shape('dt', 'Today');
    expect(texts(pptx({ body }))).toEqual(['Title']);
  });
});

describe('SmartArt', () => {
  const D = 'xmlns:d="http://schemas.openxmlformats.org/drawingml/2006/diagram"';
  const content = `<d:dataModel ${D} ${NS}><d:pt><d:t>${p('B')}</d:t></d:pt><d:pt><d:t>${p('A')}</d:t></d:pt><d:ext><d:dataModelExt relId="r2"/></d:ext></d:dataModel>`;
  const body = `${p('Before')}<d:relIds ${D} r:dm="r1"/>${p('After')}`;
  const links: [string, string, string][] = [['r1', 'diagramData', '../diagrams/data1.xml']];

  it('is read where it is on the slide, in the order it is drawn', () => {
    const more = {
      'ppt/slides/_rels/slide1.xml.rels': rels([...links, ['r2', 'diagramDrawing', '../diagrams/drawing1.xml']]),
      'ppt/diagrams/data1.xml': content,
      'ppt/diagrams/drawing1.xml': `<d:drawing ${D} ${NS}>${p('A')}${p('B')}</d:drawing>`,
    };
    expect(texts(pptx({ body, more }))).toEqual(['Before', 'A', 'B', 'After']);
  });

  it('is read from its content when there is no drawing, or an empty one', () => {
    const more = { 'ppt/slides/_rels/slide1.xml.rels': rels(links), 'ppt/diagrams/data1.xml': content };
    expect(texts(pptx({ body, more }))).toEqual(['Before', 'B', 'A', 'After']);
    const empty = {
      ...more,
      'ppt/slides/_rels/slide1.xml.rels': rels([...links, ['r2', 'diagramDrawing', '../diagrams/drawing1.xml']]),
      'ppt/diagrams/drawing1.xml': `<d:drawing ${D}/>`,
    };
    expect(texts(pptx({ body, more: empty }))).toEqual(['Before', 'B', 'A', 'After']);
  });
});

describe('OpenDocument', () => {
  const O = 'urn:oasis:names:tc:opendocument:xmlns:';
  const odp = (pages: string, more: Record<string, string> = {}) =>
    zip({
      'content.xml': `<office:document-content xmlns:office="${O}office:1.0" xmlns:draw="${O}drawing:1.0" xmlns:text="${O}text:1.0" xmlns:style="${O}style:1.0" xmlns:presentation="${O}presentation:1.0"><office:automatic-styles><style:style style:name="dp2"><style:drawing-page-properties presentation:visibility="hidden"/></style:style></office:automatic-styles><office:body><office:presentation>${pages}</office:presentation></office:body></office:document-content>`,
      ...more,
    });

  it('reads visible slides, without speaker notes', () => {
    expect(
      texts(
        odp(
          '<draw:page draw:style-name="dp1"><draw:frame><text:p>A<text:s text:c="2"/><text:span>b</text:span><text:line-break/>c</text:p><text:list><text:list-item><text:p>item</text:p></text:list-item></text:list></draw:frame><presentation:notes><text:p>note</text:p></presentation:notes></draw:page>' +
            '<draw:page draw:style-name="dp2"><text:p>hidden</text:p></draw:page><draw:page><text:p>Last</text:p><draw:frame presentation:class="footer"><text:p>Footer</text:p></draw:frame></draw:page>',
        ),
      ),
    ).toEqual(['A b c', 'item', 'Last']);
  });

  it('explains a password', () => {
    const manifest = `<m:manifest xmlns:m="${O}manifest:1.0"><m:file-entry><m:encryption-data/></m:file-entry></m:manifest>`;
    expect(() => texts(odp('', { 'META-INF/manifest.xml': manifest }))).toThrow(/has a password/);
  });
});

it('explains slideshows it cannot read', () => {
  expect(() => texts(strToU8('not a zip'))).toThrow(/can't be read/);
  expect(() => texts(zip({ a: 'b' }))).toThrow(/can't be read/);
  expect(() => texts(Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0))).toThrow(/old \.ppt format/);
});
