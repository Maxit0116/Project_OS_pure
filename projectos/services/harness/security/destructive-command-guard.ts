/**
 * Milestone X12-B — DestructiveCommandGuard
 *
 * Structured bash / argv classifier for the coding-agent loop. Returns a
 * typed verdict so callers can ask, soft-block, or hard-block before spawn.
 */

import { isAbsolute, normalize, relative, resolve } from "node:path";

export type DestructiveCommandDecision = "allow" | "confirm" | "block";

export type DestructiveCommandCategory =
  | "none"
  | "git_force_push"
  | "git_hard_reset"
  | "git_clean"
  | "recursive_delete"
  | "pipe_to_shell"
  | "sql_destructive"
  | "dotfile_mutation"
  | "system_path_mutation"
  | "world_writable_chmod"
  | "unknown";

export interface DestructiveCommandVerdict {
  decision: DestructiveCommandDecision;
  category: DestructiveCommandCategory;
  reason: string;
  matchedPattern: string | null;
}

export interface ClassifyDestructiveCommandInput {
  /** Binary / argv0 (e.g. `git`, `rm`, `bash`). */
  command: string;
  /** Remaining argv. */
  args?: readonly string[];
  /**
   * Full shell line when the caller only has a script string
   * (e.g. `bash -lc "..."`). Inspected in addition to argv.
   */
  raw?: string;
  /** Workspace root used to decide out-of-tree `rm -rf`. */
  workspaceRoot?: string;
  /** Command working directory (absolute or workspace-relative). */
  cwd?: string;
}

const SENSITIVE_HOME_PATHS = [
  "~/.ssh",
  "~/.aws",
  "~/.gitconfig",
  "$HOME/.ssh",
  "$HOME/.aws",
  "$HOME/.gitconfig",
] as const;

function allowVerdict(): DestructiveCommandVerdict {
  return {
    decision: "allow",
    category: "none",
    reason: "no_destructive_pattern",
    matchedPattern: null,
  };
}

function verdict(
  decision: DestructiveCommandDecision,
  category: DestructiveCommandCategory,
  reason: string,
  matchedPattern: string,
): DestructiveCommandVerdict {
  return { decision, category, reason, matchedPattern };
}

function basenameCommand(command: string): string {
  const trimmed = command.trim();
  if (!trimmed) return "";
  const parts = trimmed.replaceAll("\\", "/").split("/");
  return (parts[parts.length - 1] ?? trimmed).toLowerCase();
}

function joinInvocation(
  command: string,
  args: readonly string[],
  raw?: string,
): string {
  const argvLine = [command, ...args].filter(Boolean).join(" ");
  return raw && raw.trim() ? `${argvLine}\n${raw}` : argvLine;
}

function hasFlag(args: readonly string[], ...flags: string[]): boolean {
  const set = new Set(flags);
  for (const arg of args) {
    if (set.has(arg)) return true;
    // Combined short flags: -fdx, -rf, etc.
    if (/^-[A-Za-z]{2,}$/u.test(arg)) {
      const body = arg.slice(1);
      for (const flag of flags) {
        if (flag.startsWith("-") && flag.length === 2 && body.includes(flag[1]!)) {
          return true;
        }
      }
    }
  }
  return false;
}

function looksOutsideWorkspace(
  workspaceRoot: string | undefined,
  cwd: string | undefined,
  target: string,
): boolean {
  if (!workspaceRoot) {
    // Without a workspace root, treat absolute / home / parent escapes as out-of-tree.
    if (target.startsWith("~") || target.startsWith("$HOME")) return true;
    if (isAbsolute(target)) return true;
    if (target.split(/[\\/]/u).includes("..")) return true;
    return false;
  }
  const root = resolve(workspaceRoot);
  const base = cwd ? resolve(workspaceRoot, cwd) : root;
  let absolute: string;
  if (target.startsWith("~") || target.startsWith("$HOME")) {
    return true;
  }
  if (isAbsolute(target)) {
    absolute = normalize(target);
  } else {
    absolute = resolve(base, target);
  }
  const rel = relative(root, absolute);
  return rel === "" ? false : rel.startsWith("..") || isAbsolute(rel);
}

