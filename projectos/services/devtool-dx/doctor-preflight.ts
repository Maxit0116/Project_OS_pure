/**
 * Milestone X12-D — DoctorPreflight
 *
 * Fast (<3s) environment healthcheck returning a structured green/yellow/red
 * report with one-line actionable fix commands. All filesystem / process /
 * network probes are injectable for deterministic unit tests.
 */

import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { platform as hostPlatform } from "node:os";
import { delimiter, join } from "node:path";

export type DoctorStatus = "green" | "yellow" | "red";

export interface DoctorCheck {
  id: string;
  title: string;
  status: DoctorStatus;
  detail: string;
  /** Single-line shell fix command when status is not green. */
  fixCommand?: string;
}

export interface DoctorReport {
  overall: DoctorStatus;
  checks: DoctorCheck[];
  /** Wall time for the full preflight (deterministic when `now` is injected). */
  elapsedMs: number;
}

export interface ProviderReachabilityResult {
  ok: boolean;
  detail: string;
  latencyMs?: number;
}

export interface DoctorDiskProbe {
  /** Free bytes available at `path`, or `null` when unreadable. */
  freeBytes(path: string): number | null;
}

export interface DoctorBinaryProbe {
  /** Absolute path when found on PATH (or known absolute candidates). */
  which(bin: string): string | undefined;
}

export interface DoctorGitState {
  binaryPath?: string;
  isRepo: boolean;
  /** True when `git status --porcelain` would be non-empty. */
  dirty?: boolean;
  head?: string;
  detail?: string;
}

export interface DoctorSandboxProbeResult {
  ready: boolean;
  /** Resolved binary (`sandbox-exec` / `bwrap`) when ready. */
  binary?: string;
  isolationMode:
    | "macos-seatbelt"
    | "linux-bwrap"
    | "soft-policy"
    | "unsupported";
  detail: string;
}

export interface DoctorPreflightProbes {
  nodeVersion?: () => string;
  binaries?: DoctorBinaryProbe;
  gitState?: (workspaceRoot: string) => DoctorGitState;
  disk?: DoctorDiskProbe;
  sandbox?: (input: {
    platform: NodeJS.Platform;
    pathEnv: string;
  }) => DoctorSandboxProbeResult;
  /**
   * Optional custom provider reachability hook. When omitted, the provider
   * check is skipped (not marked red). Inject for deterministic tests.
   */
  providerReachability?: () => ProviderReachabilityResult;
}

export interface DoctorPreflightOptions {
  workspaceRoot: string;
  /** Defaults to `<workspaceRoot>/.projectos`. */
  projectosDir?: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  /** Injectable clock; defaults to `Date.now`. */
  now?: () => number;
  /** Minimum Node major version considered green (default 18). */
  minNodeMajor?: number;
  /** Free-disk yellow threshold in bytes (default 1 GiB). */
  diskWarnBytes?: number;
  /** Free-disk red threshold in bytes (default 100 MiB). */
  diskFailBytes?: number;
  /** When true and no provider probe is supplied, report yellow skip. */
  requireProviderCheck?: boolean;
  probes?: DoctorPreflightProbes;
}

const DEFAULT_DISK_WARN = 1024 * 1024 * 1024;
const DEFAULT_DISK_FAIL = 100 * 1024 * 1024;
const SANDBOX_EXEC_CANDIDATES = ["/usr/bin/sandbox-exec"] as const;
const BWRAP_CANDIDATES = [
  "/usr/bin/bwrap",
  "/bin/bwrap",
  "/usr/local/bin/bwrap",
] as const;

function worse(a: DoctorStatus, b: DoctorStatus): DoctorStatus {
  const rank: Record<DoctorStatus, number> = { green: 0, yellow: 1, red: 2 };
  return rank[a] >= rank[b] ? a : b;
}

