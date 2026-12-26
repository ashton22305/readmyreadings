import type { Reading } from '../reading/types';
import type { GeneratedAudio } from '../tts/generate';
import { wavBlob } from './wav';

export interface ExportedFile {
  fileName: string;
  mimeType: string;
  data: Blob;
}

export interface OutputFormat {
  id: string;
  label: string;
  extension: string;
  mimeType: string;
}

export const OUTPUT_FORMATS: OutputFormat[] = [
  { id: 'm4b', label: 'Audiobook (M4B)', extension: '.m4b', mimeType: 'audio/mp4' },
  { id: 'mp3', label: 'MP3', extension: '.mp3', mimeType: 'audio/mpeg' },
  { id: 'opus', label: 'Opus (smallest)', extension: '.opus', mimeType: 'audio/ogg' },
  { id: 'wav', label: 'WAV (uncompressed)', extension: '.wav', mimeType: 'audio/wav' },
  { id: 'vtt', label: 'Captions (WebVTT)', extension: '.vtt', mimeType: 'text/vtt' },
  { id: 'txt', label: 'Text', extension: '.txt', mimeType: 'text/plain' },
];

/** Bitrates for a mono speech track. */
const BITRATE = { m4b: 64_000, mp3: 64_000, opus: 32_000 } as const;

function baseName(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '') || 'reading';
}

function vttTime(seconds: number): string {
  const ms = Math.round(seconds * 1000);
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(ms % 1000, 3)}`;
}

/** Captions can hold tags, so these characters would otherwise start one, and hide the text after it. */
const escapeCue = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function toWebVtt(audio: GeneratedAudio): string {
  const cues = audio.timings.map(
    (t, i) => `${i + 1}\n${vttTime(t.startSeconds)} --> ${vttTime(t.endSeconds)}\n${escapeCue(t.text)}`,
  );
  return `${['WEBVTT', ...cues].join('\n\n')}\n`;
}

export class ExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExportError';
  }
}

type Compressed = 'm4b' | 'mp3' | 'opus';

/** Whether this browser can make Opus files; it has no fallback encoder, unlike MP3 and AAC. */
export async function canMakeOpus(sampleRate = 24_000): Promise<boolean> {
  try {
    const mb = await import('mediabunny');
    return await mb.canEncodeAudio('opus', {
      numberOfChannels: 1,
      sampleRate,
      quality: new mb.Quality({ bitrate: BITRATE.opus }),
    });
  } catch {
    return false;
  }
}

/**
 * Encode the chunks one at a time with Mediabunny (loaded only when needed).
 * The browser's own encoder is used where there is one; MP3 always, and AAC
 * where the browser has none, use Mediabunny's WebAssembly encoders.
 */
async function encodeCompressed(
  format: Compressed,
  audio: GeneratedAudio,
  title: string,
  onProgress?: (fraction: number) => void,
): Promise<Uint8Array> {
  const mb = await import('mediabunny');
  const codec = format === 'm4b' ? 'aac' : format;
  const quality = new mb.Quality({ bitrate: BITRATE[format] });
  // Few browsers have an MP3 encoder, and one that does ignores the bitrate. Once registered, this one is preferred.
  if (codec === 'mp3') (await import('@mediabunny/mp3-encoder')).registerMp3Encoder();
  const encodable = await mb.canEncodeAudio(codec, {
    numberOfChannels: 1,
    sampleRate: audio.sampleRate,
    quality,
  });
  if (!encodable && codec === 'aac') (await import('@mediabunny/aac-encoder')).registerAacEncoder();
  if (!encodable && codec === 'opus') {
    throw new ExportError("This browser can't make Opus files. Try MP3 or the audiobook.");
  }

  const output = new mb.Output({
    format: {
      m4b: () => new mb.Mp4OutputFormat(),
      mp3: () => new mb.Mp3OutputFormat(),
      opus: () => new mb.OggOutputFormat(),
    }[format](),
    target: new mb.BufferTarget(),
  });
  const source = new mb.AudioSampleSource({ codec, quality });
  output.addAudioTrack(source);
  output.setMetadataTags({ title });
  await output.start();

  let written = 0;
  for (const chunk of audio.chunks) {
    if (!chunk.length) continue;
    const sample = new mb.AudioSample({
      data: chunk,
      format: 's16',
      numberOfChannels: 1,
      sampleRate: audio.sampleRate,
      timestamp: written / audio.sampleRate,
    });
    await source.add(sample);
    sample.close();
    written += chunk.length;
    onProgress?.(written / audio.sampleCount);
  }
  await output.finalize();
  const buffer = output.target.buffer;
  if (!buffer) throw new ExportError('The audio could not be encoded.');
  return new Uint8Array(buffer);
}

export async function exportReading(
  formatId: string,
  reading: Reading,
  audio: GeneratedAudio,
  onProgress?: (fraction: number) => void,
): Promise<ExportedFile> {
  const format = OUTPUT_FORMATS.find((f) => f.id === formatId);
  if (!format) throw new ExportError(`Unknown format "${formatId}".`);
  const title = baseName(reading.fileName);
  const fileName = title + format.extension;
  const file = (data: BlobPart | BlobPart[]) => ({
    fileName,
    mimeType: format.mimeType,
    data: new Blob(Array.isArray(data) ? data : [data], { type: format.mimeType }),
  });

  switch (format.id) {
    case 'wav':
      return { fileName, mimeType: format.mimeType, data: wavBlob(audio.chunks, audio.sampleRate) };
    case 'vtt':
      return file(toWebVtt(audio));
    case 'txt':
      return file(`${reading.segments.map((s) => s.text).join('\n\n')}\n`);
    case 'm4b':
    case 'mp3':
    case 'opus':
      return file((await encodeCompressed(format.id, audio, title, onProgress)) as BlobPart);
    default:
      throw new ExportError(`Unknown format "${formatId}".`);
  }
}
