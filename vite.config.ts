import { defineConfig } from 'vitest/config'
import { serviceWorker } from './sw/plugin.mjs'

// The production build is served by server.mjs on 127.0.0.1:4278, which keeps the
// IndexedDB origin stable. The dev server uses its own port so experiments never touch
// the real board stored for that origin.
export default defineConfig({
  publicDir: 'public',
  // Offline app (I7): sw.js lists this build's files.
  plugins: [serviceWorker()],
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    // three.js is one deliberate ~550 kB chunk, cached as immutable by server.mjs.
    chunkSizeWarningLimit: 600,
    // Inlined assets would need data: script/style sources, so keep every asset a file.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [{ name: 'three', test: /node_modules[\\/]three[\\/]/ }],
        },
      },
    },
  },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
  },
})
