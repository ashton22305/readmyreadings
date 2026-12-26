import type { Line } from './lines';

/** A page's lines that run in one direction, and how tall the page is that way up. */
export interface Layer {
  lines: Line[];
  height: number;
}

/** The part of a page, at the top and the bottom, where headers and footers are. */
const EDGE = 0.12;

const isPageNumber = (text: string) => /^\W*(?:\d{1,6}|[ivxlc]{1,7})\W*$/i.test(text);
const hasWords = (text: string) => (text.match(/\p{L}/gu)?.length ?? 0) >= 3;

const ROMAN: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100 };
function fromRoman(text: string): number {
  const values = Array.from(text.toLowerCase(), (letter) => ROMAN[letter] ?? 0);
  return values.reduce((sum, value, i) => sum + (value < (values[i + 1] ?? 0) ? -value : value), 0);
}

/** What a line says apart from the page number: the same on every page if the number goes up with the pages. */
function patterns(text: string, page: number): string[] {
  const roman = isPageNumber(text) && /[ivxlc]+/i.exec(text)?.[0];
  if (roman) return [`roman ${fromRoman(roman) - page}`];
  const counted = [...text.matchAll(/\d{1,6}/g)].map(
    (n) => `${text.slice(0, n.index)}#${Number(n[0]) - page}#${text.slice(n.index + n[0].length)}`,
  );
  if (hasWords(text)) return [text, ...counted];
  return isPageNumber(text) ? counted : [];
}

/**
 * Leave out headers, footers and page numbers: lines near the edge of the page that say the same in the same
 * place on other pages, but for a number that goes up with the pages.
 */
export function withoutRunningLines(pages: Layer[], bodySize: number): Layer[] {
  interface Place {
    page: number;
    y: number;
  }
  const places = new Map<string, Place[]>();
  const edges = pages.map(({ lines, height }) =>
    lines.filter((line) => line.y < height * EDGE || line.y - line.size > height * (1 - EDGE)),
  );
  edges.forEach((lines, page) => {
    for (const line of lines)
      for (const pattern of patterns(line.text, page))
        places.set(pattern, [...(places.get(pattern) ?? []), { page, y: line.y }]);
  });
  const pagesWith = (found: Place[] | undefined, line: Line) =>
    new Set(found?.filter((p) => Math.abs(p.y - line.y) < line.size * 0.6).map((p) => p.page)).size;

  /** On how many pages a line has to be. Slides can share a title, and a table can end in a number, so those need more. */
  const enoughFor = (line: Line) => {
    if (line.size > bodySize * 1.15) return Math.max(3, pages.length / 2);
    return hasWords(line.text) ? 2 : Math.min(3, pages.length);
  };
  const running = new Set<Line>();
  edges.forEach((lines, page) => {
    for (const line of lines)
      if (patterns(line.text, page).some((p) => pagesWith(places.get(p), line) >= Math.max(2, enoughFor(line))))
        running.add(line);
  });

  // A header that names the section may be on one page only. It's still where the other headers are.
  const slots = new Map<string, Set<number>>();
  const slotOf = (line: Line) => `${Math.round(line.y)} ${Math.round(line.size * 2)}`;
  edges.forEach((lines, page) => {
    for (const line of lines)
      if (running.has(line)) slots.set(slotOf(line), (slots.get(slotOf(line)) ?? new Set()).add(page));
  });
  const enoughPages = Math.max(3, pages.length / 3);
  for (const line of edges.flat()) if ((slots.get(slotOf(line))?.size ?? 0) >= enoughPages) running.add(line);

  const left = pages.map((page) => ({ ...page, lines: page.lines.filter((line) => !running.has(line)) }));
  return left.some((page) => page.lines.length) ? left : pages;
}
