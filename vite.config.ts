import { defineConfig } from 'vite';

export default defineConfig({
  publicDir: 'data/normalized',
  optimizeDeps: { entries: ['index.html'] },
  build: { outDir: 'dist-web', emptyOutDir: true },
});
