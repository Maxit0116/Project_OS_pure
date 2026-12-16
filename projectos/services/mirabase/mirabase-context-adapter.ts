/**
 * Optional Mirabase Context Compiler adapter (Ask/Plan only).
 * Fail-open: timeouts and errors return null and never widen write paths.
 */

import { createHash } from "node:crypto";

import {
  RETRIEVAL_FENCE_NOTICE,
  RETRIEVAL_MAX_QUOTE_CHARS,
} from "../../contracts/retrieval.js";
import type { MirabaseSettings, ProjectOSSettings } from "../../contracts/settings.js";
import {
  assertMcpHttpHostResolvesSafely,
  assertMcpHttpUrlAllowed,
  McpHttpGuardError,
} from "../mcp/mcp-http-guard.js";
import { formatCitationBlock } from "../retrieval/citation.js";

export const MIRABASE_MCP_LISTING_ID = "community.mirabase";
export const DEFAULT_MIRABASE_API_URL = "http://127.0.0.1:4010";
export const DEFAULT_MIRABASE_BUDGET_TOKENS = 2_500;
export const DEFAULT_MIRABASE_TIMEOUT_MS = 3_000;

export interface ResolvedMirabaseEndpoint {
  apiUrl: string;
  authRef?: string;
  budgetTokens: number;
  timeoutMs: number;
  source: "settings" | "mcp";
}

export interface MirabaseContextHit {
  path: string;
  revision: string;
  quote: string;
  label: string;
}

export interface MirabaseContextPack {
  fence: string;
  contentHash: string;
  hitCount: number;
  packId?: string;
}

export interface CompileMirabaseContextInput {
  query: string;
  apiUrl: string;
  apiKey?: string;
  budgetTokens?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

/**
 * Resolve Mirabase from explicit settings or an enabled Marketplace MCP install.
 * Returns null when the feature is off / not installed.
 */
export function resolveMirabaseEndpoint(
  settings: ProjectOSSettings,
): ResolvedMirabaseEndpoint | null {
  const explicit = settings.mirabase;
  if (explicit?.enabled === false) return null;
  if (explicit?.enabled === true) {
    return {
      apiUrl: normalizeMirabaseApiUrl(explicit.apiUrl || DEFAULT_MIRABASE_API_URL),
      ...(explicit.authRef ? { authRef: explicit.authRef } : {}),
      budgetTokens: explicit.budgetTokens ?? DEFAULT_MIRABASE_BUDGET_TOKENS,
      timeoutMs: explicit.timeoutMs ?? DEFAULT_MIRABASE_TIMEOUT_MS,
      source: "settings",
    };
  }

  const servers = settings.mcpServers ?? [];
  const mcp = servers.find((server) => {
    if (!server.enabled) return false;
    if (server.provenance?.listingId === MIRABASE_MCP_LISTING_ID) return true;
    const id = server.id.toLowerCase();
    const name = server.name.toLowerCase();
    return id.includes("mirabase") || name.includes("mirabase");
  });
  if (!mcp?.url) return null;
  return {
    apiUrl: mirabaseApiUrlFromMcpUrl(mcp.url),
    ...(mcp.authRef ? { authRef: mcp.authRef } : {}),
    budgetTokens: DEFAULT_MIRABASE_BUDGET_TOKENS,
    timeoutMs: DEFAULT_MIRABASE_TIMEOUT_MS,
    source: "mcp",
  };
}

export function normalizeMirabaseApiUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/u, "");
  if (trimmed.toLowerCase().endsWith("/mcp")) {
    return trimmed.slice(0, -4);
  }
  return trimmed;
}

export function mirabaseApiUrlFromMcpUrl(mcpUrl: string): string {
  return normalizeMirabaseApiUrl(mcpUrl);
}

/**
 * POST /v2/retrieval/context — fail-open on any error.
 */
