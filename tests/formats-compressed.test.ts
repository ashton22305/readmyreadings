import { beforeEach, describe, expect, it, vi } from 'vitest';
import { canMakeOpus, exportReading, ExportError } from '../src/lib/export/formats';
import type { Reading } from '../src/lib/reading/types';
import type { GeneratedAudio } from '../src/lib/tts/generate';

const h = vi.hoisted(() => {
  const canEncodeAudio = vi.fn();
  const registerMp3Encoder = vi.fn();
  const registerAacEncoder = vi.fn();
  const outputs: Output[] = [];
  const sources: AudioSampleSource[] = [];
  const samples: AudioSample[] = [];
  let buffer: ArrayBuffer | null = new Uint8Array([1, 2, 3, 4]).buffer;

  class Mp4OutputFormat {
    kind = 'mp4';
  }
  class Mp3OutputFormat {
    kind = 'mp3';
  }
  class OggOutputFormat {
    kind = 'ogg';
  }
  class Quality {
    constructor(public options: { bitrate: number }) {}
  }

  class BufferTarget {
    buffer: ArrayBuffer | null;

    constructor() {
      this.buffer = buffer;
    }
  }

  class AudioSampleSource {
    options: { codec: string; quality: Quality };
    add = vi.fn(async (_sample: unknown) => undefined);

    constructor(options: { codec: string; quality: Quality }) {
      this.options = options;
      sources.push(this);
    }
  }

  class AudioSample {
    options: {
      data: Int16Array;
      format: string;
      numberOfChannels: number;
      sampleRate: number;
      timestamp: number;
    };
    closed = false;
    close = vi.fn(() => {
      this.closed = true;
    });

    constructor(options: AudioSample['options']) {
      this.options = options;
      samples.push(this);
    }
  }

  class Output {
    options: { format: unknown; target: BufferTarget };
    target: BufferTarget;
    addAudioTrack = vi.fn((_source: AudioSampleSource) => undefined);
    setMetadataTags = vi.fn((_tags: { title: string }) => undefined);
    start = vi.fn(async () => undefined);
    finalize = vi.fn(async () => undefined);

    constructor(options: { format: unknown; target: BufferTarget }) {
      this.options = options;
      this.target = options.target;
      outputs.push(this);
    }
  }

  return {
    canEncodeAudio,
    registerMp3Encoder,
    registerAacEncoder,
    Mp4OutputFormat,
    Mp3OutputFormat,
    OggOutputFormat,
    BufferTarget,
    AudioSampleSource,
    AudioSample,
    Output,
    Quality,
    outputs,
    sources,
    samples,
    get buffer() {
      return buffer;
    },
    set buffer(value: ArrayBuffer | null) {
      buffer = value;
    },
    reset() {
      canEncodeAudio.mockReset();
      canEncodeAudio.mockResolvedValue(true);
      registerMp3Encoder.mockReset();
      registerAacEncoder.mockReset();
      outputs.length = 0;
      sources.length = 0;
      samples.length = 0;
      buffer = new Uint8Array([1, 2, 3, 4]).buffer;
    },
  };
});

vi.mock('mediabunny', () => ({
  canEncodeAudio: h.canEncodeAudio,
  Output: h.Output,
  BufferTarget: h.BufferTarget,
  AudioSampleSource: h.AudioSampleSource,
  AudioSample: h.AudioSample,
  Quality: h.Quality,
  Mp4OutputFormat: h.Mp4OutputFormat,
  Mp3OutputFormat: h.Mp3OutputFormat,
  OggOutputFormat: h.OggOutputFormat,
}));

vi.mock('@mediabunny/mp3-encoder', () => ({
  registerMp3Encoder: h.registerMp3Encoder,
}));

vi.mock('@mediabunny/aac-encoder', () => ({
  registerAacEncoder: h.registerAacEncoder,
}));

const reading: Reading = {
  fileName: 'chapter.final.txt',
  segments: [{ id: 's1', text: 'Hello' }],
};

function makeAudio(
  chunks: Int16Array[] = [new Int16Array([1, 2]), new Int16Array(0), new Int16Array([3, 4, 5])],
): GeneratedAudio {
  const sampleCount = chunks.reduce((total, chunk) => total + chunk.length, 0);
  return {
    sampleRate: 24_000,
    chunks,
    sampleCount,
    durationSeconds: sampleCount / 24_000,
    timings: [],
  };
}

const compressedCases = [
  {
    formatId: 'mp3',
    codec: 'mp3',
    register: h.registerMp3Encoder,
    otherRegister: h.registerAacEncoder,
    OutputFormat: h.Mp3OutputFormat,
  },
  {
    formatId: 'm4b',
    codec: 'aac',
    register: h.registerAacEncoder,
    otherRegister: h.registerMp3Encoder,
    OutputFormat: h.Mp4OutputFormat,
  },
] as const;

beforeEach(() => {
  h.reset();
});

