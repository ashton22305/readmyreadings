/**
 * Adds chapters to a finished MP4/M4B file, in both forms players read:
 *
 * - a Nero `chpl` box in `moov/udta` (most Android and desktop players), and
 * - a QuickTime chapter track: a disabled text track that the audio track
 *   points to with `tref/chap` (Apple Books, iOS and macOS).
 *
 * The layout follows FFmpeg's MP4 muxer. The input must have its `moov` box
 * after its media data (Mediabunny's `fastStart: false`), so growing `moov`
 * moves no audio and no sample offsets need fixing. The chapter text samples
 * go in a new `mdat` at the end of the file.
 */
import type { Chapter } from '../tts/generate';

interface Box {
  type: string;
  start: number;
  size: number;
  headerSize: number;
}

const encoder = new TextEncoder();

function readBoxes(data: Uint8Array, start: number, end: number): Box[] {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const boxes: Box[] = [];
  let pos = start;
  while (pos + 8 <= end) {
    let size = view.getUint32(pos);
    const type = String.fromCharCode(...data.subarray(pos + 4, pos + 8));
    let headerSize = 8;
    if (size === 1) {
      size = Number(view.getBigUint64(pos + 8));
      headerSize = 16;
    } else if (size === 0) {
      size = end - pos;
    }
    if (size < headerSize || pos + size > end) throw new Error(`Malformed MP4 box "${type}"`);
    boxes.push({ type, start: pos, size, headerSize });
    pos += size;
  }
  return boxes;
}

function children(data: Uint8Array, box: Box): Box[] {
  return readBoxes(data, box.start + box.headerSize, box.start + box.size);
}

function find(boxes: Box[], type: string): Box | undefined {
  return boxes.find((b) => b.type === type);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

/** Big-endian byte writer. */
class Bytes {
  private parts: number[] = [];
  u8(n: number) {
    this.parts.push(n & 0xff);
    return this;
  }
  u16(n: number) {
    return this.u8(n >>> 8).u8(n);
  }
  u32(n: number) {
    return this.u16(n >>> 16).u16(n);
  }
  u64(n: number) {
    return this.u32(Math.floor(n / 2 ** 32)).u32(n % 2 ** 32);
  }
  ascii(s: string) {
    for (const c of s) this.u8(c.charCodeAt(0));
    return this;
  }
  raw(bytes: ArrayLike<number>) {
    for (let i = 0; i < bytes.length; i++) this.u8(bytes[i]);
    return this;
  }
  zeros(n: number) {
    for (let i = 0; i < n; i++) this.u8(0);
    return this;
  }
  done() {
    return Uint8Array.from(this.parts);
  }
}

function box(type: string, ...payload: Uint8Array[]): Uint8Array {
  const body = concat(payload);
  return concat([new Bytes().u32(8 + body.length).ascii(type).done(), body]);
}

function fullBox(type: string, version: number, flags: number, ...payload: Uint8Array[]): Uint8Array {
  return box(type, new Bytes().u8(version).u8(flags >>> 16).u8(flags >>> 8).u8(flags).done(), ...payload);
}

/** The longest UTF-8 prefix of `text` that fits in `max` bytes. */
function utf8Prefix(text: string, max: number): Uint8Array {
  const bytes = encoder.encode(text);
  if (bytes.length <= max) return bytes;
  let end = max;
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end--;
  return bytes.subarray(0, end);
}

/** Chapters sorted, starting at 0, with no two at the same time. */
export function normalizeChapters(chapters: Chapter[], durationSeconds: number, firstTitle: string): Chapter[] {
  const sorted = [...chapters]
    .filter((c) => c.startSeconds >= 0 && c.startSeconds < durationSeconds)
    .sort((a, b) => a.startSeconds - b.startSeconds);
  const out: Chapter[] = [];
  for (const c of sorted) {
    if (out.length && c.startSeconds - out[out.length - 1].startSeconds < 0.001) continue;
    out.push(c);
  }
  if (!out.length || out[0].startSeconds > 0.001) out.unshift({ title: firstTitle, startSeconds: 0 });
  out[0] = { ...out[0], startSeconds: 0 };
  return out;
}

function chplBox(chapters: Chapter[]): Uint8Array {
  const list = chapters.slice(0, 255);
  const b = new Bytes().u32(0).u8(list.length);
  for (const c of list) {
    const title = utf8Prefix(c.title, 255);
    b.u64(Math.round(c.startSeconds * 10_000_000)).u8(title.length).raw(title);
  }
  return fullBox('chpl', 1, 0, b.done());
}

const UNITY_MATRIX = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000];

