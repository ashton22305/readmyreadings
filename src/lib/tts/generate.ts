import type { ReadingScript, SegmentKind } from '../reading/types';
import type { SpeechEngine, SpeechOptions } from './engine';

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

export interface GeneratedAudio {
  sampleRate: number;
  samples: Float32Array;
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

/** Speak every segment of a script in order and stitch the results into one track. */
export async function generateAudio(
  script: ReadingScript,
  engine: SpeechEngine,
  options: GenerateOptions,
): Promise<GeneratedAudio> {
  const { pauseSeconds = 0.6, onProgress, signal } = options;
  const rate = engine.sampleRate;
  const pause = Math.round(pauseSeconds * rate);
  const parts: Float32Array[] = [];
  const chapters: Chapter[] = [];
  const timings: SegmentTiming[] = [];
  let cursor = 0;

  for (const [i, segment] of script.segments.entries()) {
    signal?.throwIfAborted();
    const audio = await engine.synthesize(segment.text, options, signal);
    const start = cursor / rate;
    if (segment.kind === 'heading') chapters.push({ title: segment.text, startSeconds: start });
    parts.push(audio);
    cursor += audio.length;
    timings.push({ segmentId: segment.id, kind: segment.kind, text: segment.text, startSeconds: start, endSeconds: cursor / rate });
    if (i < script.segments.length - 1) {
      parts.push(new Float32Array(pause));
      cursor += pause;
    }
    onProgress?.({ done: i + 1, total: script.segments.length, segmentId: segment.id });
  }

  const samples = new Float32Array(cursor);
  let offset = 0;
  for (const part of parts) {
    samples.set(part, offset);
    offset += part.length;
  }

  return { sampleRate: rate, samples, durationSeconds: cursor / rate, chapters, timings };
}
