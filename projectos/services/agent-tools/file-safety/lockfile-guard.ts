/**
 * X12-A — Lockfile / generated-file mutation guard.
 *
 * Blocks direct `edit_file` / `write_file` mutations on lockfiles and common
 * generated artifacts unless an explicit override is set.
 */

import { basename } from "node:path";

import { normalizeRelativePath } from "./workspace-ignore-matcher.js";

export const LOCKFILE_GUARD_MARKER = "[LOCKFILE_GUARD]";

/** Exact basenames that must not be hand-edited. */
export const LOCKFILE_BASENAMES: ReadonlySet<string> = new Set([
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lockb",
  "Cargo.lock",
  "go.sum",
  "poetry.lock",
  "Gemfile.lock",
]);

/** Suffix patterns for generated artifacts. */
export const GENERATED_FILE_SUFFIXES: readonly string[] = Object.freeze([
  ".pb.go",
  ".min.js",
  ".min.css",
]);

export interface LockfileGuardOptions {
  /**
   * Explicit override allowing the mutation. Callers must set this deliberately
   * (e.g. after confirming the user wants a hand-edit).
   */
  allowLockfileMutation?: boolean;
}

export interface LockfileGuardResult {
  allowed: boolean;
  /** Present when blocked — actionable message recommending the generator. */
  message?: string;
  kind?: "lockfile" | "generated";
  recommendedCommand?: string;
}

const RECOMMENDED_COMMANDS: Readonly<Record<string, string>> = {
  "package-lock.json": "npm install",
  "pnpm-lock.yaml": "pnpm install",
  "yarn.lock": "yarn install",
  "bun.lockb": "bun install",
  "Cargo.lock": "cargo generate-lockfile",
  "go.sum": "go mod tidy",
  "poetry.lock": "poetry lock",
  "Gemfile.lock": "bundle install",
};

/**
 * Returns whether a workspace-relative path is a guarded lockfile or
 * generated artifact.
 */
export function isGuardedLockfileOrGenerated(relativePath: string): {
  guarded: boolean;
  kind?: "lockfile" | "generated";
  basename: string;
} {
  const normalized = normalizeRelativePath(relativePath);
  const name = basename(normalized);
  if (LOCKFILE_BASENAMES.has(name)) {
    return { guarded: true, kind: "lockfile", basename: name };
  }
  const lower = name.toLowerCase();
  for (const suffix of GENERATED_FILE_SUFFIXES) {
    if (lower.endsWith(suffix)) {
      return { guarded: true, kind: "generated", basename: name };
    }
  }
  return { guarded: false, basename: name };
}

export function recommendedCommandFor(basenameName: string): string {
  if (RECOMMENDED_COMMANDS[basenameName]) {
    return RECOMMENDED_COMMANDS[basenameName]!;
  }
  const lower = basenameName.toLowerCase();
  if (lower.endsWith(".pb.go")) {
    return "regenerate with your protobuf toolchain (e.g. `buf generate` or `protoc`)";
  }
  if (lower.endsWith(".min.js") || lower.endsWith(".min.css")) {
    return "rebuild/minify from source instead of editing the minified artifact";
  }
  return "regenerate via the owning package manager / build tool";
}

export function formatLockfileGuardMessage(
  relativePath: string,
  kind: "lockfile" | "generated",
  command: string,
): string {
  const path = normalizeRelativePath(relativePath) || relativePath;
  const label = kind === "lockfile" ? "lockfile" : "generated file";
  return (
    `${LOCKFILE_GUARD_MARKER} Refused to modify ${label} \`${path}\`. ` +
    `Do not hand-edit this file via edit_file/write_file. ` +
    `Instead run: ${command}. ` +
    `If you must override, pass allowLockfileMutation: true.`
  );
}

/**
 * Gate an edit_file / write_file mutation. Returns `{ allowed: true }` when
 * safe to proceed, or an actionable denial message.
 */
export function assertLockfileMutable(
  relativePath: string,
  options: LockfileGuardOptions = {},
): LockfileGuardResult {
  if (options.allowLockfileMutation === true) {
    return { allowed: true };
  }
  const hit = isGuardedLockfileOrGenerated(relativePath);
  if (!hit.guarded || !hit.kind) {
    return { allowed: true };
  }
  const command = recommendedCommandFor(hit.basename);
  return {
    allowed: false,
    kind: hit.kind,
    recommendedCommand: command,
    message: formatLockfileGuardMessage(relativePath, hit.kind, command),
  };
}

/** Class-style façade matching the other X12-A primitives. */
export class LockfileGuard {
  constructor(private readonly defaults: LockfileGuardOptions = {}) {}

  check(
    relativePath: string,
    options: LockfileGuardOptions = {},
  ): LockfileGuardResult {
    return assertLockfileMutable(relativePath, {
      ...this.defaults,
      ...options,
    });
  }

  assertAllowed(
    relativePath: string,
    options: LockfileGuardOptions = {},
  ): void {
    const result = this.check(relativePath, options);
    if (!result.allowed) {
      throw new LockfileGuardError(result.message ?? "lockfile mutation blocked", result);
    }
  }
}

export class LockfileGuardError extends Error {
  readonly result: LockfileGuardResult;

  constructor(message: string, result: LockfileGuardResult) {
    super(message);
    this.name = "LockfileGuardError";
    this.result = result;
  }
}
