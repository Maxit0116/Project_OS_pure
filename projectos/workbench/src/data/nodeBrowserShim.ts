import { sha256Hex } from '../../../services/code-graph/hash'
import {
  memoryAppendFileSync,
  memoryExistsSync,
  memoryMkdirSync,
  memoryMkdtempSync,
  memoryReadFileSync,
  memoryReaddirSync,
  memoryRenameSync,
  memoryRmSync,
  memoryStatSync,
  memoryUnlinkSync,
  memoryWriteFileSync,
} from './nodeBrowserMemoryFs'

/**
 * Browser shim for the Node built-ins that the backend `projectos` package
 * imports. Vite aliases the `node:` modules to this file so the mock workbench
 * can run LocalApi helpers that persist diagram / wireframe artifacts.
 *
 * `node:fs` is an in-memory volume, never the real disk. Unsupported operations
 * still throw loudly. `node:path` is pure string manipulation with POSIX
 * implementations below. There is no process working directory in a browser,
 * so `resolve` treats `/` as the cwd.
 */
function unavailable(name: string): never {
  throw new Error(
    `[projectos] node built-in "${name}" is not available in the browser workbench. ` +
      `The mock client must not touch the real filesystem.`,
  )
}

// node:path — POSIX semantics, mirroring Node's `path.posix`.
export const sep = '/'
export const delimiter = ':'

/** Collapses `.`/`..`/empty segments of a path split on `/`. */
function collapseSegments(segments: string[], absolute: boolean): string[] {
  const out: string[] = []
  for (const segment of segments) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      if (out.length > 0 && out[out.length - 1] !== '..') out.pop()
      else if (!absolute) out.push('..')
      continue
    }
    out.push(segment)
  }
  return out
}

export function normalize(path: string): string {
  if (path.length === 0) return '.'
  const absolute = path.startsWith('/')
  const trailingSlash = path.endsWith('/')
  let normalized = collapseSegments(path.split('/'), absolute).join('/')
  if (normalized.length === 0) return absolute ? '/' : trailingSlash ? './' : '.'
  if (trailingSlash) normalized += '/'
  return absolute ? `/${normalized}` : normalized
}

export function join(...segments: string[]): string {
  const joined = segments.filter((segment) => segment.length > 0).join('/')
  return joined.length === 0 ? '.' : normalize(joined)
}

export function resolve(...segments: string[]): string {
  let resolved = ''
  for (let index = segments.length - 1; index >= 0 && !resolved.startsWith('/'); index -= 1) {
    const segment = segments[index]!
    if (segment.length === 0) continue
    resolved = resolved.length === 0 ? segment : `${segment}/${resolved}`
  }
  // No process cwd in a browser: anchor relative results at the filesystem root.
  return `/${collapseSegments(resolved.split('/'), true).join('/')}`
}

export function isAbsolute(path: string): boolean {
  return path.startsWith('/')
}

export function dirname(path: string): string {
  if (path.length === 0) return '.'
  const hasRoot = path.startsWith('/')
  let end = -1
  let matchedSlash = true
  for (let index = path.length - 1; index >= 1; index -= 1) {
    if (path[index] === '/') {
      if (!matchedSlash) {
        end = index
        break
      }
    } else {
      matchedSlash = false
    }
  }
  if (end === -1) return hasRoot ? '/' : '.'
  if (hasRoot && end === 1) return '//'
  return path.slice(0, end)
}

export function basename(path: string, suffix?: string): string {
  const trimmed = path.replace(/\/+$/, '')
  const base = trimmed.slice(trimmed.lastIndexOf('/') + 1)
  if (suffix !== undefined && suffix !== base && base.endsWith(suffix)) {
    return base.slice(0, base.length - suffix.length)
  }
  return base
}

export function extname(path: string): string {
  const base = basename(path)
  const dot = base.lastIndexOf('.')
  if (dot <= 0 || base === '..') return ''
  return base.slice(dot)
}

export function relative(from: string, to: string): string {
  const fromSegments = resolve(from).split('/').filter(Boolean)
  const toSegments = resolve(to).split('/').filter(Boolean)
  let common = 0
  while (
    common < fromSegments.length &&
    common < toSegments.length &&
    fromSegments[common] === toSegments[common]
  ) {
    common += 1
  }
  return [
    ...fromSegments.slice(common).map(() => '..'),
    ...toSegments.slice(common),
  ].join('/')
}

