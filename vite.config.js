import { defineConfig } from 'vite';

export default defineConfig({
  // Relative asset paths, so it works under any host or sub-path.
  base: './',
  build: { target: 'es2022', minify: false, assetsInlineLimit: 0, modulePreload: { polyfill: false } },
  worker: { format: 'es' },
});
