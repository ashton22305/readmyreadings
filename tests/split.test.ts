import { phonemize } from 'phonemizer';
import { describe, expect, it } from 'vitest';
import { MAX_PIECE_LENGTH, splitForSpeech, splitSentences, spokenLength } from '../src/lib/tts/split';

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

  it.each([
    [
      'The effect was significant (p < .05) in both. It held.',
      ['The effect was significant (p < .05) in both.', 'It held.'],
    ],
    ['.5 percent of it', ['.5 percent of it']],
    ['See example.com for more. Thanks.', ['See example.com for more.', 'Thanks.']],
    ['She has a Ph.D. in law. He does not.', ['She has a Ph.D. in law.', 'He does not.']],
    [
      'J. K. Rowling met the U.S. government. So did I. Then we left.',
      ['J. K. Rowling met the U.S. government.', 'So did I.', 'Then we left.'],
    ],
    [
      '“Why?” she asked. “No!” It ended.12 The next began.[3] Version 3.12 Came out.',
      ['“Why?” she asked.', '“No!”', 'It ended.12', 'The next began.[3]', 'Version 3.12 Came out.'],
    ],
  ])('splits %j', (text, sentences) => {
    expect(splitSentences(text)).toEqual(sentences);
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
    for (const p of pieces) expect(spokenLength(p)).toBeLessThanOrEqual(MAX_PIECE_LENGTH);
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

  it('cuts a word that is too long by itself', () => {
    const pieces = splitForSpeech('x'.repeat(900));
    expect(pieces.map((p) => p.length)).toEqual([300, 300, 300]);
  });

  it('has nothing to say for a row of dots or stars', () => {
    expect(splitForSpeech('* * *')).toEqual([]);
    expect(splitForSpeech('One. ... Two.')).toEqual(['One.', 'Two.']);
  });

  it.each([
    ['years and amounts', '1984 2,345 67.8 '.repeat(15)],
    ['a table of money', '$1,250.75 12% €3.5 '.repeat(15)],
    ['acronyms', 'WWW UNESCO HTTP NASA '.repeat(20)],
    ['prose', 'The committee considered several of the proposals carefully. '.repeat(20)],
    ['a web address', `https://example.com/${'a1-b2/'.repeat(100)}`],
  ])(
    'keeps every piece within the 510 phonemes the voice can say: %s',
    async (_, text) => {
      for (const piece of splitForSpeech(text)) {
        const phonemes = (await phonemize(piece, 'en-us')).join(' ');
        expect(phonemes.length, piece).toBeLessThanOrEqual(510);
      }
    },
    30_000,
  );
});
