/** Messages between the page and the Kokoro worker. */
import type { Device, FileProgress } from '../models/runtime';
import type { Voice } from './engine';

export const KOKORO_MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';
export const KOKORO_SAMPLE_RATE = 24_000;

/**
 * WebGPU runs the full-precision model; Kokoro's quantized weights sound
 * wrong on it. WebAssembly uses the 8-bit model, which is smaller and faster
 * on a CPU and sounds nearly the same.
 */
export const KOKORO_DTYPE = { webgpu: 'fp32', wasm: 'q8' } as const satisfies Record<Device, string>;

/** Download size in megabytes for each device. */
export const KOKORO_SIZE_MB: Record<Device, number> = { webgpu: 326, wasm: 92 };

/** The files Transformers.js downloads for a device, as it names them in its cache. */
export function kokoroFileUrls(device: Device): string[] {
  const base = `https://huggingface.co/${KOKORO_MODEL_ID}/resolve/main/`;
  const model = device === 'webgpu' ? 'onnx/model.onnx' : 'onnx/model_quantized.onnx';
  return ['config.json', 'tokenizer.json', 'tokenizer_config.json', model].map((f) => base + f);
}

/** The cache Transformers.js keeps downloaded model files in. */
export const MODEL_CACHE = 'transformers-cache';

/**
 * The largest peak a working model gives for a short test word. Real speech
 * stays under 1; some browsers' WebGPU makes Kokoro output values near 1e21.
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
