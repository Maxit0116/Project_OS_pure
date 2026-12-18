import { createHash } from "node:crypto";
import { isIP } from "node:net";
import path from "node:path";
import {
  canMirrorLicenseTier,
  type AssetLicenseTier,
} from "../../contracts/asset-library.js";
import { verifyMcpCatalogSignature } from "../mcp-catalog/verify.js";
import {
  assertMcpHttpHostResolvesSafely,
  assertMcpHttpUrlAllowed,
  type McpDnsLookup,
} from "../mcp/mcp-http-guard.js";

export class AssetSecurityError extends Error {
  readonly code:
    | "INVALID_URL"
    | "HOST_NOT_ALLOWED"
    | "PRIVATE_ADDRESS_BLOCKED"
    | "SIGNATURE_INVALID"
    | "CHECKSUM_MISMATCH"
    | "MIRROR_FORBIDDEN"
    | "PATH_TRAVERSAL";

  constructor(code: AssetSecurityError["code"], message: string) {
    super(message);
    this.name = "AssetSecurityError";
    this.code = code;
  }
}

export function sha256Hex(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

export function assertSha256Matches(
  data: Buffer | string,
  expectedHex: string,
  label = "asset payload",
): void {
  const actual = sha256Hex(data).toLowerCase();
  const expected = expectedHex.trim().toLowerCase();
  if (actual !== expected) {
    throw new AssetSecurityError(
      "CHECKSUM_MISMATCH",
      `SHA-256 mismatch for ${label}: expected ${expected}, got ${actual}`,
    );
  }
}

/** Reuse the Ed25519 SPKI verification from mcp-catalog / skill-marketplace. */
export function verifyAssetCatalogSignature(input: {
  bodyUtf8: string;
  signatureBase64: string;
  publicKeySpkiBase64: string;
}): void {
  try {
    verifyMcpCatalogSignature(input);
  } catch (error) {
    throw new AssetSecurityError(
      "SIGNATURE_INVALID",
      error instanceof Error ? error.message : String(error),
    );
  }
}

function isLoopbackOrPrivateHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (lower === "localhost" || lower.endsWith(".localhost")) return true;
  const ipVer = isIP(lower);
  if (ipVer === 4) {
    const parts = lower.split(".").map((n) => Number.parseInt(n, 10));
    const [a = 0, b = 0] = parts;
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  if (ipVer === 6) {
    if (
      lower === "::1" ||
      lower === "::" ||
      lower.startsWith("fc") ||
      lower.startsWith("fd") ||
      lower.startsWith("fe80")
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Validates that an outbound upstream/CDN asset URL is HTTPS, passes SSRF
 * checks, blocks loopback/private hosts, and matches the provider's allowlist.
 */
export async function assertAssetUrlAllowed(
  rawUrl: string,
  allowedHosts: readonly string[],
  options?: { resolveDns?: McpDnsLookup | undefined; allowHttpForTest?: boolean | undefined },
): Promise<URL> {
  let url: URL;
  try {
    url = assertMcpHttpUrlAllowed(rawUrl);
  } catch (error) {
    throw new AssetSecurityError(
      "INVALID_URL",
      error instanceof Error ? error.message : String(error),
    );
  }
  if (!options?.allowHttpForTest && url.protocol !== "https:") {
    throw new AssetSecurityError(
      "INVALID_URL",
      `Asset URL must use https: ${url.protocol}`,
    );
  }
  const host = url.hostname.toLowerCase();
  if (isLoopbackOrPrivateHost(host)) {
    throw new AssetSecurityError(
      "PRIVATE_ADDRESS_BLOCKED",
      `Asset URL targets a private or loopback host: ${host}`,
    );
  }
  if (allowedHosts.length > 0) {
    const normalizedAllowed = allowedHosts.map((h) => h.toLowerCase());
    const matched = normalizedAllowed.some(
      (allowed) => host === allowed || host.endsWith(`.${allowed}`),
    );
    if (!matched) {
      throw new AssetSecurityError(
        "HOST_NOT_ALLOWED",
        `Host "${host}" is not in provider allowlist [${normalizedAllowed.join(", ")}]`,
      );
    }
  }
  try {
    await assertMcpHttpHostResolvesSafely(url, options?.resolveDns);
  } catch (error) {
    throw new AssetSecurityError(
      "PRIVATE_ADDRESS_BLOCKED",
      error instanceof Error ? error.message : String(error),
    );
  }
  return url;
}

/** Guard against mirroring non-redistributable assets into Project OS CDN. */
export function assertMirrorAllowed(
  providerId: string,
  tier: AssetLicenseTier,
): void {
  if (!canMirrorLicenseTier(tier)) {
    throw new AssetSecurityError(
      "MIRROR_FORBIDDEN",
      `Provider "${providerId}" with license tier "${tier}" cannot be mirrored; use proxy-only or index-only mode.`,
    );
  }
}

/**
 * Resolves a relative file path inside a workspace root and rejects traversal
 * outside `rootDir` (including absolute paths and `..` escapes).
 */
export function resolveSafeWorkspacePath(
  rootDir: string,
  relativePath: string,
): string {
  const trimmed = relativePath.trim();
  if (!trimmed || path.isAbsolute(trimmed) || trimmed.includes("\0")) {
    throw new AssetSecurityError(
      "PATH_TRAVERSAL",
      `Invalid relative asset path: "${relativePath}"`,
    );
  }
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(resolvedRoot, trimmed);
  if (
    resolvedTarget !== resolvedRoot &&
    !resolvedTarget.startsWith(`${resolvedRoot}${path.sep}`)
  ) {
    throw new AssetSecurityError(
      "PATH_TRAVERSAL",
      `Asset path escapes workspace root: "${relativePath}"`,
    );
  }
  return resolvedTarget;
}

const DANGEROUS_TAG_BLOCKS = [
  "script",
  "foreignobject",
  "iframe",
  "object",
  "embed",
  "applet",
  "meta",
  "link",
];

/**
 * Strict, dependency-free SVG sanitizer for untrusted icons & illustrations.
 * Strips executable elements, inline event handlers (`on*`), `javascript:` /
 * `data:text/html` URIs, and external `<use href="http...">` references.
 */
export function sanitizeSvg(rawSvg: string): string {
  let out = rawSvg;
  for (const tag of DANGEROUS_TAG_BLOCKS) {
    const pairRe = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, "gi");
    const selfRe = new RegExp(`<${tag}\\b[^>]*\\/?>`, "gi");
    out = out.replace(pairRe, "").replace(selfRe, "");
  }
  // Strip inline event handlers: onload="...", onclick='...', onmouseover=...
  out = out.replace(
    /\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi,
    "",
  );
  // Neutralize javascript: / vbscript: / data:text/html URIs in href / xlink:href / src
  out = out.replace(
    /\s+(?:xlink:)?(href|src)\s*=\s*(?:"\s*(?:javascript|vbscript|data:text\/html)[^"]*"|'\s*(?:javascript|vbscript|data:text\/html)[^']*')/gi,
    "",
  );
  // Strip external <use href="https://..."> to prevent SSRF/exfiltration
  out = out.replace(
    /(<use\b[^>]*?)\s+(?:xlink:)?href\s*=\s*(?:"https?:\/\/[^"]*"|'https?:\/\/[^']*')/gi,
    "$1",
  );
  // Strip CSS expression() / url(javascript:...) inside style attributes
  out = out.replace(
    /style\s*=\s*"([^"]*)"/gi,
    (_m, body: string) =>
      `style="${body.replace(/expression\s*\([^)]*\)/gi, "").replace(/url\s*\(\s*['"]?\s*javascript:[^)]*\)/gi, "")}"`,
  );
  return out.trim();
}
