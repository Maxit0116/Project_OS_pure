/**
 * X14 / X14.1 — TS2307 / missing-type-declaration pivot hint.
 *
 * When an edit or verification introduces a new `TS2307` ("Cannot find
 * module '…' or its corresponding type declarations", e.g. `node:*` in a
 * repo without `@types/node`) or `TS2552` on a newly added import, inject a
 * concise 1-line hint pointing out that the environment lacks those type
 * declarations and advising an alternative approach instead of rewriting
 * the same file repeatedly.
 *
 * X14.1: also scan bash / run_shell `tsc` / `vitest` stdout+stderr (not just
 * post-edit diagnostics) so re-introducing unavailable Node built-ins is
 * caught immediately.
 */

export const MISSING_TYPES_PIVOT_MARKER = "[MISSING_TYPES_PIVOT]";

/** Cap so we never spam the trailing stream. */
export const MISSING_TYPES_PIVOT_LIMIT = 2;

const TS2307_RE =
  /(?:\bTS2307\b[:\s-]*)?(?:Cannot find module\s+['"]([^'"]+)['"](?:\s+or its corresponding type declarations)?)/i;

const TS2552_RE =
  /(?:\bTS2552\b[:\s-]*)?(?:Cannot find name\s+['"]([^'"]+)['"]\.?\s*Did you mean)/i;

/** Fallback: code-only lines that mention TS2307/TS2552 without a module name. */
const TS2307_CODE_ONLY_RE = /\bTS2307\b/i;
const TS2552_CODE_ONLY_RE = /\bTS2552\b/i;

/** Bare `Cannot find module 'node:…'` without an explicit TS2307 code. */
const CANNOT_FIND_MODULE_RE =
  /Cannot find module\s+['"]([^'"]+)['"](?:\s+or its corresponding type declarations)?/i;

export interface MissingTypesPivotState {
  pivotsInjected: number;
  /** Fingerprints of module/name already hinted (avoid repeat spam). */
  hintedKeys: Set<string>;
}

export function createMissingTypesPivotState(): MissingTypesPivotState {
  return {
    pivotsInjected: 0,
    hintedKeys: new Set(),
  };
}

export interface MissingTypesHit {
  code: "TS2307" | "TS2552";
  /** Module specifier or missing name. */
  target: string;
  /** Original diagnostic line (clipped). */
  line: string;
}

function clip(value: string, max = 160): string {
  const compact = value.replace(/\s+/g, " ").trim();
  if (compact.length <= max) return compact;
  return `${compact.slice(0, max - 1)}…`;
}

/**
 * Join post-edit diagnostics with bash/run_shell stdout+stderr so TS2307
 * from `tsc` / `vitest` verification is never dropped when only stderr
 * carries the diagnostic.
 */
export function collectMissingTypesDiagnosticText(input: {
  content?: string | null;
  data?: Record<string, unknown> | null;
  verification?: {
    stdout?: string | null;
    stderr?: string | null;
    summary?: string | null;
  } | null;
}): string {
  const parts: string[] = [];
  if (input.content) parts.push(String(input.content));
  const data = input.data;
  if (data && typeof data === "object") {
    for (const key of [
      "stdout",
      "stderr",
      "output",
      "message",
      "detail",
      "hangDiagnostic",
    ] as const) {
      const value = data[key];
      if (typeof value === "string" && value.trim()) parts.push(value);
    }
    if (Array.isArray(data.tsDiagnostics)) {
      for (const row of data.tsDiagnostics) {
        if (typeof row === "string" && row.trim()) parts.push(row);
      }
    }
  }
  const verification = input.verification;
  if (verification) {
    if (verification.stdout) parts.push(String(verification.stdout));
    if (verification.stderr) parts.push(String(verification.stderr));
    if (verification.summary) parts.push(String(verification.summary));
  }
  return parts.join("\n");
}

/**
 * Extract TS2307 / TS2552 hits from an edit or verification diagnostic blob.
 */
