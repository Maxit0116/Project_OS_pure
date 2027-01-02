/**
 * AG-11: Tiered command permission sandbox.
 *
 * Risk tiers:
 * - `read-only` — auto-allow (inspect / test-without-mutate)
 * - `workspace-write` — allow when all path args stay inside the workspace root
 * - `destructive-or-external` — block or require explicit approval (rm -rf /,
 *   force-push, outbound POST, credential/env exfiltration, path escape)
 */

import { basename, isAbsolute, normalize, relative, resolve } from "node:path";

export type CommandRiskTier =
  | "read-only"
  | "workspace-write"
  | "destructive-or-external";

export type CommandPolicyVerdict = "allow" | "ask" | "deny";

export interface CommandPolicyInput {
  /** Executable name or path (argv[0]). */
  command: string;
  /** Argument vector (already split; no shell metacharacter expansion). */
  args?: readonly string[];
  /** Workspace root used for path-escape checks. */
  workspaceRoot?: string;
  /** Optional cwd relative/absolute; defaults to workspaceRoot. */
  cwd?: string;
  /**
   * When true, `ask`-tier destructive commands may proceed as `allow`.
   * Hard-denied patterns (e.g. `rm -rf /`) stay denied.
   */
  approved?: boolean;
}

export interface CommandPolicyDecision {
  tier: CommandRiskTier;
  decision: CommandPolicyVerdict;
  reasons: string[];
  /** Basename of the resolved command binary. */
  binary: string;
}

const READ_ONLY_BINARIES = new Set([
  "ls",
  "dir",
  "cat",
  "head",
  "tail",
  "wc",
  "rg",
  "grep",
  "egrep",
  "fgrep",
  "ag",
  "ack",
  "find",
  "locate",
  "pwd",
  "which",
  "whereis",
  "type",
  "file",
  "stat",
  "realpath",
  "readlink",
  "basename",
  "dirname",
  "echo",
  "printf",
  "true",
  "false",
  "test",
  "[",
  "diff",
  "cmp",
  "md5sum",
  "sha256sum",
  "jq",
  "tree",
  "less",
  "more",
  "nl",
  "od",
  "hexdump",
  "strings",
]);

const WORKSPACE_WRITE_BINARIES = new Set([
  "mkdir",
  "touch",
  "cp",
  "mv",
  "ln",
  "install",
  "tee",
  "sed",
  "awk",
  "perl",
  "ruby",
  "python",
  "python3",
  "node",
  "nodejs",
  "npm",
  "npx",
  "pnpm",
  "yarn",
  "bun",
  "deno",
  "tsc",
  "eslint",
  "prettier",
  "vitest",
  "jest",
  "mocha",
  "cargo",
  "go",
  "make",
  "cmake",
  "pip",
  "pip3",
  "chmod",
  "chown",
  "truncate",
  "dd",
]);

const NETWORK_BINARIES = new Set([
  "curl",
  "wget",
  "nc",
  "ncat",
  "netcat",
  "ssh",
  "scp",
  "sftp",
  "ftp",
  "telnet",
  "fetch",
  "http",
  "httpie",
]);

const EXFIL_BINARIES = new Set([
  "env",
  "printenv",
  "export",
  "set",
  "declare",
  "typeset",
]);

const ALWAYS_DESTRUCTIVE_BINARIES = new Set([
  "mkfs",
  "mkfs.ext4",
  "mkfs.xfs",
  "shutdown",
  "reboot",
  "poweroff",
  "halt",
  "userdel",
  "deluser",
  "passwd",
  "sudo",
  "su",
  "doas",
]);

function binaryName(command: string): string {
  const trimmed = command.trim();
  if (!trimmed) return "";
  return basename(trimmed.replace(/\\/gu, "/")).toLowerCase();
}

function isPathLike(arg: string): boolean {
  if (!arg || arg.startsWith("-")) return false;
  if (arg.includes("://")) return false;
  return (
    arg.includes("/") ||
    arg.includes("\\") ||
    arg === "." ||
    arg === ".." ||
    /^[A-Za-z]:[\\/]/u.test(arg)
  );
}

function resolveArgPath(
  _workspaceRoot: string,
  cwd: string,
  arg: string,
): string {
  if (isAbsolute(arg) || /^[A-Za-z]:[\\/]/u.test(arg)) {
    return normalize(arg);
  }
  return normalize(resolve(cwd, arg));
}

