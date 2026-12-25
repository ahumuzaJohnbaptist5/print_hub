import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Lists every built file so the service worker can save the whole app for offline use.
const assetManifest = () => ({
  name: 'ph-asset-manifest',
  generateBundle(_options, bundle) {
    const files = Object.keys(bundle).filter((f) => f.startsWith('assets/')).map((f) => `/${f}`);
    this.emitFile({ type: 'asset', fileName: 'asset-manifest.json', source: JSON.stringify(files) });
  },
});

// In development the Django API runs on :8000; everything under /api and /media is proxied to it.
export default defineConfig({
  plugins: [react(), assetManifest()],
  define: { __BUILD__: JSON.stringify(Date.now().toString(36)) },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:8000',
      '/media': 'http://localhost:8000',
    },
  },
  build: { outDir: 'dist', sourcemap: false, chunkSizeWarningLimit: 700 },
});
