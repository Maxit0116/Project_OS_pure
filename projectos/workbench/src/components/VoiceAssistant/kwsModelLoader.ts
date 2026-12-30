import type { KWSModelPack } from '@sherpaw/kws'

import { KWS_MODEL_PUBLIC_BASE } from './heyPureKwsKeywords'

export interface KwsModelLoaderOptions {
  baseUrl?: string
  fetchImpl?: typeof fetch
}

/**
 * Load the vendored sherpa-onnx preload pack from same-origin static assets.
 * Returns null when the pack is missing (dev without staging, or incomplete build).
 */
export async function loadKwsModelPack(
  options: KwsModelLoaderOptions = {},
): Promise<KWSModelPack | null> {
  const base = (options.baseUrl ?? KWS_MODEL_PUBLIC_BASE).replace(/\/$/, '')
  const fetchImpl = options.fetchImpl ?? fetch
  if (typeof fetchImpl !== 'function') return null

  try {
    const [dataRes, metaRes] = await Promise.all([
      fetchImpl(`${base}/preload.data`),
      fetchImpl(`${base}/preload.js.metadata`),
    ])
    if (!dataRes.ok || !metaRes.ok) return null
    const data = await dataRes.arrayBuffer()
    if (data.byteLength < 1_000_000) return null
    const metadata = (await metaRes.json()) as KWSModelPack['metadata']
    if (
      !metadata ||
      typeof metadata !== 'object' ||
      !Array.isArray((metadata as { files?: unknown }).files)
    ) {
      return null
    }
    return { data, metadata }
  } catch {
    return null
  }
}

/** True when the environment can run @sherpaw/kws (Worker + AudioContext). */
export function isLocalKwsRuntimeAvailable(
  globals: {
    Worker?: typeof Worker
    AudioContext?: typeof AudioContext
  } = typeof globalThis !== 'undefined' ? globalThis : {},
): boolean {
  return typeof globals.Worker !== 'undefined' && typeof globals.AudioContext !== 'undefined'
}
