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
    ).toEqual(['Water is H2O, they say.']);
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

  it('mends words and paragraphs that run on to the next page', () => {
    const first = page(...lines([full('word'), 'and then he went on to say that pract-'], 50, 100));
    expect(layOutPages([first, page(item('ice makes perfect.', 50, 100))])).toEqual([
      `${full('word')} and then he went on to say that practice makes perfect.`,
    ]);
    // A new sentence is a new paragraph.
    const ended = page(...lines(['and then he went on to say that it was so'], 50, 100));
    expect(layOutPages([ended, page(item('Practice makes perfect.', 50, 100))])).toHaveLength(2);
  });

  it('reads sideways text by itself, after the rest of the page', () => {
    const stamp = [item('Stamped', 20, 400, { angle: 270 }), item('here', 20, 360, { angle: 270 })];
    expect(layOutPages([page(...stamp, ...lines([full('word'), full('word')], 50, 100))]).at(-1)).toBe('Stamped here');
  });
});

describe('headers, footers and page numbers', () => {
  const body = (n: number) => item(`Page ${'abcdefgh'[n] ?? ''} has text of its own.`, 50, 300 + n * 20);
  const pages = (count: number, extra: (n: number) => TextItem[]) =>
    layOutPages(Array.from({ length: count }, (_, n) => page(...extra(n), body(n))));
  const bodies = (count: number) => Array.from({ length: count }, (_, n) => body(n).text);

  it('are left out', () => {
    const read = pages(4, (n) => [
      item(n % 2 ? 'The Name of the Book' : 'A. N. Author', 50, 40),
      item(`${n + 12}`, 300, 760),
      item(`Printed on day ${n + 3} of 9`, 50, 780),
    ]);
    expect(read).toEqual(bodies(4));
  });

  it('are left out with Roman numerals, and when a section is named on one page only', () => {
    const numerals = ['viii', 'ix', 'x', 'xi'];
    const read = pages(4, (n) => [
      item(n === 2 ? 'Another Section' : 'First Section', 50, 40),
      item(numerals[n] ?? '', 300, 760),
    ]);
    expect(read).toEqual(bodies(4));
  });

  it('are not mistaken for titles, numbers and text that only look like them', () => {
    const title = (n: number) => [item(`Chapter ${n * 3 + 1}`, 50, 60, { size: 20 })];
    expect(pages(4, title)).toHaveLength(8);
    expect(pages(4, (n) => [item(`${[5, 90, 14, 2][n] ?? 0}`, 300, 760)])).toHaveLength(8);
    expect(pages(4, () => [item('Said in the middle', 50, 200)])).toHaveLength(8);
    expect(pages(1, () => [item('1', 300, 760)])).toHaveLength(2);
  });

  it('are read if there is nothing else', () => {
    const same = page(item('A ticket for one', 50, 40));
    expect(layOutPages([same, same])).toEqual(['A ticket for one', 'A ticket for one']);
  });
});

describe('notes', () => {
  const raised = (text: string, x: number, y: number) => item(text, x, y - 4, { size: 6 });
  const read = (...items: TextItem[]) => layOutPages([page(...items)]);

  it('are left out, with the lines that follow on and the markers that point to them', () => {
    expect(
      read(
        item('He was right', 50, 100),
        raised('1', 110, 100),
        item(' about it.', 113, 100),
        item('It was a long day for all of the people who were there.', 50, 140),
        raised('1', 50, 700),
        item('See the other book,', 54, 700, { size: 8 }),
        item('on page nine.', 50, 709, { size: 8 }),
      ),
    ).toEqual(['He was right about it.', 'It was a long day for all of the people who were there.']);
  });

  it('are left out when their symbols are not raised, but bullets are read', () => {
    const small = (text: string, y: number) => item(text, 60, y, { size: 8 });
    const star = item('*', 50, 700, { size: 8 });
    const body = 'All of the costs* are shown in the table on the next page.';
    expect(read(item(body, 50, 100), star, small('In dollars.', 700))).toEqual([body.replace('*', '')]);
    expect(read(item(body.replace('*', ''), 50, 100), star, small('In dollars.', 700))).toHaveLength(2);
  });

  it.each([
    ['10', '2', '102'],
    ['5 cm', '3', '5 cm3'],
    ['2', 'nd', '2nd'],
    ['since 1999', '4', 'since 1999'],
    ['the end.”', '4,5', 'the end.”'],
    ['every person', 'a', 'every person'],
    ['x', 'n', 'xn'],
    ['', '13', '13'],
  ])('are told from powers and endings: %s and %s', (text, marker, expected) => {
    expect(read(item(text, 50, 100), raised(marker, 50 + text.length * 5, 100))).toEqual([expected]);
  });
});

describe('tables and captions', () => {
  const cells = (y: number, ...texts: string[]) => texts.map((text, i) => item(text, 50 + i * 130, y, { size: 8 }));
  const table = (y: number) => [
    ...cells(y, 'Fruit', 'Weight', 'Price', 'Colour'),
    ...cells(y + 12, 'Apple', '12', '3.40', 'Red'),
    ...cells(y + 24, 'Pear', '14', '4.10', 'Green'),
    ...cells(y + 36, 'Plum', '6', '5.20', 'Blue'),
  ];
  const rows = ['Fruit, Weight, Price, Colour', 'Apple, 12, 3.40, Red', 'Pear, 14, 4.10, Green', 'Plum, 6, 5.20, Blue'];

  it('reads each row by itself, and the columns of text below a table one after the other', () => {
    const left = lines(Array<string>(8).fill(full('left')), 50, 200);
    const right = lines(Array<string>(8).fill(full('right')), 300, 200);
    const read = layOutPages([page(...table(100), ...left, ...right)]);
    expect(read.slice(0, 4)).toEqual(rows);
    expect(read.slice(4).map((p) => p.split(' ')[0])).toEqual(['left', 'right']);
  });

  it('keeps headings with fewer cells in their table', () => {
    const heading = [item('Fruit in', 50, 88, { size: 8 }), item('In shops', 310, 88, { size: 8 })];
    expect(layOutPages([page(...heading, ...table(100))])).toEqual(['Fruit in, In shops', ...rows]);
  });

  it('are read after a paragraph they interrupt', () => {
    const first = page(...lines([full('word').replace('.', ' '), 'and he went on to say that all of the'], 50, 100));
    const second = page(
      item('Table 1. The fruit he had.', 50, 80),
      ...table(100),
      item('people there had eaten.', 50, 200),
      item('Then he sat down.', 50, 230),
    );
    const read = layOutPages([first, second]);
    expect(read[0]).toMatch(/all of the people there had eaten\.$/);
    expect(read.slice(1)).toEqual(['Table 1. The fruit he had.', ...rows, 'Then he sat down.']);
  });

  it('reads a label and what its dots lead to as one entry', () => {
    const entries = ['Start of the project ............ In May', 'End of the project ............. In June'];
    expect(layOutPages([page(...lines(entries, 50, 100))])).toEqual([
      'Start of the project, In May',
      'End of the project, In June',
    ]);
  });

  it('keeps a line that starts in small capitals with the rest of its paragraph', () => {
    const start = [item('MORE INFORMATION IS HERE:', 50, 100, { size: 7.5 }), item(' The', 145, 100)];
    expect(layOutPages([page(...start, item('rest of it follows on.', 50, 112))])).toEqual([
      'MORE INFORMATION IS HERE: The rest of it follows on.',
    ]);
  });
});