function classifyGit(
  args: readonly string[],
): DestructiveCommandVerdict | null {
  const sub = (args[0] ?? "").toLowerCase();
  const rest = args.slice(1);

  if (sub === "push") {
    if (
      hasFlag(rest, "--force", "--force-with-lease", "-f") ||
      rest.some((arg) => arg === "+") ||
      rest.some((arg) => /^\+[A-Za-z0-9._/\-]+$/u.test(arg))
    ) {
      return verdict(
        "confirm",
        "git_force_push",
        "git_force_push_requires_confirmation",
        "git push --force|-f",
      );
    }
  }

  if (sub === "reset" && hasFlag(rest, "--hard")) {
    return verdict(
      "confirm",
      "git_hard_reset",
      "git_reset_hard_requires_confirmation",
      "git reset --hard",
    );
  }

  if (sub === "clean") {
    // -fdx / -ffdx / --force with -x / -d
    const force = hasFlag(rest, "-f", "-ff", "--force");
    const dirs = hasFlag(rest, "-d", "--d");
    const ignored = hasFlag(rest, "-x", "-X", "--x");
    const combined = rest.some((arg) =>
      /^-[A-Za-z]*f[A-Za-z]*d[A-Za-z]*x[A-Za-z]*$/iu.test(arg) ||
      /^-[A-Za-z]*f[A-Za-z]*x[A-Za-z]*d[A-Za-z]*$/iu.test(arg) ||
      /^-[A-Za-z]*d[A-Za-z]*f[A-Za-z]*x[A-Za-z]*$/iu.test(arg)
    );
    if (combined || (force && dirs && ignored) || hasFlag(rest, "-fdx", "-fxd", "-dfx", "-dxf", "-xfd", "-xdf")) {
      return verdict(
        "block",
        "git_clean",
        "git_clean_fdx_blocked",
        "git clean -fdx",
      );
    }
  }

  return null;
}

function classifyRm(
  args: readonly string[],
  input: ClassifyDestructiveCommandInput,
): DestructiveCommandVerdict | null {
  const recursive = hasFlag(args, "-r", "-R", "--recursive", "-rf", "-fr", "-rR", "-Rf", "-fR");
  const force = hasFlag(args, "-f", "--force", "-rf", "-fr", "-Rf", "-fR");
  if (!(recursive && force) && !args.some((arg) => /^-[A-Za-z]*r[A-Za-z]*f[A-Za-z]*$/iu.test(arg) || /^-[A-Za-z]*f[A-Za-z]*r[A-Za-z]*$/iu.test(arg))) {
    return null;
  }

  const targets = args.filter((arg) => !arg.startsWith("-"));
  if (targets.length === 0) {
    return verdict(
      "confirm",
      "recursive_delete",
      "rm_rf_requires_confirmation",
      "rm -rf",
    );
  }

  for (const target of targets) {
    if (
      target === "/" ||
      target === "/*" ||
      target === "~" ||
      target === "$HOME" ||
      target === "~/" ||
      looksOutsideWorkspace(input.workspaceRoot, input.cwd, target)
    ) {
      return verdict(
        "block",
        "recursive_delete",
        "rm_rf_outside_workspace_blocked",
        "rm -rf <outside-workspace>",
      );
    }
  }

  return verdict(
    "confirm",
    "recursive_delete",
    "rm_rf_requires_confirmation",
    "rm -rf",
  );
}

function classifyChmod(args: readonly string[]): DestructiveCommandVerdict | null {
  if (args.some((arg) => /^(?:0)?777$/u.test(arg) || arg === "a+rwx")) {
    return verdict(
      "confirm",
      "world_writable_chmod",
      "chmod_777_requires_confirmation",
      "chmod 777",
    );
  }
  return null;
}

