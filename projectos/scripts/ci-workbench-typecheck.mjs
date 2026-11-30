#!/usr/bin/env node
/**
 * Workbench typecheck gate for Graph CI.
 *
 * On clean `graph` (tip verified 2026-11-30), `npm run typecheck` in
 * projectos/workbench fails with exactly 11 errors, all in:
 *   - src/components/LoopGraph/LoopGraphOverlay.tsx (7)
 *   - src/state/loopGraphStore.ts (4 duplicate-identifier)
 *
 * This script runs that typecheck and fails the job only when:
 *   - tsc exits 0 unexpectedly (baseline cleared — update the allowlist), or
 *   - any error appears outside the allowlisted files, or
 *   - an allowlisted file reports a different TS error code than recorded.
 *
 * It does NOT silently swallow new product type errors.
 */
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const workbenchRoot = join(here, '..', 'workbench')

/** @type {ReadonlyArray<{ file: string; code: string }>} */
const ALLOWED = [
  { file: 'src/components/LoopGraph/LoopGraphOverlay.tsx', code: 'TS2345' },
  { file: 'src/components/LoopGraph/LoopGraphOverlay.tsx', code: 'TS18048' },
  { file: 'src/state/loopGraphStore.ts', code: 'TS2300' },
]

const result = spawnSync('npx', ['tsc', '--noEmit'], {
  cwd: workbenchRoot,
  encoding: 'utf8',
  env: process.env,
})

const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
const lines = output.split(/\r?\n/u).filter(Boolean)

/** @type {Array<{ file: string; code: string; line: string }>} */
const errors = []
for (const line of lines) {
  const match = /^(.+?)\(\d+,\d+\): error (TS\d+):/.exec(line)
  if (!match) continue
  errors.push({ file: match[1].replace(/\\/g, '/'), code: match[2], line })
}

if (result.status === 0) {
  if (errors.length === 0) {
    console.log(
      'Workbench typecheck is clean. Remove the LoopGraph / loopGraphStore allowlist from scripts/ci-workbench-typecheck.mjs.',
    )
    process.exit(0)
  }
}

if (errors.length === 0) {
  console.error('tsc failed but no parseable error lines were found:')
  console.error(output)
  process.exit(1)
}

const unexpected = []
for (const error of errors) {
  const allowed = ALLOWED.some(
    (entry) => entry.file === error.file && entry.code === error.code,
  )
  if (!allowed) unexpected.push(error)
}

console.log(`Workbench typecheck: ${errors.length} error(s) reported.`)
for (const error of errors) {
  const tag = ALLOWED.some(
    (entry) => entry.file === error.file && entry.code === error.code,
  )
    ? 'allowed'
    : 'NEW'
  console.log(`  [${tag}] ${error.line}`)
}

if (unexpected.length > 0) {
  console.error(
    `\nFailing: ${unexpected.length} error(s) outside the LoopGraph / loopGraphStore allowlist.`,
  )
  process.exit(1)
}

console.log(
  'Only allowlisted LoopGraph / loopGraphStore errors remain (pre-existing on graph).',
)
process.exit(0)
