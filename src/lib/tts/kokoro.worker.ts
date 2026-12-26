/// <reference lib="webworker" />
/**
 * Runs Kokoro off the page's main thread, so the page stays responsive while
 * a long reading is spoken.
 */
import { env } from '@huggingface/transformers';
import { KokoroTTS } from 'kokoro-js';
import * as ort from 'onnxruntime-web';
import { wasmThreads, type Device } from '../models/runtime';
import type { Voice } from './engine';
import { patchKokoroForWebGpu, UnexpectedModelError, usesWebGpu } from './kokoro-patch';
import {
  isPlausibleAudio,
  KOKORO_DTYPE,
  KOKORO_MODEL_ID,
  KOKORO_REVISION,
  type FromWorker,
  type ToWorker,
} from './kokoro-protocol';
import { splitForSpeech } from './split';

declare const self: DedicatedWorkerGlobalScope;

const post = (message: FromWorker, transfer: Transferable[] = []) => {
  self.postMessage(message, transfer);
};

// transformers.js loads the runtime's WebAssembly from its own release, built for an older runtime;
// load the files that match the runtime this site is built with.
if (env.backends.onnx.wasm) {
  env.backends.onnx.wasm.wasmPaths = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ort.env.versions.web}/dist/`;
}

// kokoro-js has no option for the model's version, so pin it in the download address. This worker loads no other model.
env.remotePathTemplate = `{model}/resolve/${KOKORO_REVISION}/`;

// transformers.js exposes the env of the runtime module it uses; if it's not this one, the wrapper below
// would never be called (for example if the bundler ever loads two copies of the runtime).
if ((env.backends.onnx as unknown) !== ort.env) {
  console.warn('Speech model: transformers.js uses a different copy of ONNX Runtime, so the WebGPU fixes are off.');
}

// On WebGPU, hand the runtime a rewritten model that avoids the GPU kernels that give wrong numbers on
// some setups (see kokoro-patch.ts). transformers.js creates its sessions through this same class.
const createSession = ort.InferenceSession.create.bind(ort.InferenceSession);
(ort.InferenceSession as { create: unknown }).create = (model: unknown, options?: unknown, ...rest: unknown[]) => {
  const usable = model instanceof Uint8Array && usesWebGpu(options) ? rewriteForWebGpu(model) : model;
  return (createSession as (...args: unknown[]) => unknown)(usable, options, ...rest);
};

function rewriteForWebGpu(model: Uint8Array): Uint8Array {
  try {
    const started = performance.now();
    const rewritten = patchKokoroForWebGpu(model);
    console.info(`Speech model: rewrote the model for WebGPU in ${Math.round(performance.now() - started)} ms.`);
    return rewritten;
  } catch (err) {
    if (!(err instanceof UnexpectedModelError)) throw err;
    console.warn(`Speech model: running the model unchanged on WebGPU (${err.message}).`);
    return model;
  }
}

let tts: KokoroTTS | undefined;
let device = '';
let loggedStats = false;

/** Logs what the first reading's audio looks like, to tell real speech from broken output. */
function logStats(samples: Float32Array) {
  let peak = 0;
  let sumSquares = 0;
  let invalid = 0;
  for (const s of samples) {
    if (!Number.isFinite(s)) {
      invalid++;
      continue;
    }
    peak = Math.max(peak, Math.abs(s));
    sumSquares += s * s;
  }
  const rms = Math.sqrt(sumSquares / Math.max(1, samples.length - invalid));
  console.info(
    `Speech model (${device}) first audio: ${(samples.length / 24000).toFixed(2)} s, peak ${peak.toFixed(3)}, ` +
      `RMS ${rms.toFixed(3)}, invalid samples ${invalid}. Speech is usually peak 0.3–1 and RMS 0.03–0.15.`,
  );
}
const cancelled = new Set<number>();

/** Best-rated voices first, then by name. */
function listVoices(model: KokoroTTS): Voice[] {
  // From A, the best, to F, with plus and minus in between.
  const grade = (g: string) => 'ABCDF'.indexOf(g.charAt(0) || 'F') + ({ '+': -0.3, '-': 0.3 }[g.charAt(1)] ?? 0);
  return Object.entries(model.voices)
    .map(([id, v]) => ({ id, v }))
    .sort((a, b) => grade(a.v.overallGrade) - grade(b.v.overallGrade) || a.v.name.localeCompare(b.v.name))
    .map(({ id, v }) => ({
      id,
      name: `${v.name} (${v.language === 'en-gb' ? 'British' : 'American'}, ${v.gender.toLowerCase()})`,
      language: v.language,
    }));
}

async function speak(id: number, text: string, voiceId: string, speed: number): Promise<void> {
  if (!tts) throw new Error('The speech model is not loaded.');
  const parts: Float32Array[] = [];
  for (const piece of splitForSpeech(text)) {
    // A cancel message can arrive while the previous piece was being spoken. It's only seen once this lets go of the thread.
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (cancelled.has(id)) return;
    const audio = await tts.generate(piece, { voice: voiceId as keyof KokoroTTS['voices'], speed });
    parts.push(audio.audio);
  }
  if (cancelled.has(id)) return;
  if (!loggedStats) {
    loggedStats = true;
    for (const p of parts)
      if (p.length) {
        logStats(p);
        break;
      }
  }
  const samples = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    samples.set(p, offset);
    offset += p.length;
  }
  post({ type: 'audio', id, samples }, [samples.buffer]);
}

async function load(on: Device): Promise<void> {
  const wasm = env.backends.onnx.wasm;
  if (on === 'wasm' && wasm) {
    wasm.numThreads = wasmThreads();
    const why = self.crossOriginIsolated ? '' : ' (the page is not cross-origin isolated, so threads are off)';
    console.info(`Speech model: CPU, ${wasm.numThreads} thread(s)${why}`);
  }
  device = on;
  tts ??= await KokoroTTS.from_pretrained(KOKORO_MODEL_ID, {
    dtype: KOKORO_DTYPE[on],
    device: on,
    progress_callback: (progress) => {
      post({ type: 'progress', progress });
    },
  });
  if (on === 'webgpu') {
    // Some GPUs run the model but return garbage numbers; check before using it.
    const test = await tts.generate('Test.', { voice: 'af_heart' });
    if (!isPlausibleAudio(test.audio)) {
      logStats(test.audio);
      const message = 'The GPU produced noise instead of speech on this device, so speech is back on the CPU.';
      post({ type: 'load-error', message, badOutput: true });
      return;
    }
  }
  post({ type: 'ready', voices: listVoices(tts) });
}

const explain = (err: unknown) => (err instanceof Error ? err.message : String(err));

self.addEventListener('message', ({ data: msg }: MessageEvent<ToWorker>) => {
  switch (msg.type) {
    case 'load':
      load(msg.device).catch((err: unknown) => {
        post({ type: 'load-error', message: explain(err) });
      });
      break;
    case 'speak':
      speak(msg.id, msg.text, msg.voiceId, msg.speed)
        .catch((err: unknown) => {
          post({ type: 'speak-error', id: msg.id, message: explain(err) });
        })
        .finally(() => cancelled.delete(msg.id));
      break;
    case 'cancel':
      cancelled.add(msg.id);
      break;
  }
});