function pathEscapesWorkspace(
  workspaceRoot: string,
  absolutePath: string,
): boolean {
  const root = resolve(workspaceRoot);
  const target = resolve(absolutePath);
  const rel = relative(root, target);
  return rel.startsWith("..") || isAbsolute(rel);
}

function collectPathArgs(
  args: readonly string[],
  options: { skipFlagsWithValues?: Set<string> } = {},
): string[] {
  const skip = options.skipFlagsWithValues ?? new Set();
  const paths: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? "";
    if (arg === "--") {
      paths.push(...args.slice(i + 1).filter(isPathLike));
      break;
    }
    if (arg.startsWith("-")) {
      const flag = arg.split("=", 1)[0] ?? arg;
      if (skip.has(flag) && !arg.includes("=")) {
        i += 1;
      }
      continue;
    }
    if (isPathLike(arg)) paths.push(arg);
  }
  return paths;
}

function anyPathEscapes(
  workspaceRoot: string | undefined,
  cwd: string | undefined,
  args: readonly string[],
): string | null {
  if (!workspaceRoot) return null;
  const base = cwd
    ? isAbsolute(cwd)
      ? cwd
      : resolve(workspaceRoot, cwd)
    : workspaceRoot;
  for (const arg of collectPathArgs(args)) {
    const abs = resolveArgPath(workspaceRoot, base, arg);
    if (pathEscapesWorkspace(workspaceRoot, abs)) {
      return arg;
    }
  }
  // Also flag explicit `..` segments that climb out even when joined oddly.
  for (const arg of args) {
    if (!arg || arg.startsWith("-")) continue;
    if (arg.split(/[\\/]/u).includes("..")) {
      const abs = resolveArgPath(workspaceRoot, base, arg);
      if (pathEscapesWorkspace(workspaceRoot, abs)) return arg;
    }
  }
  return null;
}

function hasFlag(args: readonly string[], names: string[]): boolean {
  const set = new Set(names);
  return args.some((arg) => {
    if (!arg.startsWith("-") || arg.startsWith("--")) {
      return set.has(arg);
    }
    // clustered short flags: -rf, -fr
    if (arg.startsWith("-") && !arg.startsWith("--")) {
      const body = arg.slice(1);
      if (body.includes("=")) return false;
      return [...body].some((ch) => set.has(`-${ch}`));
    }
    return false;
  });
}

function flagValue(args: readonly string[], names: string[]): string | null {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? "";
    for (const name of names) {
      if (arg === name) {
        return args[i + 1] ?? "";
      }
      if (arg.startsWith(`${name}=`)) {
        return arg.slice(name.length + 1);
      }
    }
  }
  return null;
}

function looksLikeExfilTarget(arg: string): boolean {
  const lower = arg.toLowerCase().replace(/\\/gu, "/");
  return (
    lower.includes(".env") ||
    lower.includes("id_rsa") ||
    lower.includes("id_ed25519") ||
    lower.includes("/.ssh/") ||
    lower.endsWith("/.ssh") ||
    lower.includes("/.aws/") ||
    lower.endsWith("/.aws") ||
    lower.includes("/.gnupg/") ||
    lower.includes("/.config/gh/") ||
    lower.includes("credentials") ||
    lower.includes(".npmrc") ||
    lower.includes(".netrc") ||
    lower.includes("secrets") ||
    lower === "/etc/passwd" ||
    lower === "/etc/shadow"
  );
}

