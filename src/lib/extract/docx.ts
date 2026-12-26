import { toReading, type Reading } from '../reading/types';
import { attribute, child, childElements, isOldOrLocked, officeLinks, parseXml, unzip } from './zip';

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

/** Word documents (.docx): the text of the body, as written. Headers, footers, footnotes and comments are separate parts and aren't read. */
export function extractDocx(fileName: string, bytes: Uint8Array): Reading {
  if (isOldOrLocked(bytes)) throw new Error(OLD_OR_LOCKED);
  try {
    // The main part is nearly always word/document.xml, but the package says where it really is.
    const name = officeLinks(bytes, '').find((l) => l.type === 'officeDocument')?.path ?? 'word/document.xml';
    const body = unzip(bytes, [name])[name];
    if (!body) throw new Error('No document in the file');
    return toReading(fileName, paragraphsOf(parseXml(body)));
  } catch (cause) {
    throw new Error(DAMAGED, { cause });
  }
}
