import { unzipSync } from 'fflate';
import { must } from '../must';

/** Far more text than any real document has; a file that unpacks to more is broken or a trick. */
const MAX_BYTES = 100_000_000;

/** Unpack these files from a zip. Ones that aren't there are left out of the result. */
export function unzip(bytes: Uint8Array, names: string[]): Record<string, Uint8Array> {
  const wanted = new Set(names);
  let total = 0;
  return unzipSync(bytes, {
    filter: (file) => {
      if (!wanted.has(file.name)) return false;
      total += file.originalSize;
      if (total > MAX_BYTES) throw new Error('Too much to unpack');
      return true;
    },
  });
}

/** Whether a file is the container used by old Office formats (.doc, .ppt), and by new ones with a password. */
export const isOldOrLocked = (bytes: Uint8Array) =>
  bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;

/** The path in the zip that a link in another of its files points to, without any "#part". */
export function resolvePath(from: string, link: string): string {
  const path = new URL(link, `http://zip/${from}`).pathname.slice(1);
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/** One of a zip's files, which has to be there. */
export const unzipOne = (bytes: Uint8Array, name: string) => must(unzip(bytes, [name])[name], name);

export function parseXml(bytes: Uint8Array): Element {
  const xml = new DOMParser().parseFromString(new TextDecoder().decode(bytes), 'application/xml');
  const root = xml.documentElement as Element | null;
  if (!root || xml.getElementsByTagName('parsererror').length) throw new Error('Invalid XML');
  return root;
}

export const childElements = (el: Element) => [...el.childNodes].filter((n): n is Element => n.nodeType === 1);
export const child = (el: Element, name: string) => childElements(el).find((c) => c.localName === name);

/** An XML attribute whatever its namespace prefix, such as "w:val". */
export const attribute = (el: Element, name: string) => [...el.attributes].find((a) => a.localName === name)?.value;

/** Where an Office file's part links to. The package itself is the part "". */
export function officeLinks(bytes: Uint8Array, part: string): { id: string; type: string; path: string }[] {
  const folder = part.lastIndexOf('/') + 1;
  const name = `${part.slice(0, folder)}_rels/${part.slice(folder)}.rels`;
  const links = unzip(bytes, [name])[name];
  if (!links) return [];
  return childElements(parseXml(links))
    .filter((link) => attribute(link, 'TargetMode') !== 'External')
    .map((link) => ({
      id: attribute(link, 'Id') ?? '',
      type: (attribute(link, 'Type') ?? '').split('/').at(-1) ?? '',
      path: resolvePath(part, attribute(link, 'Target') ?? ''),
    }));
}
