/** Messages between the page and the Kokoro worker. */
import type { Device, FileProgress } from '../models/runtime';
import type { Voice } from './engine';

export const KOKORO_MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';

/**
 * The exact version of the model to download. The WebGPU rewrite (kokoro-patch.ts) is made for this
 * version's graph, so check that it still applies before changing this.
 */
export const KOKORO_REVISION = '1939ad2a8e416c0acfeecc08a694d14ef25f2231';
export const KOKORO_SAMPLE_RATE = 24_000;

/**
 * WebGPU runs the full-precision model and WebAssembly the 8-bit one, which is smaller and faster on a
 * CPU and sounds nearly the same.
 *
 * The 8-bit file can't serve the GPU: it is dynamically quantized, so about 380 of its nodes are
 * DynamicQuantizeLinear, MatMulInteger, ConvInteger and DynamicQuantizeLSTM, which ONNX Runtime's WebGPU
 * backend doesn't implement. Those run on the CPU instead, copying data to and from the GPU around
 * every one, which is slower than the CPU alone, and its output sounds wrong there. The WebGPU rewrite
 * in kokoro-patch.ts is also made for the full-precision graph only.
 */
export const KOKORO_DTYPE = { webgpu: 'fp32', wasm: 'q8' } as const satisfies Record<Device, string>;

/** Download size in megabytes for each device. */
export const KOKORO_SIZE_MB: Record<Device, number> = { webgpu: 326, wasm: 92 };

/**
 * The largest peak a working model gives for a short test word. Real speech
 * stays under 1; the unmodified model has given values near 1e21 on a Radeon GPU.
 */
export const MAX_PLAUSIBLE_PEAK = 4;

/** Whether audio looks like sound at all: finite and not wildly out of range. */
export function isPlausibleAudio(samples: Float32Array): boolean {
  if (!samples.length) return false;
  for (const s of samples) if (!Number.isFinite(s) || Math.abs(s) > MAX_PLAUSIBLE_PEAK) return false;
  return true;
}

export type ToWorker =
  | { type: 'load'; device: Device }
  | { type: 'speak'; id: number; text: string; voiceId: string; speed: number }
  | { type: 'cancel'; id: number };

export type FromWorker =
  | { type: 'progress'; progress: FileProgress }
  | { type: 'ready'; voices: Voice[] }
  | { type: 'load-error'; message: string; badOutput?: boolean }
  | { type: 'audio'; id: number; samples: Float32Array }
  | { type: 'speak-error'; id: number; message: string };
