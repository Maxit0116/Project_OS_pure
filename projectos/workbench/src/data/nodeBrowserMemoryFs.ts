/**
 * In-memory POSIX filesystem for the browser workbench.
 * Mock LocalApi still writes diagram / wireframe artifacts under `/tmp` and
 * `mock://` roots. Those calls used to hit throwing `node:fs` stubs and abort
 * overlay load/generate. This volume never touches the real disk.
 */

type DirNode = { kind: 'dir'; children: Map<string, FsNode> }
type FileNode = { kind: 'file'; data: Uint8Array }
type FsNode = DirNode | FileNode

export type MemoryDirent = {
  name: string
  isDirectory: () => boolean
  isFile: () => boolean
  isSymbolicLink: () => boolean
}

export type MemoryStats = {
  isDirectory: () => boolean
  isFile: () => boolean
  isSymbolicLink: () => boolean
  size: number
  mode: number
  dev: number
  ino: number
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()

function makeDir(): DirNode {
  return { kind: 'dir', children: new Map() }
}

const root: DirNode = makeDir()

function collapse(path: string): string[] {
  const out: string[] = []
  for (const part of path.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      out.pop()
      continue
    }
    out.push(part)
  }
  return out
}

export function canonicalizeMemoryPath(input: string): string {
  const raw = String(input ?? '').replaceAll('\\', '/')
  if (!raw) return '/'
  const protocol = raw.match(/^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)(.*)$/)
  if (protocol) {
    const rest = collapse(protocol[2] ?? '').join('/')
    return rest ? `${protocol[1]}${rest}` : protocol[1]
  }
  if (raw.startsWith('/')) {
    const rest = collapse(raw).join('/')
    return rest ? `/${rest}` : '/'
  }
  const rest = collapse(raw).join('/')
  return rest ? `/${rest}` : '/'
}

function splitPath(canonical: string): { volume: string; parts: string[] } {
  const protocol = canonical.match(/^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)(.*)$/)
  if (protocol) {
    return {
      volume: protocol[1]!,
      parts: collapse(protocol[2] ?? ''),
    }
  }
  return { volume: '', parts: canonical === '/' ? [] : collapse(canonical) }
}

function volumeRoot(volume: string): DirNode {
  if (!volume) return root
  const existing = root.children.get(volume)
  if (existing?.kind === 'dir') return existing
  const created = makeDir()
  root.children.set(volume, created)
  return created
}

function lookup(canonical: string): FsNode | null {
  const { volume, parts } = splitPath(canonical)
  let current: FsNode = volumeRoot(volume)
  for (const part of parts) {
    if (current.kind !== 'dir') return null
    const next = current.children.get(part)
    if (!next) return null
    current = next
  }
  return current
}

function parentAndName(canonical: string): { parent: DirNode; name: string } | null {
  const { volume, parts } = splitPath(canonical)
  if (parts.length === 0) return null
  const name = parts[parts.length - 1]!
  let current = volumeRoot(volume)
  for (const part of parts.slice(0, -1)) {
    const next = current.children.get(part)
    if (!next || next.kind !== 'dir') return null
    current = next
  }
  return { parent: current, name }
}

function enoent(op: string, path: string): never {
  const error = new Error(`ENOENT: no such file or directory, ${op} '${path}'`) as Error & {
    code: string
  }
  error.code = 'ENOENT'
  throw error
}

function eexist(path: string): never {
  const error = new Error(`EEXIST: file already exists, mkdir '${path}'`) as Error & { code: string }
  error.code = 'EEXIST'
  throw error
}

function enotdir(path: string): never {
  const error = new Error(`ENOTDIR: not a directory, '${path}'`) as Error & { code: string }
  error.code = 'ENOTDIR'
  throw error
}

function statsFor(node: FsNode): MemoryStats {
  return {
    isDirectory: () => node.kind === 'dir',
    isFile: () => node.kind === 'file',
    isSymbolicLink: () => false,
    size: node.kind === 'file' ? node.data.byteLength : 0,
    mode: node.kind === 'dir' ? 0o40755 : 0o100644,
    dev: 0,
    ino: 0,
  }
}

function toBytes(data: string | Uint8Array | ArrayBuffer): Uint8Array {
  if (typeof data === 'string') return encoder.encode(data)
  if (data instanceof Uint8Array) return data
  return new Uint8Array(data)
}

function encodeRead(data: Uint8Array, encoding?: string | { encoding?: string } | null): string | Uint8Array {
  const enc = typeof encoding === 'string' ? encoding : encoding?.encoding
  if (!enc) return data
  if (enc === 'utf8' || enc === 'utf-8') return decoder.decode(data)
  throw new Error(`[projectos] memory fs does not support encoding ${enc}`)
}

export function memoryExistsSync(path: string): boolean {
  return lookup(canonicalizeMemoryPath(path)) !== null
}