function classifyGit(
  args: readonly string[],
  workspaceRoot: string | undefined,
  cwd: string | undefined,
): Omit<CommandPolicyDecision, "binary"> {
  const sub = (args[0] ?? "").toLowerCase();
  const rest = args.slice(1);

  const readSubs = new Set([
    "status",
    "diff",
    "log",
    "show",
    "blame",
    "describe",
    "rev-parse",
    "rev-list",
    "ls-files",
    "ls-tree",
    "cat-file",
    "branch",
    "tag",
    "remote",
    "config",
    "stash",
    "shortlog",
    "whatchanged",
    "name-rev",
    "merge-base",
    "version",
    "help",
  ]);

  // `git config --list` / `git branch` etc. are read-ish; mutating config is write.
  if (sub === "config" && hasFlag(rest, ["--list", "-l", "--get", "--get-regexp"])) {
    return {
      tier: "read-only",
      decision: "allow",
      reasons: ["git_read_subcommand"],
    };
  }
  if (sub === "config") {
    return {
      tier: "workspace-write",
      decision: "ask",
      reasons: ["git_config_mutation_requires_approval"],
    };
  }
  if (sub === "stash" && (rest[0] === "push" || rest[0] === "pop" || rest[0] === "apply" || rest[0] === "drop")) {
    return {
      tier: "workspace-write",
      decision: "allow",
      reasons: ["git_stash_workspace_write"],
    };
  }
  if (sub === "stash" || (readSubs.has(sub) && sub !== "config")) {
    // `git branch -d` / `-D` mutate.
    if (sub === "branch" && hasFlag(rest, ["-d", "-D", "-m", "-M", "--edit-description"])) {
      return {
        tier: "workspace-write",
        decision: "allow",
        reasons: ["git_branch_mutation"],
      };
    }
    if (sub === "remote" && rest[0] && !["-v", "show", "get-url"].includes(rest[0])) {
      return {
        tier: "destructive-or-external",
        decision: "ask",
        reasons: ["git_remote_mutation_requires_approval"],
      };
    }
    if (sub === "tag" && (rest[0] === "-d" || hasFlag(rest, ["-d", "--delete"]))) {
      return {
        tier: "workspace-write",
        decision: "allow",
        reasons: ["git_tag_delete"],
      };
    }
    if (readSubs.has(sub)) {
      return {
        tier: "read-only",
        decision: "allow",
        reasons: ["git_read_subcommand"],
      };
    }
  }

  if (sub === "push") {
    if (hasFlag(rest, ["--force", "-f", "--force-with-lease"])) {
      return {
        tier: "destructive-or-external",
        decision: "deny",
        reasons: ["git_force_push_blocked"],
      };
    }
    return {
      tier: "destructive-or-external",
      decision: "ask",
      reasons: ["git_push_requires_approval"],
    };
  }

  if (sub === "reset" && hasFlag(rest, ["--hard", "--merge"])) {
    return {
      tier: "destructive-or-external",
      decision: "ask",
      reasons: ["git_destructive_reset_requires_approval"],
    };
  }

  if (sub === "clean" && hasFlag(rest, ["-f", "-fd", "-fdx", "-xffd", "-x"])) {
    return {
      tier: "destructive-or-external",
      decision: "ask",
      reasons: ["git_clean_force_requires_approval"],
    };
  }

  if (
    sub === "add" ||
    sub === "commit" ||
    sub === "checkout" ||
    sub === "restore" ||
    sub === "switch" ||
    sub === "mv" ||
    sub === "rm" ||
    sub === "init" ||
    sub === "merge" ||
    sub === "rebase" ||
    sub === "cherry-pick" ||
    sub === "revert" ||
    sub === "pull" ||
    sub === "fetch" ||
    sub === "worktree" ||
    sub === "apply" ||
    sub === "am"
  ) {
    const escaped = anyPathEscapes(workspaceRoot, cwd, rest);
    if (escaped) {
      return {
        tier: "destructive-or-external",
        decision: "deny",
        reasons: [`path_escape:${escaped}`],
      };
    }
    if (sub === "pull" || sub === "fetch") {
      return {
        tier: "destructive-or-external",
        decision: "ask",
        reasons: [`git_${sub}_requires_approval`],
      };
    }
    return {
      tier: "workspace-write",
      decision: "allow",
      reasons: ["git_workspace_write_subcommand"],
    };
  }

  return {
    tier: "destructive-or-external",
    decision: "ask",
    reasons: [`git_unknown_subcommand:${sub || "(none)"}`],
  };
}

