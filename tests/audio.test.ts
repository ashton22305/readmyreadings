import { describe, expect, it } from 'vitest';
import { exportReading, toWebVtt } from '../src/lib/export/formats';
import { encodeWav } from '../src/lib/export/wav';
import type { ReadingScript } from '../src/lib/reading/types';
import { estimateSeconds, PlaceholderEngine } from '../src/lib/tts/engine';
import { generateAudio } from '../src/lib/tts/generate';

const script: ReadingScript = {
  fileName: 'paper.txt',
  skipped: [],
  segments: [
    { id: 's1', kind: 'heading', text: 'Chapter one', sourceBlockIds: ['b1'] },
    { id: 's2', kind: 'body', text: 'word '.repeat(155).trim(), sourceBlockIds: ['b2'] },
  ],
};

describe('estimateSeconds', () => {
  it('reads 155 words a minute at normal speed', () => {
    expect(estimateSeconds('word '.repeat(155))).toBeCloseTo(60);
    expect(estimateSeconds('word '.repeat(155), 2)).toBeCloseTo(30);
  });
});

describe('generateAudio', () => {
  it('stitches segments with pauses, reports progress and marks chapters', async () => {
    const progress: number[] = [];
    const audio = await generateAudio(script, new PlaceholderEngine(), {
      voiceId: 'placeholder',
      speed: 1,
      pauseSeconds: 1,
      onProgress: (p) => progress.push(p.done),
    });
    expect(progress).toEqual([1, 2]);
    expect(audio.chapters).toEqual([{ title: 'Chapter one', startSeconds: 0 }]);
    expect(audio.timings[1].startSeconds).toBeCloseTo(audio.timings[0].endSeconds + 1);
    expect(audio.durationSeconds).toBeCloseTo(audio.timings[1].endSeconds);
    expect(audio.samples.length).toBe(Math.round(audio.durationSeconds * audio.sampleRate));
  });

  it('stops when cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      generateAudio(script, new PlaceholderEngine(), { voiceId: 'placeholder', speed: 1, signal: controller.signal }),
    ).rejects.toThrow();
  });
});

describe('encodeWav', () => {
  it('writes a valid 16-bit mono header and clamps samples', () => {
    const bytes = encodeWav(new Float32Array([0, 1, -1, 2]), 8000);
    const view = new DataView(bytes.buffer);
    expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe('RIFF');
    expect(new TextDecoder().decode(bytes.slice(8, 12))).toBe('WAVE');
    expect(view.getUint32(24, true)).toBe(8000);
    expect(view.getUint32(40, true)).toBe(8);
    expect(view.getInt16(46, true)).toBe(0x7fff);
    expect(view.getInt16(48, true)).toBe(-0x8000);
    expect(view.getInt16(50, true)).toBe(0x7fff);
  });
});

describe('exportReading', () => {
  it('exports WAV, captions and the reading script, and refuses planned formats', async () => {
    const audio = await generateAudio(script, new PlaceholderEngine(), { voiceId: 'placeholder', speed: 1 });
    expect(exportReading('wav', script, audio)).toMatchObject({ fileName: 'paper.wav', mimeType: 'audio/wav' });
    expect(exportReading('txt', script, audio).data).toBe(`Chapter one\n\n${script.segments[1].text}\n`);
    expect(toWebVtt(audio)).toMatch(/^WEBVTT\n\n1\n00:00:00\.000 --> 00:00:00\.\d{3}\nChapter one/);
    expect(() => exportReading('m4b', script, audio)).toThrow(/not available yet/);
  });
});
