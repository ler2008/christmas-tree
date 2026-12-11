import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    watch: {
      ignored: ['**/*.tmpdir/**', '**/.git/**'],
    },
  },
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
  },
  worker: {
    // MediaPipe's wasm bootstrap uses importScripts(), so the bundle must be
    // emitted as a classic worker rather than an ES module worker.
    format: 'iife',
  },
});
