import { must } from '../../must';

export interface TextItem {
  /** A leading space means the PDF has a space before this piece. */
  text: string;
  /** Left end of the baseline, in points from the page's top left corner. */
  x: number;
  y: number;
  width: number;
  size: number;
  /** Direction the text runs, in degrees clockwise: 0, 90, 180 or 270. */
  angle: number;
}

/** Pieces of text that share a baseline, in the order they're read. */
export interface Line {
  items: TextItem[];
  text: string;
  x0: number;
  x1: number;
  y: number;
  size: number;
  /** The cells of a row in a table. */
  cells?: Line[];
}

/** The value carrying the most weight. */
export function mostCommon(counts: Map<number, number>): number | undefined {
  let best: number | undefined;
  let most = -Infinity;
  for (const [value, count] of counts) if (count > most) [best, most] = [value, count];
  return best;
}

export function tally(counts: Map<number, number>, value: number, weight = 1): void {
  counts.set(value, (counts.get(value) ?? 0) + weight);
}

export const median = (numbers: number[]) => [...numbers].sort((a, b) => a - b)[Math.floor(numbers.length / 2)] ?? 0;

export const roundSize = (size: number) => Math.round(size * 2) / 2;

/** The size most of the text is set in. */
export function commonSize(items: Iterable<{ text: string; size: number }>): number {
  const counts = new Map<number, number>();
  for (const { text, size } of items) tally(counts, roundSize(size), text.length);
  return mostCommon(counts) ?? 10;
}

export function makeLine(pieces: TextItem[]): Line {
  const items = [...pieces].sort((a, b) => a.x - b.x);
  const first = must(items[0], 'text in the line');
  const size = commonSize(items);
  // The line sits where its main text does, not its raised or lowered characters.
  const main = items.find((item) => Math.abs(item.size - size) <= 0.5) ?? first;
  let text = '';
  let end = first.x;
  for (const item of items) {
    const gap = item.x - end > Math.min(item.size, size) * 0.15;
    text += gap ? ` ${item.text}` : item.text;
    end = Math.max(end, item.x + item.width);
  }
  return { items, text: text.replace(/\s+/g, ' ').trim(), x0: first.x, x1: end, y: main.y, size };
}

export const mergeLines = (lines: Line[]): Line => {
  const [first, ...others] = lines;
  return first && !others.length ? first : makeLine(lines.flatMap((l) => l.items));
};

/** Sort into groups that share a baseline, give or take `tolerance` of the text size. */
function byBaseline<T extends { y: number; size: number }>(things: T[], tolerance: number): T[][] {
  const groups: T[][] = [];
  for (const thing of [...things].sort((a, b) => a.y - b.y)) {
    const group = groups.at(-1);
    const first = group?.[0];
    if (group && first && thing.y - first.y <= tolerance * Math.min(thing.size, first.size)) group.push(thing);
    else groups.push([thing]);
  }
  return groups;
}

/** Join neighbours on one baseline, unless the gap is too wide for a space between words. */
function chain(lines: Line[]): Line[] {
  const joined: Line[] = [];
  for (const row of byBaseline(lines, 0.15)) {
    let open: Line[] = [];
    let end = 0;
    for (const line of row.sort((a, b) => a.x0 - b.x0)) {
      const first = open[0];
      if (first && line.x0 - end > Math.min(line.size, first.size)) {
        joined.push(mergeLines(open));
        open = [];
      }
      end = open.length ? Math.max(end, line.x1) : line.x1;
      open.push(line);
    }
    if (open.length) joined.push(mergeLines(open));
  }
  return joined;
}

/** A large first letter beside several lines of text becomes the start of the first of them. */
function attachDropCaps(items: TextItem[], bodySize: number): TextItem[] {
  let result = items;
  for (const cap of items) {
    if (cap.size < bodySize * 1.8 || !/^["'“‘]?[A-Z]$/.test(cap.text.trim())) continue;
    const end = cap.x + cap.width;
    const beside = result
      .filter((i) => i.size < cap.size / 1.6 && i.y > cap.y - cap.size * 0.9 && i.y < cap.y + cap.size * 0.15)
      .filter((i) => i.x > end - i.size * 0.5 && i.x < end + i.size)
      .sort((a, b) => a.y - b.y);
    const first = beside[0];
    if (!first || beside.length < 2) continue;
    const widen = (i: TextItem) => ({ ...i, x: cap.x, width: i.width + i.x - cap.x });
    result = result
      .filter((i) => i !== cap)
      .map((i) => {
        if (i === first) return { ...widen(i), text: cap.text.trim() + i.text };
        return beside.includes(i) ? widen(i) : i;
      });
  }
  return result;
}

/** Text printed twice in nearly the same place, to make it look bold, is only said once. */
function withoutOverprint(items: TextItem[]): TextItem[] {
  const seen = new Map<string, TextItem[]>();
  return items.filter((item) => {
    const key = item.text.trim();
    const same = seen.get(key);
    if (same?.some((s) => Math.abs(s.x - item.x) < item.size * 0.15 && Math.abs(s.y - item.y) < item.size * 0.15))
      return false;
    if (same) same.push(item);
    else seen.set(key, [item]);
    return true;
  });
}

/** Join a page's text into stretches with no wide gap in them, superscripts and subscripts included. */
export function joinPieces(items: TextItem[], bodySize: number): Line[] {
  const pieces = attachDropCaps(withoutOverprint(items), bodySize);
  const lines = chain(pieces.map((item) => makeLine([item])));

  // Small text just above or below the baseline of bigger text belongs to it.
  const attached = new Map<Line, Line[]>();
  const hosts = [...lines].sort((a, b) => a.y - b.y);
  const left = lines.filter((small) => {
    let best: Line | undefined;
    let bestDistance = Infinity;
    for (const host of hosts) {
      if (host.y < small.y - host.size * 0.5) continue;
      if (host.y > small.y + host.size * 0.75) {
        if (host.y > small.y + 60) break;
        continue;
      }
      if (small.size >= host.size * 0.86 || small.text.length > 12 || Math.abs(host.y - small.y) < host.size * 0.05)
        continue;
      const apart = Math.max(small.x0 - host.x1, host.x0 - small.x1, 0);
      if (apart > host.size * 0.4) continue;
      const distance = apart + Math.abs(host.y - host.size * 0.3 - small.y);
      if (distance < bestDistance) [best, bestDistance] = [host, distance];
    }
    if (best) attached.set(best, [...(attached.get(best) ?? []), small]);
    return !best;
  });
  if (!attached.size) return lines;
  const withAttached = (line: Line): Line[] => [line, ...(attached.get(line) ?? []).flatMap(withAttached)];
  return chain(left.map((line) => mergeLines(withAttached(line))));
}

/** Everything across the page on one baseline, from top to bottom. */
export function groupRows(lines: Line[]): Line[][] {
  return byBaseline(lines, 0.3).map((row) => [...row].sort((a, b) => a.x0 - b.x0));
}