function classifyRm(
  args: readonly string[],
  workspaceRoot: string | undefined,
  cwd: string | undefined,
): Omit<CommandPolicyDecision, "binary"> {
  const recursive = hasFlag(args, ["-r", "-R", "--recursive"]);
  const forced = hasFlag(args, ["-f", "--force"]);
  const paths = collectPathArgs(args);

  for (const path of paths) {
    const normalized = normalize(path.replace(/\\/gu, "/"));
    if (
      normalized === "/" ||
      normalized === "/*" ||
      normalized === "/**" ||
      /^[A-Za-z]:[\\/]?$/u.test(normalized)
    ) {
      return {
        tier: "destructive-or-external",
        decision: "deny",
        reasons: ["rm_filesystem_root_blocked"],
      };
    }
  }

  if (recursive && forced && paths.some((path) => path === "/" || path === "/*")) {
    return {
      tier: "destructive-or-external",
      decision: "deny",
      reasons: ["rm_rf_root_blocked"],
    };
  }

  const escaped = anyPathEscapes(workspaceRoot, cwd, args);
  if (escaped) {
    return {
      tier: "destructive-or-external",
      decision: "deny",
      reasons: [`path_escape:${escaped}`],
    };
  }

  if (recursive || forced) {
    return {
      tier: "destructive-or-external",
      decision: "ask",
      reasons: ["rm_destructive_flags_require_approval"],
    };
  }

  return {
    tier: "workspace-write",
    decision: "allow",
    reasons: ["rm_within_workspace"],
  };
}

function classifyCurl(
  args: readonly string[],
): Omit<CommandPolicyDecision, "binary"> {
  const method =
    (flagValue(args, ["-X", "--request"]) ?? "").toUpperCase() ||
    (hasFlag(args, ["-I", "--head"]) ? "HEAD" : "GET");
  const dataFlags = hasFlag(args, [
    "-d",
    "--data",
    "--data-raw",
    "--data-binary",
    "--data-urlencode",
    "-F",
    "--form",
    "--json",
  ]);
  const upload = hasFlag(args, ["-T", "--upload-file"]);
  const effectiveMethod = dataFlags || upload ? method === "GET" ? "POST" : method : method;

  if (
    effectiveMethod === "POST" ||
    effectiveMethod === "PUT" ||
    effectiveMethod === "PATCH" ||
    effectiveMethod === "DELETE"
  ) {
    return {
      tier: "destructive-or-external",
      decision: "ask",
      reasons: [`curl_${effectiveMethod.toLowerCase()}_requires_approval`],
    };
  }

  // Even GET to external hosts is external — require approval by default.
  return {
    tier: "destructive-or-external",
    decision: "ask",
    reasons: ["curl_external_network_requires_approval"],
  };
}

function classifyFind(args: readonly string[]): Omit<CommandPolicyDecision, "binary"> {
  if (args.includes("-delete") || args.includes("-exec") || args.includes("-execdir")) {
    return {
      tier: "destructive-or-external",
      decision: "ask",
      reasons: ["find_mutating_action_requires_approval"],
    };
  }
  return {
    tier: "read-only",
    decision: "allow",
    reasons: ["find_read_only"],
  };
}

function applyApproval(
  decision: Omit<CommandPolicyDecision, "binary">,
  approved: boolean | undefined,
): Omit<CommandPolicyDecision, "binary"> {
  if (decision.decision !== "ask") return decision;
  if (approved) {
    return {
      ...decision,
      decision: "allow",
      reasons: [...decision.reasons, "explicit_approval_granted"],
    };
  }
  return decision;
}

/**
 * Classify a structured argv command into a risk tier and allow/ask/deny verdict.
 */
