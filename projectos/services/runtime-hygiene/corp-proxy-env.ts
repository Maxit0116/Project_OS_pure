/**
 * CorpProxyEnv — uniform corporate proxy / CA env resolution for LLM HTTP
 * clients, MCP servers, and CLI adapters.
 *
 * Resolves HTTP_PROXY / HTTPS_PROXY / ALL_PROXY / NO_PROXY / NODE_EXTRA_CA_CERTS
 * case-insensitively, validates NO_PROXY host / CIDR / wildcard matching, and
 * builds sanitized child-process env passthrough objects.
 */

const PROXY_KEYS = [
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "NO_PROXY",
  "NODE_EXTRA_CA_CERTS",
] as const;

export type CorpProxyKey = (typeof PROXY_KEYS)[number];

export type ResolvedCorpProxyEnv = {
  HTTP_PROXY?: string;
  HTTPS_PROXY?: string;
  ALL_PROXY?: string;
  NO_PROXY?: string;
  NODE_EXTRA_CA_CERTS?: string;
};

export type ChildProxyEnvTarget = "llm" | "mcp" | "cli";

export type BuildChildProxyEnvOptions = {
  /** Source env (defaults to process.env). */
  env?: NodeJS.ProcessEnv;
  /** Extra keys to copy through unchanged (never secrets — caller-owned). */
  passthroughKeys?: readonly string[];
  /** Base env to start from (defaults to empty). */
  base?: NodeJS.ProcessEnv;
  /** Target adapter label (reserved for future per-target filtering). */
  target?: ChildProxyEnvTarget;
};

function readCaseInsensitive(
  env: NodeJS.ProcessEnv,
  key: string,
): string | undefined {
  if (Object.prototype.hasOwnProperty.call(env, key)) {
    const direct = env[key];
    if (typeof direct === "string" && direct.trim() !== "") return direct.trim();
  }
  const lower = key.toLowerCase();
  const upper = key.toUpperCase();
  for (const [name, value] of Object.entries(env)) {
    if (typeof value !== "string" || value.trim() === "") continue;
    const n = name.toLowerCase();
    if (n === lower || name === upper || name === key) return value.trim();
  }
  return undefined;
}

/**
 * Resolve canonical uppercase proxy / CA keys from a process env object.
 * Prefers an exact uppercase hit, then any case-insensitive match.
 */
export function resolveCorpProxyEnv(
  env: NodeJS.ProcessEnv = process.env,
): ResolvedCorpProxyEnv {
  const out: ResolvedCorpProxyEnv = {};
  for (const key of PROXY_KEYS) {
    const value = readCaseInsensitive(env, key);
    if (value !== undefined) {
      out[key] = value;
    }
  }
  return out;
}

function parseNoProxyList(noProxy: string | undefined): string[] {
  if (!noProxy || noProxy.trim() === "") return [];
  return noProxy
    .split(/[\s,]+/u)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let n = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/u.test(part)) return null;
    const octet = Number(part);
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) return null;
    n = (n << 8) + octet;
  }
  return n >>> 0;
}

function matchCidr(ip: string, cidr: string): boolean {
  const [range, bitsRaw] = cidr.split("/");
  if (!range || bitsRaw === undefined) return false;
  const ipInt = ipv4ToInt(ip);
  const rangeInt = ipv4ToInt(range);
  const bits = Number(bitsRaw);
  if (ipInt === null || rangeInt === null) return false;
  if (!Number.isInteger(bits) || bits < 0 || bits > 32) return false;
  if (bits === 0) return true;
  const mask = bits === 32 ? 0xffffffff : (~((1 << (32 - bits)) - 1)) >>> 0;
  return (ipInt & mask) === (rangeInt & mask);
}

