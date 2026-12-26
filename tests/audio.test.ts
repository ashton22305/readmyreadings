import { describe, expect, it, vi } from 'vitest';
import { exportReading, toWebVtt } from '../src/lib/export/formats';
import { wavBlob, wavHeader } from '../src/lib/export/wav';
import type { Reading } from '../src/lib/reading/types';
import { estimateSeconds, PlaceholderEngine } from '../src/lib/tts/engine';
import { estimateAudioSeconds, generateAudio, toInt16, type GeneratedAudio } from '../src/lib/tts/generate';

const reading: Reading = {
  fileName: 'paper.txt',
  segments: [
    { id: 's1', text: 'First part' },
    { id: 's2', text: 'word '.repeat(155).trim() },
  ],
};

const captionAudio: GeneratedAudio = {
  sampleRate: 16000,
  chunks: [],
  sampleCount: 0,
  durationSeconds: 0,
  timings: [
    { segmentId: 'hour', text: 'one --> two --> three', startSeconds: 3661.2344, endSeconds: 3661.2346 },
    { segmentId: 'round', text: 'next', startSeconds: 59.9996, endSeconds: 60.0004 },
  ],
};

const captionVtt =
  'WEBVTT\n\n1\n01:01:01.234 --> 01:01:01.235\none --&gt; two --&gt; three\n\n' +
  '2\n00:01:00.000 --> 00:01:00.000\nnext\n';

describe('estimateSeconds', () => {
  it('reads 155 words a minute at normal speed', () => {
    expect(estimateSeconds('word '.repeat(155))).toBeCloseTo(60);
    expect(estimateSeconds('word '.repeat(155), 2)).toBeCloseTo(30);
  });

  it('treats empty and whitespace-only text as zero words', () => {
    expect(estimateSeconds('')).toBe(0);
    expect(estimateSeconds(' \n\t ')).toBe(0);
  });
});

