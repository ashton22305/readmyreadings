import type { PageText } from '../extract/pdf/layout';
import { median } from '../extract/pdf/lines';
import type { ScannedLine } from './read-page';

/** How much of a measured line's height is the size of its text. */
const TEXT_SIZE = 0.72;
/** How far past the text each end of a measured line reaches, as a part of its height. */
const MARGIN = 0.35;

/**
 * Turn the lines read from a picture into pieces of text like a PDF's own, so that both are laid out the same way.
 * `scale` is how many of the picture's pixels make one point.
 */
export function toPageText(lines: ScannedLine[], width: number, height: number, scale: number): PageText {
  const heights = lines.flatMap((line) => Array<number>(Math.ceil(line.text.length / 10)).fill(line.y1 - line.y0));
  const usual = median(heights);
  return {
    width,
    height,
    wholeLines: true,
    items: lines.map((line) => {
      // A line measures taller or shorter depending on which letters are in it, so only a clear difference counts.
      const measured = line.y1 - line.y0;
      const ratio = measured / usual;
      const size = ((ratio > 0.75 && ratio < 1.3 ? usual : measured) * TEXT_SIZE) / scale;
      return {
        text: line.text,
        x: (line.x0 + measured * MARGIN) / scale,
        // The middle of a line is steadier than its edges.
        y: (line.y0 + line.y1) / 2 / scale + size * 0.35,
        width: Math.max(1, line.x1 - line.x0 - 2 * measured * MARGIN) / scale,
        size,
        angle: 0,
      };
    }),
  };
}
