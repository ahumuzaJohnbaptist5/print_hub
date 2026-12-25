import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In development the Django API runs on :8000; everything under /api and /media is proxied to it.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:8000',
      '/media': 'http://localhost:8000',
    },
  },
  build: { outDir: 'dist', sourcemap: false, chunkSizeWarningLimit: 700 },
});
