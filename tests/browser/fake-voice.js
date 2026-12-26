// Stands in for the speech worker: the same messages (see src/lib/tts/kokoro-protocol.ts), with a tone
// in place of speech, so the tests don't download a model. The text "fail" fails, "wait" never finishes, and "crash" ends the worker.
// On the GPU it reports noise, like a GPU that can't run the model, so the page falls back to the CPU.
const RATE = 24_000;
self.onmessage = ({ data: msg }) => {
  if (msg.type === 'load' && msg.device === 'webgpu') {
    self.postMessage({ type: 'load-error', message: 'The GPU produced noise.', badOutput: true });
  } else if (msg.type === 'load') {
    self.postMessage({ type: 'progress', progress: { status: 'progress', file: 'model', loaded: 1, total: 2 } });
    const voices = [
      { id: 'one', name: 'Voice one', language: 'en-us' },
      { id: 'two', name: 'Voice two', language: 'en-gb' },
    ];
    self.postMessage({ type: 'ready', voices });
  } else if (msg.type === 'speak' && msg.text === 'fail') {
    self.postMessage({ type: 'speak-error', id: msg.id, message: 'The voice failed.' });
  } else if (msg.type === 'speak' && msg.text === 'crash') {
    setTimeout(() => {
      throw new Error('Out of memory');
    });
  } else if (msg.type === 'speak' && msg.text !== 'wait') {
    // One second for each paragraph at normal speed.
    const samples = Float32Array.from({ length: RATE / msg.speed }, (_, i) => Math.sin(i / 10) / 2);
    self.postMessage({ type: 'audio', id: msg.id, samples }, [samples.buffer]);
  }
};
