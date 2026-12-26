/**
 * Rebuilds paragraphs from the scattered pieces of text in a PDF:
 *
 *   pieces ─► lines ─► columns, in reading order ─► paragraphs
 *
 * Nothing is left out, moved elsewhere or mended: page numbers, headers and footnotes are read where they are
 * on the page, and a paragraph that runs over to the next page or column is two.
 */
import { findGutter, splitColumns } from './columns';
import { commonSize, joinPieces, makeLine, mostCommon, tally, type Line, type TextItem } from './lines';
import { groupParagraphs, measureLeading } from './paragraphs';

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
  const layers = pages.map((page) =>
    layersOf(page).map((items) =>
      page.wholeLines ? items.map((item) => makeLine([item])) : joinPieces(items, bodySize),
    ),
  );
  const gutters = usualGutters(layers.map(([main]) => main ?? []));
  const columns = layers.flatMap((layer, page) => layer.flatMap((lines) => splitColumns(lines, gutters[page % 2])));
  const leading = measureLeading(columns);
  return columns.flatMap((lines) => groupParagraphs(lines, leading, bodySize));
}

/** The page's text for each direction it runs in, turned upright, with the main direction first. */
function layersOf({ width, height, items }: PageText): TextItem[][] {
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
    .map(([angle]) => items.filter((item) => item.angle === angle).map(upright));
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
