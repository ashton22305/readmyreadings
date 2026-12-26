import { describe, expect, it } from 'vitest';
import { layOutPages } from '../src/lib/extract/pdf/layout';
import { findLines } from '../src/lib/scan/boxes';
import { decodeLine, parseLetters } from '../src/lib/scan/letters';
import { toPageText } from '../src/lib/scan/page-text';

describe('findLines', () => {
  /** A map with bars of text 4 points high, on a page tilted by `slope`. */
  const draw = (bars: { x: number; y: number; length: number; sure?: number }[], slope = 0) => {
    const [width, height] = [200, 120];
    const map = new Float32Array(width * height);
    for (const { x, y, length, sure = 0.9 } of bars)
      for (let i = 0; i < length; i++)
        for (let j = 0; j < 4; j++) map[(Math.round(y + i * slope) + j) * width + x + i] = sure;
    return findLines(map, width, height, 2, 2);
  };

  it('finds each line, in the pixels of the picture, with some room around it', () => {
    const { angle, boxes } = draw([
      { x: 20, y: 20, length: 100 },
      { x: 20, y: 40, length: 50 },
    ]);
    expect(angle).toBeCloseTo(0);
    expect(boxes).toHaveLength(2);
    expect(boxes[0]!.x0).toBeGreaterThan(30);
    expect(boxes[0]!.x0).toBeLessThan(41);
    expect(boxes[0]!.y1 - boxes[0]!.y0).toBeGreaterThan(8);
  });

  it('measures how far the page is tilted, and makes the lines level', () => {
    const { angle, boxes } = draw(
      [
        { x: 10, y: 20, length: 180 },
        { x: 10, y: 50, length: 180 },
      ],
      0.05,
    );
    expect(angle).toBeCloseTo(0.05, 2);
    for (const box of boxes) expect(box.y1 - box.y0).toBeLessThan(26);
  });

  it('ignores specks and what is probably not text', () => {
    expect(
      draw([
        { x: 20, y: 20, length: 2 },
        { x: 20, y: 40, length: 100, sure: 0.3 },
      ]).boxes,
    ).toEqual([]);
    expect(draw([]).boxes).toEqual([]);
  });
});

describe('letters', () => {
  it('reads the list in the settings file, quotes included', () => {
    expect(
      parseLetters(
        "PostProcess:\n  name: X\n  character_dict:\n  - '!'\n  - ''''\n  - \"\\\\\"\n  - a\n  - é\nOther: 1\n",
      ),
    ).toEqual(['!', "'", '\\', 'a', 'é', ' ']);
  });

  it('joins a letter that spans several steps, and keeps doubled ones apart', () => {
    const letters = ['a', 'b', ' '];
    const steps = [1, 1, 0, 1, 2, 2, 3, 1].map((choice) => [0, 1, 2, 3].map((i) => (i === choice ? 0.9 : 0.02)));
    const { text, sure } = decodeLine(Float32Array.from(steps.flat()), steps.length, letters);
    expect(text).toBe('aab a');
    expect(sure).toBeCloseTo(0.9);
    expect(decodeLine(Float32Array.of(1, 0, 0, 0), 1, letters)).toEqual({ text: '', sure: 0 });
  });
});

describe('toPageText', () => {
  it('lays out lines whose measured heights wobble as one paragraph', () => {
    const text = 'the words of a line that fills its column.';
    const lines = [28, 33, 26, 31].map((height, i) => ({
      text,
      x0: 100,
      x1: 900,
      y0: 200 + i * 40 - height / 2,
      y1: 200 + i * 40 + height / 2,
    }));
    const heading = { text: 'A heading', x0: 100, x1: 600, y0: 60, y1: 130 };
    expect(layOutPages([toPageText([heading, ...lines], 600, 800, 2)])).toEqual([
      'A heading',
      Array(4).fill(text).join(' '),
    ]);
  });
});
