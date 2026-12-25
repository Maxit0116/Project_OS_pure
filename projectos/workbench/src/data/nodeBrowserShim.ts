import { sha256Hex } from '../../../services/code-graph/hash'

/**
 * Browser shim for the Node built-ins that the backend `projectos` package
 * imports. The workbench only ever exercises the in-memory mock path
 * (`MockProjectOSApiClient` overrides all disk access), so the `node:fs`
 * functions are imported but never called at runtime. They throw loudly so
 * that any accidental real-filesystem access surfaces immediately instead of
 * silently misbehaving. Vite aliases the `node:` modules to this file.
 *
 * `node:path` is different: it is pure string manipulation with no filesystem
 * access, and backend modules call it while they are being imported (for example
 * `const PATH = join(".projectos", "x.json")` at module scope). It therefore has
 * real POSIX implementations below rather than throwing stubs. There is no process
 * working directory in a browser, so `resolve` treats `/` as the cwd.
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
export function copyFileSync(): void {
  unavailable('fs.copyFileSync')
}
export function accessSync(): void {
  unavailable('fs.accessSync')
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
export function existsSync(): boolean {
  return unavailable('fs.existsSync')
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
export function lstatSync(): {
  isDirectory(): boolean
  isFile(): boolean
  isSymbolicLink(): boolean
  size: number
  mode: number
  dev: number
  ino: number
} {
  return unavailable('fs.lstatSync')
}
export function mkdirSync(): void {
  unavailable('fs.mkdirSync')
}
export function mkdtempSync(): string {
  return unavailable('fs.mkdtempSync')
}
export function openSync(): number {
  return unavailable('fs.openSync')
}
export function readFileSync(): string {
  return unavailable('fs.readFileSync')
}
export function readSync(): number {
  return unavailable('fs.readSync')
}
export function realpathSync(): string {
  return unavailable('fs.realpathSync')
}
export function readdirSync(): string[] {
  return unavailable('fs.readdirSync')
}
export function renameSync(): void {
  unavailable('fs.renameSync')
}
export function rmSync(): void {
  unavailable('fs.rmSync')
}
export function unlinkSync(): void {
  unavailable('fs.unlinkSync')
}
export function statSync(): { isDirectory(): boolean; isFile(): boolean; size: number } {
  return unavailable('fs.statSync')
}
export function writeFileSync(): void {
  unavailable('fs.writeFileSync')
}
export function appendFileSync(): void {
  unavailable('fs.appendFileSync')
}

// node:os — `tmpdir` is only used to *name* a location (the mock client derives its
// agent-memory root from it while being constructed). There is no OS temp directory
// in a browser, so it reports a fixed virtual one; any attempt to actually read or
// write under it still hits the throwing `node:fs` stubs above.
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

// node:fs/promises — marketplace caches import these. Mock mode never touches disk.
export async function readFile(): Promise<string> {
  return unavailable('fs.promises.readFile')
}
export async function writeFile(): Promise<void> {
  unavailable('fs.promises.writeFile')
}
export async function mkdir(): Promise<void> {
  unavailable('fs.promises.mkdir')
}
export async function mkdtemp(): Promise<string> {
  return unavailable('fs.promises.mkdtemp')
}
export async function rm(): Promise<void> {
  unavailable('fs.promises.rm')
}

export const promises = {
  readFile,
  writeFile,
  mkdir,
  mkdtemp,
  rm,
}