export const posix = {
  sep,
  delimiter,
  normalize,
  join,
  resolve,
  isAbsolute,
  dirname,
  basename,
  extname,
  relative,
}

export const win32 = {
  isAbsolute(path: string): boolean {
    return /^(?:[\\/]|[a-zA-Z]:[\\/])/.test(path)
  },
}

// node:fs
export function cpSync(): void {
  unavailable('fs.cpSync')
}
export function chmodSync(): void {
  unavailable('fs.chmodSync')
}
export function copyFileSync(src: string, dest: string): void {
  memoryWriteFileSync(dest, memoryReadFileSync(src) as Uint8Array)
}
export function accessSync(path: string): void {
  if (!memoryExistsSync(path)) {
    const error = new Error(`ENOENT: no such file or directory, access '${path}'`) as Error & {
      code: string
    }
    error.code = 'ENOENT'
    throw error
  }
}
export function readlinkSync(): string {
  return unavailable('fs.readlinkSync')
}
export const constants = {
  F_OK: 0,
  R_OK: 4,
  W_OK: 2,
  X_OK: 1,
}
export function existsSync(path: string): boolean {
  if (typeof path !== 'string' || !path) return false
  return memoryExistsSync(path)
}
export function closeSync(): void {
  unavailable('fs.closeSync')
}
export function fchmodSync(): void {
  unavailable('fs.fchmodSync')
}
export function fsyncSync(): void {
  unavailable('fs.fsyncSync')
}
export function fstatSync(): {
  isDirectory(): boolean
  isFile(): boolean
  isSymbolicLink(): boolean
  size: number
  mode: number
  dev: number
  ino: number
} {
  return unavailable('fs.fstatSync')
}
export function lstatSync(path: string) {
  return memoryStatSync(path)
}
export function mkdirSync(path: string, options?: { recursive?: boolean } | number): void {
  memoryMkdirSync(path, options)
}
export function mkdtempSync(prefix: string): string {
  return memoryMkdtempSync(prefix)
}
export function openSync(): number {
  return unavailable('fs.openSync')
}
export function readFileSync(
  path: string,
  encoding?: string | { encoding?: string } | null,
): string | Uint8Array {
  return memoryReadFileSync(path, encoding)
}
export function readSync(): number {
  return unavailable('fs.readSync')
}
export function realpathSync(path: string): string {
  if (!memoryExistsSync(path)) {
    const error = new Error(`ENOENT: no such file or directory, realpath '${path}'`) as Error & {
      code: string
    }
    error.code = 'ENOENT'
    throw error
  }
  return path
}
export function readdirSync(
  path: string,
  options?: { withFileTypes?: boolean },
): string[] | ReturnType<typeof memoryReaddirSync> {
  return memoryReaddirSync(path, options)
}
export function renameSync(from: string, to: string): void {
  memoryRenameSync(from, to)
}
export function rmSync(path: string, options?: { recursive?: boolean; force?: boolean }): void {
  memoryRmSync(path, options)
}
export function unlinkSync(path: string): void {
  memoryUnlinkSync(path)
}
export function statSync(path: string) {
  return memoryStatSync(path)
}
export function writeFileSync(
  path: string,
  data: string | Uint8Array | ArrayBuffer,
): void {
  memoryWriteFileSync(path, data)
}
export function appendFileSync(
  path: string,
  data: string | Uint8Array | ArrayBuffer,
): void {
  memoryAppendFileSync(path, data)
}

// node:os — `tmpdir` names a location on the in-memory volume. The mock client
// derives its agent-memory and diagram roots from it while being constructed.
export function tmpdir(): string {
  return '/tmp'
}

export function homedir(): string {
  return '/home/projectos'
}

