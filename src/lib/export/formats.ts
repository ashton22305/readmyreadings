import { scriptToText } from '../reading/plan';
import type { ReadingScript } from '../reading/types';
import type { GeneratedAudio } from '../tts/generate';
import { encodeWav } from './wav';

export interface ExportedFile {
  fileName: string;
  mimeType: string;
  data: Uint8Array | string;
}

export interface OutputFormat {
  id: string;
  label: string;
  extension: string;
  status: 'ready' | 'planned';
  description: string;
}

export const OUTPUT_FORMATS: OutputFormat[] = [
  { id: 'wav', label: 'WAV audio', extension: '.wav', status: 'ready', description: 'Uncompressed audio. Large, plays anywhere.' },
  { id: 'mp3', label: 'MP3 audio', extension: '.mp3', status: 'planned', description: 'Compressed audio.' },
  { id: 'm4b', label: 'M4B audiobook', extension: '.m4b', status: 'planned', description: 'Audiobook with chapters and a saved place.' },
  { id: 'opus', label: 'Opus audio', extension: '.opus', status: 'planned', description: 'Small files for speech.' },
  { id: 'vtt', label: 'WebVTT captions', extension: '.vtt', status: 'ready', description: 'Text timed to the audio, to read along.' },
  { id: 'txt', label: 'Reading script', extension: '.txt', status: 'ready', description: 'The text exactly as it is read aloud.' },
];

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

export function toWebVtt(audio: GeneratedAudio): string {
  const cues = audio.timings.map(
    (t, i) => `${i + 1}\n${vttTime(t.startSeconds)} --> ${vttTime(t.endSeconds)}\n${t.text.replace(/-->/g, '->')}`,
  );
  return ['WEBVTT', ...cues].join('\n\n') + '\n';
}

export function exportReading(formatId: string, script: ReadingScript, audio: GeneratedAudio): ExportedFile {
  const format = OUTPUT_FORMATS.find((f) => f.id === formatId);
  if (!format || format.status !== 'ready') {
    throw new Error(`${format?.label ?? formatId} export is not available yet.`);
  }
  const fileName = baseName(script.fileName) + format.extension;
  switch (format.id) {
    case 'wav':
      return { fileName, mimeType: 'audio/wav', data: encodeWav(audio.samples, audio.sampleRate) };
    case 'vtt':
      return { fileName, mimeType: 'text/vtt', data: toWebVtt(audio) };
    case 'txt':
      return { fileName, mimeType: 'text/plain', data: scriptToText(script) };
    default:
      throw new Error(`${format.label} export is not available yet.`);
  }
}
