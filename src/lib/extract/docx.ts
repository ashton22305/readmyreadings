import { toReading, type Reading } from '../reading/types';
import { attribute, child, childElements, isOldOrLocked, officeLinks, parseXml, unzipOne } from './zip';

const DAMAGED = "This Word document can't be read. It may be damaged.";
const OLD_OR_LOCKED =
  'This Word document has a password or is in the old .doc format. Save it as a .docx without a password.';

/** Parts of a document that aren't its visible text: deleted and moved-away text, and pronunciation guides. */
const NOT_TEXT = new Set(['del', 'moveFrom', 'rt']);

function isHidden(run: Element): boolean {
  const properties = child(run, 'rPr');
  const vanish = properties && child(properties, 'vanish');
  return !!vanish && !['0', 'false', 'off'].includes(attribute(vanish, 'val') ?? '');
}

/** Elements that stand for a character. */
const CHARACTERS = new Map([
  ['tab', ' '],
  ['br', ' '],
  ['cr', ' '],
  ['noBreakHyphen', '-'],
]);

/** The text of every paragraph in the document, in order. Table cells and text boxes are paragraphs like any other. */
function paragraphsOf(root: Element): string[] {
  const paragraphs: { text: string }[] = [];
  const visit = (el: Element, paragraph: { text: string } | undefined) => {
    if (el.localName === 'p') {
      const inner = { text: '' };
      paragraphs.push(inner);
      for (const c of childElements(el)) visit(c, inner);
      return;
    }
    const characters = el.localName === 't' ? el.textContent : CHARACTERS.get(el.localName);
    if (characters !== undefined) {
      if (paragraph) paragraph.text += characters;
      return;
    }
    if (el.localName === 'AlternateContent') {
      // The same content twice, for newer and older versions of Word.
      const version = child(el, 'Choice') ?? child(el, 'Fallback');
      if (version) visit(version, paragraph);
      return;
    }
    if (NOT_TEXT.has(el.localName) || (el.localName === 'r' && isHidden(el))) return;
    for (const c of childElements(el)) visit(c, paragraph);
  };
  visit(root, undefined);
  return paragraphs.map((p) => p.text.replace(/\s+/g, ' ').trim());
}

/** Word documents (.docx): the text of the body, as written. Headers, footers, footnotes and comments are separate parts and aren't read. */
export function extractDocx(fileName: string, bytes: Uint8Array): Reading {
  if (isOldOrLocked(bytes)) throw new Error(OLD_OR_LOCKED);
  try {
    // The main part is nearly always word/document.xml, but the package says where it really is.
    const name = officeLinks(bytes, '').find((l) => l.type === 'officeDocument')?.path ?? 'word/document.xml';
    return toReading(fileName, paragraphsOf(parseXml(unzipOne(bytes, name))));
  } catch (cause) {
    throw new Error(DAMAGED, { cause });
  }
}
