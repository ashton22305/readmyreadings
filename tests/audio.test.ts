import { describe, expect, it } from 'vitest';
import { exportReading, toWebVtt } from '../src/lib/export/formats';
import { wavBlob, wavHeader } from '../src/lib/export/wav';
import type { ReadingScript } from '../src/lib/reading/types';
import { estimateSeconds, PlaceholderEngine } from '../src/lib/tts/engine';
import { estimateAudioSeconds, generateAudio, toInt16 } from '../src/lib/tts/generate';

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

describe('estimateAudioSeconds', () => {
  it('matches the audio made, pauses included, at any speed', async () => {
    for (const speed of [0.5, 1, 2]) {
      const audio = await generateAudio(script, new PlaceholderEngine(), { voiceId: 'placeholder', speed });
      expect(estimateAudioSeconds(script, speed)).toBeCloseTo(audio.durationSeconds, 2);
    }
    expect(estimateAudioSeconds({ ...script, segments: [] })).toBe(0);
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
    expect(audio.sampleCount).toBe(Math.round(audio.durationSeconds * audio.sampleRate));
    expect(audio.chunks.reduce((n, c) => n + c.length, 0)).toBe(audio.sampleCount);
  });

  it('stops when cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      generateAudio(script, new PlaceholderEngine(), { voiceId: 'placeholder', speed: 1, signal: controller.signal }),
    ).rejects.toThrow();
  });
});

describe('toInt16', () => {
  it('scales to 16-bit and clamps out-of-range samples', () => {
    expect([...toInt16(new Float32Array([0, 1, -1, 2, -2]))]).toEqual([0, 0x7fff, -0x8000, 0x7fff, -0x8000]);
  });
});

describe('WAV', () => {
  it('writes a valid 16-bit mono header', () => {
    const header = wavHeader(4, 8000);
    const view = new DataView(header.buffer);
    expect(new TextDecoder().decode(header.slice(0, 4))).toBe('RIFF');
    expect(new TextDecoder().decode(header.slice(8, 12))).toBe('WAVE');
    expect(view.getUint32(4, true)).toBe(36 + 8);
    expect(view.getUint32(24, true)).toBe(8000);
    expect(view.getUint32(40, true)).toBe(8);
  });

  it('joins the chunks after the header without copying them into one array first', async () => {
    const blob = wavBlob([new Int16Array([1, 2]), new Int16Array([-3])], 8000);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect(bytes.length).toBe(44 + 6);
    const view = new DataView(bytes.buffer);
    expect(view.getUint32(40, true)).toBe(6);
    expect([view.getInt16(44, true), view.getInt16(46, true), view.getInt16(48, true)]).toEqual([1, 2, -3]);
  });
});

describe('exportReading', () => {
  it('exports WAV, captions and the reading script', async () => {
    const audio = await generateAudio(script, new PlaceholderEngine(), { voiceId: 'placeholder', speed: 1 });
    const wav = await exportReading('wav', script, audio);
    expect(wav).toMatchObject({ fileName: 'paper.wav', mimeType: 'audio/wav' });
    expect(wav.data.size).toBe(44 + audio.sampleCount * 2);
    expect(await (await exportReading('txt', script, audio)).data.text()).toBe(`Chapter one\n\n${script.segments[1].text}\n`);
    expect(toWebVtt(audio)).toMatch(/^WEBVTT\n\n1\n00:00:00\.000 --> 00:00:00\.\d{3}\nChapter one/);
    await expect(exportReading('flac', script, audio)).rejects.toThrow(/Unknown format/);
  });

  it('encodes MP3', async () => {
    const audio = await generateAudio(script, new PlaceholderEngine(), { voiceId: 'placeholder', speed: 1 });
    const progress: number[] = [];
    const mp3 = await exportReading('mp3', script, audio, (f) => progress.push(f));
    const bytes = new Uint8Array(await mp3.data.arrayBuffer());
    expect(mp3.fileName).toBe('paper.mp3');
    // An ID3 tag (for the title) or an MPEG frame sync.
    expect(new TextDecoder().decode(bytes.slice(0, 3)) === 'ID3' || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)).toBe(true);
    expect(progress.at(-1)).toBeCloseTo(1);
  }, 30_000);

  it('encodes an M4B audiobook', async () => {
    const audio = await generateAudio(script, new PlaceholderEngine(), { voiceId: 'placeholder', speed: 1 });
    const m4b = await exportReading('m4b', script, audio);
    const bytes = new Uint8Array(await m4b.data.arrayBuffer());
    expect(m4b.fileName).toBe('paper.m4b');
    expect(new TextDecoder().decode(bytes.slice(4, 8))).toBe('ftyp');
  }, 30_000);
});
