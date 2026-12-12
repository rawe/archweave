import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// Builds the UI into dist/web for production. In development the server runs Vite as middleware (src/server/dev.ts).
export default defineConfig({
  root: '.',
  plugins: [react()],
  build: {
    outDir: 'dist/web',
    emptyOutDir: true,
    chunkSizeWarningLimit: 2500,
  },
  test: {
    include: ['tests/**/*.test.ts'],
  },
});
