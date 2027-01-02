/**
 * X2-D / X5-D — Project-level `.mcp.json` discovery & hot-plug registry.
 *
 * Discovers project MCP configs (`.mcp.json` and `.cursor/mcp.json`), validates
 * stdio / streamable-HTTP servers, interpolates env placeholders without ever
 * logging secret values, rejects unresolved secret placeholders, classifies
 * tools as read/write/destructive, and exposes lazy tool-schema binding so
 * idle MCP configs add 0 tokens to the system prompt prefix.
 *
 * Lifecycle: `discover` → `diffAndReload` → `classifyToolPermission` /
 * `getActiveToolDescriptors` → `dispose`.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, isAbsolute, join, resolve, sep } from "node:path";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type McpTransportKind = "stdio" | "streamable-http";

export type McpServerSource =
  | "project-root"
  | "cursor-project"
  | "merged";

export interface McpStdioServerConfig {
  name: string;
  transport: "stdio";
  command: string;
  args: string[];
  env: Record<string, string>;
  cwd?: string;
  envFile?: string;
  disabled?: boolean;
  source: McpServerSource;
}

export interface McpHttpServerConfig {
  name: string;
  transport: "streamable-http";
  url: string;
  headers: Record<string, string>;
  disabled?: boolean;
  source: McpServerSource;
}

export type McpValidatedServer = McpStdioServerConfig | McpHttpServerConfig;

export interface McpSchemaIssue {
  serverName?: string;
  path: string;
  message: string;
  severity: "error" | "warning";
}

export interface McpSecurityPolicy {
  /** When set, only listed server names may activate. */
  allowlist?: readonly string[];
  /** Listed server names are always blocked. */
  denylist?: readonly string[];
  /** When set, stdio commands must match one of these basenames or absolute paths. */
  allowedCommands?: readonly string[];
  /** Block remote URLs whose host is not in this list (case-insensitive). */
  allowedHosts?: readonly string[];
  /** Block interpolation / raw env keys matching these names (case-insensitive). */
  deniedEnvKeys?: readonly string[];
}

export interface McpHotplugDiscoverOptions {
  workspaceRoot: string;
  /** Process env used for `${env:NAME}` interpolation (defaults to process.env). */
  env?: NodeJS.ProcessEnv;
  policy?: McpSecurityPolicy;
  /**
   * When true, `.mcp.json` wins over `.cursor/mcp.json` for the same server name.
   * Default true.
   */
  preferProjectRoot?: boolean;
  /**
   * When true (default), unresolved `${env:SECRET*}` placeholders reject the
   * server (error severity) instead of leaving literal placeholders in place.
   * Non-secret missing env keys remain warnings.
   */
  rejectUnresolvedSecrets?: boolean;
}

export interface McpDiscoveredConfig {
  workspaceRoot: string;
  sources: Array<{
    path: string;
    kind: "project-root" | "cursor-project";
    mtimeMs: number;
    serverCount: number;
  }>;
  servers: Record<string, McpValidatedServer>;
  issues: McpSchemaIssue[];
  blocked: Array<{ name: string; reason: string }>;
  discoveredAt: string;
}

export type McpConfigDiffKind = "added" | "removed" | "updated" | "unchanged";

export interface McpServerDiff {
  name: string;
  kind: McpConfigDiffKind;
  previous?: McpValidatedServer;
  next?: McpValidatedServer;
  /** Stable fingerprint of changed fields (never includes secret values). */
  changedFields?: string[];
}

export interface McpConfigDiff {
  added: McpServerDiff[];
  removed: McpServerDiff[];
  updated: McpServerDiff[];
  unchanged: McpServerDiff[];
}

export type McpServerActivationState =
  | "idle"
  | "pending"
  | "active"
  | "failed"
  | "blocked";

export interface McpHotplugRegistrySnapshot {
  servers: Record<
    string,
    {
      config: McpValidatedServer;
      state: McpServerActivationState;
      activatedAt?: string;
      lastError?: string;
    }
  >;
  lastDiff?: McpConfigDiff;
}

export interface InterpolateResult {
  value: string;
  /** Env var names that were resolved (names only — never values). */
  resolvedEnvKeys: string[];
  /** Placeholder names that could not be resolved. */
  missingEnvKeys: string[];
}

/** Explicit MCP tool permission class (X5-D). */
export type McpToolPermissionClass = "read" | "write" | "destructive";

