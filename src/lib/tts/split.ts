/**
 * Split text into pieces short enough for the voice model, which reads at
 * most 510 phonemes at a time and silently drops the rest. Sentences are kept
 * whole where possible; a very long sentence is broken at commas, semicolons or
 * dashes, then between words, and only as a last resort inside one.
 */
export const MAX_PIECE_LENGTH = 300;

const ABBREVIATIONS = /\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|e\.g|i\.e|cf|al|Figs?|Eqs?|No|Vol|pp?)\.$/i;
/** A single capital, as in "J. K. Rowling" or the end of "U.S.". The word "I" can end a sentence. */
const INITIAL = /(?:^|[^\p{L}\p{N}])(?!I\.)\p{Lu}\.$/u;
/**
 * A possible end of a sentence: its last marks, any closing quotes or brackets, and a note number stuck to it
 * ("ended.12"). A space must follow, so "3.5", ".05" and "example.com" aren't ends.
 */
const ENDS = /[.!?…]+["'”’)\]]*(?:(?<=\p{L}[.!?…]+["'”’)\]]*)\[?\d{1,3}\]?)?(?=\s|$)/gu;

export function splitSentences(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  for (const match of text.matchAll(ENDS)) {
    const end = match.index + match[0].length;
    const sentence = text.slice(start, end).trim();
    const rest = text.slice(end, end + 20).trimStart();
    // "Ph.D. in law", "“Why?” she asked": a sentence doesn't start with a small letter.
    if (rest && (/^\p{Ll}/u.test(rest) || ABBREVIATIONS.test(sentence) || INITIAL.test(sentence))) continue;
    out.push(sentence);
    start = end;
  }
  const last = text.slice(start).trim();
  if (last) out.push(last);
  return out;
}

/**
 * About how long text is once it's put into words: "1,984" takes far longer to say than "house".
 * Digits, symbols and capitals (which may be spelled out) count for the letters it takes to say them.
 */
export function spokenLength(text: string): number {
  let length = 0;
  for (const char of text) {
    if (/\d/.test(char)) length += 7;
    else if (/[\p{S}%&@#*/\\]/u.test(char)) length += 8;
    else if (/\p{Lu}/u.test(char)) length += 3;
    else length += 1;
  }
  return length;
}

/** Join neighbours with a space for as long as they fit in `max`. */
function pack(parts: string[], max: number): string[] {
  const out: string[] = [];
  let current = '';
  let length = 0;
  for (const part of parts) {
    const own = spokenLength(part);
    if (current && length + 1 + own > max) {
      out.push(current);
      current = '';
    }
    length = current ? length + 1 + own : own;
    current = current ? `${current} ${part}` : part;
  }
  if (current) out.push(current);
  return out;
}

/** Cut a word with nowhere to break, such as a long web address. */
function cutWord(word: string, max: number): string[] {
  if (spokenLength(word) <= max) return [word];
  const out: string[] = [];
  let current = '';
  let length = 0;
  for (const char of word) {
    const own = spokenLength(char);
    if (current && length + own > max) {
      out.push(current);
      current = '';
      length = 0;
    }
    current += char;
    length += own;
  }
  out.push(current);
  return out;
}

function splitLong(sentence: string, max: number): string[] {
  if (spokenLength(sentence) <= max) return [sentence];
  const clauses = sentence.split(/(?<=[,;:—–])\s+/).flatMap((clause) => {
    if (spokenLength(clause) <= max) return [clause];
    return pack(
      clause.split(/\s+/).flatMap((word) => cutWord(word, max)),
      max,
    );
  });
  return pack(clauses, max);
}

export function splitForSpeech(text: string, max = MAX_PIECE_LENGTH): string[] {
  return (
    splitSentences(text.replace(/\s+/g, ' ').trim())
      // A row of dots or stars has nothing to say.
      .filter((sentence) => /[\p{L}\p{N}\p{S}]/u.test(sentence))
      .flatMap((sentence) => splitLong(sentence, max))
  );
}
