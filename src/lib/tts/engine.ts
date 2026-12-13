/**
 * A speech engine turns one piece of text into audio samples.
 * Real engines will run a local model; `PlaceholderEngine` stands in until then.
 */
export interface Voice {
  id: string;
  name: string;
  language: string;
}

export interface SpeechOptions {
  voiceId: string;
  /** 1 is normal speed. */
  speed: number;
}

export interface SpeechEngine {
  id: string;
  name: string;
  sampleRate: number;
  voices(): Voice[];
  synthesize(text: string, options: SpeechOptions, signal?: AbortSignal): Promise<Float32Array>;
}

/** Average reading pace of an audiobook narrator, in words per minute. */
export const NARRATION_WPM = 155;

export function estimateSeconds(text: string, speed = 1): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return (words / NARRATION_WPM) * 60 / speed;
}

/**
 * Produces silence as long as the text would take to read, so the whole
 * pipeline (progress, preview player, export) can be exercised without a model.
 */
export class PlaceholderEngine implements SpeechEngine {
  id = 'placeholder';
  name = 'Placeholder (silent audio)';
  sampleRate = 16000;

  voices(): Voice[] {
    return [{ id: 'placeholder', name: 'Placeholder (silence)', language: 'en' }];
  }

  async synthesize(text: string, options: SpeechOptions, signal?: AbortSignal): Promise<Float32Array> {
    signal?.throwIfAborted();
    // Yield so the page can repaint progress between segments.
    await new Promise((resolve) => setTimeout(resolve, 0));
    signal?.throwIfAborted();
    const seconds = estimateSeconds(text, options.speed);
    return new Float32Array(Math.round(seconds * this.sampleRate));
  }
}
