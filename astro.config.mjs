// @ts-check
import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';

const ISOLATION_HEADERS = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

export default defineConfig({
  site: 'https://readmyreadings.ashtonsouth.me',
  build: {
    inlineStylesheets: 'always',
  },
  vite: {
    plugins: [tailwindcss()],
    resolve: {
      // transformers.js 3 imports plain `onnxruntime-web`, whose WebGPU backend is the older JavaScript one (JSEP).
      // `onnxruntime-web/webgpu` has the same API with the newer C++ backend. It also runs the CPU path.
      alias: [{ find: /^onnxruntime-web$/, replacement: 'onnxruntime-web/webgpu' }],
    },
    // The speech model's worker needs `import.meta`, which only module workers have.
    worker: { format: 'es' },
    // Cross-origin isolation, so the speech model can use several threads.
    // On GitHub Pages, public/coi-serviceworker.js adds these instead.
    server: { headers: ISOLATION_HEADERS },
    preview: { headers: ISOLATION_HEADERS },
  },
});
