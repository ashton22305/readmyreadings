// @ts-check
import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  site: 'https://readmyreadings.ashtonsouth.me',
  build: {
    inlineStylesheets: 'always',
  },
  vite: {
    plugins: [tailwindcss()],
    // The speech model's worker needs `import.meta`, which only module workers have.
    worker: { format: 'es' },
  },
});
