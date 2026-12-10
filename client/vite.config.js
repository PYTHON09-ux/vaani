import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The proxy keeps API calls same-origin in dev, so SameSite cookies just work.
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: {
      '/api': { target: 'http://localhost:4000', changeOrigin: false },
      '/socket.io': { target: 'http://localhost:4000', ws: true, changeOrigin: false },
    } },
});
