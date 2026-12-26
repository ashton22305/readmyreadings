import { must } from '../../must';
import { hasLeader, isContentsEntry } from './words';
import { mostCommon, roundSize, tally, type Line } from './lines';

/** Marks that start an item in a list. */
const BULLET = /^[•●○▪■□◦‣⁃∙➢✓►]/;

const isNear = (a: number, b: number) => Math.abs(a - b) <= Math.max(a, b) * 0.07;

/** Are these set in the same size? A line can start with words in small capitals, so any of its words will do. */
const sameSize = (a: Line, b: Line) =>
  isNear(a.size, b.size) ||
  a.items.some((item) => item.text.trim().length > 2 && isNear(item.size, b.size)) ||
  b.items.some((item) => item.text.trim().length > 2 && isNear(item.size, a.size));

/** The distance between baselines in running text, for each size of text. */
export function measureLeading(columns: Line[][]): Map<number, number> {
  const counts = new Map<number, Map<number, number>>();
  for (const lines of columns) {
    let above: Line | undefined;
    for (const line of lines) {
      const size = roundSize(line.size);
      const step = above ? line.y - above.y : 0;
      if (above && roundSize(above.size) === size && step >= size * 0.8 && step <= size * 2.8) {
        const steps = counts.get(size) ?? new Map<number, number>();
        counts.set(size, steps);
        tally(steps, Math.round(step * 4) / 4, Math.min(line.text.length, above.text.length));
      }
      above = line;
    }
  }
  return new Map([...counts].map(([size, steps]) => [size, must(mostCommon(steps), 'line spacing')]));
}

/**
 * Group a column's lines into paragraphs, going only by how they're set on the page: the space between
 * them, the size of the text, indents, and lines that end early. What the words say plays no part.
 */
export function groupParagraphs(lines: Line[], leading: Map<number, number>, bodySize: number): Line[][] {
  const leadingOf = (line: Line) => leading.get(roundSize(line.size)) ?? line.size * 1.25;
  const close = (a: Line, b: Line) =>
    sameSize(a, b) && b.y - a.y < Math.max(leadingOf(a), leadingOf(b)) + a.size * 0.25;

  const lineAt = (index: number) => must(lines[index], 'line');

  /** The lines around this one that are set together with it. */
  const around = (index: number, reach: number) => {
    let from = index;
    let to = index;
    while (from > Math.max(0, index - reach) && close(lineAt(from - 1), lineAt(from))) from--;
    while (to < Math.min(lines.length - 1, index + reach) && close(lineAt(to), lineAt(to + 1))) to++;
    return lines.slice(from, to + 1);
  };

  /** Would the first word of the next line have fitted at the end of this one? Then this line ended early on purpose. */
  const endsEarly = (index: number) => {
    const line = lineAt(index);
    const next = lineAt(index + 1);
    const right = Math.max(...around(index, 5).map((l) => l.x1));
    const perLetter = (next.x1 - next.x0) / Math.max(next.text.length, 1);
    return right - line.x1 > (next.text.split(' ', 1)[0] ?? '').length * perLetter + line.size * 0.5;
  };

  /** Do entries here start at the margin with their other lines indented, as in a list of references? */
  const isHanging = (index: number) => {
    const near = around(index, 10);
    const margin = Math.min(...near.map((l) => l.x0));
    return near.filter((l) => l.x0 > margin + l.size * 0.6).length > near.length * 0.4;
  };

  const startsParagraph = (group: Line[], index: number) => {
    const line = lineAt(index);
    const above = lineAt(index - 1);
    if (!close(above, line) || line.cells || above.cells) return true;
    if (
      BULLET.test(line.text) ||
      isContentsEntry(above.text) ||
      hasLeader(line.text) ||
      (hasLeader(above.text) && endsEarly(index - 1))
    )
      return true;
    // Headings are often broken by hand, so only space or a change of size ends one.
    if (line.size > bodySize * 1.15) return false;
    if (endsEarly(index - 1)) return true;
    const indent = line.size * 0.6;
    if (line.x0 > above.x0 + indent) return !(group.length === 1 && (BULLET.test(above.text) || isHanging(index)));
    // Back out to the margin: usual after a paragraph's first line, otherwise the next entry.
    return line.x0 < above.x0 - indent && group.length > 1;
  };

  const groups: Line[][] = [];
  lines.forEach((line, i) => {
    const group = groups.at(-1);
    if (!group || startsParagraph(group, i)) groups.push([line]);
    else group.push(line);
  });
  return groups;
}
