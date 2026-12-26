/**
 * Rebuilds paragraphs from the scattered pieces of text in a PDF:
 *
 *   pieces ─► lines ─► columns, in reading order ─► paragraphs
 *
 * What would interrupt a listener is left out: headers, footers, page numbers, and notes with their markers.
 * Words split over two lines are mended, and so are paragraphs that plainly run on to the next column or page.
 */
import { findGutter, splitColumns } from './columns';
import { commonSize, joinPieces, makeLine, mostCommon, tally, type Line, type TextItem } from './lines';
import { withoutMarkers, withoutNotes } from './notes';
import { groupParagraphs, measureLeading } from './paragraphs';
import { withoutRunningLines, type Layer } from './running';
import { lineJoiner } from './words';

export interface PageText {
  width: number;
  height: number;
  items: TextItem[];
  /** Whether each item is a whole line already, as on a scanned page, so that neighbours mustn't be joined. */
  wholeLines?: boolean;
}

export function layOutPages(pages: PageText[]): string[] {
  const bodySize = commonSize(pages.flatMap((page) => page.items));
  // Text at an angle, such as a sideways table or a stamp up the margin, is laid out by itself, after the rest of its page.
  const layers = leaveOutRunningLines(
    pages.map((page) =>
      layersOf(page).map(({ items, height }) => ({
        lines: page.wholeLines ? items.map((item) => makeLine([item])) : joinPieces(items, bodySize),
        height,
      })),
    ),
    bodySize,
  );
  const gutters = usualGutters(layers.map(([main]) => main?.lines ?? []));
  const columns = layers.flatMap((layer, page) => {
    const all = layer.flatMap(({ lines }) => lines);
    const pageText = all.map((line) => line.text).join('\n');
    // Tables and references can hold more text than the rest, so go by lines long enough to be prose.
    const mainSize = Math.max(bodySize, commonSize(all.filter((line) => line.text.length >= 40)));
    return layer
      .flatMap(({ lines }) => splitColumns(lines, gutters[page % 2]))
      .map((lines) => withoutNotes(lines, pageText, mainSize).map(withoutMarkers))
      .filter((lines) => lines.length);
  });
  const leading = measureLeading(columns);
  const paragraphs = joinRunOns(
    columns.flatMap((lines) => groupParagraphs(lines, leading, bodySize)),
    bodySize,
  );
  const join = lineJoiner(columns.flatMap((lines) => lines.map((line) => line.text)));
  return paragraphs.map((lines) => join(lines.map((line) => line.text)));
}

/** Compare the text that runs each way with the same on the other pages. */
function leaveOutRunningLines(pages: Layer[][], bodySize: number): Layer[][] {
  const directions = Math.max(0, ...pages.map((layers) => layers.length));
  const none: Layer = { lines: [], height: 0 };
  const cleaned = Array.from({ length: directions }, (_, i) =>
    withoutRunningLines(
      pages.map((layers) => layers[i] ?? none),
      bodySize,
    ),
  );
  const isEmpty = !cleaned.flat().some(({ lines }) => lines.length);
  return isEmpty ? pages : pages.map((layers, page) => layers.map((layer, i) => cleaned[i]?.[page] ?? layer));
}

/** How many paragraphs, such as a table's rows, can come between the two parts of one. */
const MAX_BETWEEN = 80;

/**
 * Join a paragraph cut off by the end of a column or page to the rest of it, which starts in the middle of a
 * sentence. A table, caption or box between the two is read after it.
 */
function joinRunOns(paragraphs: Line[][], bodySize: number): Line[][] {
  const joined = [...paragraphs];
  for (let i = 0; i < joined.length; i++) {
    const paragraph = joined[i] ?? [];
    const last = paragraph.at(-1);
    if (!last || last.cells || last.text.length < 20 || ENDED.test(last.text)) continue;
    // Only the main text is interrupted by other things.
    const isMain = last.size >= bodySize * 0.93 && !isCaption(paragraph);
    const between = isMain ? joined.slice(i + 1, i + MAX_BETWEEN).findIndex((other) => !isAside(other, last)) : 0;
    const next = i + 1 + Math.max(0, between);
    const rest = joined[next] ?? [];
    if (!goesOnFrom(last, rest[0])) continue;
    joined[i] = [...paragraph, ...rest];
    joined.splice(next, 1);
    // It may go on further still.
    i--;
  }
  return joined;
}

const isCaption = (paragraph: Line[]) => CAPTION.test(paragraph[0]?.text ?? '');

/** Is this a table, a caption, or small text, rather than more of the main text? */
const isAside = (paragraph: Line[], main: Line) =>
  isCaption(paragraph) || paragraph.every((line) => line.cells ?? line.size < main.size * 0.93);

const goesOnFrom = (last: Line, first: Line | undefined) =>
  !!first && !first.cells && Math.abs(last.size - first.size) <= last.size * 0.07 && /^\p{Ll}/u.test(first.text);

const ENDED = /[.!?:;][)\]”’"']*$/;
const CAPTION = /^(?:table|figure|fig\.|chart|box|exhibit)\s*\d/i;

/** The page's text for each direction it runs in, turned upright, with the main direction first. */
function layersOf({ width, height, items }: PageText): { items: TextItem[]; height: number }[] {
  const letters = new Map<number, number>();
  for (const item of items) tally(letters, item.angle, item.text.length);
  const upright = (item: TextItem): TextItem => {
    const { x, y, angle } = item;
    if (angle === 90) return { ...item, x: y, y: width - x };
    if (angle === 180) return { ...item, x: width - x, y: height - y };
    if (angle === 270) return { ...item, x: height - y, y: x };
    return item;
  };
  return [...letters]
    .sort((a, b) => b[1] - a[1])
    .map(([angle]) => ({
      items: items.filter((item) => item.angle === angle).map(upright),
      height: angle % 180 ? width : height,
    }));
}

/** Where most pages divide their columns, if they do: left and right pages can differ. */
function usualGutters(pages: Line[][]): number[][] {
  const found = pages.map((lines) => findGutter(lines));
  return [0, 1].map((side) => {
    const own = found.filter((x, i): x is number => i % 2 === side && x !== undefined);
    const counts = new Map<number, number>();
    for (const x of own) tally(counts, Math.round(x));
    const usual = mostCommon(counts);
    return usual !== undefined && own.length > Math.ceil(pages.length / 2) / 2 ? [usual] : [];
  });
}
