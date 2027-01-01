import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import { offlineKwsAssets } from './vite/offlineKwsAssets'
import { offlineSpeechAssets } from './vite/offlineSpeechAssets'

const nodeBrowserShim = path.resolve(__dirname, 'src/data/nodeBrowserShim.ts')
const nodePathBrowserShim = path.resolve(__dirname, 'src/data/nodePathBrowserShim.ts')
const nodeOsBrowserShim = path.resolve(__dirname, 'src/data/nodeOsBrowserShim.ts')
const nodeNetBrowserShim = path.resolve(__dirname, 'src/data/nodeNetBrowserShim.ts')
const nodeDnsBrowserShim = path.resolve(__dirname, 'src/data/nodeDnsBrowserShim.ts')
const nodeHttpBrowserShim = path.resolve(__dirname, 'src/data/nodeHttpBrowserShim.ts')
const nodeHttpsBrowserShim = path.resolve(__dirname, 'src/data/nodeHttpsBrowserShim.ts')
const nodeZlibBrowserShim = path.resolve(__dirname, 'src/data/nodeZlibBrowserShim.ts')
const nodeProcessBrowserShim = path.resolve(__dirname, 'src/data/nodeProcessBrowserShim.ts')
const nodeStreamBrowserShim = path.resolve(__dirname, 'src/data/nodeStreamBrowserShim.ts')
const picomatchEsmShim = path.resolve(__dirname, 'src/shims/picomatchEsm.ts')
const mockWorkbenchClient = path.resolve(__dirname, 'src/data/createWorkbenchClient.ts')
const sandboxWorkbenchClient = path.resolve(
  __dirname,
  'src/sandbox/createSandboxWorkbenchClient.ts',
)
const isSandbox = process.env.PROJECTOS_SANDBOX === '1'

function mockWorkbenchClientPlugin() {
  return {
    name: 'projectos-mock-workbench-client',
    enforce: 'pre' as const,
    resolveId(id: string) {
      if (
        /(^|\/)workbenchClient(\.ts)?$/.test(id) &&
        !id.includes('createWorkbenchClient') &&
        !id.includes('createSandboxWorkbenchClient')
      ) {
        return isSandbox ? sandboxWorkbenchClient : mockWorkbenchClient
      }
      return null
    },
  }
}

function mockBrowserProcessPlugin() {
  return {
    name: 'projectos-mock-browser-process',
    transformIndexHtml() {
      return [
        {
          tag: 'script',
          injectTo: 'head-prepend' as const,
          children: `if (typeof globalThis.global === "undefined") {
  globalThis.global = globalThis;
}
if (typeof globalThis.process === "undefined") {
  globalThis.process = {
    env: {},
    argv: [],
    pid: 0,
    platform: "browser",
    versions: { node: "0.0.0" },
    cwd: function () { return "/"; },
    stdout: { write: function () {} },
    stderr: { write: function () {} },
  };
}
if (typeof globalThis.Buffer === "undefined") {
  globalThis.Buffer = {
    from: function (value) {
      if (typeof value === "string") return new TextEncoder().encode(value);
      return value;
    },
    isBuffer: function () { return false; },
    alloc: function (size) { return new Uint8Array(size); },
  };
}`,
        },
      ]
    },
  }
}

const isVitest = process.env.VITEST === 'true'

export default defineConfig({
  plugins: [mockWorkbenchClientPlugin(), mockBrowserProcessPlugin(), react(), offlineSpeechAssets(), offlineKwsAssets()],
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
    alias: [
      { find: '@contracts', replacement: path.resolve(__dirname, '../contracts') },
      { find: '@client', replacement: path.resolve(__dirname, '../client') },
      // Browser mock only. Vitest runs in Node and must keep real fs/path so
      // source-inspection tests can read files from disk.
      ...(isVitest
        ? []
        : [
            { find: 'node:fs/promises', replacement: nodeBrowserShim },
            { find: 'node:fs', replacement: nodeBrowserShim },
            { find: 'node:path', replacement: nodePathBrowserShim },
            { find: 'node:os', replacement: nodeOsBrowserShim },
            { find: 'node:crypto', replacement: nodeBrowserShim },
            { find: 'node:child_process', replacement: nodeBrowserShim },
            { find: 'node:module', replacement: nodeBrowserShim },
            { find: 'node:url', replacement: nodeBrowserShim },
            { find: 'node:util', replacement: nodeBrowserShim },
            { find: 'node:stream', replacement: nodeStreamBrowserShim },
            { find: 'node:worker_threads', replacement: nodeBrowserShim },
            { find: 'node:dns/promises', replacement: nodeDnsBrowserShim },
            { find: 'node:net', replacement: nodeNetBrowserShim },
            { find: 'node:http', replacement: nodeHttpBrowserShim },
            { find: 'node:https', replacement: nodeHttpsBrowserShim },
            { find: 'node:zlib', replacement: nodeZlibBrowserShim },
            { find: 'node:process', replacement: nodeProcessBrowserShim },
          ]),
      // CJS picomatch has no ESM default; @moeru/eventa (via @sherpaw/kws) needs one.
      { find: 'picomatch', replacement: picomatchEsmShim },
    ],
  },
  server: {
    port: 5173,
    // Bind IPv4 as well as IPv6 so http://127.0.0.1 works for local UI checks.
    host: true,
  },
})
