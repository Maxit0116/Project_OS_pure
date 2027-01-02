/**
 * Milestone X12-B — AuditTrail & local privacy purge
 *
 * Append-only JSONL per-run audit writer with reader/exporter, plus a
 * dry-run-capable helper to wipe local sessions / trajectories / audit /
 * RAG caches under `.projectos/` only.
 */

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import {
  createSecretRedactionMiddleware,
  type SecretRedactionMiddleware,
} from "./secret-redaction-middleware.js";

export type AuditTrailActionType =
  | "file_edit"
  | "command"
  | "approval"
  | "error"
  /** X13-B: DestructiveCommandGuard / sandbox refusal decisions. */
  | "guard";

export interface AuditTrailRecord {
  timestamp: string;
  runId: string;
  action: AuditTrailActionType;
  /** Redacted human-readable summary (never raw secrets). */
  summary: string;
  /** Workspace-relative or already-sanitized paths. */
  paths?: string[];
  exitCode?: number | null;
  meta?: Record<string, unknown>;
}

export interface AuditTrailAppendInput {
  runId: string;
  action: AuditTrailActionType;
  summary: string;
  paths?: readonly string[];
  exitCode?: number | null;
  meta?: Record<string, unknown>;
  timestamp?: string;
}

export interface AuditTrailOptions {
  /** Directory that holds `audit.jsonl` (created on first append). */
  directory: string;
  /** Optional redactor; defaults to a fresh SecretRedactionMiddleware. */
  redactor?: SecretRedactionMiddleware;
  /** Override filename (default `audit.jsonl`). */
  fileName?: string;
}

export type PrivacyPurgeTarget =
  | "sessions"
  | "trajectories"
  | "audit"
  | "rag_caches";

export interface PurgeLocalPrivacyDataOptions {
  /** When true, only report paths that would be removed. */
  dryRun?: boolean;
  /** Subsets to wipe; defaults to all known privacy targets. */
  include?: readonly PrivacyPurgeTarget[];
}

export interface PurgeLocalPrivacyDataResult {
  dryRun: boolean;
  baseDir: string;
  deleted: string[];
  skipped: string[];
  refused: string | null;
}

const DEFAULT_AUDIT_FILE = "audit.jsonl";
const DEFAULT_TARGETS: readonly PrivacyPurgeTarget[] = [
  "sessions",
  "trajectories",
  "audit",
  "rag_caches",
] as const;