// FFmpeg's TextSampleEntry stub for chapter tracks (movenc.c, mov_create_chapter_track).
const TEXT_SAMPLE_ENTRY = [
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x0d, 0x66, 0x74, 0x61, 0x62,
  0x00, 0x01, 0x00, 0x01, 0x00,
];
const ENCD = [0x00, 0x00, 0x00, 0x0c, 0x65, 0x6e, 0x63, 0x64, 0x00, 0x00, 0x01, 0x00];

const CHAPTER_TIMESCALE = 1000;

function chapterSamples(chapters: Chapter[]): Uint8Array[] {
  return chapters.map((c) => {
    const title = utf8Prefix(c.title, 0xffff);
    return new Bytes().u16(title.length).raw(title).raw(ENCD).done();
  });
}

function chapterTrack(
  trackId: number,
  chapters: Chapter[],
  samples: Uint8Array[],
  durationSeconds: number,
  movieTimescale: number,
  chunkOffset: number,
): Uint8Array {
  const ends = chapters.map((c, i) => (i + 1 < chapters.length ? chapters[i + 1].startSeconds : durationSeconds));
  const durations = chapters.map((c, i) => Math.max(1, Math.round((ends[i] - c.startSeconds) * CHAPTER_TIMESCALE)));
  const mediaDuration = durations.reduce((a, b) => a + b, 0);

  const tkhd = new Bytes().u32(0).u32(0).u32(trackId).u32(0).u32(Math.round(durationSeconds * movieTimescale)).zeros(8);
  tkhd.u16(0).u16(0).u16(0).u16(0);
  for (const m of UNITY_MATRIX) tkhd.u32(m);
  tkhd.u32(0).u32(0);

  const mdhd = new Bytes().u32(0).u32(0).u32(CHAPTER_TIMESCALE).u32(mediaDuration).u16(0x55c4).u16(0).done(); // 'und'
  const hdlr = new Bytes().u32(0).ascii('text').zeros(12).ascii('Chapters').u8(0).done();
  const gmhd = box(
    'gmhd',
    fullBox('gmin', 0, 0, new Bytes().u16(0x40).u16(0x8000).u16(0x8000).u16(0x8000).u16(0).u16(0).done()),
    box(
      'text',
      new Bytes().u16(1).u32(0).u32(0).u32(0).u32(1).u32(0).u32(0).u32(0).u32(0x4000).u16(0).done(),
    ),
  );
  const dinf = box('dinf', fullBox('dref', 0, 0, new Bytes().u32(1).done(), fullBox('url ', 0, 1)));
  const stsd = fullBox('stsd', 0, 0, new Bytes().u32(1).done(), box('text', new Bytes().zeros(6).u16(1).raw(TEXT_SAMPLE_ENTRY).done()));
  const stts = new Bytes().u32(durations.length);
  for (const d of durations) stts.u32(1).u32(d);
  const stsz = new Bytes().u32(0).u32(samples.length);
  for (const s of samples) stsz.u32(s.length);
  const stbl = box(
    'stbl',
    stsd,
    fullBox('stts', 0, 0, stts.done()),
    fullBox('stsc', 0, 0, new Bytes().u32(1).u32(1).u32(samples.length).u32(1).done()),
    fullBox('stsz', 0, 0, stsz.done()),
    fullBox('stco', 0, 0, new Bytes().u32(1).u32(chunkOffset).done()),
  );

  return box(
    'trak',
    fullBox('tkhd', 0, 0x6, tkhd.done()), // in movie + in preview, but not enabled
    box('mdia', fullBox('mdhd', 0, 0, mdhd), fullBox('hdlr', 0, 0, hdlr), box('minf', gmhd, dinf, stbl)),
  );
}

function handlerType(data: Uint8Array, trak: Box): string | undefined {
  const mdia = find(children(data, trak), 'mdia');
  const hdlr = mdia && find(children(data, mdia), 'hdlr');
  if (!hdlr) return undefined;
  const at = hdlr.start + hdlr.headerSize + 8; // version/flags + pre_defined
  return String.fromCharCode(...data.subarray(at, at + 4));
}

