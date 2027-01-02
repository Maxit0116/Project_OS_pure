function unavailable(name: string): never {
  throw new Error(`[projectos] node built-in "${name}" is not available in the browser workbench.`)
}

export function request(): never {
  return unavailable('https.request')
}

export function get(): never {
  return unavailable('https.get')
}

const https = { request, get }
export default https
