function unavailable(name: string): never {
  throw new Error(`[projectos] node built-in "${name}" is not available in the browser workbench.`)
}

export function isIP(value: string): number {
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(value)) return 4
  if (value.includes(':')) return 6
  return 0
}

export function createServer(): never {
  return unavailable('net.createServer')
}
