import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { patchKokoroForWebGpu, UnexpectedModelError, usesWebGpu } from '../src/lib/tts/kokoro-patch';

describe('usesWebGpu', () => {
  it('spots WebGPU among the execution providers', () => {
    expect(usesWebGpu({ executionProviders: ['webgpu'] })).toBe(true);
    expect(usesWebGpu({ executionProviders: [{ name: 'webgpu', preferredLayout: 'NCHW' }] })).toBe(true);
    expect(usesWebGpu({ executionProviders: ['wasm'] })).toBe(false);
    expect(usesWebGpu({})).toBe(false);
    expect(usesWebGpu(undefined)).toBe(false);
  });
});

describe('patchKokoroForWebGpu', () => {
  it('refuses a model that is not Kokoro', () => {
    expect(() => patchKokoroForWebGpu(new Uint8Array())).toThrow(UnexpectedModelError);
    // A model whose graph holds one unrelated node.
    const name = new TextEncoder().encode('Relu');
    const nodeBytes = Uint8Array.of(0x22, name.length, ...name); // NodeProto.op_type = "Relu"
    const graph = Uint8Array.of(0x0a, nodeBytes.length, ...nodeBytes); // GraphProto.node
    const model = Uint8Array.of(0x3a, graph.length, ...graph); // ModelProto.graph
    expect(() => patchKokoroForWebGpu(model)).toThrow(UnexpectedModelError);
  });

  // The full model is 326 MB, so this runs only with KOKORO_MODEL=/path/to/model.onnx
  // (onnx-community/Kokoro-82M-v1.0-ONNX, onnx/model.onnx).
  const modelPath = process.env.KOKORO_MODEL;
  it.runIf(modelPath && existsSync(modelPath))(
    'speaks the same as the original model on the CPU',
    async () => {
      const ort = (await import('onnxruntime-node')).default;
      const original = new Uint8Array(readFileSync(modelPath!));
      const input = JSON.parse(readFileSync(new URL('./fixtures/kokoro-test.json', import.meta.url), 'utf8')) as {
        input_ids: number[];
        style: number[];
      };
      const feeds = () => ({
        input_ids: new ort.Tensor('int64', BigInt64Array.from(input.input_ids.map(BigInt)), [1, input.input_ids.length]),
        style: new ort.Tensor('float32', Float32Array.from(input.style), [1, 256]),
        speed: new ort.Tensor('float32', Float32Array.of(1), [1]),
      });
      const waveform = async (bytes: Uint8Array) => {
        const session = await ort.InferenceSession.create(bytes, { logSeverityLevel: 3 });
        const out = (await session.run(feeds())).waveform!.data as Float32Array;
        await session.release();
        return out;
      };
      const expected = await waveform(original);
      const actual = await waveform(patchKokoroForWebGpu(original));
      expect(actual.length).toBe(expected.length);
      let peak = 0, signal = 0, error = 0;
      for (let i = 0; i < expected.length; i++) {
        peak = Math.max(peak, Math.abs(expected[i]!));
        signal += expected[i]! ** 2;
        error += (expected[i]! - actual[i]!) ** 2;
      }
      expect(peak).toBeGreaterThan(0.3); // Real speech, not silence.
      // The Slice and ConvTranspose rewrites are exact; the pitch sine's angle reduction changes it by ~1e-6,
      // which the phase step amplifies to about 1.3% of the signal (about -38 dB).
      expect(Math.sqrt(error / signal)).toBeLessThan(0.03);
    },
    120_000,
  );
});