export function memoryMkdirSync(path: string, options?: { recursive?: boolean } | number): void {
  const canonical = canonicalizeMemoryPath(path)
  const recursive = typeof options === 'object' && options?.recursive === true
  const { volume, parts } = splitPath(canonical)
  let current = volumeRoot(volume)
  if (parts.length === 0) return
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]!
    const last = i === parts.length - 1
    const existing = current.children.get(part)
    if (!existing) {
      if (!recursive && !last) enoent('mkdir', path)
      const created = makeDir()
      current.children.set(part, created)
      current = created
      continue
    }
    if (existing.kind !== 'dir') enotdir(path)
    if (last && !recursive) eexist(path)
    current = existing
  }
}

export function memoryReadFileSync(
  path: string,
  encoding?: string | { encoding?: string } | null,
): string | Uint8Array {
  const node = lookup(canonicalizeMemoryPath(path))
  if (!node || node.kind !== 'file') enoent('open', path)
  return encodeRead(node.data, encoding)
}

export function memoryWriteFileSync(
  path: string,
  data: string | Uint8Array | ArrayBuffer,
): void {
  const canonical = canonicalizeMemoryPath(path)
  const split = parentAndName(canonical)
  if (!split) {
    throw new Error(`EISDIR: illegal operation on a directory, open '${path}'`)
  }
  const existing = split.parent.children.get(split.name)
  if (existing?.kind === 'dir') {
    throw new Error(`EISDIR: illegal operation on a directory, open '${path}'`)
  }
  if (!existing && split.parent.kind !== 'dir') enoent('open', path)
  split.parent.children.set(split.name, { kind: 'file', data: toBytes(data) })
}

export function memoryAppendFileSync(
  path: string,
  data: string | Uint8Array | ArrayBuffer,
): void {
  const canonical = canonicalizeMemoryPath(path)
  const existing = lookup(canonical)
  if (existing?.kind === 'dir') {
    throw new Error(`EISDIR: illegal operation on a directory, open '${path}'`)
  }
  const next = toBytes(data)
  if (!existing) {
    memoryWriteFileSync(path, next)
    return
  }
  const merged = new Uint8Array(existing.data.byteLength + next.byteLength)
  merged.set(existing.data, 0)
  merged.set(next, existing.data.byteLength)
  memoryWriteFileSync(path, merged)
}

export function memoryReaddirSync(
  path: string,
  options?: { withFileTypes?: boolean },
): string[] | MemoryDirent[] {
  const node = lookup(canonicalizeMemoryPath(path))
  if (!node) enoent('scandir', path)
  if (node.kind !== 'dir') enotdir(path)
  const names = [...node.children.keys()].sort()
  if (!options?.withFileTypes) return names
  return names.map((name) => {
    const child = node.children.get(name)!
    return {
      name,
      isDirectory: () => child.kind === 'dir',
      isFile: () => child.kind === 'file',
      isSymbolicLink: () => false,
    }
  })
}

export function memoryStatSync(path: string): MemoryStats {
  const node = lookup(canonicalizeMemoryPath(path))
  if (!node) enoent('stat', path)
  return statsFor(node)
}

export function memoryRmSync(
  path: string,
  options?: { recursive?: boolean; force?: boolean },
): void {
  const canonical = canonicalizeMemoryPath(path)
  const node = lookup(canonical)
  if (!node) {
    if (options?.force) return
    enoent('rm', path)
  }
  if (node.kind === 'dir' && node.children.size > 0 && !options?.recursive) {
    const error = new Error(`ENOTEMPTY: directory not empty, rmdir '${path}'`) as Error & {
      code: string
    }
    error.code = 'ENOTEMPTY'
    throw error
  }
  const split = parentAndName(canonical)
  if (!split) {
    if (node.kind === 'dir') node.children.clear()
    return
  }
  split.parent.children.delete(split.name)
}

export function memoryUnlinkSync(path: string): void {
  const node = lookup(canonicalizeMemoryPath(path))
  if (!node) enoent('unlink', path)
  if (node.kind !== 'file') {
    const error = new Error(`EPERM: operation not permitted, unlink '${path}'`) as Error & {
      code: string
    }
    error.code = 'EPERM'
    throw error
  }
  memoryRmSync(path)
}

export function memoryRenameSync(from: string, to: string): void {
  const source = lookup(canonicalizeMemoryPath(from))
  if (!source) enoent('rename', from)
  const destCanonical = canonicalizeMemoryPath(to)
  const split = parentAndName(destCanonical)
  if (!split) throw new Error(`EISDIR: illegal operation on a directory, rename '${to}'`)
  memoryRmSync(from, { recursive: true, force: true })
  split.parent.children.set(split.name, source)
}

export function memoryMkdtempSync(prefix: string): string {
  const base = canonicalizeMemoryPath(prefix)
  for (let i = 0; i < 1000; i += 1) {
    const candidate = `${base}${Math.random().toString(16).slice(2, 8)}`
    if (!memoryExistsSync(candidate)) {
      memoryMkdirSync(candidate, { recursive: true })
      return candidate
    }
  }
  throw new Error(`[projectos] memory fs could not allocate a temp directory for ${prefix}`)
}

export function resetMemoryFsForTests(): void {
  root.children.clear()
}
