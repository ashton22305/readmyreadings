/// <reference lib="webworker" />
/**
 * Runs Kokoro off the page's main thread, so the page stays responsive while
 * a long reading is spoken.
 */
import { env } from '@huggingface/transformers';
import { KokoroTTS } from 'kokoro-js';
import { wasmThreads } from '../models/runtime';
import type { Voice } from './engine';
import { isPlausibleAudio, KOKORO_DTYPE, KOKORO_MODEL_ID, type FromWorker, type ToWorker } from './kokoro-protocol';
import { splitForSpeech } from './split';

declare const self: DedicatedWorkerGlobalScope;

const post = (message: FromWorker, transfer: Transferable[] = []) => self.postMessage(message, transfer);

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
  const grade = (g: string) => 'ABCDF'.indexOf(g[0] ?? 'F') + (g.endsWith('+') ? -0.3 : g.endsWith('-') ? 0.3 : 0);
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
    // A cancel message can arrive while the previous piece was being spoken.
    if (cancelled.has(id)) return;
    const audio = await tts.generate(piece, { voice: voiceId as keyof KokoroTTS['voices'], speed });
    parts.push(audio.audio);
  }
  if (cancelled.has(id)) return;
  if (!loggedStats) {
    loggedStats = true;
    for (const p of parts) if (p.length) {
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

self.addEventListener('message', async (event: MessageEvent<ToWorker>) => {
  const msg = event.data;
  switch (msg.type) {
    case 'load':
      try {
        if (msg.device === 'wasm' && env.backends.onnx.wasm) {
          env.backends.onnx.wasm.numThreads = wasmThreads();
          console.info(
            `Speech model: CPU, ${env.backends.onnx.wasm.numThreads} thread(s)` +
              (self.crossOriginIsolated ? '' : ' (the page is not cross-origin isolated, so threads are off)'),
          );
        }
        device = msg.device;
        tts ??= await KokoroTTS.from_pretrained(KOKORO_MODEL_ID, {
          dtype: KOKORO_DTYPE[msg.device],
          device: msg.device,
          progress_callback: (p) => post({ type: 'progress', progress: p as never }),
        });
        if (msg.device === 'webgpu') {
          // Some browsers' WebGPU runs the model but returns garbage numbers; check before using it.
          const test = await tts.generate('Test.', { voice: 'af_heart' });
          if (!isPlausibleAudio(test.audio)) {
            logStats(test.audio);
            post({
              type: 'load-error',
              message: 'The GPU produced noise instead of speech in this browser, so speech is back on the CPU.',
              badOutput: true,
            });
            break;
          }
        }
        post({ type: 'ready', voices: listVoices(tts) });
      } catch (err) {
        post({ type: 'load-error', message: err instanceof Error ? err.message : String(err) });
      }
      break;
    case 'speak':
      try {
        await speak(msg.id, msg.text, msg.voiceId, msg.speed);
      } catch (err) {
        post({ type: 'speak-error', id: msg.id, message: err instanceof Error ? err.message : String(err) });
      } finally {
        cancelled.delete(msg.id);
      }
      break;
    case 'cancel':
      cancelled.add(msg.id);
      break;
  }
});
