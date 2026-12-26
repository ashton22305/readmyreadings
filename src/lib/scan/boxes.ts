/** A line of text on a page, measured along and across the page's tilt, in the image's pixels. */
export interface Box {
  /** Along the line, from its start to its end. */
  x0: number;
  x1: number;
  /** Across it, from top to bottom. */
  y0: number;
  y1: number;
}

/** How sure the model must be that a point is in a line of text, and that a whole line is one. */
const POINT = 0.2;
const LINE = 0.4;
/** The model marks only the middle of each line. This is how much to grow it, from the model's settings. */
const GROW = 1.4;
/** Steeper than this isn't a crooked scan, so it's left alone. About 15 degrees. */
const MAX_SLOPE = 0.27;

/**
 * Find the lines of text in the model's map of how likely each point is to be in one.
 * `scaleX` and `scaleY` turn its points into pixels of the image.
 */
export function findLines(
  map: Float32Array,
  width: number,
  height: number,
  scaleX: number,
  scaleY: number,
): { angle: number; boxes: Box[] } {
  const spots = connectedSpots(map, width, height);
  const x = (point: number) => ((point % width) + 0.5) * scaleX;
  const y = (point: number) => (Math.floor(point / width) + 0.5) * scaleY;

  // The page's tilt is the slope most of its long lines agree on.
  const slopes: { slope: number; length: number }[] = [];
  for (const spot of spots) {
    let sx = 0,
      sy = 0,
      sxx = 0,
      sxy = 0,
      left = Infinity,
      right = -Infinity,
      top = Infinity,
      bottom = -Infinity;
    for (const point of spot) {
      const px = x(point),
        py = y(point);
      sx += px;
      sy += py;
      sxx += px * px;
      sxy += px * py;
      left = Math.min(left, px);
      right = Math.max(right, px);
      top = Math.min(top, py);
      bottom = Math.max(bottom, py);
    }
    const length = right - left;
    if (length < (bottom - top) * 3) continue;
    slopes.push({ slope: (sxy - (sx * sy) / spot.length) / (sxx - (sx * sx) / spot.length), length });
  }
  const slope = weightedMedian(slopes);
  const angle = Math.abs(slope) < MAX_SLOPE ? Math.atan(slope) : 0;

  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const boxes: Box[] = [];
  for (const spot of spots) {
    let x0 = Infinity,
      x1 = -Infinity,
      y0 = Infinity,
      y1 = -Infinity,
      sure = 0;
    for (const point of spot) {
      const along = x(point) * cos + y(point) * sin;
      const across = y(point) * cos - x(point) * sin;
      x0 = Math.min(x0, along);
      x1 = Math.max(x1, along);
      y0 = Math.min(y0, across);
      y1 = Math.max(y1, across);
      sure += map[point] ?? 0;
    }
    const [w, h] = [x1 - x0 + scaleX, y1 - y0 + scaleY];
    if (sure / spot.length < LINE || Math.min(w / scaleX, h / scaleY) < 3) continue;
    const grow = (w * h * GROW) / (2 * (w + h));
    boxes.push({ x0: x0 - grow, x1: x1 + grow, y0: y0 - grow, y1: y1 + grow });
  }
  return { angle, boxes };
}

/** Groups of touching points that are likely to be text. */
function connectedSpots(map: Float32Array, width: number, height: number): number[][] {
  const seen = new Uint8Array(map.length);
  const isNew = (point: number) => !seen[point] && (map[point] ?? 0) > POINT;

  const spotFrom = (start: number): number[] => {
    seen[start] = 1;
    const spot = [start];
    // The group grows while it's gone through, as each point adds its neighbours.
    for (const point of spot) {
      const column = point % width;
      const neighbours = [
        column > 0 ? point - 1 : -1,
        column < width - 1 ? point + 1 : -1,
        point - width,
        point < width * (height - 1) ? point + width : -1,
      ];
      for (const next of neighbours) {
        if (next < 0 || !isNew(next)) continue;
        seen[next] = 1;
        spot.push(next);
      }
    }
    return spot;
  };

  const spots: number[][] = [];
  for (let start = 0; start < map.length; start++) if (isNew(start)) spots.push(spotFrom(start));
  return spots;
}

function weightedMedian(slopes: { slope: number; length: number }[]): number {
  const sorted = [...slopes].sort((a, b) => a.slope - b.slope);
  let half = sorted.reduce((sum, s) => sum + s.length, 0) / 2;
  for (const { slope, length } of sorted) if ((half -= length) <= 0) return slope;
  return 0;
}
