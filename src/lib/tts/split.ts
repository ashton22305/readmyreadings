/**
 * Split text into pieces short enough for the voice model, which reads at
 * most about 500 phoneme tokens at a time. Sentences are kept whole where
 * possible; a very long sentence is broken at commas, semicolons or dashes,
 * and only as a last resort between words.
 */
export const MAX_PIECE_CHARS = 300;

const ABBREVIATIONS = /\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|e\.g|i\.e|cf|al|Fig|No|Vol|pp?)\.$/i;

export function splitSentences(text: string): string[] {
  const out: string[] = [];
  const re = /[^.!?…]+(?:[.!?…]+["'”’)\]]*|$)/g;
  let pending = '';
  for (const match of text.matchAll(re)) {
    const piece = match[0];
    if (!piece.trim()) continue;
    pending += piece;
    const trimmed = pending.trim();
    // "Dr. Smith" and "3.5" are not sentence ends.
    if (ABBREVIATIONS.test(trimmed) || /\d\.$/.test(trimmed) && /^\d/.test(text.slice((match.index ?? 0) + piece.length))) continue;
    out.push(trimmed);
    pending = '';
  }
  if (pending.trim()) out.push(pending.trim());
  return out;
}

function splitLong(sentence: string, max: number): string[] {
  if (sentence.length <= max) return [sentence];
  const clauses = sentence.split(/(?<=[,;:—–])\s+/);
  const out: string[] = [];
  let current = '';
  const flush = () => {
    if (current) out.push(current);
    current = '';
  };
  for (const clause of clauses) {
    if (clause.length > max) {
      flush();
      let line = '';
      for (const word of clause.split(/\s+/)) {
        if (line && line.length + word.length + 1 > max) {
          out.push(line);
          line = '';
        }
        line = line ? `${line} ${word}` : word;
      }
      if (line) out.push(line);
      continue;
    }
    if (current && current.length + clause.length + 1 > max) flush();
    current = current ? `${current} ${clause}` : clause;
  }
  flush();
  return out;
}

export function splitForSpeech(text: string, max = MAX_PIECE_CHARS): string[] {
  return splitSentences(text.replace(/\s+/g, ' ').trim()).flatMap((s) => splitLong(s, max));
}
