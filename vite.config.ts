import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5183,
    host: true,
    proxy: {
      '/api': {
        target: process.env.ECHO_API || 'http://localhost:8787',
        changeOrigin: true,
      },
    },
  },
  preview: { port: 5183 },
  build: {
    chunkSizeWarningLimit: 1600,
    rollupOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'pdf', test: /[\\/]node_modules[\\/]pdfjs-dist[\\/]/ },
            { name: 'xlsx', test: /[\\/]node_modules[\\/]xlsx[\\/]/ },
            { name: 'motion', test: /[\\/]node_modules[\\/]framer-motion[\\/]/ },
          ],
        },
      },
    },
  },
});
