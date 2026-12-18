import { defineConfig } from 'vite';

export default defineConfig({
  // Served from https://<user>.github.io/f1-race-week/, so assets use relative paths.
  base: './',
  build: { target: 'es2022', minify: false, assetsInlineLimit: 0, modulePreload: { polyfill: false } },
  worker: { format: 'es' },
});