function hostnameMatchesPattern(hostname: string, pattern: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/u, "");
  let pat = pattern.toLowerCase().replace(/\.$/u, "");

  if (pat === "*") return true;

  // Strip optional leading scheme leftovers / brackets for IPv6 literals.
  if (pat.startsWith("[") && pat.endsWith("]")) {
    pat = pat.slice(1, -1);
  }

  // CIDR (IPv4 only in this hygiene module).
  if (pat.includes("/")) {
    return matchCidr(host, pat);
  }

  // Exact IP or hostname.
  if (pat === host) return true;

  // Leading-dot suffix: ".example.com" matches example.com and *.example.com
  if (pat.startsWith(".")) {
    const suffix = pat.slice(1);
    return host === suffix || host.endsWith(`.${suffix}`);
  }

  // Single-segment wildcard: "*.example.com"
  if (pat.startsWith("*.")) {
    const suffix = pat.slice(2);
    if (!suffix) return false;
    if (host === suffix) return false;
    return host.endsWith(`.${suffix}`);
  }

  // Trailing wildcard: "example.*"
  if (pat.endsWith(".*")) {
    const prefix = pat.slice(0, -2);
    return host === prefix || host.startsWith(`${prefix}.`);
  }

  return false;
}

/**
 * Return true when `url` should bypass the configured proxy according to
 * NO_PROXY host / CIDR / wildcard rules.
 */
export function shouldBypassProxy(
  url: string,
  noProxy?: string,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const list = parseNoProxyList(
    noProxy ?? resolveCorpProxyEnv(env).NO_PROXY,
  );
  if (list.length === 0) return false;
  if (list.some((entry) => entry === "*")) return true;

  let hostname: string;
  try {
    hostname = new URL(url).hostname;
  } catch {
    return false;
  }
  if (!hostname) return false;

  // Strip IPv6 brackets if present.
  const normalized =
    hostname.startsWith("[") && hostname.endsWith("]")
      ? hostname.slice(1, -1)
      : hostname;

  return list.some((entry) => hostnameMatchesPattern(normalized, entry));
}

/**
 * Pick the effective proxy URL for a request target, respecting scheme and
 * NO_PROXY bypass. Returns undefined when the request should go direct.
 */
export function selectProxyUrlForTarget(
  url: string,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const resolved = resolveCorpProxyEnv(env);
  if (shouldBypassProxy(url, resolved.NO_PROXY, env)) return undefined;

  let protocol = "";
  try {
    protocol = new URL(url).protocol.replace(/:$/u, "").toLowerCase();
  } catch {
    return resolved.ALL_PROXY ?? resolved.HTTPS_PROXY ?? resolved.HTTP_PROXY;
  }

  if (protocol === "https") {
    return resolved.HTTPS_PROXY ?? resolved.ALL_PROXY ?? resolved.HTTP_PROXY;
  }
  if (protocol === "http") {
    return resolved.HTTP_PROXY ?? resolved.ALL_PROXY;
  }
  return resolved.ALL_PROXY ?? resolved.HTTPS_PROXY ?? resolved.HTTP_PROXY;
}

/**
 * Build a sanitized env object containing only the canonical proxy / CA keys
 * (plus optional explicit passthrough keys) for spawning child processes.
 * Does not copy arbitrary parent secrets.
 */
export function buildChildProcessProxyEnv(
  options: BuildChildProxyEnvOptions = {},
): NodeJS.ProcessEnv {
  const source = options.env ?? process.env;
  const resolved = resolveCorpProxyEnv(source);
  const out: NodeJS.ProcessEnv = { ...(options.base ?? {}) };

  for (const key of PROXY_KEYS) {
    const value = resolved[key];
    if (value !== undefined) {
      out[key] = value;
    }
  }

  for (const key of options.passthroughKeys ?? []) {
    const value = source[key];
    if (typeof value === "string") {
      out[key] = value;
    }
  }

  // Touch target so exactOptionalPropertyTypes callers can pass it without lint noise.
  void options.target;

  return out;
}

export const CORP_PROXY_ENV_KEYS: readonly CorpProxyKey[] = PROXY_KEYS;