// node:crypto — mock LocalApi hashes file contents while assembling fixtures.
// The digest must match Node's sha256 so content hashes stay comparable.
export function createHash(algorithm: string): {
  update(chunk: string | Uint8Array): ReturnType<typeof createHash>
  digest(encoding?: string): string
} {
  if (algorithm !== 'sha256') {
    throw new Error(`[projectos] node:crypto.createHash(${algorithm}) is not available in the browser workbench.`)
  }
  const chunks: string[] = []
  const hash = {
    update(chunk: string | Uint8Array) {
      chunks.push(typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk))
      return hash
    },
    digest(encoding?: string) {
      const hex = sha256Hex(chunks.join(''))
      if (encoding && encoding !== 'hex') {
        throw new Error(`[projectos] node:crypto digest encoding ${encoding} is not available in the browser workbench.`)
      }
      return hex
    },
  }
  return hash
}

export function randomUUID(): string {
  return globalThis.crypto.randomUUID()
}

export function randomBytes(size: number): Uint8Array {
  const bytes = new Uint8Array(size)
  globalThis.crypto.getRandomValues(bytes)
  return bytes
}

export function createHmac(): never {
  return unavailable('crypto.createHmac')
}

export function timingSafeEqual(): boolean {
  return unavailable('crypto.timingSafeEqual')
}

export function createPublicKey(): never {
  return unavailable('crypto.createPublicKey')
}

export function verify(): boolean {
  return unavailable('crypto.verify')
}

// node:child_process — mock mode never shells out. Return a failed result so
// callers that already treat a non-zero status as "unavailable" keep going.
export function spawnSync(): {
  status: number
  stdout: string
  stderr: string
  error: Error
} {
  return {
    status: 1,
    stdout: '',
    stderr: '',
    error: new Error('[projectos] node:child_process.spawnSync is not available in the browser workbench.'),
  }
}

export function spawn(): never {
  return unavailable('child_process.spawn')
}
export function execFile(
  ..._args: unknown[]
): void {
  const maybeCallback = _args[_args.length - 1]
  if (typeof maybeCallback === 'function') {
    maybeCallback(
      new Error('[projectos] node:child_process.execFile is not available in the browser workbench.'),
    )
    return
  }
  unavailable('child_process.execFile')
}
export function execFileSync(): never {
  return unavailable('child_process.execFileSync')
}

// node:module / node:url / node:worker_threads — imported by the CodeGraph
// sidecar host. Mock workspaces never start that sidecar.
export function createRequire(): ((id: string) => never) & { resolve(id: string): string } {
  const requireFn = ((id: string) => unavailable(`module.require(${id})`)) as ((id: string) => never) & {
    resolve(id: string): string
  }
  requireFn.resolve = (id: string) => id
  return requireFn
}

export function fileURLToPath(url: string | URL): string {
  const value = String(url)
  if (value.startsWith('file://')) return decodeURIComponent(value.replace(/^file:\/\//, ''))
  return value
}

export class Worker {
  constructor() {
    unavailable('worker_threads.Worker')
  }
}

export class MessageChannel {
  port1 = { postMessage() {}, on() {} }
  port2 = { postMessage() {}, on() {} }
}

export function receiveMessageOnPort(): undefined {
  return undefined
}

// node:fs/promises — same in-memory volume as the sync APIs.
export async function readFile(
  path: string,
  encoding?: string | { encoding?: string } | null,
): Promise<string | Uint8Array> {
  return memoryReadFileSync(path, encoding)
}
export async function writeFile(
  path: string,
  data: string | Uint8Array | ArrayBuffer,
): Promise<void> {
  memoryWriteFileSync(path, data)
}
export async function mkdir(
  path: string,
  options?: { recursive?: boolean },
): Promise<void> {
  memoryMkdirSync(path, options)
}
export async function mkdtemp(prefix: string): Promise<string> {
  return memoryMkdtempSync(prefix)
}
export async function rm(
  path: string,
  options?: { recursive?: boolean; force?: boolean },
): Promise<void> {
  memoryRmSync(path, options)
}

export const promises = {
  readFile,
  writeFile,
  mkdir,
  mkdtemp,
  rm,
}

// node:util — minimal surface for LocalApi helpers pulled into the browser mock.
export function promisify<TArgs extends unknown[], TResult>(
  fn: (...args: [...TArgs, (error: Error | null, result?: TResult) => void]) => void,
): (...args: TArgs) => Promise<TResult> {
  return (...args: TArgs) =>
    new Promise<TResult>((resolvePromise, reject) => {
      fn(...args, (error: Error | null, result?: TResult) => {
        if (error) reject(error)
        else resolvePromise(result as TResult)
      })
    })
}