function defaultWhich(bin: string, pathEnv: string): string | undefined {
  if (bin.includes("/") || bin.includes("\\")) {
    return existsSync(bin) ? bin : undefined;
  }
  for (const dir of pathEnv.split(delimiter)) {
    if (!dir) continue;
    const candidate = join(dir, bin);
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

function defaultNodeVersion(): string {
  return process.versions.node;
}

function parseMajor(version: string): number | null {
  const match = /^v?(\d+)/u.exec(version.trim());
  if (!match) return null;
  return Number(match[1]);
}

function defaultGitState(
  workspaceRoot: string,
  which: DoctorBinaryProbe["which"],
): DoctorGitState {
  const binaryPath = which("git");
  if (!binaryPath) {
    return { isRepo: false, detail: "git binary not found on PATH" };
  }
  const rev = spawnSync(binaryPath, ["rev-parse", "--is-inside-work-tree"], {
    cwd: workspaceRoot,
    encoding: "utf8",
    timeout: 1500,
  });
  if (rev.status !== 0 || rev.stdout.trim() !== "true") {
    return {
      binaryPath,
      isRepo: false,
      detail: "workspace is not a git repository",
    };
  }
  const head = spawnSync(binaryPath, ["rev-parse", "--abbrev-ref", "HEAD"], {
    cwd: workspaceRoot,
    encoding: "utf8",
    timeout: 1500,
  });
  const status = spawnSync(binaryPath, ["status", "--porcelain"], {
    cwd: workspaceRoot,
    encoding: "utf8",
    timeout: 1500,
  });
  const dirty = (status.stdout ?? "").trim().length > 0;
  const headName = (head.stdout ?? "").trim();
  return {
    binaryPath,
    isRepo: true,
    dirty,
    ...(headName ? { head: headName } : {}),
    detail: dirty ? "worktree has uncommitted changes" : "clean worktree",
  };
}

function defaultDiskFree(path: string): number | null {
  try {
    const out = spawnSync("df", ["-k", path], {
      encoding: "utf8",
      timeout: 1500,
    });
    if (out.status !== 0) return null;
    const lines = out.stdout.trim().split(/\r?\n/u);
    const data = lines[lines.length - 1] ?? "";
    const cols = data.trim().split(/\s+/u);
    const availKiB = Number(cols[3]);
    if (!Number.isFinite(availKiB)) return null;
    return availKiB * 1024;
  } catch {
    return null;
  }
}

function defaultSandbox(input: {
  platform: NodeJS.Platform;
  pathEnv: string;
  which: DoctorBinaryProbe["which"];
}): DoctorSandboxProbeResult {
  if (input.platform === "darwin") {
    const binary =
      SANDBOX_EXEC_CANDIDATES.find((p) => existsSync(p)) ??
      input.which("sandbox-exec");
    if (binary) {
      return {
        ready: true,
        binary,
        isolationMode: "macos-seatbelt",
        detail: `sandbox-exec ready at ${binary}`,
      };
    }
    return {
      ready: false,
      isolationMode: "soft-policy",
      detail: "sandbox-exec missing; Seatbelt isolation unavailable",
    };
  }
  if (input.platform === "linux") {
    const binary =
      BWRAP_CANDIDATES.find((p) => existsSync(p)) ?? input.which("bwrap");
    if (binary) {
      return {
        ready: true,
        binary,
        isolationMode: "linux-bwrap",
        detail: `bwrap ready at ${binary}`,
      };
    }
    return {
      ready: false,
      isolationMode: "soft-policy",
      detail: "bwrap missing; linux bubblewrap isolation unavailable",
    };
  }
  return {
    ready: false,
    isolationMode: "unsupported",
    detail: `OS sandbox unsupported on platform ${input.platform}`,
  };
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GiB`;
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
  }
  return `${Math.round(bytes / 1024)} KiB`;
}

function checkProxyEnv(env: NodeJS.ProcessEnv): DoctorCheck {
  const keys = [
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "ALL_PROXY",
    "http_proxy",
    "https_proxy",
    "all_proxy",
    "NO_PROXY",
    "no_proxy",
  ] as const;
  const present = keys.filter((k) => {
    const v = env[k];
    return typeof v === "string" && v.trim().length > 0;
  });
  if (present.length === 0) {
    return {
      id: "proxy",
      title: "Proxy environment",
      status: "green",
      detail: "No proxy variables set",
    };
  }
  const problems: string[] = [];
  for (const key of present) {
    const value = (env[key] ?? "").trim();
    if (key.toLowerCase() === "no_proxy") {
      if (/\s{2,}/u.test(value) || value.includes(";")) {
        problems.push(`${key} uses unsupported separators (use commas)`);
      }
      continue;
    }
    if (/\s/u.test(value)) {
      problems.push(`${key} contains whitespace`);
    }
    if (!/^[a-z][a-z0-9+.-]*:\/\//iu.test(value)) {
      problems.push(
        `${key} missing URL scheme (http:// or https:// or socks5://)`,
      );
    }
  }
  const http = env.HTTP_PROXY ?? env.http_proxy;
  const https = env.HTTPS_PROXY ?? env.https_proxy;
  if (http && https && http !== https && !env.ALL_PROXY && !env.all_proxy) {
    const httpScheme = /^([a-z]+):\/\//iu.exec(http.trim())?.[1]?.toLowerCase();
    const httpsScheme = /^([a-z]+):\/\//iu
      .exec(https.trim())?.[1]
      ?.toLowerCase();
    if (httpScheme && httpsScheme && httpScheme !== httpsScheme) {
      problems.push("HTTP_PROXY and HTTPS_PROXY use different schemes");
    }
  }
  if (problems.length > 0) {
    return {
      id: "proxy",
      title: "Proxy environment",
      status: "yellow",
      detail: problems.join("; "),
      fixCommand:
        'unset HTTP_PROXY HTTPS_PROXY ALL_PROXY http_proxy https_proxy all_proxy; export HTTPS_PROXY="http://127.0.0.1:7890"',
    };
  }
  return {
    id: "proxy",
    title: "Proxy environment",
    status: "green",
    detail: `Proxy vars OK (${present.join(", ")})`,
  };
}

