import { must } from '../must';
import { toReading, type Reading } from '../reading/types';
import { attribute, child, childElements, isOldOrLocked, officeLinks, parseXml, unzip, unzipOne } from './zip';

const DAMAGED = "This slideshow can't be read. It may be damaged.";
const OLD_OR_LOCKED =
  'This slideshow has a password or is in the old .ppt format. Save it as a .pptx without a password.';

/** A slideshow whose contents are encrypted. PowerPoint's are caught by `isOldOrLocked`. */
class LockedError extends Error {
  override message = 'This slideshow has a password. Save it without one to open it here.';
}

const tidy = (text: string) => text.replace(/\s+/g, ' ').trim();

type OpenLink = (id: string | undefined) => Element | undefined;

/** A SmartArt diagram is kept in two files: its content, and usually a drawing of it, in the order it's drawn. */
function openDiagram(ids: Element, openLink: OpenLink): Element | undefined {
  const content = openLink(attribute(ids, 'dm'));
  const link = content?.getElementsByTagNameNS('*', 'dataModelExt')[0];
  const drawing = link && openLink(attribute(link, 'relId'));
  return drawing?.textContent.trim() ? drawing : content;
}

function powerPointText(el: Element): string {
  if (el.localName === 't') return el.textContent;
  return el.localName === 'br' ? ' ' : '';
}

/** Places for what is on every slide: footer, slide number and date. */
const RUNNING = new Set(['ftr', 'sldNum', 'dt', 'hdr']);

function isRunning(shape: Element): boolean {
  const about = child(shape, 'nvSpPr');
  const own = about && child(about, 'nvPr');
  const place = own && child(own, 'ph');
  return !!place && RUNNING.has(attribute(place, 'type') ?? '');
}

/**
 * The text of every paragraph on a PowerPoint slide, in the order the slide stores them.
 * `openLink` opens another file the slide links to.
 */
function powerPointParagraphs(slide: Element, openLink: OpenLink): string[] {
  const paragraphs: { text: string }[] = [];
  const visit = (el: Element, paragraph: { text: string } | undefined) => {
    if (el.localName === 'AlternateContent') {
      // The same content twice, for newer and older versions of PowerPoint.
      const version = child(el, 'Choice') ?? child(el, 'Fallback');
      if (version) visit(version, paragraph);
      return;
    }
    if (el.localName === 'sp' && isRunning(el)) return;
    if (el.localName === 'relIds') {
      const diagram = openDiagram(el, openLink);
      if (diagram) visit(diagram, undefined);
      return;
    }
    if (el.localName === 'p') {
      const inner = { text: '' };
      paragraphs.push(inner);
      for (const c of childElements(el)) visit(c, inner);
      return;
    }
    if (paragraph) paragraph.text += powerPointText(el);
    for (const c of childElements(el)) visit(c, paragraph);
  };
  visit(slide, undefined);
  return paragraphs.map((p) => tidy(p.text));
}

function extractPowerPoint(bytes: Uint8Array, presentation: string): string[] {
  const list = child(parseXml(unzipOne(bytes, presentation)), 'sldIdLst');
  const links = new Map(officeLinks(bytes, presentation).map((l) => [l.id, l.path]));
  // Each entry has its own "id" as well as the "r:id" that links to the slide.
  const paths = (list ? childElements(list) : [])
    .map((entry) => [...entry.attributes].find((a) => a.localName === 'id' && a.name.includes(':'))?.value)
    .map((id) => links.get(id ?? ''))
    .filter((path) => path !== undefined);
  const files = unzip(bytes, paths);
  if (paths.length && !paths.some((path) => files[path])) throw new Error('No slides in the file');
  return paths.flatMap((slidePath) => {
    const slide = files[slidePath] && parseXml(files[slidePath]);
    const hidden = slide && ['0', 'false'].includes(attribute(slide, 'show') ?? '');
    if (!slide || hidden) return [];
    const openLink = (id: string | undefined) => {
      const path = officeLinks(bytes, slidePath).find((l) => l.id === id)?.path;
      const file = path && unzip(bytes, [path])[path];
      return file ? parseXml(file) : undefined;
    };
    return powerPointParagraphs(slide, openLink);
  });
}

/** Parts of an OpenDocument slide that aren't text on it. */
const NOT_ON_SLIDE = new Set(['notes', 'annotation', 'forms', 'title', 'desc', 'event-listeners']);

/** The text of every paragraph on an OpenDocument slide, in the order the slide stores them. */
function openDocumentParagraphs(page: Element): string[] {
  const paragraphs: { text: string }[] = [];
  const visit = (node: Node, paragraph: { text: string } | undefined) => {
    if (node.nodeType === 3 && paragraph) paragraph.text += node.nodeValue ?? '';
    if (node.nodeType !== 1) return;
    const name = (node as Element).localName;
    if (NOT_ON_SLIDE.has(name)) return;
    if (/^(?:footer|page-number|date-time|header)$/.test(attribute(node as Element, 'class') ?? '')) return;
    let inside = paragraph;
    if (name === 'p' || name === 'h') {
      inside = { text: '' };
      paragraphs.push(inside);
    } else if (paragraph && ['s', 'tab', 'line-break'].includes(name)) paragraph.text += ' ';
    for (const c of [...node.childNodes]) visit(c, inside);
  };
  for (const c of childElements(page)) visit(c, undefined);
  return paragraphs.map((p) => tidy(p.text));
}

function extractOpenDocument(content: Uint8Array): string[] {
  const root = parseXml(content);
  const hiddenStyles = new Set(
    [...root.getElementsByTagNameNS('*', 'drawing-page-properties')]
      .filter((p) => attribute(p, 'visibility') === 'hidden')
      .map((p) => attribute(p.parentNode as Element, 'name')),
  );
  return [...root.getElementsByTagNameNS('*', 'page')]
    .filter((page) => !hiddenStyles.has(attribute(page, 'style-name')))
    .flatMap(openDocumentParagraphs);
}

/** Slideshows (.pptx and .odp): the text on each slide. Hidden slides, speaker notes, footers and slide numbers aren't read. */
export function extractSlides(fileName: string, bytes: Uint8Array): Reading {
  if (isOldOrLocked(bytes)) throw new Error(OLD_OR_LOCKED);
  try {
    const presentation = officeLinks(bytes, '').find((l) => l.type === 'officeDocument')?.path;
    if (presentation) return toReading(fileName, extractPowerPoint(bytes, presentation));
    const files = unzip(bytes, ['content.xml', 'META-INF/manifest.xml']);
    const manifest = files['META-INF/manifest.xml'];
    if (manifest && parseXml(manifest).getElementsByTagNameNS('*', 'encryption-data').length) throw new LockedError();
    return toReading(fileName, extractOpenDocument(must(files['content.xml'], 'content.xml')));
  } catch (cause) {
    if (cause instanceof LockedError) throw cause;
    throw new Error(DAMAGED, { cause });
  }
}
