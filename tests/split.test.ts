import { describe, expect, it } from 'vitest';
import { MAX_PIECE_CHARS, splitForSpeech, splitSentences } from '../src/lib/tts/split';

describe('splitSentences', () => {
  it('splits at sentence ends but not after abbreviations or inside numbers', () => {
    expect(splitSentences('Dr. Smith wrote this in 1998. It costs 3.5 dollars! Does it? Yes…')).toEqual([
      'Dr. Smith wrote this in 1998.',
      'It costs 3.5 dollars!',
      'Does it?',
      'Yes…',
    ]);
  });

  it('keeps closing quotes and brackets with their sentence', () => {
    expect(splitSentences('He said "stop." Then (quietly) left.')).toEqual(['He said "stop."', 'Then (quietly) left.']);
  });

  it('keeps text with no final punctuation', () => {
    expect(splitSentences('A heading without a full stop')).toEqual(['A heading without a full stop']);
  });
});

describe('splitForSpeech', () => {
  it('breaks a long sentence at clause marks, then between words, within the limit', () => {
    const clause = 'word '.repeat(30).trim();
    const long = `${clause}, ${clause}; ${'x'.repeat(5)} ${'longword '.repeat(60).trim()}.`;
    const pieces = splitForSpeech(long);
    expect(pieces.length).toBeGreaterThan(1);
    for (const p of pieces) expect(p.length).toBeLessThanOrEqual(MAX_PIECE_CHARS);
    expect(pieces.join(' ').replace(/\s+/g, ' ')).toBe(long);
  });

  it('collapses whitespace', () => {
    expect(splitForSpeech('One.\n\n  Two.')).toEqual(['One.', 'Two.']);
  });

  it('handles blank and abbreviation-only input', () => {
    expect(splitSentences(' \n\t ')).toEqual([]);
    expect(splitSentences('Dr.')).toEqual(['Dr.']);
  });

  it('honors exact clause and word limits', () => {
    expect(splitForSpeech('a, b', 3)).toEqual(['a,', 'b']);
    expect(splitForSpeech('aa bb cc', 5)).toEqual(['aa bb', 'cc']);
  });
});