describe('PlaceholderEngine', () => {
  it('exposes its voice and produces no samples for empty text', async () => {
    const engine = new PlaceholderEngine();
    expect(engine.voices()).toEqual([{ id: 'placeholder', name: 'Placeholder (silence)', language: 'en' }]);
    const audio = await engine.synthesize('', { voiceId: 'placeholder', speed: 1 });
    expect(audio).toBeInstanceOf(Float32Array);
    expect(audio).toHaveLength(0);
  });

  it('honors an abort after the timer yield', async () => {
    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      const pending = new PlaceholderEngine().synthesize(
        'word',
        { voiceId: 'placeholder', speed: 1 },
        controller.signal,
      );
      const rejection = expect(pending).rejects.toThrow();
      controller.abort();
      await vi.advanceTimersByTimeAsync(0);
      await rejection;
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('estimateAudioSeconds', () => {
  it('matches the audio made, pauses included, at any speed', async () => {
    for (const speed of [0.5, 1, 2]) {
      const audio = await generateAudio(reading, new PlaceholderEngine(), { voiceId: 'placeholder', speed });
      expect(estimateAudioSeconds(reading, speed)).toBeCloseTo(audio.durationSeconds, 2);
    }
    expect(estimateAudioSeconds({ ...reading, segments: [] })).toBe(0);
  });
});

describe('generateAudio', () => {
  it('stitches segments with pauses, reports progress and records timings', async () => {
    const progress: number[] = [];
    const audio = await generateAudio(reading, new PlaceholderEngine(), {
      voiceId: 'placeholder',
      speed: 1,
      pauseSeconds: 1,
      onProgress: (p) => progress.push(p.done),
    });
    expect(progress).toEqual([1, 2]);
    expect(audio.timings[1]!.startSeconds).toBeCloseTo(audio.timings[0]!.endSeconds + 1);
    expect(audio.durationSeconds).toBeCloseTo(audio.timings[1]!.endSeconds);
    expect(audio.sampleCount).toBe(Math.round(audio.durationSeconds * audio.sampleRate));
    expect(audio.chunks.reduce((n, c) => n + c.length, 0)).toBe(audio.sampleCount);
  });

  it('stops when cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      generateAudio(reading, new PlaceholderEngine(), { voiceId: 'placeholder', speed: 1, signal: controller.signal }),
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
    expect(header).toHaveLength(44);
    expect(new TextDecoder().decode(header.slice(0, 4))).toBe('RIFF');
    expect(new TextDecoder().decode(header.slice(8, 12))).toBe('WAVE');
    expect(new TextDecoder().decode(header.slice(12, 16))).toBe('fmt ');
    expect(new TextDecoder().decode(header.slice(36, 40))).toBe('data');
    expect(view.getUint32(4, true)).toBe(36 + 8);
    expect(view.getUint32(16, true)).toBe(16);
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(8000);
    expect(view.getUint32(28, true)).toBe(16000);
    expect(view.getUint16(32, true)).toBe(2);
    expect(view.getUint16(34, true)).toBe(16);
    expect(view.getUint32(40, true)).toBe(8);
  });

  it('rejects a big-endian device', () => {
    vi.stubGlobal(
      'Uint16Array',
      class {
        buffer = Uint8Array.from([0, 1]).buffer;
      },
    );
    try {
      expect(() => wavBlob([], 8000)).toThrow('WAV export needs a little-endian device.');
    } finally {
      vi.unstubAllGlobals();
    }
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

describe('toWebVtt', () => {
  it('formats hours, rounds milliseconds and escapes arrow text', () => {
    expect(toWebVtt(captionAudio)).toBe(captionVtt);
  });

  it('returns only the header when there are no cues', () => {
    expect(toWebVtt({ ...captionAudio, timings: [] })).toBe('WEBVTT\n');
  });
});

describe('exportReading', () => {
  it('exports WAV, captions and the text', async () => {
    const audio = await generateAudio(reading, new PlaceholderEngine(), { voiceId: 'placeholder', speed: 1 });
    const wav = await exportReading('wav', reading, audio);
    expect(wav).toMatchObject({ fileName: 'paper.wav', mimeType: 'audio/wav' });
    expect(wav.data.size).toBe(44 + audio.sampleCount * 2);
    expect(await (await exportReading('txt', reading, audio)).data.text()).toBe(
      `First part\n\n${reading.segments[1]!.text}\n`,
    );
    expect(toWebVtt(audio)).toMatch(/^WEBVTT\n\n1\n00:00:00\.000 --> 00:00:00\.\d{3}\nFirst part/);
    const vtt = await exportReading('vtt', reading, audio);
    expect(vtt).toMatchObject({ fileName: 'paper.vtt', mimeType: 'text/vtt' });
    expect(await vtt.data.text()).toBe(toWebVtt(audio));
    const fallback = await exportReading('vtt', { ...reading, fileName: '.txt' }, audio);
    expect(fallback.fileName).toBe('reading.vtt');
    await expect(exportReading('flac', reading, audio)).rejects.toThrow(/Unknown format/);
  });

  it('encodes MP3', async () => {
    const audio = await generateAudio(reading, new PlaceholderEngine(), { voiceId: 'placeholder', speed: 1 });
    const progress: number[] = [];
    const mp3 = await exportReading('mp3', reading, audio, (f) => progress.push(f));
    const bytes = new Uint8Array(await mp3.data.arrayBuffer());
    expect(mp3.fileName).toBe('paper.mp3');
    // An ID3 tag (for the title) or an MPEG frame sync.
    expect(
      new TextDecoder().decode(bytes.slice(0, 3)) === 'ID3' || (bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0),
    ).toBe(true);
    expect(progress.at(-1)).toBeCloseTo(1);
  }, 30_000);

  it('encodes an M4B audiobook', async () => {
    const audio = await generateAudio(reading, new PlaceholderEngine(), { voiceId: 'placeholder', speed: 1 });
    const m4b = await exportReading('m4b', reading, audio);
    const bytes = new Uint8Array(await m4b.data.arrayBuffer());
    expect(m4b.fileName).toBe('paper.m4b');
    expect(new TextDecoder().decode(bytes.slice(4, 8))).toBe('ftyp');
  }, 30_000);
});
