/** Words that keep their hyphen when it falls at the end of a line. */
const KEEPS_HYPHEN = new Set(['self', 'well', 'high', 'low', 'long', 'short', 'full', 'half', 'cross', 'ex']);

const HYPHEN_AT_END = /(?<!\p{L})(\p{L}+)[-‐]$/u;
/** Words between dashes, as in "-name withheld-". */
const BETWEEN_DASHES = /(?:^|\s)-\p{L}[^-]*-$/u;
/** Dots that lead to a page number in a table of contents. */
const LEADER = /(?<![\s.…·])[\s.…·]{5,}(?:\d{1,4}|[ivxlc]+)?$/i;

/** Dots that lead from a label to what it's for. */
const INNER_LEADER = /(?<![\s.…·])[\s.…·]{5,}(?=[^\s.…·])/g;
const withoutLeaders = (text: string) =>
  text.replace(INNER_LEADER, (dots) => (dots.replace(/\s/g, '').length >= 5 ? ', ' : dots));
export const hasLeader = (text: string) => withoutLeaders(text) !== text;

export const isContentsEntry = (text: string) => (LEADER.exec(text)?.[0].match(/[.…·]/g)?.length ?? 0) >= 5;

/** Does this text end with a link that was broken off where links are? */
function endsInsideLink(text: string, next: string): boolean {
  const last = text.slice(text.lastIndexOf(' ') + 1);
  return (
    (/[-/_=&?]$/.test(last) || (last.endsWith('.') && /^[\p{Ll}\d]/u.test(next))) &&
    /^[("“<]?(?:https?:\/\/|www\.|[\w-]+\.[\w.-]+\/)/.test(last)
  );
}

/** Puts lines back together, mending words split over two of them. `texts` is all the text, to see how it writes its words. */
export function lineJoiner(texts: string[]): (lines: string[]) => string {
  const known = new Set<string>();
  for (const text of texts) {
    const whole = text.replace(/(?<!\S)\S+[-‐\u00AD]$/, '');
    for (const [word] of whole.matchAll(/[\p{L}\p{N}]+(?:[-‐][\p{L}\p{N}]+)*/gu))
      known.add(word.toLowerCase().replaceAll('‐', '-'));
  }

  const keepsHyphen = (start: string, end: string) => {
    if (/^\p{Lu}/u.test(end)) return true;
    if (known.has(start + end)) return false;
    return known.has(`${start}-${end}`) || KEEPS_HYPHEN.has(start) || (known.has(start) && known.has(end));
  };
  const join = (above: string, below: string): string => {
    if (above.endsWith('\u00AD')) return above.slice(0, -1) + below;
    if (endsInsideLink(above, below) || (/\d[-‐–]$/.test(above) && /^\d/.test(below))) return above + below;
    const start = HYPHEN_AT_END.exec(above)?.[1]?.toLowerCase();
    const end = /^\p{L}+/u.exec(below)?.[0];
    // As in "short- and long-term".
    if (!start || !end || /^(?:and|or|to)$/.test(end) || BETWEEN_DASHES.test(above)) return `${above} ${below}`;
    return (keepsHyphen(start, end) ? above : above.slice(0, -1)) + below;
  };
  return ([first = '', ...others]) => others.map(tidy).reduce(join, tidy(first));
}

const tidy = (line: string) => withoutLeaders(isContentsEntry(line) ? line.replace(LEADER, '') : line);
