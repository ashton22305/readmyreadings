import { describe, expect, it } from 'vitest';
import { lineJoiner } from '../src/lib/extract/pdf/words';

const join = (lines: string[], elsewhere: string[] = []) => lineJoiner([...elsewhere, ...lines])(lines);

describe('lineJoiner', () => {
  it.each([
    ['a word split in two', ['a para-', 'graph'], 'a paragraph'],
    ['a soft hyphen', ['a para\u00AD', 'graph'], 'a paragraph'],
    ['a prefix that keeps its hyphen', ['a well-', 'known fact'], 'a well-known fact'],
    ['a name', ['the Anglo-', 'American war'], 'the Anglo-American war'],
    ['a shared ending', ['short-', 'and long-term'], 'short- and long-term'],
    ['years', ['from 2010–', '2012'], 'from 2010–2012'],
    ['a dash', ['he left -', 'and returned'], 'he left - and returned'],
    ['words between dashes', ['-name withheld-', 'Attorney'], '-name withheld- Attorney'],
    ['a link', ['at https://example.com/a-', 'page/', 'here.'], 'at https://example.com/a-page/here.'],
    ['a link broken at a dot', ['at https://doi.', 'org/10.1'], 'at https://doi.org/10.1'],
    ['a link that ends a sentence', ['at https://a.org/b.', 'Then'], 'at https://a.org/b. Then'],
    ['a line of contents', ['The End . . . . . . . . 12'], 'The End'],
    ['three dots', ['Wait... 12'], 'Wait... 12'],
    ['nothing', [], ''],
  ])('mends %s', (_, lines, expected) => {
    expect(join(lines)).toBe(expected);
  });

  it('writes a word as the rest of the text does', () => {
    const lines = ['a cost-', 'effective plan'];
    expect(join(lines, ['a cost-effective way'])).toBe('a cost-effective plan');
    expect(join(lines, ['the cost of an effective way'])).toBe('a cost-effective plan');
    expect(join(['a co-', 'operative'], ['the cooperative'])).toBe('a cooperative');
  });
});
