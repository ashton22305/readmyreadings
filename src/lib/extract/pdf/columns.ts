import { groupRows, median, mergeLines, type Line } from './lines';
import { findTables, toRow } from './tables';

/** Fewest lines side by side that make columns. */
const MIN_LINES = 4;

/**
 * Split a page's lines into the order a person reads them: down each column, then on to the next.
 * Text as wide as both columns, such as a title or a table, is read where it comes between them.
 */
export function splitColumns(lines: Line[], usual: number[] = []): Line[][] {
  return split(lines, usual).map((part) => groupRows(part).map(mergeLines));
}

function split(lines: Line[], usual: number[]): Line[][] {
  if (!lines.length) return [];
  const tables = findTables(lines);
  const inTable = new Set(tables.flat(2));
  const text = lines.filter((line) => !inTable.has(line));
  const tableRows = tables.flat().map(toRow);
  const gutter = findGutter(text, usual);
  if (gutter === undefined) return [[...text, ...tableRows]];

  // Rows that cross the gap between the columns divide the page into bands, each read column by column.
  const parts: Line[][] = [];
  let wide: Line[] = [];
  let left: Line[] = [];
  let right: Line[] = [];
  const closeBand = () => {
    if (left.length && right.length) {
      if (wide.length) parts.push(wide);
      wide = [];
      parts.push(...split(left, []), ...split(right, []));
    } else {
      wide.push(...left, ...right);
    }
    left = [];
    right = [];
  };
  for (const row of groupRows([...text, ...tableRows])) {
    if (row.some((line) => line.cells ?? crosses(line, gutter))) {
      closeBand();
      wide.push(...row);
    } else {
      for (const line of row) (line.x1 <= gutter ? left : right).push(line);
    }
  }
  closeBand();
  if (wide.length) parts.push(wide);
  return parts;
}

const crosses = (line: Line, x: number) => line.x0 < x - 1 && line.x1 > x + 1;

/** The x just left of a right-hand column, if the lines are set in columns. */
export function findGutter(lines: Line[], usual: number[] = []): number | undefined {
  // Many lines of a right-hand column start at the same place.
  const starts = new Map<number, number>();
  for (const line of lines) {
    const x = Math.round(line.x0);
    starts.set(x, (starts.get(x) ?? 0) + 1);
  }
  let best: number | undefined;
  let bestScore = 0;
  for (const x of starts.keys()) {
    const here = (starts.get(x) ?? 0) + (starts.get(x - 1) ?? 0) + (starts.get(x + 1) ?? 0);
    if (here < MIN_LINES) continue;
    const score = scoreGutter(lines, x - 2);
    if (score > bestScore) [best, bestScore] = [x - 2, score];
  }
  // A page with a figure in one column may not show the gap clearly, so fall back on where the other pages have it.
  return best ?? usual.find((x) => lines.some((l) => l.x1 < x) && lines.some((l) => l.x0 > x));
}

/** How many lines are part of text in columns, if the columns were divided at x. */
function scoreGutter(lines: Line[], x: number): number {
  let score = 0;
  let left: Line[] = [];
  let right: Line[] = [];
  const closeBand = () => {
    if (isProse(left) ? isProse(right) || isColumns(right, left) : isProse(right) && isColumns(left, right))
      score += left.length + right.length;
    left = [];
    right = [];
  };
  for (const line of [...lines].sort((a, b) => a.y - b.y)) {
    if (crosses(line, x)) closeBand();
    else if (line.x1 <= x + 1) left.push(line);
    else right.push(line);
  }
  closeBand();
  return score;
}

/** Is the text beside this column more columns like it? */
function isColumns(lines: Line[], column: Line[]): boolean {
  return (
    lines.length >= column.length * 1.5 && widthOf(lines) > widthOf(column) * 1.7 && findGutter(lines) !== undefined
  );
}

const widthOf = (lines: Line[]) => Math.max(...lines.map((l) => l.x1)) - Math.min(...lines.map((l) => l.x0));

/** Running text mostly fills its column; table cells and labels don't. */
function isProse(column: Line[]): boolean {
  if (column.length < MIN_LINES) return false;
  const width = widthOf(column);
  const widths = column.map((l) => l.x1 - l.x0);
  return median(widths) > width * 0.6 && median(column.map((l) => l.text.length)) >= 15;
}
