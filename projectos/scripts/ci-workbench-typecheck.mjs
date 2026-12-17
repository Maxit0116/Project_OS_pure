#!/usr/bin/env node
/**
 * Workbench typecheck gate for Graph CI.
 *
 * Expects a clean `npx tsc --noEmit` in projectos/workbench (no allowlisted
 * LoopGraph / loopGraphStore baseline). Fails on any reported error.
 */
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const workbenchRoot = join(here, '..', 'workbench')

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

if (result.status === 0 && errors.length === 0) {
  console.log('Workbench typecheck is clean (zero errors).')
  process.exit(0)
}

if (errors.length === 0) {
  console.error('tsc failed but no parseable error lines were found:')
  console.error(output)
  process.exit(1)
}

console.error(`Workbench typecheck: ${errors.length} error(s) reported.`)
for (const error of errors) {
  console.error(`  ${error.line}`)
}
process.exit(1)
