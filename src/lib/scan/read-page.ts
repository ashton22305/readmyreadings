import { findLines, type Box } from './boxes';
import { decodeLine } from './letters';

/** Runs a model on one batch of images: numbers in, numbers out, each with their dimensions. */
export type RunModel = (data: Float32Array, dims: number[]) => Promise<{ data: Float32Array; dims: readonly number[] }>;

export interface ScanModels {
  find: RunModel;
  read: RunModel;
  letters: string[];
}

export interface ScannedLine extends Box {
  text: string;
}

/** The longest side of the picture used to find lines. More finds smaller print, and takes longer. */
const FIND_SIZE = 1600;
/** The height of line the reading model expects, and how wide a batch of lines may be in all. */
const READ_HEIGHT = 48;
const MAX_WIDTH = 3200;
const BATCH = 6;
/** Lines the model is less sure of than this are marks or pictures, not text. */
const MIN_SURE = 0.5;

/** Find and read every line of text in a picture of a page. Positions are along the lines, so a crooked page comes out straight. */
export async function readPage(
  image: CanvasImageSource & { width: number; height: number },
  models: ScanModels,
): Promise<ScannedLine[]> {
  const { angle, boxes } = await findText(image, models);
  // Lines of about the same length together, so that little of each batch is padding.
  const order = boxes.map((box) => ({ box, width: lineWidth(box) })).sort((a, b) => a.width - b.width);
  const lines: ScannedLine[] = [];
  for (let i = 0; i < order.length; i += BATCH) {
    const batch = order.slice(i, i + BATCH);
    const width = Math.max(320, ...batch.map((line) => line.width));
    const size = 3 * READ_HEIGHT * width;
    const input = new Float32Array(batch.length * size);
    batch.forEach(({ box, width: own }, n) => {
      const pixels = cutOut(image, box, angle, own);
      fill(input.subarray(n * size, (n + 1) * size), pixels, width, (value) => value / 127.5 - 1);
    });
    const { data, dims } = await models.read(input, [batch.length, 3, READ_HEIGHT, width]);
    const [, steps, choices] = dims as [number, number, number];
    batch.forEach(({ box }, n) => {
      const { text, sure } = decodeLine(
        data.subarray(n * steps * choices, (n + 1) * steps * choices),
        steps,
        models.letters,
      );
      if (text.trim() && sure >= MIN_SURE) lines.push({ ...box, text: text.trim() });
    });
  }
  return lines;
}

const lineWidth = (box: Box) =>
  Math.max(1, Math.min(MAX_WIDTH, Math.ceil((READ_HEIGHT * (box.x1 - box.x0)) / (box.y1 - box.y0))));

async function findText(image: CanvasImageSource & { width: number; height: number }, models: ScanModels) {
  const scale = Math.min(1, FIND_SIZE / Math.max(image.width, image.height));
  const round = (n: number) => Math.max(32, Math.round((n * scale) / 32) * 32);
  const [width, height] = [round(image.width), round(image.height)];
  const context = blank('page', width, height);
  context.drawImage(image, 0, 0, width, height);
  const input = new Float32Array(3 * width * height);
  fill(
    input,
    context.getImageData(0, 0, width, height),
    width,
    (value, channel) => (value / 255 - channel.mean) / channel.spread,
  );
  const { data } = await models.find(input, [1, 3, height, width]);
  return findLines(data, width, height, image.width / width, image.height / height);
}

/** One canvas each for pages and lines, used again and again: a new one for every line would pile up in memory. */
const canvases: { page?: OffscreenCanvas; line?: OffscreenCanvas } = {};

function blank(use: 'page' | 'line', width: number, height: number): OffscreenCanvasRenderingContext2D {
  const canvas = (canvases[use] ??= new OffscreenCanvas(width, height));
  if (canvas.width < width) canvas.width = width;
  if (canvas.height < height) canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('No canvas to draw the page on');
  context.resetTransform();
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  context.imageSmoothingQuality = 'high';
  return context;
}

/** One line of the page, turned level and scaled to the height the model expects. */
function cutOut(image: CanvasImageSource, box: Box, angle: number, width: number): ImageData {
  const context = blank('line', width, READ_HEIGHT);
  const sy = READ_HEIGHT / (box.y1 - box.y0);
  const sx = width / (box.x1 - box.x0);
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  context.setTransform(sx * cos, -sy * sin, sx * sin, sy * cos, -sx * box.x0, -sy * box.y0);
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, width, READ_HEIGHT);
}

interface Channel {
  mean: number;
  spread: number;
}
/** Blue, green and red, with the average and spread of each in the pictures the finding model learned from. */
const CHANNELS: Channel[] = [
  { mean: 0.406, spread: 0.225 },
  { mean: 0.456, spread: 0.224 },
  { mean: 0.485, spread: 0.229 },
];

/** Copy a picture into a model's input, which wants all the blue, then all the green, then all the red. */
function fill(
  input: Float32Array,
  { data, width, height }: ImageData,
  rowLength: number,
  scale: (value: number, channel: Channel) => number,
): void {
  for (const [channel, usual] of CHANNELS.entries()) {
    const table = Float32Array.from({ length: 256 }, (_, value) => scale(value, usual));
    for (let y = 0; y < height; y++) {
      const row = (channel * height + y) * rowLength;
      for (let x = 0; x < width; x++) input[row + x] = table[data[(y * width + x) * 4 + 2 - channel] ?? 0] ?? 0;
    }
  }
}
