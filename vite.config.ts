import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  // Relative base path so the built site works on any GitHub Pages repo URL or subpath
  base: './',
  plugins: [react()],
  server: {
    port: 5173,
    watch: {
      // Ignore synced static curriculum folder so re-running sync-data never interrupts Vite
      ignored: ['**/public/curriculum/**'],
    },
  },
});
