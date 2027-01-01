/**
 * X14 — TS2307 / missing-type-declaration pivot hint.
 *
 * When an edit or verification introduces a new `TS2307` ("Cannot find
 * module '…' or its corresponding type declarations", e.g. `node:*` in a
 * repo without `@types/node`) or `TS2552` on a newly added import, inject a
 * concise 1-line hint pointing out that the environment lacks those type
 * declarations and advising an alternative approach instead of rewriting
 * the same file repeatedly.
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
 * Extract TS2307 / TS2552 hits from an edit or verification diagnostic blob.
 */
export function extractMissingTypesHits(text: string): MissingTypesHit[] {
  if (!text.trim()) return [];
  const hits: MissingTypesHit[] = [];
  const seen = new Set<string>();

  for (const rawLine of text.replace(/\r\n/g, "\n").split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;

    const m2307 = TS2307_RE.exec(line);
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

export function formatMissingTypesPivotHint(hit: MissingTypesHit): string {
  const targetLabel = hit.target ? `'${hit.target}'` : "this module";
  if (hit.code === "TS2307") {
    return (
      `${MISSING_TYPES_PIVOT_MARKER} Environment lacks type declarations for ` +
      `${targetLabel} (TS2307). Prefer an approach that does not require ` +
      `@types packages or node built-in typings — avoid rewriting the same ` +
      `file repeatedly around this import.`
    );
  }
  return (
    `${MISSING_TYPES_PIVOT_MARKER} Missing name ${targetLabel} (TS2552) on a ` +
    `newly added import/symbol. The environment likely lacks matching type ` +
    `declarations — pivot to a self-contained alternative instead of ` +
    `retrying the same import.`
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