function diskCheck(
  id: string,
  title: string,
  path: string,
  free: number | null,
  warnBytes: number,
  failBytes: number,
): DoctorCheck {
  if (free === null) {
    return {
      id,
      title,
      status: "yellow",
      detail: `Could not read free space for ${path}`,
      fixCommand: `df -h "${path}"`,
    };
  }
  if (free < failBytes) {
    return {
      id,
      title,
      status: "red",
      detail: `Only ${formatBytes(free)} free at ${path}`,
      fixCommand: `df -h "${path}" && du -sh "${path}"/* | sort -h | tail`,
    };
  }
  if (free < warnBytes) {
    return {
      id,
      title,
      status: "yellow",
      detail: `${formatBytes(free)} free at ${path} (below warn threshold)`,
      fixCommand: `df -h "${path}"`,
    };
  }
  return {
    id,
    title,
    status: "green",
    detail: `${formatBytes(free)} free at ${path}`,
  };
}

/**
 * Run the Doctor preflight. Completes under ~3s for typical workspaces when
 * probes are not overridden; unit tests inject clocks and probes.
 */
export function runDoctorPreflight(
  options: DoctorPreflightOptions,
): DoctorReport {
  const now = options.now ?? Date.now;
  const started = now();
  const env = options.env ?? process.env;
  const platform = options.platform ?? (hostPlatform() as NodeJS.Platform);
  const workspaceRoot = options.workspaceRoot;
  const projectosDir =
    options.projectosDir ?? join(workspaceRoot, ".projectos");
  const minNodeMajor = options.minNodeMajor ?? 18;
  const diskWarn = options.diskWarnBytes ?? DEFAULT_DISK_WARN;
  const diskFail = options.diskFailBytes ?? DEFAULT_DISK_FAIL;
  const probes = options.probes ?? {};
  const pathEnv = env.PATH ?? env.Path ?? "";

  const which: DoctorBinaryProbe["which"] =
    probes.binaries?.which ?? ((bin) => defaultWhich(bin, pathEnv));

  const checks: DoctorCheck[] = [];

  // 1) Node version
  const nodeVersion = (probes.nodeVersion ?? defaultNodeVersion)();
  const major = parseMajor(nodeVersion);
  if (major === null) {
    checks.push({
      id: "node",
      title: "Node.js version",
      status: "red",
      detail: `Unparseable Node version: ${nodeVersion}`,
      fixCommand: "node -v && nvm install 20",
    });
  } else if (major < minNodeMajor) {
    checks.push({
      id: "node",
      title: "Node.js version",
      status: "red",
      detail: `Node ${nodeVersion} < required major ${minNodeMajor}`,
      fixCommand: `nvm install ${minNodeMajor} && nvm use ${minNodeMajor}`,
    });
  } else {
    checks.push({
      id: "node",
      title: "Node.js version",
      status: "green",
      detail: `Node ${nodeVersion}`,
    });
  }

  // 2) Git binary & repo state
  const git =
    probes.gitState?.(workspaceRoot) ?? defaultGitState(workspaceRoot, which);
  if (!git.binaryPath && !which("git")) {
    checks.push({
      id: "git",
      title: "Git binary & repo",
      status: "red",
      detail: git.detail ?? "git not found",
      fixCommand: "sudo apt-get install -y git || brew install git",
    });
  } else if (!git.isRepo) {
    checks.push({
      id: "git",
      title: "Git binary & repo",
      status: "yellow",
      detail: git.detail ?? "not a git repository",
      fixCommand: `git -C "${workspaceRoot}" init`,
    });
  } else {
    const detail = [
      git.binaryPath ? `git at ${git.binaryPath}` : "git available",
      git.head ? `HEAD=${git.head}` : null,
      git.detail,
    ]
      .filter(Boolean)
      .join("; ");
    checks.push({
      id: "git",
      title: "Git binary & repo",
      status: git.dirty ? "yellow" : "green",
      detail,
      ...(git.dirty
        ? { fixCommand: `git -C "${workspaceRoot}" status --short` }
        : {}),
    });
  }

  // 3) rg availability
  const rg = which("rg");
  if (!rg) {
    checks.push({
      id: "rg",
      title: "ripgrep (rg)",
      status: "yellow",
      detail:
        "rg not found on PATH — code search will fall back to slower greps",
      fixCommand: "sudo apt-get install -y ripgrep || brew install ripgrep",
    });
  } else {
    checks.push({
      id: "rg",
      title: "ripgrep (rg)",
      status: "green",
      detail: `rg at ${rg}`,
    });
  }

  // 4) OS sandbox readiness
  const sandbox =
    probes.sandbox?.({ platform, pathEnv }) ??
    defaultSandbox({ platform, pathEnv, which });
  if (sandbox.ready) {
    checks.push({
      id: "sandbox",
      title: "OS sandbox readiness",
      status: "green",
      detail: sandbox.detail,
    });
  } else if (sandbox.isolationMode === "unsupported") {
    checks.push({
      id: "sandbox",
      title: "OS sandbox readiness",
      status: "yellow",
      detail: sandbox.detail,
      fixCommand:
        "echo 'OS sandbox unsupported on this platform; soft-policy only'",
    });
  } else if (platform === "darwin") {
    checks.push({
      id: "sandbox",
      title: "OS sandbox readiness",
      status: "red",
      detail: sandbox.detail,
      fixCommand: "ls -la /usr/bin/sandbox-exec",
    });
  } else {
    checks.push({
      id: "sandbox",
      title: "OS sandbox readiness",
      status: "yellow",
      detail: sandbox.detail,
      fixCommand: "sudo apt-get install -y bubblewrap",
    });
  }

  // 5) Free disk — workspace & .projectos
  const freeProbe = probes.disk?.freeBytes ?? defaultDiskFree;
  if (!existsSync(workspaceRoot)) {
    checks.push({
      id: "disk-workspace",
      title: "Free disk (workspace)",
      status: "red",
      detail: `Workspace missing: ${workspaceRoot}`,
      fixCommand: `mkdir -p "${workspaceRoot}"`,
    });
  } else {
    checks.push(
      diskCheck(
        "disk-workspace",
        "Free disk (workspace)",
        workspaceRoot,
        freeProbe(workspaceRoot),
        diskWarn,
        diskFail,
      ),
    );
  }
  if (!existsSync(projectosDir)) {
    checks.push({
      id: "disk-projectos",
      title: "Free disk (.projectos)",
      status: "yellow",
      detail: `.projectos missing at ${projectosDir}`,
      fixCommand: `mkdir -p "${projectosDir}"`,
    });
  } else {
    let pathForDisk = projectosDir;
    try {
      if (!statSync(projectosDir).isDirectory()) {
        pathForDisk = workspaceRoot;
      }
    } catch {
      pathForDisk = workspaceRoot;
    }
    checks.push(
      diskCheck(
        "disk-projectos",
        "Free disk (.projectos)",
        projectosDir,
        freeProbe(pathForDisk),
        diskWarn,
        diskFail,
      ),
    );
  }

  // 6) Proxy env sanity
  checks.push(checkProxyEnv(env));

  // 7) Optional provider reachability
  if (probes.providerReachability) {
    const result = probes.providerReachability();
    checks.push({
      id: "provider",
      title: "Provider reachability",
      status: result.ok ? "green" : "red",
      detail: result.detail,
      ...(result.ok
        ? {}
        : {
            fixCommand:
              'echo "Check API base URL / network; do not paste secrets into the shell"',
          }),
    });
  } else if (options.requireProviderCheck) {
    checks.push({
      id: "provider",
      title: "Provider reachability",
      status: "yellow",
      detail: "No provider reachability hook configured",
      fixCommand:
        "echo 'Inject probes.providerReachability for live provider checks'",
    });
  }

  const overall = checks.reduce<DoctorStatus>(
    (acc, check) => worse(acc, check.status),
    "green",
  );
  return {
    overall,
    checks,
    elapsedMs: Math.max(0, now() - started),
  };
}