const TARGET_RELATIVE_PATHS: Record<PrivacyPurgeTarget, readonly string[]> = {
  sessions: ["sessions", "chat-sessions"],
  trajectories: ["trajectories", "runs/trajectories"],
  audit: ["audit", "governance-audit", "audit.jsonl", "governance-audit/approvals.jsonl"],
  rag_caches: [
    "cache/rag",
    "cache/hybrid-rag",
    "rag-cache",
    "cache/symbol-graph.v1.json",
  ],
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export class AuditTrail {
  private readonly directory: string;
  private readonly fileName: string;
  private readonly redactor: SecretRedactionMiddleware;
  private readonly filePath: string;

  constructor(options: AuditTrailOptions) {
    this.directory = resolve(options.directory);
    this.fileName = options.fileName?.trim() || DEFAULT_AUDIT_FILE;
    this.redactor = options.redactor ?? createSecretRedactionMiddleware();
    this.filePath = join(this.directory, this.fileName);
  }

  get path(): string {
    return this.filePath;
  }

  /** Append one redacted audit record. Creates the directory as needed. */
  append(input: AuditTrailAppendInput): AuditTrailRecord {
    const summary = this.redactor
      .redactText(String(input.summary ?? ""))
      .replaceAll(/[\r\n]/gu, " ")
      .trim()
      .slice(0, 4_096);
    const paths = (input.paths ?? [])
      .map((path) => this.redactor.redactText(String(path)).slice(0, 512))
      .filter((path) => path.length > 0)
      .slice(0, 64);

    const record: AuditTrailRecord = {
      timestamp: input.timestamp ?? new Date().toISOString(),
      runId: String(input.runId ?? "unknown").slice(0, 120),
      action: input.action,
      summary: summary.length > 0 ? summary : "<empty>",
      ...(paths.length > 0 ? { paths } : {}),
      ...(input.exitCode !== undefined ? { exitCode: input.exitCode } : {}),
      ...(input.meta
        ? { meta: this.redactor.redactObject({ ...input.meta }) as Record<string, unknown> }
        : {}),
    };

    mkdirSync(this.directory, { recursive: true });
    appendFileSync(this.filePath, `${JSON.stringify(record)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    return record;
  }

  /** Read all well-formed records (skips damaged lines). */
  read(): AuditTrailRecord[] {
    if (!existsSync(this.filePath)) return [];
    const records: AuditTrailRecord[] = [];
    for (const line of readFileSync(this.filePath, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        const parsed = JSON.parse(line) as unknown;
        const normalized = normalizeAuditRecord(parsed);
        if (normalized) records.push(normalized);
      } catch {
        // Damaged lines are ignored — append-only log must stay readable.
      }
    }
    return records;
  }

  /** Export records as JSONL text (re-serialized, still redacted). */
  exportJsonl(): string {
    return `${this.read().map((record) => JSON.stringify(record)).join("\n")}${
      existsSync(this.filePath) ? "\n" : ""
    }`;
  }

  /** Export records as a JSON array string. */
  exportJson(): string {
    return `${JSON.stringify(this.read(), null, 2)}\n`;
  }
}

export function createAuditTrail(options: AuditTrailOptions): AuditTrail {
  return new AuditTrail(options);
}

function normalizeAuditRecord(value: unknown): AuditTrailRecord | null {
  if (!isPlainObject(value)) return null;
  const action = value.action;
  if (
    action !== "file_edit" &&
    action !== "command" &&
    action !== "approval" &&
    action !== "error" &&
    action !== "guard"
  ) {
    return null;
  }
  if (typeof value.timestamp !== "string" || typeof value.runId !== "string") {
    return null;
  }
  if (typeof value.summary !== "string") return null;
  const record: AuditTrailRecord = {
    timestamp: value.timestamp,
    runId: value.runId,
    action,
    summary: value.summary,
  };
  if (Array.isArray(value.paths)) {
    record.paths = value.paths.filter((path): path is string => typeof path === "string");
  }
  if (
    value.exitCode === null ||
    typeof value.exitCode === "number"
  ) {
    record.exitCode = value.exitCode as number | null;
  }
  if (isPlainObject(value.meta)) {
    record.meta = value.meta;
  }
  return record;
}

/**
 * True when `target` is the `.projectos` directory itself or a path inside it.
 */
export function isInsideProjectOsDir(target: string): boolean {
  try {
    const resolved = resolve(target);
    const parts = resolved.split(/[\\/]/u).filter(Boolean);
    return parts.includes(".projectos");
  } catch {
    return false;
  }
}

/**
 * Resolve the `.projectos` root that contains or equals `baseDir`.
 * Returns null when `baseDir` is outside any `.projectos` tree.
 */
export function resolveProjectOsBase(baseDir: string): string | null {
  try {
    let current = resolve(baseDir);
    for (let i = 0; i < 64; i += 1) {
      if (basename(current) === ".projectos") return current;
      const parent = dirname(current);
      if (parent === current) break;
      current = parent;
    }
    // Allow callers to pass the workspace root: `<root>/.projectos`.
    const nested = join(resolve(baseDir), ".projectos");
    if (existsSync(nested) && basename(nested) === ".projectos") {
      return nested;
    }
    return null;
  } catch {
    return null;
  }
}

function safeRelativeUnder(root: string, candidate: string): string | null {
  const resolvedRoot = resolve(root);
  const resolved = resolve(resolvedRoot, candidate);
  const rel = relative(resolvedRoot, resolved);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) return null;
  // Normalize to forward slashes for stable test assertions.
  return rel.split(sep).join("/");
}

/**
 * Wipe local privacy artifacts under `.projectos/` only.
 * Refuses to delete anything that does not resolve under a `.projectos` directory.
 */
export function purgeLocalPrivacyData(
  baseDir: string,
  options: PurgeLocalPrivacyDataOptions = {},
): PurgeLocalPrivacyDataResult {
  const dryRun = options.dryRun === true;
  const include = options.include?.length
    ? [...options.include]
    : [...DEFAULT_TARGETS];

  const projectOsRoot = resolveProjectOsBase(baseDir);
  if (!projectOsRoot) {
    return {
      dryRun,
      baseDir: resolve(baseDir),
      deleted: [],
      skipped: [],
      refused: "refused: baseDir is not inside a .projectos directory",
    };
  }

  const deleted: string[] = [];
  const skipped: string[] = [];
  const seen = new Set<string>();

  for (const target of include) {
    const relatives = TARGET_RELATIVE_PATHS[target] ?? [];
    for (const rel of relatives) {
      const safeRel = safeRelativeUnder(projectOsRoot, rel);
      if (!safeRel) {
        skipped.push(rel);
        continue;
      }
      const absolute = resolve(projectOsRoot, safeRel);
      if (!isInsideProjectOsDir(absolute)) {
        skipped.push(safeRel);
        continue;
      }
      if (seen.has(absolute)) continue;
      seen.add(absolute);
      if (!existsSync(absolute)) {
        skipped.push(safeRel);
        continue;
      }
      if (dryRun) {
        deleted.push(safeRel);
        continue;
      }
      try {
        rmSync(absolute, { recursive: true, force: true });
        deleted.push(safeRel);
      } catch {
        skipped.push(safeRel);
      }
    }
  }

  return {
    dryRun,
    baseDir: projectOsRoot,
    deleted,
    skipped,
    refused: null,
  };
}

/** List immediate child names under a `.projectos` dir (test helper / diagnostics). */
export function listProjectOsPrivacyCandidates(baseDir: string): string[] {
  const root = resolveProjectOsBase(baseDir);
  if (!root || !existsSync(root)) return [];
  try {
    return readdirSync(root).filter((name) => {
      try {
        return statSync(join(root, name)).isDirectory() || name.endsWith(".jsonl");
      } catch {
        return false;
      }
    });
  } catch {
    return [];
  }
}