export interface McpToolSchemaInput {
  name: string;
  description?: string;
  parameters?: unknown;
  /** Optional explicit override; otherwise inferred from name/description. */
  permission?: McpToolPermissionClass;
}

export interface McpToolDescriptor {
  serverName: string;
  name: string;
  /** Fully-qualified name used in tool loops (`mcp__<server>__<tool>`). */
  qualifiedName: string;
  description?: string;
  parameters?: unknown;
  permission: McpToolPermissionClass;
}


// ---------------------------------------------------------------------------
// Constants / helpers
// ---------------------------------------------------------------------------

const SECRET_KEY_RE =
  /(?:api[_-]?key|token|secret|password|passwd|authorization|auth|credential|private[_-]?key)/iu;

const PLACEHOLDER_RE =
  /\$\{(?:env:([A-Za-z_][A-Za-z0-9_]*)|workspaceFolder|workspaceFolderBasename|userHome|pathSeparator|\/)\}/gu;

export function isSecretEnvKey(key: string): boolean {
  return SECRET_KEY_RE.test(key);
}

/** Redact secret-looking values for diagnostics — never log raw secrets. */
export function redactSecretsInText(text: string): string {
  return text
    .replace(
      /(Authorization["']?\s*[:=]\s*["']?Bearer\s+)(\S+)/giu,
      "$1***REDACTED***",
    )
    .replace(
      /\b(Bearer\s+)([A-Za-z0-9._\-+=/]{8,})/giu,
      "$1***REDACTED***",
    )
    .replace(
      /((?:api[_-]?key|token|secret|password|passwd|credential|auth)[_a-z0-9]*\s*[:=]\s*["']?)([^\s"',}]+)/giu,
      "$1***REDACTED***",
    )
    .replace(
      /\b(?:sk|rk|ghp|glpat)_[A-Za-z0-9]{8,}\b/gu,
      "***REDACTED***",
    );
}

export function safeServerSummary(server: McpValidatedServer): Record<string, unknown> {
  if (server.transport === "stdio") {
    const summary: Record<string, unknown> = {
      name: server.name,
      transport: server.transport,
      command: server.command,
      args: server.args,
      envKeys: Object.keys(server.env).sort(),
      source: server.source,
    };
    if (server.cwd !== undefined) summary.cwd = server.cwd;
    if (server.envFile !== undefined) summary.envFile = server.envFile;
    if (server.disabled !== undefined) summary.disabled = server.disabled;
    return summary;
  }
  const summary: Record<string, unknown> = {
    name: server.name,
    transport: server.transport,
    url: redactSecretsInText(server.url),
    headerKeys: Object.keys(server.headers).sort(),
    source: server.source,
  };
  if (server.disabled !== undefined) summary.disabled = server.disabled;
  return summary;
}

function readJsonFile(path: string): { ok: true; value: unknown } | { ok: false; error: string } {
  try {
    const raw = readFileSync(path, "utf8");
    return { ok: true, value: JSON.parse(raw) as unknown };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: redactSecretsInText(message) };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asStringArray(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  if (!value.every((item) => typeof item === "string")) return null;
  return value.map(String);
}

function asStringRecord(value: unknown): Record<string, string> | null {
  if (!isRecord(value)) return null;
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry !== "string") return null;
    out[key] = entry;
  }
  return out;
}

export function interpolatePlaceholders(
  input: string,
  ctx: {
    workspaceRoot: string;
    env: NodeJS.ProcessEnv;
  },
): InterpolateResult {
  const resolvedEnvKeys: string[] = [];
  const missingEnvKeys: string[] = [];
  const value = input.replace(PLACEHOLDER_RE, (full, envName: string | undefined) => {
    if (envName) {
      const raw = ctx.env[envName];
      if (raw === undefined || raw === "") {
        if (!missingEnvKeys.includes(envName)) missingEnvKeys.push(envName);
        return full;
      }
      if (!resolvedEnvKeys.includes(envName)) resolvedEnvKeys.push(envName);
      return raw;
    }
    if (full === "${workspaceFolder}") return ctx.workspaceRoot;
    if (full === "${workspaceFolderBasename}") return basename(ctx.workspaceRoot);
    if (full === "${userHome}") return homedir();
    if (full === "${pathSeparator}" || full === "${/}") return sep;
    return full;
  });
  return { value, resolvedEnvKeys, missingEnvKeys };
}

function interpolateRecord(
  record: Record<string, string>,
  ctx: { workspaceRoot: string; env: NodeJS.ProcessEnv },
): { values: Record<string, string>; resolvedEnvKeys: string[]; missingEnvKeys: string[] } {
  const values: Record<string, string> = {};
  const resolvedEnvKeys: string[] = [];
  const missingEnvKeys: string[] = [];
  for (const [key, raw] of Object.entries(record)) {
    const result = interpolatePlaceholders(raw, ctx);
    values[key] = result.value;
    for (const name of result.resolvedEnvKeys) {
      if (!resolvedEnvKeys.includes(name)) resolvedEnvKeys.push(name);
    }
    for (const name of result.missingEnvKeys) {
      if (!missingEnvKeys.includes(name)) missingEnvKeys.push(name);
    }
  }
  return { values, resolvedEnvKeys, missingEnvKeys };
}

function normalizeTransport(
  raw: Record<string, unknown>,
): McpTransportKind | null {
  const typeRaw = typeof raw.type === "string" ? raw.type.trim().toLowerCase() : "";
  if (
    typeRaw === "streamable-http" ||
    typeRaw === "streamablehttp" ||
    typeRaw === "http" ||
    typeRaw === "sse"
  ) {
    return "streamable-http";
  }
  if (typeRaw === "stdio") return "stdio";
  if (typeof raw.url === "string" && raw.url.trim()) return "streamable-http";
  if (typeof raw.command === "string" && raw.command.trim()) return "stdio";
  return null;
}

function commandAllowed(
  command: string,
  allowedCommands: readonly string[] | undefined,
): boolean {
  if (!allowedCommands || allowedCommands.length === 0) return true;
  const base = basename(command);
  return allowedCommands.some(
    (allowed) => allowed === command || allowed === base || resolve(allowed) === resolve(command),
  );
}

function hostAllowed(url: string, allowedHosts: readonly string[] | undefined): boolean {
  if (!allowedHosts || allowedHosts.length === 0) return true;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return allowedHosts.some((allowed) => allowed.toLowerCase() === host);
  } catch {
    return false;
  }
}

function applySecurityPolicy(
  server: McpValidatedServer,
  policy: McpSecurityPolicy | undefined,
): string | null {
  if (!policy) return null;
  const deny = policy.denylist ?? [];
  if (deny.some((name) => name === server.name)) {
    return `server "${server.name}" is on the denylist`;
  }
  const allow = policy.allowlist;
  if (allow && allow.length > 0 && !allow.includes(server.name)) {
    return `server "${server.name}" is not on the allowlist`;
  }
  const deniedEnv = new Set(
    (policy.deniedEnvKeys ?? []).map((key) => key.toLowerCase()),
  );
  if (server.transport === "stdio") {
    if (!commandAllowed(server.command, policy.allowedCommands)) {
      return `stdio command "${basename(server.command)}" is not allowlisted`;
    }
    for (const key of Object.keys(server.env)) {
      if (deniedEnv.has(key.toLowerCase())) {
        return `env key "${key}" is denied by policy`;
      }
    }
  } else {
    if (!hostAllowed(server.url, policy.allowedHosts)) {
      return `url host is not allowlisted`;
    }
    for (const key of Object.keys(server.headers)) {
      if (deniedEnv.has(key.toLowerCase())) {
        return `header key "${key}" is denied by policy`;
      }
    }
  }
  return null;
}

function collectUnresolvedSecretKeys(keys: readonly string[]): string[] {
  return keys.filter((key) => isSecretEnvKey(key));
}

function validateRawServer(
  name: string,
  raw: unknown,
  source: McpServerSource,
  ctx: {
    workspaceRoot: string;
    env: NodeJS.ProcessEnv;
    rejectUnresolvedSecrets: boolean;
  },
  issues: McpSchemaIssue[],
): McpValidatedServer | null {
  if (!isRecord(raw)) {
    issues.push({
      serverName: name,
      path: name,
      message: "server entry must be an object",
      severity: "error",
    });
    return null;
  }

  const transport = normalizeTransport(raw);
  if (!transport) {
    issues.push({
      serverName: name,
      path: `${name}.transport`,
      message: 'expected stdio (command) or streamable-http (url) transport',
      severity: "error",
    });
    return null;
  }

  const disabled = raw.disabled === true ? true : undefined;

  if (transport === "stdio") {
    if (typeof raw.command !== "string" || !raw.command.trim()) {
      issues.push({
        serverName: name,
        path: `${name}.command`,
        message: "stdio servers require a non-empty command",
        severity: "error",
      });
      return null;
    }
    const commandResult = interpolatePlaceholders(raw.command.trim(), ctx);
    const argsRaw = raw.args === undefined ? [] : asStringArray(raw.args);
    if (argsRaw === null) {
      issues.push({
        serverName: name,
        path: `${name}.args`,
        message: "args must be an array of strings",
        severity: "error",
      });
      return null;
    }
    const args = argsRaw.map((arg) => interpolatePlaceholders(arg, ctx).value);
    const envRaw = raw.env === undefined ? {} : asStringRecord(raw.env);
    if (envRaw === null) {
      issues.push({
        serverName: name,
        path: `${name}.env`,
        message: "env must be a string record",
        severity: "error",
      });
      return null;
    }
    const envInterpolated = interpolateRecord(envRaw, ctx);
    const missingAll = [
      ...commandResult.missingEnvKeys,
      ...envInterpolated.missingEnvKeys,
    ];
    const unresolvedSecrets = collectUnresolvedSecretKeys(missingAll);
    for (const missing of missingAll) {
      const isSecret = isSecretEnvKey(missing);
      issues.push({
        serverName: name,
        path: `${name}.env`,
        message: `unresolved env placeholder: ${missing}`,
        severity:
          isSecret && ctx.rejectUnresolvedSecrets ? "error" : "warning",
      });
    }
    if (ctx.rejectUnresolvedSecrets && unresolvedSecrets.length > 0) {
      return null;
    }

    const server: McpStdioServerConfig = {
      name,
      transport: "stdio",
      command: commandResult.value,
      args,
      env: envInterpolated.values,
      source,
    };
    if (typeof raw.cwd === "string" && raw.cwd.trim()) {
      const cwdResult = interpolatePlaceholders(raw.cwd.trim(), ctx);
      server.cwd = isAbsolute(cwdResult.value)
        ? cwdResult.value
        : resolve(ctx.workspaceRoot, cwdResult.value);
    }
    if (typeof raw.envFile === "string" && raw.envFile.trim()) {
      const envFileResult = interpolatePlaceholders(raw.envFile.trim(), ctx);
      server.envFile = envFileResult.value;
    }
    if (disabled !== undefined) server.disabled = disabled;
    return server;
  }

  if (typeof raw.url !== "string" || !raw.url.trim()) {
    issues.push({
      serverName: name,
      path: `${name}.url`,
      message: "streamable-http servers require a non-empty url",
      severity: "error",
    });
    return null;
  }
  const urlResult = interpolatePlaceholders(raw.url.trim(), ctx);
  try {
    // eslint-disable-next-line no-new
    new URL(urlResult.value);
  } catch {
    issues.push({
      serverName: name,
      path: `${name}.url`,
      message: "url is not a valid absolute URL",
      severity: "error",
    });
    return null;
  }
  const headersRaw = raw.headers === undefined ? {} : asStringRecord(raw.headers);
  if (headersRaw === null) {
    issues.push({
      serverName: name,
      path: `${name}.headers`,
      message: "headers must be a string record",
      severity: "error",
    });
    return null;
  }
  const headersInterpolated = interpolateRecord(headersRaw, ctx);
  const missingAll = [
    ...urlResult.missingEnvKeys,
    ...headersInterpolated.missingEnvKeys,
  ];
  const unresolvedSecrets = collectUnresolvedSecretKeys(missingAll);
  for (const missing of missingAll) {
    const isSecret = isSecretEnvKey(missing);
    issues.push({
      serverName: name,
      path: `${name}.headers`,
      message: `unresolved env placeholder: ${missing}`,
      severity:
        isSecret && ctx.rejectUnresolvedSecrets ? "error" : "warning",
    });
  }
  if (ctx.rejectUnresolvedSecrets && unresolvedSecrets.length > 0) {
    return null;
  }
  const server: McpHttpServerConfig = {
    name,
    transport: "streamable-http",
    url: urlResult.value,
    headers: headersInterpolated.values,
    source,
  };
  if (disabled !== undefined) server.disabled = disabled;
  return server;
}

function parseMcpDocument(
  value: unknown,
  source: McpServerSource,
  ctx: {
    workspaceRoot: string;
    env: NodeJS.ProcessEnv;
    rejectUnresolvedSecrets: boolean;
  },
  issues: McpSchemaIssue[],
): Record<string, McpValidatedServer> {
  if (!isRecord(value)) {
    issues.push({
      path: "",
      message: "MCP config root must be an object",
      severity: "error",
    });
    return {};
  }
  const serversRaw = value.mcpServers;
  if (serversRaw === undefined) {
    issues.push({
      path: "mcpServers",
      message: "missing mcpServers object",
      severity: "error",
    });
    return {};
  }
  if (!isRecord(serversRaw)) {
    issues.push({
      path: "mcpServers",
      message: "mcpServers must be an object keyed by server name",
      severity: "error",
    });
    return {};
  }

  const out: Record<string, McpValidatedServer> = {};
  for (const [name, entry] of Object.entries(serversRaw)) {
    if (!name.trim()) {
      issues.push({
        path: "mcpServers",
        message: "server name must be non-empty",
        severity: "error",
      });
      continue;
    }
    const validated = validateRawServer(name, entry, source, ctx, issues);
    if (validated) out[name] = validated;
  }
  return out;
}

export function discoverProjectMcpConfig(
  options: McpHotplugDiscoverOptions,
): McpDiscoveredConfig {
  const workspaceRoot = resolve(options.workspaceRoot);
  const env = options.env ?? process.env;
  const preferProjectRoot = options.preferProjectRoot !== false;
  const rejectUnresolvedSecrets = options.rejectUnresolvedSecrets !== false;
  const issues: McpSchemaIssue[] = [];
  const sources: McpDiscoveredConfig["sources"] = [];
  const ctx = { workspaceRoot, env, rejectUnresolvedSecrets };

  const candidates: Array<{ path: string; kind: "project-root" | "cursor-project" }> = [
    { path: join(workspaceRoot, ".mcp.json"), kind: "project-root" },
    { path: join(workspaceRoot, ".cursor", "mcp.json"), kind: "cursor-project" },
  ];

  const loaded: Array<{
    kind: "project-root" | "cursor-project";
    servers: Record<string, McpValidatedServer>;
  }> = [];

  for (const candidate of candidates) {
    if (!existsSync(candidate.path)) continue;
    const parsed = readJsonFile(candidate.path);
    if (!parsed.ok) {
      issues.push({
        path: candidate.path,
        message: `failed to parse JSON: ${parsed.error}`,
        severity: "error",
      });
      continue;
    }
    const source: McpServerSource =
      candidate.kind === "project-root" ? "project-root" : "cursor-project";
    const servers = parseMcpDocument(parsed.value, source, ctx, issues);
    let mtimeMs = 0;
    try {
      mtimeMs = statSync(candidate.path).mtimeMs;
    } catch {
      mtimeMs = 0;
    }
    sources.push({
      path: candidate.path,
      kind: candidate.kind,
      mtimeMs,
      serverCount: Object.keys(servers).length,
    });
    loaded.push({ kind: candidate.kind, servers });
  }

  // Merge: fallback order — cursor first, then project-root overrides (default).
  const merged: Record<string, McpValidatedServer> = {};
  const ordered = preferProjectRoot
    ? [...loaded].sort((a, b) => {
        if (a.kind === b.kind) return 0;
        return a.kind === "cursor-project" ? -1 : 1;
      })
    : [...loaded].sort((a, b) => {
        if (a.kind === b.kind) return 0;
        return a.kind === "project-root" ? -1 : 1;
      });

  for (const layer of ordered) {
    for (const [name, server] of Object.entries(layer.servers)) {
      merged[name] = {
        ...server,
        source: merged[name] ? "merged" : server.source,
      };
    }
  }

  const blocked: McpDiscoveredConfig["blocked"] = [];
  const servers: Record<string, McpValidatedServer> = {};
  for (const [name, server] of Object.entries(merged)) {
    if (server.disabled) {
      blocked.push({ name, reason: "disabled in config" });
      continue;
    }
    const reason = applySecurityPolicy(server, options.policy);
    if (reason) {
      blocked.push({ name, reason });
      continue;
    }
    servers[name] = server;
  }

  return {
    workspaceRoot,
    sources,
    servers,
    issues,
    blocked,
    discoveredAt: new Date().toISOString(),
  };
}

function stableServerFingerprint(server: McpValidatedServer): string {
  // Fingerprint must never embed secret values — only keys + non-secret fields.
  if (server.transport === "stdio") {
    return JSON.stringify({
      transport: server.transport,
      command: server.command,
      args: server.args,
      envKeys: Object.keys(server.env).sort(),
      cwd: server.cwd ?? null,
      envFile: server.envFile ?? null,
      disabled: server.disabled ?? false,
    });
  }
  return JSON.stringify({
    transport: server.transport,
    url: server.url.replace(/\/\/([^/@]+)@/u, "//***@"),
    headerKeys: Object.keys(server.headers).sort(),
    disabled: server.disabled ?? false,
  });
}

function changedFieldsBetween(
  previous: McpValidatedServer,
  next: McpValidatedServer,
): string[] {
  const fields: string[] = [];
  if (previous.transport !== next.transport) {
    fields.push("transport");
    return fields;
  }
  if (previous.transport === "stdio" && next.transport === "stdio") {
    if (previous.command !== next.command) fields.push("command");
    if (JSON.stringify(previous.args) !== JSON.stringify(next.args)) fields.push("args");
    if (JSON.stringify(Object.keys(previous.env).sort()) !==
      JSON.stringify(Object.keys(next.env).sort())) {
      fields.push("envKeys");
    } else {
      for (const key of Object.keys(previous.env)) {
        if (previous.env[key] !== next.env[key]) {
          fields.push(isSecretEnvKey(key) ? `env.${key}(redacted)` : `env.${key}`);
        }
      }
    }
    if ((previous.cwd ?? "") !== (next.cwd ?? "")) fields.push("cwd");
    if ((previous.envFile ?? "") !== (next.envFile ?? "")) fields.push("envFile");
  } else if (previous.transport === "streamable-http" && next.transport === "streamable-http") {
    if (previous.url !== next.url) fields.push("url");
    if (
      JSON.stringify(Object.keys(previous.headers).sort()) !==
      JSON.stringify(Object.keys(next.headers).sort())
    ) {
      fields.push("headerKeys");
    } else {
      for (const key of Object.keys(previous.headers)) {
        if (previous.headers[key] !== next.headers[key]) {
          fields.push(
            isSecretEnvKey(key) || /authorization/iu.test(key)
              ? `headers.${key}(redacted)`
              : `headers.${key}`,
          );
        }
      }
    }
  }
  if ((previous.disabled ?? false) !== (next.disabled ?? false)) fields.push("disabled");
  return fields;
}

export function diffMcpConfigs(
  previous: Record<string, McpValidatedServer>,
  next: Record<string, McpValidatedServer>,
): McpConfigDiff {
  const added: McpServerDiff[] = [];
  const removed: McpServerDiff[] = [];
  const updated: McpServerDiff[] = [];
  const unchanged: McpServerDiff[] = [];

  const names = new Set([...Object.keys(previous), ...Object.keys(next)]);
  for (const name of [...names].sort()) {
    const prev = previous[name];
    const curr = next[name];
    if (!prev && curr) {
      added.push({ name, kind: "added", next: curr });
      continue;
    }
    if (prev && !curr) {
      removed.push({ name, kind: "removed", previous: prev });
      continue;
    }
    if (prev && curr) {
      if (stableServerFingerprint(prev) === stableServerFingerprint(curr)) {
        unchanged.push({ name, kind: "unchanged", previous: prev, next: curr });
      } else {
        updated.push({
          name,
          kind: "updated",
          previous: prev,
          next: curr,
          changedFields: changedFieldsBetween(prev, curr),
        });
      }
    }
  }

  return { added, removed, updated, unchanged };
}

const DESTRUCTIVE_TOOL_RE =
  /(?:^|[^a-z0-9])(delete|destroy|drop|remove|rm|unlink|truncate|kill|purge|wipe|force[_-]?push|shred)(?:[^a-z0-9]|$)/iu;
const WRITE_TOOL_RE =
  /(?:^|[^a-z0-9])(write|create|update|edit|put|patch|insert|set|mutate|send|post|upload|append|mkdir|move|rename|apply|commit|publish)(?:[^a-z0-9]|$)/iu;

/**
 * Classify an MCP tool as read / write / destructive from its name +
 * description. Explicit `permission` overrides win when provided.
 */
export function classifyToolPermission(input: {
  name: string;
  description?: string;
  permission?: McpToolPermissionClass;
}): McpToolPermissionClass {
  if (input.permission) return input.permission;
  const haystack = `${input.name} ${input.description ?? ""}`;
  if (DESTRUCTIVE_TOOL_RE.test(haystack)) return "destructive";
  if (WRITE_TOOL_RE.test(haystack)) return "write";
  return "read";
}

export function qualifyMcpToolName(serverName: string, toolName: string): string {
  return `mcp__${serverName}__${toolName}`;
}

/**
 * Hot-plug registry: tracks lazy activation state and applies config diffs
 * without requiring a process restart. Idle MCP configs contribute 0 tool
 * schemas to the prompt prefix until activated / requested.
 */
export class McpHotplugRegistry {
  private readonly entries = new Map<
    string,
    {
      config: McpValidatedServer;
      state: McpServerActivationState;
      activatedAt?: string;
      lastError?: string;
    }
  >();
  private readonly toolSchemas = new Map<string, McpToolDescriptor[]>();
  private readonly requestedServers = new Set<string>();
  private lastDiff: McpConfigDiff | undefined;
  private lastDiscoverOptions: McpHotplugDiscoverOptions | undefined;
  private disposed = false;

  private assertActive(): void {
    if (this.disposed) {
      throw new Error("McpHotplugRegistry has been disposed");
    }
  }

  /**
   * Discover project `.mcp.json` / `.cursor/mcp.json` and apply the result to
   * this registry.
   */
  discover(options: McpHotplugDiscoverOptions): McpDiscoveredConfig {
    this.assertActive();
    this.lastDiscoverOptions = { ...options };
    const discovered = discoverProjectMcpConfig(options);
    this.applyDiscovered(discovered);
    return discovered;
  }

  /**
   * Re-read MCP config files and hot-reload diffs without a process restart.
   * Uses the last `discover()` options when `options` is omitted.
   */
  diffAndReload(
    options?: Partial<McpHotplugDiscoverOptions> &
      Pick<McpHotplugDiscoverOptions, "workspaceRoot">,
  ): McpConfigDiff {
    this.assertActive();
    const base = this.lastDiscoverOptions;
    const workspaceRoot =
      options?.workspaceRoot ?? base?.workspaceRoot;
    if (!workspaceRoot) {
      throw new Error(
        "diffAndReload requires workspaceRoot (call discover() first or pass options)",
      );
    }
    const merged: McpHotplugDiscoverOptions = {
      ...(base ?? { workspaceRoot }),
      ...options,
      workspaceRoot,
    };
    this.lastDiscoverOptions = merged;
    const discovered = discoverProjectMcpConfig(merged);
    return this.applyDiscovered(discovered);
  }

  /** Classify a tool permission (read / write / destructive). */
  classifyToolPermission(input: {
    name: string;
    description?: string;
    permission?: McpToolPermissionClass;
  }): McpToolPermissionClass {
    return classifyToolPermission(input);
  }

  /**
   * Bind tool schemas for a server. Schemas stay latent until the server is
   * activated or explicitly requested — idle configs add 0 prompt tokens.
   */
  bindToolSchemas(
    serverName: string,
    tools: readonly McpToolSchemaInput[],
  ): McpToolDescriptor[] {
    this.assertActive();
    const descriptors = tools.map((tool) => {
      const permission = classifyToolPermission(tool);
      const descriptor: McpToolDescriptor = {
        serverName,
        name: tool.name,
        qualifiedName: qualifyMcpToolName(serverName, tool.name),
        permission,
      };
      if (tool.description !== undefined) {
        descriptor.description = tool.description;
      }
      if (tool.parameters !== undefined) {
        descriptor.parameters = tool.parameters;
      }
      return descriptor;
    });
    this.toolSchemas.set(serverName, descriptors);
    return descriptors;
  }

  /**
   * Explicitly request tool schemas for a server without fully activating it.
   * Used when the model asks for a specific MCP tool while the server stays
   * otherwise idle.
   */
  requestServerTools(serverName: string): boolean {
    this.assertActive();
    if (!this.entries.has(serverName) && !this.toolSchemas.has(serverName)) {
      return false;
    }
    this.requestedServers.add(serverName);
    return true;
  }

  /**
   * Active + requested tool descriptors only. Idle MCP configs contribute [].
   */
  getActiveToolDescriptors(): McpToolDescriptor[] {
    this.assertActive();
    const out: McpToolDescriptor[] = [];
    for (const [serverName, descriptors] of this.toolSchemas) {
      const entry = this.entries.get(serverName);
      const active = entry?.state === "active";
      const requested = this.requestedServers.has(serverName);
      if (!active && !requested) continue;
      out.push(...descriptors);
    }
    return out.sort((a, b) => a.qualifiedName.localeCompare(b.qualifiedName));
  }

  getSnapshot(): McpHotplugRegistrySnapshot {
    this.assertActive();
    const servers: McpHotplugRegistrySnapshot["servers"] = {};
    for (const [name, entry] of this.entries) {
      const item: McpHotplugRegistrySnapshot["servers"][string] = {
        config: entry.config,
        state: entry.state,
      };
      if (entry.activatedAt !== undefined) item.activatedAt = entry.activatedAt;
      if (entry.lastError !== undefined) item.lastError = entry.lastError;
      servers[name] = item;
    }
    const snapshot: McpHotplugRegistrySnapshot = { servers };
    if (this.lastDiff !== undefined) snapshot.lastDiff = this.lastDiff;
    return snapshot;
  }

  listPendingActivation(): string[] {
    this.assertActive();
    return [...this.entries.entries()]
      .filter(([, entry]) => entry.state === "pending" || entry.state === "idle")
      .map(([name]) => name)
      .sort();
  }

  /**
   * Apply a freshly discovered config. Returns the diff and marks new/updated
   * servers as pending lazy activation (active servers with unchanged config
   * stay active).
   */
  applyDiscovered(discovered: McpDiscoveredConfig): McpConfigDiff {
    this.assertActive();
    const previous: Record<string, McpValidatedServer> = {};
    for (const [name, entry] of this.entries) {
      previous[name] = entry.config;
    }
    const diff = diffMcpConfigs(previous, discovered.servers);
    this.lastDiff = diff;

    for (const item of diff.removed) {
      this.entries.delete(item.name);
      this.toolSchemas.delete(item.name);
      this.requestedServers.delete(item.name);
    }
    for (const item of diff.added) {
      if (!item.next) continue;
      this.entries.set(item.name, {
        config: item.next,
        state: "pending",
      });
    }
    for (const item of diff.updated) {
      if (!item.next) continue;
      const existing = this.entries.get(item.name);
      this.entries.set(item.name, {
        config: item.next,
        state: "pending",
        ...(existing?.activatedAt !== undefined
          ? { activatedAt: existing.activatedAt }
          : {}),
      });
      // Config changed — drop prior schema binding until rebound.
      this.toolSchemas.delete(item.name);
      this.requestedServers.delete(item.name);
    }
    for (const item of diff.unchanged) {
      if (!item.next) continue;
      const existing = this.entries.get(item.name);
      if (!existing) {
        this.entries.set(item.name, { config: item.next, state: "idle" });
      } else {
        existing.config = item.next;
      }
    }

    for (const blocked of discovered.blocked) {
      const existing = this.entries.get(blocked.name);
      if (existing) {
        existing.state = "blocked";
        existing.lastError = blocked.reason;
      }
    }

    return diff;
  }

  /** Lazily mark a pending/idle server active (caller owns the real connect). */
  activate(name: string): boolean {
    this.assertActive();
    const entry = this.entries.get(name);
    if (!entry) return false;
    if (entry.state === "blocked") return false;
    entry.state = "active";
    entry.activatedAt = new Date().toISOString();
    delete entry.lastError;
    return true;
  }

  markFailed(name: string, error: string): boolean {
    this.assertActive();
    const entry = this.entries.get(name);
    if (!entry) return false;
    entry.state = "failed";
    entry.lastError = redactSecretsInText(error);
    return true;
  }

  deactivate(name: string): boolean {
    this.assertActive();
    const entry = this.entries.get(name);
    if (!entry) return false;
    entry.state = "idle";
    delete entry.activatedAt;
    this.requestedServers.delete(name);
    return true;
  }

  /** Tear down registry state. Safe to call multiple times. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.entries.clear();
    this.toolSchemas.clear();
    this.requestedServers.clear();
    this.lastDiff = undefined;
    this.lastDiscoverOptions = undefined;
  }
}

export function createMcpHotplugRegistry(): McpHotplugRegistry {
  return new McpHotplugRegistry();
}
