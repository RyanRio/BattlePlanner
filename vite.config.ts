import { defineConfig } from 'vite';
import { mechanicsWebMiddleware } from './src/development/mechanics-web.js';

export default defineConfig({
  plugins: [{ name: 'local-mechanics-agent', configureServer(server) {
    server.middlewares.use(mechanicsWebMiddleware(server.config.root));
  } }],
  publicDir: 'data/normalized',
  server: {
    watch: { ignored: ['**/.mechanics-agent/**'] },
  },
  optimizeDeps: { entries: ['index.html'] },
  build: { outDir: 'dist-web', emptyOutDir: true },
});
