export async function lookup(): Promise<never> {
  throw new Error('[projectos] node:dns/promises.lookup is not available in the browser workbench.')
}
