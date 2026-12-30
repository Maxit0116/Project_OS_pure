import { resolve } from 'path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { offlineKwsAssets } from '../workbench/vite/offlineKwsAssets'
import { offlineSpeechAssets } from '../workbench/vite/offlineSpeechAssets'

const workbenchRoot = resolve(__dirname, '../workbench')
const contractsRoot = resolve(__dirname, '../contracts')
const servicesRoot = resolve(__dirname, '../services')
const persistenceRoot = resolve(__dirname, '../persistence')
const nodeBrowserShim = resolve(workbenchRoot, 'src/data/nodeBrowserShim.ts')
const picomatchEsmShim = resolve(workbenchRoot, 'src/shims/picomatchEsm.ts')

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: {
        '@contracts': contractsRoot,
      },
    },
    build: {
      rollupOptions: {
        external: ['electron', 'node-pty'],
      },
      // Rebuild main when shared backend/contracts change (renderer HMR alone is not enough).
      watch: {
        include: [
          'src/main/**',
          `${contractsRoot}/**`,
          `${servicesRoot}/**`,
          `${persistenceRoot}/**`,
        ],
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      ssrEmitAssets: true,
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/preload/index.ts'),
        },
      },
      watch: {
        include: ['src/preload/**'],
      },
    },
  },
  renderer: {
    root: workbenchRoot,
    build: {
      rollupOptions: {
        input: {
          index: resolve(workbenchRoot, 'index.html'),
          overlay: resolve(workbenchRoot, 'overlay.html'),
        },
      },
    },
    resolve: {
      alias: {
        '@contracts': resolve(__dirname, '../contracts'),
        '@client': resolve(__dirname, '../client'),
        'node:fs': nodeBrowserShim,
        'node:fs/promises': nodeBrowserShim,
        'node:path': nodeBrowserShim,
        'node:os': nodeBrowserShim,
        'node:crypto': nodeBrowserShim,
        'node:child_process': nodeBrowserShim,
        'node:module': nodeBrowserShim,
        'node:url': nodeBrowserShim,
        'node:worker_threads': nodeBrowserShim,
        // CJS picomatch has no ESM default; @moeru/eventa (via @sherpaw/kws) needs one.
        picomatch: picomatchEsmShim,
      },
    },
    plugins: [react(), offlineSpeechAssets(), offlineKwsAssets()],
    optimizeDeps: {
      // Keep @sherpaw/kws out of prebundling so Vite can resolve its Worker + WASM
      // via `new URL(..., import.meta.url)`. Pair with picomatch ESM alias above.
      exclude: ['@sherpaw/kws', '@sherpaw/preloader', '@sherpaw/shared'],
    },
    worker: {
      format: 'es',
    },
    assetsInclude: ['**/*.wasm'],
    server: {
      // Bind IPv4 as well as IPv6 so Electron and http://127.0.0.1 can load.
      host: true,
    },
  },
})