describe('canMakeOpus', () => {
  it('checks mono Opus encoding with the default sample rate', async () => {
    h.canEncodeAudio.mockResolvedValue(true);

    await expect(canMakeOpus()).resolves.toBe(true);
    expect(h.canEncodeAudio).toHaveBeenCalledWith('opus', {
      numberOfChannels: 1,
      sampleRate: 24_000,
      quality: new h.Quality({ bitrate: 32_000 }),
    });
  });

  it('returns false and passes a custom sample rate', async () => {
    h.canEncodeAudio.mockResolvedValue(false);

    await expect(canMakeOpus(48_000)).resolves.toBe(false);
    expect(h.canEncodeAudio).toHaveBeenCalledWith('opus', {
      numberOfChannels: 1,
      sampleRate: 48_000,
      quality: new h.Quality({ bitrate: 32_000 }),
    });
  });

  it('returns false when the encoder check rejects', async () => {
    h.canEncodeAudio.mockRejectedValue(new Error('encoder unavailable'));

    await expect(canMakeOpus()).resolves.toBe(false);
  });
});

describe('compressed exports', () => {
  it('encodes Opus, skips empty chunks, and reports progress', async () => {
    const audio = makeAudio();
    const progress: number[] = [];

    const exported = await exportReading('opus', reading, audio, (fraction) => progress.push(fraction));

    expect(exported.fileName).toBe('chapter.final.opus');
    expect(exported.mimeType).toBe('audio/ogg');
    expect(exported.data.type).toBe('audio/ogg');
    expect([...new Uint8Array(await exported.data.arrayBuffer())]).toEqual([1, 2, 3, 4]);
    expect(h.canEncodeAudio).toHaveBeenCalledWith('opus', {
      numberOfChannels: 1,
      sampleRate: 24_000,
      quality: new h.Quality({ bitrate: 32_000 }),
    });

    expect(h.outputs).toHaveLength(1);
    const output = h.outputs[0]!;
    expect(output.options.format).toBeInstanceOf(h.OggOutputFormat);
    expect(output.target).toBeInstanceOf(h.BufferTarget);
    expect(output.setMetadataTags).toHaveBeenCalledWith({ title: 'chapter.final' });
    expect(output.start).toHaveBeenCalledTimes(1);
    expect(output.finalize).toHaveBeenCalledTimes(1);

    expect(h.sources).toHaveLength(1);
    const source = h.sources[0]!;
    expect(source.options).toEqual({ codec: 'opus', quality: new h.Quality({ bitrate: 32_000 }) });
    expect(output.addAudioTrack).toHaveBeenCalledWith(source);

    expect(h.samples).toHaveLength(2);
    expect(h.samples.map((sample) => sample.options.timestamp)).toEqual([0, 2 / 24_000]);
    expect(h.samples[0]!.options).toMatchObject({
      data: audio.chunks[0],
      format: 's16',
      numberOfChannels: 1,
      sampleRate: 24_000,
    });
    expect(h.samples[1]!.options.data).toBe(audio.chunks[2]);
    for (const sample of h.samples) {
      expect(sample.close).toHaveBeenCalledTimes(1);
      expect(sample.closed).toBe(true);
    }
    expect(progress).toEqual([2 / 5, 1]);
  });

  it('rejects unsupported Opus without creating an output', async () => {
    h.canEncodeAudio.mockResolvedValue(false);

    const result = exportReading('opus', reading, makeAudio());

    await expect(result).rejects.toBeInstanceOf(ExportError);
    await expect(result).rejects.toThrow("This browser can't make Opus files. Try MP3 or the audiobook.");
    expect(h.outputs).toHaveLength(0);
    expect(h.registerMp3Encoder).not.toHaveBeenCalled();
    expect(h.registerAacEncoder).not.toHaveBeenCalled();
  });

  it.each(compressedCases)('registers the $codec fallback when $formatId is unsupported', async (testCase) => {
    h.canEncodeAudio.mockResolvedValue(false);

    const exported = await exportReading(testCase.formatId, reading, makeAudio());

    expect(h.canEncodeAudio).toHaveBeenCalledWith(testCase.codec, {
      numberOfChannels: 1,
      sampleRate: 24_000,
      quality: new h.Quality({ bitrate: 64_000 }),
    });
    expect(testCase.register).toHaveBeenCalledTimes(1);
    expect(testCase.otherRegister).not.toHaveBeenCalled();
    expect(h.outputs).toHaveLength(1);
    expect(h.outputs[0]!.options.format).toBeInstanceOf(testCase.OutputFormat);
    expect(exported.data.size).toBe(4);
  });

  it("uses the browser's own AAC encoder, but never its MP3 encoder", async () => {
    h.canEncodeAudio.mockResolvedValue(true);

    await exportReading('m4b', reading, makeAudio());
    expect(h.registerAacEncoder).not.toHaveBeenCalled();
    expect(h.registerMp3Encoder).not.toHaveBeenCalled();

    await exportReading('mp3', reading, makeAudio());
    expect(h.registerAacEncoder).not.toHaveBeenCalled();
    expect(h.registerMp3Encoder).toHaveBeenCalledOnce();
  });

  it('rejects when encoding produces no output buffer', async () => {
    h.buffer = null;

    const result = exportReading('mp3', reading, makeAudio());

    await expect(result).rejects.toBeInstanceOf(ExportError);
    await expect(result).rejects.toThrow('The audio could not be encoded.');
    expect(h.outputs[0]!.finalize).toHaveBeenCalledTimes(1);
  });
});
