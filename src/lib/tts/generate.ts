import type { ReadingScript, SegmentKind } from '../reading/types';
import { estimateSeconds, type SpeechEngine, type SpeechOptions } from './engine';

export interface Chapter {
  title: string;
  startSeconds: number;
}

export interface SegmentTiming {
  segmentId: string;
  kind: SegmentKind;
  text: string;
  startSeconds: number;
  endSeconds: number;
}

/**
 * A finished reading. The audio is kept as one 16-bit chunk per segment (and
 * per pause) instead of a single joined array: exporters stream through the
 * chunks, so a long reading is never copied into one huge buffer.
 */
export interface GeneratedAudio {
  sampleRate: number;
  chunks: Int16Array[];
  sampleCount: number;
  durationSeconds: number;
  /** One per heading; the start of an audiobook chapter. */
  chapters: Chapter[];
  timings: SegmentTiming[];
}

export interface GenerationProgress {
  done: number;
  total: number;
  segmentId: string;
}

export interface GenerateOptions extends SpeechOptions {
  /** Silence between segments, in seconds. */
  pauseSeconds?: number;
  onProgress?: (progress: GenerationProgress) => void;
  signal?: AbortSignal;
}

/** The silence between segments. */
const PAUSE_SECONDS = 0.6;

/** About how long a script's audio will be. The pauses stay the same length at any speed. */
export function estimateAudioSeconds(script: ReadingScript, speed = 1): number {
  const speech = script.segments.reduce((sum, s) => sum + estimateSeconds(s.text, speed), 0);
  return speech + Math.max(0, script.segments.length - 1) * PAUSE_SECONDS;
}

/** Float samples (-1..1) to 16-bit PCM, clamping anything out of range. */
export function toInt16(samples: Float32Array): Int16Array {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

/** Speak every segment of a script in order, keeping each segment's audio as its own chunk. */
export async function generateAudio(
  script: ReadingScript,
  engine: SpeechEngine,
  options: GenerateOptions,
): Promise<GeneratedAudio> {
  const { pauseSeconds = PAUSE_SECONDS, onProgress, signal } = options;
  const rate = engine.sampleRate;
  const pause = new Int16Array(Math.round(pauseSeconds * rate));
  const chunks: Int16Array[] = [];
  const chapters: Chapter[] = [];
  const timings: SegmentTiming[] = [];
  let cursor = 0;

  for (const [i, segment] of script.segments.entries()) {
    signal?.throwIfAborted();
    const audio = toInt16(await engine.synthesize(segment.text, options, signal));
    const start = cursor / rate;
    if (segment.kind === 'heading') chapters.push({ title: segment.text, startSeconds: start });
    chunks.push(audio);
    cursor += audio.length;
    timings.push({ segmentId: segment.id, kind: segment.kind, text: segment.text, startSeconds: start, endSeconds: cursor / rate });
    if (i < script.segments.length - 1 && pause.length) {
      // The same silent chunk is shared between every gap.
      chunks.push(pause);
      cursor += pause.length;
    }
    onProgress?.({ done: i + 1, total: script.segments.length, segmentId: segment.id });
  }

  return { sampleRate: rate, chunks, sampleCount: cursor, durationSeconds: cursor / rate, chapters, timings };
}
