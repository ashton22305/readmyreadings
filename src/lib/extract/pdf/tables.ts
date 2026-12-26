import { groupRows, median, mergeLines, type Line } from './lines';

/** Fewest rows, and cells in a row, that make a table. */
const MIN_ROWS = 3;
const MIN_CELLS = 3;
/** Text this long at the start or end of nearly every row is a column of prose beside something else. */
const PROSE = 25;
/** The most rows in a row that can have fewer cells: a subheading, or a label that takes a few lines. */
const MAX_BETWEEN = 3;

const letters = (line: Line) => line.text.length;
const isRowOfCells = (row: Line[]) => row.length >= MIN_CELLS && median(row.map(letters)) < 20;

const isHeading = (row: Line[], below: Line[]) =>
  row.length > 1 &&
  row.every((cell) => letters(cell) < PROSE * 1.5) &&
  (below[0]?.y ?? Infinity) - (row[0]?.y ?? 0) < (row[0]?.size ?? 0) * 2;

function isTable(rows: Line[][]): boolean {
  const full = rows.filter(isRowOfCells);
  const lengthOf = (end: 0 | -1) => median(full.map((row) => row.at(end)?.text.length ?? 0));
  // A long first cell is a label if some are short, but text in a column nearly always fills it.
  const firsts = full.map((row) => row[0]?.text.length ?? 0);
  return full.length >= MIN_ROWS && (lengthOf(0) < PROSE || Math.min(...firsts) < PROSE / 2) && lengthOf(-1) < PROSE;
}

/** The tables among these lines, each as its rows: several rows one after another with short cells side by side. */
export function findTables(lines: Line[]): Line[][][] {
  const rows = groupRows(lines);
  const tables: Line[][][] = [];
  let start = -1;
  let last = -1;
  const close = () => {
    if (start >= 0 && isTable(rows.slice(start, last + 1))) {
      // Headings can have fewer cells than the rows under them.
      const top = Math.max(0, start - MAX_BETWEEN);
      while (start > top && isHeading(rows[start - 1] ?? [], rows[start] ?? [])) start--;
      tables.push(rows.slice(start, last + 1));
    }
    start = -1;
  };
  rows.forEach((row, i) => {
    if (isRowOfCells(row)) {
      if (start < 0) start = i;
      last = i;
    } else if (start >= 0 && (i - last > MAX_BETWEEN || row.some((cell) => letters(cell) > PROSE * 2))) {
      close();
    }
  });
  close();
  return tables;
}

/** A row of a table as one line that remembers its cells. */
export const toRow = (cells: Line[]): Line => ({ ...mergeLines(cells), cells });
