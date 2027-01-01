/**
 * ActionableErrors — standard error taxonomy for runtime hygiene surfaces.
 *
 * Maps raw Node / HTTP / sandbox / git / SQLite failures into a fixed set of
 * codes with human-readable title, cause, and fixAction guidance.
 */

export const ACTIONABLE_ERROR_CODES = [
  "NETWORK_DNS",
  "NETWORK_REFUSED",
  "NETWORK_UNREACHABLE",
  "NETWORK_RESET",
  "TLS_ERROR",
  "PROXY_ERROR",
  "AUTH_UNAUTHORIZED",
  "AUTH_QUOTA",
  "RATE_LIMITED",
  "SANDBOX_BWRAP",
  "SANDBOX_SEATBELT",
  "MISSING_BINARY",
  "DISK_FULL",
  "PERMISSION_DENIED",
  "TIMEOUT",
  "SQLITE_LOCKED",
  "SQLITE_CORRUPT",
  "GIT_DIRTY",
  "GIT_CONFLICT",
  "UNKNOWN",
] as const;

export type ActionableErrorCode = (typeof ACTIONABLE_ERROR_CODES)[number];

export type ActionableError = {
  code: ActionableErrorCode;
  title: string;
  cause: string;
  fixAction: string;
  retryable: boolean;
  originalMessage: string;
};

type TaxonomyEntry = {
  title: string;
  cause: string;
  fixAction: string;
  retryable: boolean;
};

const TAXONOMY: Record<ActionableErrorCode, TaxonomyEntry> = {
  NETWORK_DNS: {
    title: "DNS lookup failed",
    cause: "The hostname could not be resolved.",
    fixAction: "Check DNS, VPN, or corporate resolver settings, then retry.",
    retryable: true,
  },
  NETWORK_REFUSED: {
    title: "Connection refused",
    cause: "The remote host actively refused the TCP connection.",
    fixAction: "Confirm the endpoint is reachable and listening, then retry.",
    retryable: true,
  },
  NETWORK_UNREACHABLE: {
    title: "Network unreachable",
    cause: "No route to the remote host was available.",
    fixAction: "Check network / VPN connectivity and retry.",
    retryable: true,
  },
  NETWORK_RESET: {
    title: "Connection reset",
    cause: "The peer reset the connection mid-flight.",
    fixAction: "Retry the request; if it persists, inspect proxy or provider health.",
    retryable: true,
  },
  TLS_ERROR: {
    title: "TLS / certificate error",
    cause: "TLS handshake or certificate validation failed.",
    fixAction:
      "Install the corporate root CA via NODE_EXTRA_CA_CERTS or fix the certificate chain.",
    retryable: false,
  },
  PROXY_ERROR: {
    title: "Proxy error",
    cause: "HTTP(S) proxy negotiation or tunneling failed.",
    fixAction:
      "Verify HTTP_PROXY / HTTPS_PROXY / NO_PROXY and corporate proxy credentials.",
    retryable: true,
  },
  AUTH_UNAUTHORIZED: {
    title: "Authentication failed",
    cause: "The provider rejected credentials (HTTP 401).",
    fixAction: "Update or rotate the API key / token in Settings → Models.",
    retryable: false,
  },
  AUTH_QUOTA: {
    title: "Quota or payment required",
    cause: "The provider reported insufficient quota or billing (HTTP 402).",
    fixAction: "Check provider billing / quota, then retry after capacity is restored.",
    retryable: false,
  },
  RATE_LIMITED: {
    title: "Rate limited",
    cause: "The provider asked us to slow down (HTTP 429).",
    fixAction: "Wait for Retry-After (or a short backoff) and retry.",
    retryable: true,
  },
  SANDBOX_BWRAP: {
    title: "Bubblewrap sandbox failure",
    cause: "bwrap could not start or enforce the sandbox.",
    fixAction: "Install bubblewrap, or adjust sandbox policy for this workspace.",
    retryable: false,
  },
  SANDBOX_SEATBELT: {
    title: "Seatbelt sandbox failure",
    cause: "macOS Seatbelt profile denied or failed to apply.",
    fixAction: "Review Seatbelt policy / entitlements for the sandboxed command.",
    retryable: false,
  },
  MISSING_BINARY: {
    title: "Required binary missing",
    cause: "A required executable was not found on PATH.",
    fixAction: "Install the missing tool and ensure it is on PATH.",
    retryable: false,
  },
  DISK_FULL: {
    title: "Disk full",
    cause: "A write failed with ENOSPC (no space left on device).",
    fixAction: "Free disk space (or run disk-quota GC) and retry.",
    retryable: false,
  },
  PERMISSION_DENIED: {
    title: "Permission denied",
    cause: "A filesystem operation failed with EACCES / EPERM.",
    fixAction: "Fix file ownership or permissions for the target path.",
    retryable: false,
  },
  TIMEOUT: {
    title: "Operation timed out",
    cause: "The operation exceeded its deadline.",
    fixAction: "Retry with a longer timeout, or check network / provider health.",
    retryable: true,
  },
  SQLITE_LOCKED: {
    title: "SQLite database locked",
    cause: "Another connection holds a lock on the local store.",
    fixAction: "Close other Project OS instances using this workspace and retry.",
    retryable: true,
  },
  SQLITE_CORRUPT: {
    title: "SQLite database corrupt",
    cause: "The local SQLite store failed an integrity check.",
    fixAction: "Restore from the newest .bak backup, then re-open the workspace.",
    retryable: false,
  },
  GIT_DIRTY: {
    title: "Git working tree dirty",
    cause: "The repository has uncommitted changes that block this operation.",
    fixAction: "Commit, stash, or discard local changes, then retry.",
    retryable: false,
  },
  GIT_CONFLICT: {
    title: "Git conflict",
    cause: "A merge / rebase / apply conflict was detected.",
    fixAction: "Resolve conflict markers, then continue or abort the git operation.",
    retryable: false,
  },
  UNKNOWN: {
    title: "Unexpected error",
    cause: "The failure did not match a known hygiene taxonomy entry.",
    fixAction: "Inspect the original message and retry if the condition looks transient.",
    retryable: false,
  },
};