export function extractMissingTypesHits(text: string): MissingTypesHit[] {
  if (!text.trim()) return [];
  const hits: MissingTypesHit[] = [];
  const seen = new Set<string>();

  for (const rawLine of text.replace(/\r\n/g, "\n").split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;

    const m2307 = TS2307_RE.exec(line) ?? CANNOT_FIND_MODULE_RE.exec(line);
    if (m2307?.[1] || TS2307_CODE_ONLY_RE.test(line)) {
      const target = (m2307?.[1] ?? "unknown").trim() || "unknown";
      const key = `TS2307:${target}`;
      if (!seen.has(key)) {
        seen.add(key);
        hits.push({ code: "TS2307", target, line: clip(line) });
      }
      continue;
    }

    const m2552 = TS2552_RE.exec(line);
    if (m2552?.[1] || TS2552_CODE_ONLY_RE.test(line)) {
      const target = (m2552?.[1] ?? "unknown").trim() || "unknown";
      const key = `TS2552:${target}`;
      if (!seen.has(key)) {
        seen.add(key);
        hits.push({ code: "TS2552", target, line: clip(line) });
      }
    }
  }

  return hits;
}

function isNodeBuiltinOrMissingPackage(target: string): boolean {
  return (
    target.startsWith("node:") ||
    target === "fs" ||
    target === "path" ||
    target === "os" ||
    target === "crypto" ||
    target === "async_hooks" ||
    target.startsWith("@types/")
  );
}

export function formatMissingTypesPivotHint(hit: MissingTypesHit): string {
  const targetLabel = hit.target ? `'${hit.target}'` : "this module";
  if (hit.code === "TS2307") {
    const nodeish = isNodeBuiltinOrMissingPackage(hit.target);
    return (
      `${MISSING_TYPES_PIVOT_MARKER} Environment lacks type declarations for ` +
      `${targetLabel} (TS2307). Do NOT import unavailable Node built-ins / ` +
      `missing packages` +
      (nodeish ? ` such as ${targetLabel}` : "") +
      ` — implement a pure language/runtime-native alternative instead of ` +
      `rewriting the same file around this import.`
    );
  }
  return (
    `${MISSING_TYPES_PIVOT_MARKER} Missing name ${targetLabel} (TS2552) on a ` +
    `newly added import/symbol. The environment likely lacks matching type ` +
    `declarations — pivot to a self-contained / pure language alternative ` +
    `instead of retrying the same import.`
  );
}

/**
 * Evaluate whether to inject a missing-types pivot hint. Returns null when
 * the budget is exhausted or no new TS2307/TS2552 hit is present.
 */
export function evaluateMissingTypesPivot(input: {
  state: MissingTypesPivotState;
  diagnosticText: string;
  maxPivots?: number;
}): { message: string; hit: MissingTypesHit } | null {
  const max = Math.max(
    1,
    Math.min(4, input.maxPivots ?? MISSING_TYPES_PIVOT_LIMIT),
  );
  if (input.state.pivotsInjected >= max) return null;

  const hits = extractMissingTypesHits(input.diagnosticText);
  for (const hit of hits) {
    const key = `${hit.code}:${hit.target}`;
    if (input.state.hintedKeys.has(key)) continue;
    input.state.hintedKeys.add(key);
    input.state.pivotsInjected += 1;
    return {
      message: formatMissingTypesPivotHint(hit),
      hit,
    };
  }
  return null;
}

export function missingTypesPivotEvent(input: {
  turn: number;
  timestamp: string;
  code: "TS2307" | "TS2552";
  target: string;
  pivotIndex: number;
}): {
  kind: "missing_types_pivot";
  turn: number;
  timestamp: string;
  code: "TS2307" | "TS2552";
  target: string;
  pivotIndex: number;
} {
  return {
    kind: "missing_types_pivot",
    turn: input.turn,
    timestamp: input.timestamp,
    code: input.code,
    target: input.target,
    pivotIndex: input.pivotIndex,
  };
}
