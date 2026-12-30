function unavailable(name: string): never {
  throw new Error(`[projectos] node built-in "${name}" is not available in the browser workbench.`)
}

export function inflateSync(): never {
  return unavailable('zlib.inflateSync')
}
export function inflateRawSync(): never {
  return unavailable('zlib.inflateRawSync')
}
export function gunzipSync(): never {
  return unavailable('zlib.gunzipSync')
}
export function brotliDecompressSync(): never {
  return unavailable('zlib.brotliDecompressSync')
}
export function deflateSync(): never {
  return unavailable('zlib.deflateSync')
}
export function createGzip(): never {
  return unavailable('zlib.createGzip')
}
