import { describe, expect, it } from 'vitest';
import { layOutPages, type PageText } from '../src/lib/extract/pdf/layout';
import type { TextItem } from '../src/lib/extract/pdf/lines';

/** Text 10 points high, about 5 points a letter. */
const item = (text: string, x: number, y: number, more: Partial<TextItem> = {}): TextItem => {
  const size = more.size ?? 10;
  return { text, x, y, size, width: text.length * size * 0.5, angle: 0, ...more };
};
const page = (...items: TextItem[]): PageText => ({ width: 600, height: 800, items });
/** Lines of text one under the other. */
const lines = (texts: string[], x: number, y: number, more?: Partial<TextItem>) =>
  texts.map((t, i) => item(t, x, y + i * 12, more));
/** A line that fills a column 40 letters wide. */
const full = (word: string) => `${`${word} `.repeat(40).slice(0, 39)}.`;

describe('layOutPages', () => {
  it('joins pieces into words and lines, whatever order they come in', () => {
    expect(layOutPages([page(item('world', 78, 100), item('Hel', 50, 100), item('lo', 65, 100))])).toEqual([
      'Hello world',
    ]);
  });

  it('keeps raised and lowered characters in their line', () => {
    const small = { size: 6 };
    expect(
      layOutPages([
        page(
          item('Water is H', 50, 100),
          item('2', 100, 102, small),
          item('O, they say.', 103, 100),
          item('1', 163, 96, small),
        ),
      ]),
    ).toEqual(['Water is H2O, they say.1']);
  });

  it('reads down the left column and then the right, after a title across both', () => {
    const left = lines(Array<string>(8).fill(full('left')), 50, 100);
    const right = lines(Array<string>(8).fill(full('right')), 300, 100);
    const title = item('A title that is as wide as both of the columns', 60, 60, { size: 18 });
    const read = layOutPages([page(...right, ...left, title)]);
    expect(read.map((p) => p.split(' ')[0])).toEqual(['A', 'left', 'right']);
  });

  it('reads three columns one after another', () => {
    const column = (word: string, x: number) => lines(Array<string>(8).fill(full(word)), x, 100, { size: 8 });
    const read = layOutPages([page(...column('three', 390), ...column('one', 50), ...column('two', 220))]);
    expect(read.map((p) => p.split(' ')[0])).toEqual(['one', 'two', 'three']);
  });

  it('does not join whole lines that nearly touch', () => {
    const column = (word: string, x: number) => lines(Array<string>(8).fill(full(word)), x, 100);
    const read = (wholeLines: boolean) =>
      layOutPages([{ ...page(...column('left', 50), ...column('right', 254)), wholeLines }]).length;
    expect(read(true)).toBe(2);
  });

  it('reads a table row by row', () => {
    const rows = [1, 2, 3, 4, 5].flatMap((n) => [item(`a${n}`, 50, 100 + n * 12), item(`b${n}`, 300, 100 + n * 12)]);
    expect(layOutPages([page(...rows)]).join(' ')).toBe('a1 b1 a2 b2 a3 b3 a4 b4 a5 b5');
  });

  it('starts a paragraph after a gap, at an indent, after a short line, and at a bullet', () => {
    const F = full('word');
    const read = (...items: TextItem[]) => layOutPages([page(...items)]).length;
    expect(read(...lines([F, F, F], 50, 100))).toBe(1);
    expect(read(...lines([F, F, F], 50, 100), ...lines([F, F], 50, 146))).toBe(2);
    expect(read(...lines([F, F, F], 50, 100), item(F.slice(3), 65, 136), ...lines([F, F], 50, 148))).toBe(2);
    expect(read(...lines([F, 'short.', F, F], 50, 100))).toBe(2);
    expect(read(...lines([F, `• ${F}`.slice(0, 40), `• ${F}`.slice(0, 40)], 50, 100))).toBe(3);
  });

  it('keeps each entry together in a list whose later lines are indented', () => {
    const F = full('word');
    const entry = (y: number) => [item(F, 50, y), item(F.slice(4), 70, y + 12), item(F.slice(4), 70, y + 24)];
    expect(layOutPages([page(...entry(100), ...entry(136), ...entry(172))])).toHaveLength(3);
  });

  it('leaves page numbers, split words and paragraphs that run on to the next page as they are', () => {
    const first = page(
      ...lines([full('word'), 'and then he went on to say that pract-'], 50, 100),
      item('7', 300, 700),
    );
    expect(layOutPages([first, page(item('ice makes perfect.', 50, 100))])).toEqual([
      `${full('word')} and then he went on to say that pract-`,
      '7',
      'ice makes perfect.',
    ]);
  });

  it('reads sideways text by itself, after the rest of the page', () => {
    const stamp = [item('Stamped', 20, 400, { angle: 270 }), item('here', 20, 360, { angle: 270 })];
    expect(layOutPages([page(...stamp, ...lines([full('word'), full('word')], 50, 100))]).at(-1)).toBe('Stamped here');
  });
});
