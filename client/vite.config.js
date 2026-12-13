import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Emits sw/service-worker.js as /sw.js with a per-build id, so each deploy changes the worker file and browsers
// detect the update. In dev the worker is served unstamped (and the app does not register it unless asked).
function serviceWorker() {
  const file = path.resolve('sw/service-worker.js');
  const read = (id) => fs.readFileSync(file, 'utf8').replaceAll('__BUILD_ID__', id);
  const build = Date.now().toString(36);
  return {
    name: 'vaani-service-worker',
    configureServer(server) {
      server.middlewares.use('/sw.js', (req, res) => { res.setHeader('Content-Type', 'text/javascript'); res.setHeader('Cache-Control', 'no-store'); res.end(read('dev')); });
    },
    generateBundle() { this.emitFile({ type: 'asset', fileName: 'sw.js', source: read(build) }); },
  };
}

// The Vite proxy keeps API calls same-origin in dev, so SameSite cookies just work.
export default defineConfig({
  plugins: [react(), serviceWorker()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://localhost:4000', changeOrigin: false },
      '/socket.io': { target: 'http://localhost:4000', ws: true, changeOrigin: false },
    },
  },
});
