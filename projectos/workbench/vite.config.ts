import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import { offlineKwsAssets } from './vite/offlineKwsAssets'
import { offlineSpeechAssets } from './vite/offlineSpeechAssets'

const nodeBrowserShim = path.resolve(__dirname, 'src/data/nodeBrowserShim.ts')
const picomatchEsmShim = path.resolve(__dirname, 'src/shims/picomatchEsm.ts')

export default defineConfig({
  plugins: [react(), offlineSpeechAssets(), offlineKwsAssets()],
  optimizeDeps: {
    // Keep @sherpaw/kws out of prebundling so Vite can resolve its Worker + WASM
    // via `new URL(..., import.meta.url)` (same requirement as Vite 7 docs).
    exclude: ['@sherpaw/kws', '@sherpaw/preloader', '@sherpaw/shared'],
  },
  worker: {
    format: 'es',
  },
  assetsInclude: ['**/*.wasm'],
  resolve: {
    alias: {
      '@contracts': path.resolve(__dirname, '../contracts'),
      '@client': path.resolve(__dirname, '../client'),
      [path.resolve(__dirname, 'src/data/workbenchClient.ts')]: path.resolve(
        __dirname,
        'src/data/createWorkbenchClient.ts',
      ),
      // The backend package imports these Node built-ins for its disk-backed
      // persistence. The workbench only uses the in-memory mock path, so we map
      // them to a browser shim (see src/data/nodeBrowserShim.ts).
      'node:fs': nodeBrowserShim,
      'node:path': nodeBrowserShim,
      'node:os': nodeBrowserShim,
      // CJS picomatch has no ESM default; @moeru/eventa (via @sherpaw/kws) needs one.
      picomatch: picomatchEsmShim,
    },
  },
  server: {
    port: 5173,
  },
})
