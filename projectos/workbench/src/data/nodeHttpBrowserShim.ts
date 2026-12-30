function unavailable(name: string): never {
  throw new Error(`[projectos] node built-in "${name}" is not available in the browser workbench.`)
}

export function createServer(): never {
  return unavailable('http.createServer')
}

export function request(): never {
  return unavailable('http.request')
}

export function get(): never {
  return unavailable('http.get')
}

const http = { createServer, request, get }
export default http
