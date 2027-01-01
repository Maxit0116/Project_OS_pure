import path from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globalSetup: ['./test-support/sample-fixture-global-setup.ts'],
    // Close ProxyAgent / hygiene / debug-log singletons so workers exit cleanly.
    setupFiles: ['./test-support/vitest-worker-cleanup.ts'],
    // Playwright Electron E2E lives under e2e/ and must not be collected by vitest.
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      '**/cypress/**',
      '**/.{idea,git,cache,output,temp}/**',
      '**/{karma,rollup,webpack,vite,vitest,jest,ava,babel,nyc,cypress,tsup,build,eslint,prettier}.config.*',
      '**/e2e/**',
      // Mini-repo fixtures/oracles for Agent Eval — never collect as Vitest suites.
      '**/evals/tasks/fixtures/**',
      '**/evals/tasks/expected/**',
    ],
  },
  resolve: {
    alias: {
      '@contracts': path.resolve(__dirname, 'contracts'),
      '@client': path.resolve(__dirname, 'client'),
      'monaco-editor': path.resolve(__dirname, 'workbench/src/test/monacoEditorStub.ts'),
    },
  },
})
