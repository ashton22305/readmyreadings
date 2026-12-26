/// <reference lib="webworker" />
/** Reads pictures of pages off the page's main thread. It uses the CPU: the models are small, and some GPUs give wrong numbers. */
import * as ort from 'onnxruntime-web';
import { must } from '../must';
import { wasmThreads } from '../models/runtime';
import { parseLetters } from './letters';
import { readPage, type RunModel, type ScanModels } from './read-page';
import type { FromScanWorker, ToScanWorker } from './scan-protocol';

declare const self: DedicatedWorkerGlobalScope;

ort.env.wasm.wasmPaths = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ort.env.versions.web}/dist/`;
ort.env.wasm.numThreads = wasmThreads();

const post = (message: FromScanWorker) => {
  self.postMessage(message);
};

async function start(model: ArrayBuffer): Promise<RunModel> {
  const session = await ort.InferenceSession.create(model, {
    executionProviders: ['wasm'],
    logSeverityLevel: 3,
    // Every page and line is a different size, so memory kept for reuse would only pile up.
    enableCpuMemArena: false,
    enableMemPattern: false,
  });
  const inputName = must(session.inputNames[0], 'input of the model');
  const outputName = must(session.outputNames[0], 'output of the model');
  return async (data, dims) => {
    const result = await session.run({ [inputName]: new ort.Tensor('float32', data, dims) });
    const output = must(result[outputName], 'output of the model');
    return { data: output.data as Float32Array, dims: output.dims };
  };
}

let models: ScanModels | undefined;

async function answer(msg: ToScanWorker): Promise<void> {
  const explain = (err: unknown) => (err instanceof Error ? err.message : String(err));
  if (msg.type === 'load') {
    try {
      const { find, read, settings } = msg.files;
      models = {
        find: await start(find),
        read: await start(read),
        letters: parseLetters(new TextDecoder().decode(settings)),
      };
      post({ type: 'ready' });
    } catch (err) {
      post({ type: 'load-error', message: explain(err) });
    }
    return;
  }
  try {
    if (!models) throw new Error('The model is not loaded.');
    post({ type: 'page', id: msg.id, lines: await readPage(msg.image, models) });
  } catch (err) {
    post({ type: 'page-error', id: msg.id, message: explain(err) });
  } finally {
    msg.image.close();
  }
}

self.addEventListener('message', ({ data }: MessageEvent<ToScanWorker>) => void answer(data));
