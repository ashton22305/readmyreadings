import { must } from '../must';
import { toReading, type Reading } from '../reading/types';
import { utf16Kind } from './text';
import { attribute, child, childElements, parseXml, resolvePath, unzip, unzipOne } from './zip';

const DAMAGED = "This EPUB can't be read. It may be damaged.";

/** A book whose text is encrypted, so only the shop's own reader can open it. */
class ProtectedError extends Error {
  override message = "This book is copy-protected, so it can't be opened here.";
}

/** Elements that start a new paragraph. */
const BLOCKS = new Set(
  (
    'address article aside blockquote body caption center dd details div dl dt figcaption figure footer form h1 h2 h3 h4 h5 h6 ' +
    'header hr li main nav ol p pre section summary table tbody td tfoot th thead tr ul'
  ).split(' '),
);
/** Elements whose contents aren't text on the page. */
const NOT_TEXT = new Set([
  'head',
  'script',
  'style',
  'template',
  'noscript',
  'rt',
  'rp',
  'audio',
  'video',
  'object',
  'iframe',
]);

/** What a book calls its page numbers, its notes and the markers that point to them. */
const NOT_READ = /^(?:doc-)?(?:pagebreak|noteref|footnotes?|endnotes?|rearnotes?)$/;

function isNoteOrPageNumber(el: Element): boolean {
  const kinds = `${attribute(el, 'type') ?? ''} ${el.getAttribute('epub:type') ?? ''} ${el.getAttribute('role') ?? ''}`;
  if (kinds.split(/\s+/).some((kind) => NOT_READ.test(kind))) return true;
  // Older books only raise the marker and link it to the note.
  const name = el.localName.toLowerCase();
  if ((name !== 'sup' && name !== 'a') || !/^\s*[[(]?(?:\d{1,4}|[*†‡§¶‖]+)[\])]?\s*$/.test(el.textContent))
    return false;
  const [outer, inner] = name === 'a' ? [el, el.getElementsByTagName('sup')[0]] : [el.getElementsByTagName('a')[0], el];
  return !!inner && !!outer?.getAttribute('href')?.includes('#');
}

/** The text of a page, split into paragraphs wherever the page starts a new block. */
function paragraphsOf(root: Element): string[] {
  const paragraphs: string[] = [];
  let text = '';
  const endParagraph = () => {
    paragraphs.push(text.replace(/\s+/g, ' ').trim());
    text = '';
  };
  const visit = (node: Node) => {
    if (node.nodeType === 3 || node.nodeType === 4) text += node.nodeValue ?? '';
    if (node.nodeType !== 1) return;
    const el = node as Element;
    const name = el.localName.toLowerCase();
    if (NOT_TEXT.has(name) || el.hasAttribute('hidden') || isNoteOrPageNumber(el)) return;
    if (name === 'br') text += ' ';
    const isBlock = BLOCKS.has(name);
    if (isBlock) endParagraph();
    for (const c of [...el.childNodes]) visit(c);
    if (isBlock) endParagraph();
  };
  visit(root);
  endParagraph();
  return paragraphs;
}

/** Text in the encoding the file declares; nearly always UTF-8. */
function decode(bytes: Uint8Array): string {
  const start = new TextDecoder('latin1').decode(bytes.subarray(0, 200));
  const declared = /^[^<]*<\?xml[^>]*\sencoding=["']([\w-]+)["']/.exec(start)?.[1];
  try {
    return new TextDecoder(utf16Kind(bytes) ?? declared).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

/** Elements that swallow the text after them when a browser's HTML reader meets one closed the XHTML way, as in "<title/>". */
const SELF_CLOSED = /<(title|script|style|template|noscript|iframe|audio|video|object|textarea)\b([^<>]*)\/>/gi;

/** A page of the book. Pages should be strict XHTML, but many aren't, so fall back to reading them as a browser would. */
function parsePage(bytes: Uint8Array): Element {
  const source = decode(bytes);
  const page = new DOMParser().parseFromString(source, 'application/xhtml+xml');
  if (!page.getElementsByTagName('parsererror').length) return page.documentElement;
  return new DOMParser().parseFromString(source.replace(SELF_CLOSED, '<$1$2></$1>'), 'text/html').documentElement;
}

/** EPUB books: the text of every page, in the book's own order, without its notes and page numbers. */
export function extractEpub(fileName: string, bytes: Uint8Array): Reading {
  try {
    const CONTAINER = 'META-INF/container.xml';
    const ENCRYPTION = 'META-INF/encryption.xml';
    const start = unzip(bytes, [CONTAINER, ENCRYPTION]);
    const rootfile = parseXml(must(start[CONTAINER], CONTAINER)).getElementsByTagNameNS('*', 'rootfile')[0];
    const packagePath = rootfile?.getAttribute('full-path');
    if (!packagePath) throw new Error('No package in the book');

    const book = parseXml(unzipOne(bytes, packagePath));
    // A book can also list pictures as pages. They have no text.
    const files = new Map(
      childElements(must(child(book, 'manifest'), 'manifest'))
        .filter((item) => !/^(?:image|audio|video)\//.test(attribute(item, 'media-type') ?? ''))
        .map((item) => [attribute(item, 'id'), resolvePath(packagePath, attribute(item, 'href') ?? '')]),
    );
    const pages = childElements(must(child(book, 'spine'), 'spine'))
      .map((item) => files.get(attribute(item, 'idref')))
      .filter((path) => path !== undefined);

    // Fonts are often encrypted in books that anyone can read; pages aren't.
    if (start[ENCRYPTION]) {
      const locked = [...parseXml(start[ENCRYPTION]).getElementsByTagNameNS('*', 'CipherReference')];
      if (locked.some((ref) => pages.includes(resolvePath('', ref.getAttribute('URI') ?? ''))))
        throw new ProtectedError();
    }

    const contents = unzip(bytes, pages);
    if (pages.length && !pages.some((path) => contents[path])) throw new Error('No pages in the book');
    return toReading(
      fileName,
      pages.flatMap((path) => (contents[path] ? paragraphsOf(parsePage(contents[path])) : [])),
    );
  } catch (cause) {
    if (cause instanceof ProtectedError) throw cause;
    throw new Error(DAMAGED, { cause });
  }
}
