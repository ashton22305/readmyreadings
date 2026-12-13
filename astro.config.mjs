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
    // The speech model's worker needs `import.meta`, which only module workers have.
    worker: { format: 'es' },
    // Cross-origin isolation, so the speech model can use several threads.
    // On GitHub Pages, public/coi-serviceworker.js adds these instead.
    server: { headers: ISOLATION_HEADERS },
    preview: { headers: ISOLATION_HEADERS },
  },
});