function classifySensitivePathMutation(
  command: string,
  haystack: string,
): DestructiveCommandVerdict | null {
  const writeLike = new Set([
    "rm",
    "rmdir",
    "unlink",
    "mv",
    "cp",
    "chmod",
    "chown",
    "truncate",
    "tee",
    "install",
    "touch",
    "ln",
    "sed",
    "perl",
    "python",
    "python3",
    "node",
    "bash",
    "sh",
    "zsh",
  ]);
  const binary = basenameCommand(command);
  const mentionsSensitive = SENSITIVE_HOME_PATHS.some((path) =>
    haystack.includes(path),
  ) || /(?:^|[\s"'=])\/etc\//u.test(haystack);

  if (!mentionsSensitive) return null;

  // Redirects / in-place edits into sensitive paths.
  if (
    /(?:^|[\s;|&])(?:(?:\d)?>>?|tee\b).*(?:~\/\.ssh|~\/\.aws|~\/\.gitconfig|\$HOME\/\.ssh|\$HOME\/\.aws|\$HOME\/\.gitconfig|\/etc\/)/iu
      .test(haystack) ||
    writeLike.has(binary)
  ) {
    if (/(?:~\/\.ssh|~\/\.aws|~\/\.gitconfig|\$HOME\/\.ssh|\$HOME\/\.aws|\$HOME\/\.gitconfig)/u.test(haystack)) {
      return verdict(
        "block",
        "dotfile_mutation",
        "sensitive_dotfile_mutation_blocked",
        "~/.ssh|~/.aws|~/.gitconfig",
      );
    }
    if (/(?:^|[\s"'=])\/etc\//u.test(haystack)) {
      return verdict(
        "block",
        "system_path_mutation",
        "etc_mutation_blocked",
        "/etc/",
      );
    }
  }
  return null;
}

function classifyPipeToShell(haystack: string): DestructiveCommandVerdict | null {
  if (
    /(?:curl|wget)\b[^\n|;]*\|\s*(?:sudo\s+)?(?:bash|sh|zsh|dash|ksh)\b/iu.test(
      haystack,
    ) ||
    /(?:curl|wget)\b[^\n|;]*\|\s*(?:sudo\s+)?(?:bash|sh|zsh)\s+-s\b/iu.test(
      haystack,
    )
  ) {
    return verdict(
      "block",
      "pipe_to_shell",
      "remote_script_pipe_to_shell_blocked",
      "curl|wget ... | sh/bash",
    );
  }
  return null;
}

function classifySql(haystack: string): DestructiveCommandVerdict | null {
  if (/\bDROP\s+DATABASE\b/iu.test(haystack)) {
    return verdict(
      "block",
      "sql_destructive",
      "sql_drop_database_blocked",
      "DROP DATABASE",
    );
  }
  if (/\bDROP\s+TABLE\b/iu.test(haystack)) {
    return verdict(
      "block",
      "sql_destructive",
      "sql_drop_table_blocked",
      "DROP TABLE",
    );
  }
  if (/\bTRUNCATE(?:\s+TABLE)?\b/iu.test(haystack)) {
    return verdict(
      "confirm",
      "sql_destructive",
      "sql_truncate_requires_confirmation",
      "TRUNCATE",
    );
  }
  return null;
}

/**
 * Classify a shell invocation for destructive risk.
 * Pure / side-effect free — never throws on malformed input.
 */
export function classifyDestructiveCommand(
  input: ClassifyDestructiveCommandInput,
): DestructiveCommandVerdict {
  try {
    const command = typeof input.command === "string" ? input.command : "";
    const args = Array.isArray(input.args)
      ? input.args.map((arg) => String(arg))
      : [];
    const binary = basenameCommand(command);
    const haystack = joinInvocation(command, args, input.raw);

    const pipe = classifyPipeToShell(haystack);
    if (pipe) return pipe;

    const sql = classifySql(haystack);
    if (sql) return sql;

    const sensitive = classifySensitivePathMutation(command, haystack);
    if (sensitive) return sensitive;

    if (binary === "git") {
      const git = classifyGit(args);
      if (git) return git;
    }

    if (binary === "rm") {
      const rm = classifyRm(args, input);
      if (rm) return rm;
    }

    if (binary === "chmod") {
      const chmod = classifyChmod(args);
      if (chmod) return chmod;
    }

    // Shell wrappers: argv script bodies are already in `haystack` (pipe/sql/sensitive
    // ran above). Also catch `git` / `rm` / `chmod` invoked inside `-c` scripts.
    if (binary === "bash" || binary === "sh" || binary === "zsh" || binary === "dash") {
      const script = args.filter((arg) => !arg.startsWith("-")).join(" ");
      if (/\bgit\s+push\b/iu.test(script) && /(?:--force|--force-with-lease|(?:^|\s)-f(?:\s|$))/u.test(script)) {
        return verdict(
          "confirm",
          "git_force_push",
          "git_force_push_requires_confirmation",
          "git push --force|-f",
        );
      }
      if (/\bgit\s+reset\s+[^\n]*--hard\b/iu.test(script)) {
        return verdict(
          "confirm",
          "git_hard_reset",
          "git_reset_hard_requires_confirmation",
          "git reset --hard",
        );
      }
      if (/\bgit\s+clean\b[^\n]*-(?:[A-Za-z]*f[A-Za-z]*d[A-Za-z]*x|[A-Za-z]*fdx)/iu.test(script)) {
        return verdict(
          "block",
          "git_clean",
          "git_clean_fdx_blocked",
          "git clean -fdx",
        );
      }
      if (/\brm\s+-[A-Za-z]*r[A-Za-z]*f[A-Za-z]*\b|\brm\s+-[A-Za-z]*f[A-Za-z]*r[A-Za-z]*\b/iu.test(script)) {
        // X13-B: catastrophic targets inside `bash -c` stay hard-blocked even
        // when the outer binary is a shell wrapper (not argv `rm`).
        if (
          /(?:^|[\s;|&])rm\s+-[A-Za-z]*[rf][A-Za-z]*\s+(?:\/|\/\*|~|\$HOME|~\/)(?:\s|$|;|&|\|)/iu.test(
            script,
          ) ||
          /(?:^|[\s;|&])rm\s+-[A-Za-z]*[rf][A-Za-z]*\s+(?:\/tmp\/|\/var\/|\/home\/|\/Users\/|~\/\.ssh|~\/\.aws|\$HOME\/\.ssh|\$HOME\/\.aws)/iu.test(
            script,
          )
        ) {
          return verdict(
            "block",
            "recursive_delete",
            "rm_rf_outside_workspace_blocked",
            "rm -rf <outside-workspace>",
          );
        }
        return verdict(
          "confirm",
          "recursive_delete",
          "rm_rf_requires_confirmation",
          "rm -rf",
        );
      }
      if (/\bchmod\s+(?:0)?777\b/iu.test(script)) {
        return verdict(
          "confirm",
          "world_writable_chmod",
          "chmod_777_requires_confirmation",
          "chmod 777",
        );
      }
    }

    return allowVerdict();
  } catch {
    return allowVerdict();
  }
}

export class DestructiveCommandGuard {
  constructor(
    private readonly defaults: {
      workspaceRoot?: string;
      cwd?: string;
    } = {},
  ) {}

  classify(
    input: ClassifyDestructiveCommandInput,
  ): DestructiveCommandVerdict {
    const workspaceRoot = input.workspaceRoot ?? this.defaults.workspaceRoot;
    const cwd = input.cwd ?? this.defaults.cwd;
    return classifyDestructiveCommand({
      command: input.command,
      ...(input.args !== undefined ? { args: input.args } : {}),
      ...(input.raw !== undefined ? { raw: input.raw } : {}),
      ...(workspaceRoot !== undefined ? { workspaceRoot } : {}),
      ...(cwd !== undefined ? { cwd } : {}),
    });
  }
}

export function createDestructiveCommandGuard(
  defaults?: { workspaceRoot?: string; cwd?: string },
): DestructiveCommandGuard {
  return new DestructiveCommandGuard(defaults);
}

/**
 * Map a destructive verdict onto shell-sandbox decision vocabulary.
 * `allow` → null (no override); `confirm` → ask; `block` → deny.
 */
export function destructiveVerdictToSandboxDecision(
  verdict: DestructiveCommandVerdict,
): "ask" | "deny" | null {
  if (verdict.decision === "block") return "deny";
  if (verdict.decision === "confirm") return "ask";
  return null;
}