export function classifyCommand(
  input: CommandPolicyInput,
): CommandPolicyDecision {
  const binary = binaryName(input.command);
  const args = input.args ?? [];
  const approved = Boolean(input.approved);

  if (!binary) {
    return {
      binary: "",
      tier: "destructive-or-external",
      decision: "deny",
      reasons: ["empty_command"],
    };
  }

  // Absolute hard blocks first.
  if (ALWAYS_DESTRUCTIVE_BINARIES.has(binary)) {
    return {
      binary,
      tier: "destructive-or-external",
      decision: "deny",
      reasons: [`always_blocked_binary:${binary}`],
    };
  }

  if (binary === "rm" || binary === "rmdir") {
    const result = applyApproval(
      classifyRm(args, input.workspaceRoot, input.cwd),
      approved,
    );
    // Root wipe stays denied even with approval.
    if (result.reasons.includes("rm_filesystem_root_blocked") ||
      result.reasons.includes("rm_rf_root_blocked")) {
      return { binary, ...result, decision: "deny" };
    }
    return { binary, ...result };
  }

  if (binary === "git") {
    const result = applyApproval(
      classifyGit(args, input.workspaceRoot, input.cwd),
      approved,
    );
    if (result.reasons.includes("git_force_push_blocked")) {
      return { binary, ...result, decision: "deny" };
    }
    return { binary, ...result };
  }

  if (NETWORK_BINARIES.has(binary)) {
    if (binary === "curl") {
      return { binary, ...applyApproval(classifyCurl(args), approved) };
    }
    if (binary === "wget" && hasFlag(args, ["--post-data", "--post-file", "--method"])) {
      return {
        binary,
        ...applyApproval(
          {
            tier: "destructive-or-external",
            decision: "ask",
            reasons: ["wget_mutating_method_requires_approval"],
          },
          approved,
        ),
      };
    }
    return {
      binary,
      ...applyApproval(
        {
          tier: "destructive-or-external",
          decision: "ask",
          reasons: ["network_binary_requires_approval"],
        },
        approved,
      ),
    };
  }

  if (EXFIL_BINARIES.has(binary)) {
    return {
      binary,
      ...applyApproval(
        {
          tier: "destructive-or-external",
          decision: "ask",
          reasons: ["env_exfiltration_risk_requires_approval"],
        },
        approved,
      ),
    };
  }

  if (binary === "find") {
    return {
      binary,
      ...applyApproval(classifyFind(args), approved),
    };
  }

  // Credential / secret file reads via common readers → elevate.
  if (READ_ONLY_BINARIES.has(binary)) {
    if (args.some(looksLikeExfilTarget)) {
      return {
        binary,
        ...applyApproval(
          {
            tier: "destructive-or-external",
            decision: "ask",
            reasons: ["credential_path_read_requires_approval"],
          },
          approved,
        ),
      };
    }
    const escaped = anyPathEscapes(input.workspaceRoot, input.cwd, args);
    if (escaped) {
      return {
        binary,
        tier: "destructive-or-external",
        decision: "deny",
        reasons: [`path_escape:${escaped}`],
      };
    }
    return {
      binary,
      tier: "read-only",
      decision: "allow",
      reasons: ["read_only_binary"],
    };
  }

  // TypeScript / test runners: treat as workspace-write (may emit caches) but
  // allow without approval inside the workspace.
  if (binary === "tsc") {
    const escaped = anyPathEscapes(input.workspaceRoot, input.cwd, args);
    if (escaped) {
      return {
        binary,
        tier: "destructive-or-external",
        decision: "deny",
        reasons: [`path_escape:${escaped}`],
      };
    }
    if (args.includes("--noEmit") || args.includes("--pretty")) {
      return {
        binary,
        tier: "read-only",
        decision: "allow",
        reasons: ["tsc_no_emit_read_only"],
      };
    }
    return {
      binary,
      tier: "workspace-write",
      decision: "allow",
      reasons: ["tsc_workspace_write"],
    };
  }

  if (WORKSPACE_WRITE_BINARIES.has(binary)) {
    const escaped = anyPathEscapes(input.workspaceRoot, input.cwd, args);
    if (escaped) {
      return {
        binary,
        tier: "destructive-or-external",
        decision: "deny",
        reasons: [`path_escape:${escaped}`],
      };
    }
    // dd / chmod targeting outside already handled; dd of raw devices is destructive.
    if (binary === "dd") {
      const of = flagValue(args, ["of"]);
      if (of && (of.startsWith("/dev/") || of === "/")) {
        return {
          binary,
          tier: "destructive-or-external",
          decision: "deny",
          reasons: ["dd_device_target_blocked"],
        };
      }
      return {
        binary,
        ...applyApproval(
          {
            tier: "destructive-or-external",
            decision: "ask",
            reasons: ["dd_requires_approval"],
          },
          approved,
        ),
      };
    }
    return {
      binary,
      tier: "workspace-write",
      decision: "allow",
      reasons: ["workspace_write_binary"],
    };
  }

  // Unknown binary — require approval (destructive-or-external tier).
  return {
    binary,
    ...applyApproval(
      {
        tier: "destructive-or-external",
        decision: "ask",
        reasons: ["unknown_binary_requires_approval"],
      },
      approved,
    ),
  };
}

/** Convenience: true when the policy allows execution under current approval. */
export function isCommandAllowed(input: CommandPolicyInput): boolean {
  return classifyCommand(input).decision === "allow";
}