export function addMp4Chapters(file: Uint8Array, rawChapters: Chapter[], durationSeconds: number, firstTitle = 'Start'): Uint8Array {
  const chapters = normalizeChapters(rawChapters, durationSeconds, firstTitle);
  const top = readBoxes(file, 0, file.length);
  const moovIndex = top.findIndex((b) => b.type === 'moov');
  if (moovIndex < 0) throw new Error('MP4 has no moov box');
  const moov = top[moovIndex];
  if (top.slice(moovIndex + 1).some((b) => b.type === 'mdat')) {
    throw new Error('Chapters need the MP4 index (moov) after the audio');
  }

  const view = new DataView(file.buffer, file.byteOffset);
  const moovKids = children(file, moov);
  const mvhd = find(moovKids, 'mvhd');
  if (!mvhd) throw new Error('MP4 has no mvhd');
  const mvhdAt = mvhd.start + mvhd.headerSize;
  const movieTimescale = view.getUint32(mvhdAt + 4 + (file[mvhdAt] === 1 ? 16 : 8));
  const nextTrackIdAt = mvhd.start + mvhd.size - 4;
  const textTrackId = view.getUint32(nextTrackIdAt);

  const audioTrak = moovKids.find((b) => b.type === 'trak' && handlerType(file, b) === 'soun');
  if (!audioTrak) throw new Error('MP4 has no audio track');

  const samples = chapterSamples(chapters);
  const mdatPayload = concat(samples);

  // Build moov twice: the chapter track's chunk offset depends on moov's
  // size, which does not depend on the offset's value.
  const buildMoov = (chunkOffset: number) => {
    const parts: Uint8Array[] = [];
    let hasUdta = false;
    for (const kid of moovKids) {
      const bytes = file.slice(kid.start, kid.start + kid.size);
      if (kid === mvhd) {
        new DataView(bytes.buffer).setUint32(bytes.length - 4, textTrackId + 1);
        parts.push(bytes);
      } else if (kid === audioTrak) {
        const trakKids = children(file, kid).filter((b) => b.type !== 'tref');
        const oldTref = find(children(file, kid), 'tref');
        const trefKids = oldTref ? children(file, oldTref).filter((b) => b.type !== 'chap') : [];
        const tref = box(
          'tref',
          ...trefKids.map((b) => file.slice(b.start, b.start + b.size)),
          box('chap', new Bytes().u32(textTrackId).done()),
        );
        const [tkhd, ...rest] = trakKids;
        parts.push(box(kid.type, ...[file.slice(tkhd.start, tkhd.start + tkhd.size), tref, ...rest.map((b) => file.slice(b.start, b.start + b.size))]));
        parts.push(chapterTrack(textTrackId, chapters, samples, durationSeconds, movieTimescale, chunkOffset));
      } else if (kid.type === 'udta') {
        hasUdta = true;
        const udtaKids = children(file, kid).filter((b) => b.type !== 'chpl');
        parts.push(box(kid.type, ...[...udtaKids.map((b) => file.slice(b.start, b.start + b.size)), chplBox(chapters)]));
      } else {
        parts.push(bytes);
      }
    }
    if (!hasUdta) parts.push(box('udta', chplBox(chapters)));
    return box('moov', ...parts);
  };

  const before = file.subarray(0, moov.start);
  const after = file.subarray(moov.start + moov.size);
  const moovSize = buildMoov(0).length;
  const chunkOffset = before.length + moovSize + after.length + 8;
  if (chunkOffset + mdatPayload.length > 0xffffffff) throw new Error('Audiobook is too large for chapters');
  const newMoov = buildMoov(chunkOffset);
  return concat([before, newMoov, after, box('mdat', mdatPayload)]);
}

/** Read chapters back from the `chpl` box: used by the tests. */
export function readChpl(file: Uint8Array): Chapter[] {
  const moov = find(readBoxes(file, 0, file.length), 'moov');
  const udta = moov && find(children(file, moov), 'udta');
  const chpl = udta && find(children(file, udta), 'chpl');
  if (!chpl) return [];
  const view = new DataView(file.buffer, file.byteOffset);
  let pos = chpl.start + chpl.headerSize + 8;
  const count = file[pos++];
  const out: Chapter[] = [];
  for (let i = 0; i < count; i++) {
    const start = Number(view.getBigUint64(pos)) / 10_000_000;
    const len = file[pos + 8];
    const title = new TextDecoder().decode(file.subarray(pos + 9, pos + 9 + len));
    out.push({ title, startSeconds: start });
    pos += 9 + len;
  }
  return out;
}
