/**
 * Provider proxy dispatch — build an undici ProxyAgent when HTTP(S)_PROXY
 * applies to a model request URL. Used by model-gateway providers so outbound
 * fetch honors corp proxy / NO_PROXY without relying on NODE_USE_ENV_PROXY
 * (which Node only reads at process start).
 */

import { ProxyAgent, type Dispatcher } from "undici";

import {
  resolveCorpProxyEnv,
  selectProxyUrlForTarget,
} from "./corp-proxy-env.js";

const agentByProxyUrl = new Map<string, Dispatcher>();

/**
 * Canonicalize corp proxy / CA env keys onto `process.env` (uppercase).
 * Does not set NODE_USE_ENV_PROXY (must be present at process launch to affect
 * the global undici dispatcher); per-request ProxyAgent is preferred.
 */
export function ensureCorpProxyProcessEnv(
  env: NodeJS.ProcessEnv = process.env,
): ReturnType<typeof resolveCorpProxyEnv> {
  const resolved = resolveCorpProxyEnv(env);
  for (const [key, value] of Object.entries(resolved)) {
    if (typeof value === "string" && value.length > 0) {
      env[key] = value;
    }
  }
  return resolved;
}

/**
 * Return a cached undici ProxyAgent for `url` when a corp proxy applies.
 * Undefined means go direct (NO_PROXY match or no proxy configured).
 */
export function getProviderProxyDispatcher(
  url: string,
  env: NodeJS.ProcessEnv = process.env,
): Dispatcher | undefined {
  ensureCorpProxyProcessEnv(env);
  const proxyUrl = selectProxyUrlForTarget(url, env);
  if (!proxyUrl) return undefined;

  const cached = agentByProxyUrl.get(proxyUrl);
  if (cached) return cached;

  const agent = new ProxyAgent(proxyUrl);
  agentByProxyUrl.set(proxyUrl, agent);
  return agent;
}

/** Test helper — drop cached agents between cases. */
export function resetProviderProxyDispatcherCacheForTests(): void {
  for (const agent of agentByProxyUrl.values()) {
    try {
      void (agent as { close?: () => void }).close?.();
    } catch {
      /* best-effort */
    }
  }
  agentByProxyUrl.clear();
}
