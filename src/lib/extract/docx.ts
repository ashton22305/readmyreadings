import { unzipSync } from 'fflate';
import { toReading, type Reading } from '../reading/types';

/** Far more text than any real document has; a file that unpacks to more is broken or a trick. */
const MAX_XML_BYTES = 100_000_000;

const DAMAGED = "This Word document can't be read. It may be damaged.";
const OLD_OR_LOCKED = 'This Word document has a password or is in the old .doc format. Save it as a .docx without a password.';

/** Parts of a document that aren't its visible text: deleted and moved-away text, and pronunciation guides. */
const NOT_TEXT = new Set(['del', 'moveFrom', 'rt']);

const childElements = (el: Element) => [...el.childNodes].filter((n): n is Element => n.nodeType === 1);
const child = (el: Element, name: string) => childElements(el).find((c) => c.localName === name);

/** An XML attribute whatever its namespace prefix, such as "w:val". */
const attribute = (el: Element, name: string) => [...el.attributes].find((a) => a.localName === name)?.value;

function isHidden(run: Element): boolean {
  const properties = child(run, 'rPr');
  const vanish = properties && child(properties, 'vanish');
  return !!vanish && !['0', 'false', 'off'].includes(attribute(vanish, 'val') ?? '');
}

/** The text of every paragraph in the document, in order. Table cells and text boxes are paragraphs like any other. */
function paragraphsOf(root: Element): string[] {
  const paragraphs: { text: string }[] = [];
  const visit = (el: Element, paragraph: { text: string } | undefined) => {
    switch (el.localName) {
      case 'p': {
        const inner = { text: '' };
        paragraphs.push(inner);
        for (const c of childElements(el)) visit(c, inner);
        return;
      }
      case 't':
        if (paragraph) paragraph.text += el.textContent ?? '';
        return;
      case 'tab':
      case 'br':
      case 'cr':
        if (paragraph) paragraph.text += ' ';
        return;
      case 'noBreakHyphen':
        if (paragraph) paragraph.text += '-';
        return;
      case 'AlternateContent': {
        // The same content twice, for newer and older versions of Word.
        const version = child(el, 'Choice') ?? child(el, 'Fallback');
        if (version) visit(version, paragraph);
        return;
      }
    }
    if (NOT_TEXT.has(el.localName) || (el.localName === 'r' && isHidden(el))) return;
    for (const c of childElements(el)) visit(c, paragraph);
  };
  visit(root, undefined);
  return paragraphs.map((p) => p.text.replace(/\s+/g, ' ').trim());
}

function parseXml(bytes: Uint8Array): Element {
  const xml = new DOMParser().parseFromString(new TextDecoder().decode(bytes), 'application/xml');
  const root = xml.documentElement;
  if (!root || xml.getElementsByTagName('parsererror').length) throw new Error('Invalid XML');
  return root;
}

/** Word documents (.docx): the text of the body, as written. Headers, footers, footnotes and comments are separate parts and aren't read. */
export function extractDocx(fileName: string, bytes: Uint8Array): Reading {
  // The container used by .doc, and by .docx with a password.
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) throw new Error(OLD_OR_LOCKED);
  try {
    const unzip = (name: string) =>
      unzipSync(bytes, { filter: (f) => f.name === name && f.originalSize <= MAX_XML_BYTES })[name];
    // The main part is nearly always word/document.xml, but the package says where it really is.
    const links = unzip('_rels/.rels');
    const main = links && childElements(parseXml(links)).find((r) => attribute(r, 'Type')?.endsWith('/officeDocument'));
    const body = unzip((main && attribute(main, 'Target')?.replace(/^\//, '')) ?? 'word/document.xml');
    if (!body) throw new Error('No document in the file');
    return toReading(fileName, paragraphsOf(parseXml(body)));
  } catch (cause) {
    throw new Error(DAMAGED, { cause });
  }
}
