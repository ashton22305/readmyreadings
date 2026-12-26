import { makeLine, type Line, type TextItem } from './lines';

const SYMBOLS = '*†‡§¶‖';
/** What marks a note: "1", "2,3", "4–6", "†" or "a". */
const MARKER = new RegExp(`^(?:[\\d${SYMBOLS}][\\d${SYMBOLS},–\\s-]*|[a-z](?:,\\s?[a-z])*,?)$`);
const SYMBOL_MARKER = new RegExp(`^[${SYMBOLS}]+$`);
const LEADING_SYMBOL = new RegExp(`^([${SYMBOLS}]{1,5})\\s?[^\\s${SYMBOLS}]`);
/** Symbols stuck to the end of a word. */
const STUCK_SYMBOLS = new RegExp(`(?<=[\\p{L}\\d.,;:!?)\\]”’"'])[${SYMBOLS}]+(?=[\\s,.;:)]|$)`, 'gu');

/** Single letters and units of length, which are raised to a power. */
const POWER_OF = /(?<!\p{L})(?:\p{L}|[cdkmnµμ]m|ft|in|yd|mi)$/u;

const isRaised = (item: TextItem, line: Line) =>
  item.size < line.size * 0.86 && line.y - item.y > line.size * 0.12 && MARKER.test(item.text.trim());

/** Does a raised marker after this text point to a note, rather than being part of it, as in "10²", "cm²" and "xⁿ"? */
function pointsToNote(before: string, marker: string, after: string): boolean {
  if (SYMBOL_MARKER.test(marker)) return true;
  const text = before.trimEnd();
  // At the start, as in "¹University of Somewhere", but not "¹³C".
  if (!text) return /^\s*\p{L}{3}/u.test(after);
  if (/\d$/.test(text)) return /(?<!\d)(?:1[5-9]|20)\d\d$/.test(text);
  return !POWER_OF.test(text) && (/\d/.test(marker) ? /\S$/ : /(?:\p{L}{3}|[.,;:!?)\]”’"'])$/u).test(text);
}

/** The line without the markers in it that point to notes. */
export function withoutMarkers(line: Line): Line {
  if (line.cells) {
    const cells = line.cells.map(withoutMarkers);
    return {
      ...line,
      cells,
      text: cells
        .map((cell) => cell.text)
        .filter((text) => /[\p{L}\p{N}]/u.test(text))
        .join(', '),
    };
  }
  let before = '';
  const items = line.items.map((item, i) => {
    const isMarker = isRaised(item, line) && pointsToNote(before, item.text.trim(), line.items[i + 1]?.text ?? '');
    if (!isMarker) before += item.text;
    // It still takes up its space, so that the words around it are spaced as they were.
    return isMarker ? { ...item, text: /\s/.test(item.text) ? ' ' : '' } : item;
  });
  const { text } = items.some((item, i) => item !== line.items[i]) ? makeLine(items) : line;
  return { ...line, text: text.replace(STUCK_SYMBOLS, '').replace(/,(?:\s?,)+/g, ',') };
}

/** Leave out the notes in a column: small text that starts with a marker, and the lines that follow on from it. */
export function withoutNotes(column: Line[], pageText: string, mainSize: number): Line[] {
  const startsNote = (line: Line) => {
    const [first] = line.items;
    if (line.size > mainSize * 0.95 || !first || line.items.length < 2) return false;
    if (isRaised(first, line)) return true;
    // Some symbols aren't raised. They could also be bullets, so look for where the text points here.
    const symbol = LEADING_SYMBOL.exec(line.text)?.[1];
    return symbol !== undefined && [...pageText.matchAll(STUCK_SYMBOLS)].some(([stuck]) => stuck === symbol);
  };
  let note: Line | undefined;
  return column.filter((line) => {
    // A marker that its line lost hold of.
    if (SYMBOL_MARKER.test(line.text)) return false;
    const goesOn = note && Math.abs(line.size - note.size) <= 0.5 && line.y - note.y <= line.size * 1.6;
    note = startsNote(line) || goesOn ? line : undefined;
    return !note;
  });
}