export async function compileMirabaseContext(
  input: CompileMirabaseContextInput,
): Promise<MirabaseContextPack | null> {
  const query = input.query.trim().slice(0, 2_000);
  if (!query) return null;

  let url: URL;
  try {
    url = assertMcpHttpUrlAllowed(
      `${normalizeMirabaseApiUrl(input.apiUrl)}/v2/retrieval/context`,
    );
    await assertMcpHttpHostResolvesSafely(url);
  } catch (error) {
    if (error instanceof McpHttpGuardError) return null;
    return null;
  }

  const budgetTokens = input.budgetTokens ?? DEFAULT_MIRABASE_BUDGET_TOKENS;
  const timeoutMs = input.timeoutMs ?? DEFAULT_MIRABASE_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onParentAbort = () => controller.abort();
  input.signal?.addEventListener("abort", onParentAbort, { once: true });

  try {
    const fetchImpl = input.fetchImpl ?? fetch;
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json",
    };
    if (input.apiKey?.trim()) {
      headers.authorization = `Bearer ${input.apiKey.trim()}`;
    }
    const response = await fetchImpl(url.href, {
      method: "POST",
      headers,
      body: JSON.stringify({
        query,
        budget_tokens: budgetTokens,
        render: "compact",
        tier: "fast",
      }),
      redirect: "error",
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const body = (await response.json()) as unknown;
    return packFromMirabaseResponse(body);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener("abort", onParentAbort);
  }
}

export function packFromMirabaseResponse(body: unknown): MirabaseContextPack | null {
  const hits = extractHits(body);
  if (hits.length === 0) {
    const rendered = extractRenderedText(body);
    if (!rendered) return null;
    const fence = [
      "## Mirabase context (non-authoritative)",
      RETRIEVAL_FENCE_NOTICE,
      "",
      rendered.slice(0, 8_000),
    ].join("\n");
    const packId = extractPackId(body);
    return {
      fence,
      contentHash: hashFence(fence),
      hitCount: 1,
      ...(packId ? { packId } : {}),
    };
  }

  const lines = [
    "## Mirabase context (non-authoritative)",
    RETRIEVAL_FENCE_NOTICE,
  ];
  hits.forEach((hit, offset) => {
    lines.push(
      formatCitationBlock({
        index: offset + 1,
        corpus: "mirabase",
        path: hit.path,
        label: hit.label,
        sourceRevision: hit.revision,
        quote: hit.quote.slice(0, RETRIEVAL_MAX_QUOTE_CHARS),
      }),
    );
  });
  const fence = lines.join("\n\n");
  const packId = extractPackId(body);
  return {
    fence,
    contentHash: hashFence(fence),
    hitCount: hits.length,
    ...(packId ? { packId } : {}),
  };
}

export function mergeRetrievalFences(
  primary: string,
  mirabase: string | null | undefined,
): string {
  const a = primary.trim();
  const b = (mirabase ?? "").trim();
  if (!a) return b;
  if (!b) return a;
  return `${a}\n\n${b}`;
}

export function hashRetrievalFence(fence: string): string {
  return hashFence(fence);
}

function extractHits(body: unknown): MirabaseContextHit[] {
  if (!body || typeof body !== "object") return [];
  const record = body as Record<string, unknown>;
  const candidates = [
    record.items,
    record.sources,
    record.passages,
    (record.rendered as { items?: unknown } | undefined)?.items,
  ];
  const hits: MirabaseContextHit[] = [];
  for (const list of candidates) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const hit = coerceHit(item);
      if (hit) hits.push(hit);
      if (hits.length >= 8) return hits;
    }
    if (hits.length > 0) return hits;
  }
  return hits;
}

function coerceHit(item: unknown): MirabaseContextHit | null {
  if (!item || typeof item !== "object") return null;
  const record = item as Record<string, unknown>;
  const path =
    stringField(record.path)
    ?? stringField(record.entry_path)
    ?? stringField(record.file)
    ?? stringField(record.name);
  const revision =
    stringField(record.version)
    ?? stringField(record.revision)
    ?? stringField(record.source_revision)
    ?? stringField(record.etag)
    ?? "unknown";
  const quote =
    stringField(record.quote)
    ?? stringField(record.text)
    ?? stringField(record.content)
    ?? stringField(record.excerpt)
    ?? "";
  if (!path || !quote.trim()) return null;
  return {
    path,
    revision,
    quote: quote.trim(),
    label: stringField(record.label) ?? path,
  };
}

function extractRenderedText(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  const rendered = record.rendered;
  if (typeof rendered === "string" && rendered.trim()) return rendered.trim();
  if (rendered && typeof rendered === "object") {
    const text = stringField((rendered as Record<string, unknown>).text);
    if (text) return text;
  }
  return stringField(record.text);
}

function extractPackId(body: unknown): string | undefined {
  if (!body || typeof body !== "object") return undefined;
  return stringField((body as Record<string, unknown>).pack_id) ?? undefined;
}

function stringField(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function hashFence(fence: string): string {
  return `sha256:${createHash("sha256").update(fence, "utf8").digest("hex")}`;
}

/** Test helper: settings-shaped mirabase block. */
export function mirabaseSettings(
  partial: Partial<MirabaseSettings> & { enabled: boolean },
): MirabaseSettings {
  return {
    enabled: partial.enabled,
    apiUrl: partial.apiUrl ?? DEFAULT_MIRABASE_API_URL,
    ...(partial.authRef ? { authRef: partial.authRef } : {}),
    ...(partial.budgetTokens !== undefined ? { budgetTokens: partial.budgetTokens } : {}),
    ...(partial.timeoutMs !== undefined ? { timeoutMs: partial.timeoutMs } : {}),
  };
}