function originalMessageOf(err: unknown): string {
  if (err instanceof Error) return err.message || err.name;
  if (typeof err === "string") return err;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

function codeOf(err: unknown): string | undefined {
  if (!err || typeof err !== "object") return undefined;
  const code = (err as { code?: unknown }).code;
  if (typeof code === "string") return code;
  const cause = (err as { cause?: unknown }).cause;
  if (cause && typeof cause === "object") {
    const nested = (cause as { code?: unknown }).code;
    if (typeof nested === "string") return nested;
  }
  return undefined;
}

function statusOf(err: unknown): number | undefined {
  if (!err || typeof err !== "object") return undefined;
  const status = (err as { status?: unknown; statusCode?: unknown }).status
    ?? (err as { statusCode?: unknown }).statusCode;
  return typeof status === "number" ? status : undefined;
}

function haystackOf(err: unknown): string {
  const parts: string[] = [originalMessageOf(err)];
  const code = codeOf(err);
  if (code) parts.push(code);
  if (err instanceof Error && err.name) parts.push(err.name);
  if (err && typeof err === "object" && "cause" in err) {
    parts.push(originalMessageOf((err as { cause: unknown }).cause));
  }
  return parts.join(" ").toLowerCase();
}

function build(
  code: ActionableErrorCode,
  originalMessage: string,
  overrides?: Partial<Pick<ActionableError, "cause" | "fixAction" | "retryable">>,
): ActionableError {
  const entry = TAXONOMY[code];
  return {
    code,
    title: entry.title,
    cause: overrides?.cause ?? entry.cause,
    fixAction: overrides?.fixAction ?? entry.fixAction,
    retryable: overrides?.retryable ?? entry.retryable,
    originalMessage,
  };
}

/**
 * Map an arbitrary thrown value into the actionable error taxonomy.
 */
export function toActionableError(err: unknown): ActionableError {
  const originalMessage = originalMessageOf(err);
  const code = codeOf(err);
  const status = statusOf(err);
  const haystack = haystackOf(err);

  if (status === 401 || code === "AUTH_UNAUTHORIZED") {
    return build("AUTH_UNAUTHORIZED", originalMessage);
  }
  if (status === 402 || code === "AUTH_QUOTA") {
    return build("AUTH_QUOTA", originalMessage);
  }
  if (status === 429 || code === "RATE_LIMITED" || code === "ERR_RATE_LIMITED") {
    return build("RATE_LIMITED", originalMessage);
  }

  if (code === "ENOSPC") return build("DISK_FULL", originalMessage);
  if (code === "EACCES" || code === "EPERM") {
    return build("PERMISSION_DENIED", originalMessage);
  }
  if (code === "ENOENT" && /not found|no such file|spawn/ui.test(haystack)) {
    return build("MISSING_BINARY", originalMessage);
  }
  if (code === "ETIMEDOUT" || code === "UND_ERR_CONNECT_TIMEOUT") {
    return build("TIMEOUT", originalMessage);
  }
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") {
    return build("NETWORK_DNS", originalMessage);
  }
  if (code === "ECONNREFUSED") return build("NETWORK_REFUSED", originalMessage);
  if (
    code === "ENETUNREACH"
    || code === "EHOSTUNREACH"
    || code === "ENETDOWN"
  ) {
    return build("NETWORK_UNREACHABLE", originalMessage);
  }
  if (code === "ECONNRESET" || code === "EPIPE") {
    return build("NETWORK_RESET", originalMessage);
  }
  if (
    code === "SQLITE_BUSY"
    || code === "SQLITE_LOCKED"
    || /database is locked|sqlite_busy|sqlite_locked/u.test(haystack)
  ) {
    return build("SQLITE_LOCKED", originalMessage);
  }
  if (
    code === "SQLITE_CORRUPT"
    || /database disk image is malformed|sqlite_corrupt/u.test(haystack)
  ) {
    return build("SQLITE_CORRUPT", originalMessage);
  }

  if (
    /certificate|ssl|tls|unable to verify|self[- ]signed/u.test(haystack)
  ) {
    return build("TLS_ERROR", originalMessage);
  }
  if (/proxy|tunneling socket|http connect/u.test(haystack)) {
    return build("PROXY_ERROR", originalMessage);
  }
  if (/\bbwrap\b|bubblewrap/u.test(haystack)) {
    return build("SANDBOX_BWRAP", originalMessage);
  }
  if (/seatbelt|sandbox-exec/u.test(haystack)) {
    return build("SANDBOX_SEATBELT", originalMessage);
  }
  if (
    /spawn\s+\S+\s+enoent|executable not found|command not found|is not recognized/u
      .test(haystack)
  ) {
    return build("MISSING_BINARY", originalMessage);
  }
  if (/timed?\s*out|timeout/u.test(haystack)) {
    return build("TIMEOUT", originalMessage);
  }
  if (
    /working tree.*dirty|uncommitted changes|please commit or stash/u.test(
      haystack,
    )
  ) {
    return build("GIT_DIRTY", originalMessage);
  }
  if (
    /merge conflict|conflict markers|fix\/rebase|automatic merge failed/u.test(
      haystack,
    )
  ) {
    return build("GIT_CONFLICT", originalMessage);
  }
  if (/getaddrinfo|enotfound/u.test(haystack)) {
    return build("NETWORK_DNS", originalMessage);
  }
  if (/econnrefused/u.test(haystack)) {
    return build("NETWORK_REFUSED", originalMessage);
  }
  if (/econnreset|epipe|other side closed/u.test(haystack)) {
    return build("NETWORK_RESET", originalMessage);
  }
  if (/enetunreach|ehostunreach/u.test(haystack)) {
    return build("NETWORK_UNREACHABLE", originalMessage);
  }

  if (
    typeof code === "string"
    && (ACTIONABLE_ERROR_CODES as readonly string[]).includes(code)
  ) {
    return build(code as ActionableErrorCode, originalMessage);
  }

  return build("UNKNOWN", originalMessage);
}

export function isActionableErrorCode(value: string): value is ActionableErrorCode {
  return (ACTIONABLE_ERROR_CODES as readonly string[]).includes(value);
}
