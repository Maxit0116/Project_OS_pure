import { getSharedSecretRedactionMiddleware } from "../harness/security/secret-redaction-middleware.js";
import { redactHighConfidenceSecrets } from "../high-confidence-secret-patterns.js";

/**
 * Gateway redaction boundary.
 *
 * X13-B: layer X12-B SecretRedactionMiddleware for broader secret coverage
 * (Stripe keys, typed patterns, etc.), then keep the legacy high-confidence
 * scrubber for residual shapes (e.g. Google `AIza…`). Placeholder form stays
 * `[REDACTED]` so outbound prompt prefixes remain cache-stable with existing
 * callers — typed `<REDACTED:TYPE>` markers are normalized.
 */
export function redactText(
  text: string,
  policy: "none" | "local_paths_only" | "secrets_and_paths",
): string {
  if (policy === "none") {
    return text;
  }

  let redacted = text;
  if (policy === "secrets_and_paths" || policy === "local_paths_only") {
    redacted = redactPaths(redacted);
  }
  if (policy === "secrets_and_paths") {
    try {
      redacted = getSharedSecretRedactionMiddleware().redactText(redacted);
      // Preserve legacy `[REDACTED]` token for prompt-prefix / cache stability.
      redacted = redacted.replace(/<REDACTED:[A-Z_]+>/gu, "[REDACTED]");
    } catch {
      // Middleware must never break the gateway path.
    }
    redacted = redactHighConfidenceSecrets(redacted);
  }
  return redacted;
}

function redactPaths(text: string): string {
  return text.replace(
    /(?:\/Users\/|\/home\/|\/var\/|\/tmp\/|C:\\)[^\s"'`]+/gu,
    "[PATH]",
  );
}
