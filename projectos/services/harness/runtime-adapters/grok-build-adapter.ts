/**
 * Path C V13-4 — Grok Build Cloud Agents API runtime adapter.
 *
 * Dispatches heavy repository tasks to remote Cloud Agents via the official
 * REST API (`Authorization: Bearer <key>`). Secrets come ONLY from
 * `process.env.GROK_BUILD_API_KEY` (preferred), `process.env.CURSOR_API_KEY`
 * (fallback), or an explicit constructor option — never hardcoded, logged, or
 * included in error / event payloads.
 */
import { sanitizeErrorMessage } from "../../../utils/sanitize-error-message.js";
import {
  buildRunResult,
  ensureDoneEvent,
} from "./session-helpers.js";
import {
  persistCompletedSession,
  resolvePersistedSessionId,
  upsertRuntimeSession,
} from "./session-store.js";
import {
  GROK_BUILD_RUNTIME_ID,
  toRuntimeRunInput,
  type CodingRuntimeRunInput,
  type CodingRuntimeSession,
  type RuntimeAdapter,
  type RuntimeProbeResult,
  type RuntimeRunInput,
  type RuntimeRunResult,
  type RuntimeStreamEvent,
  type RuntimeUsage,
} from "./types.js";

export const GROK_BUILD_DEFAULT_BASE_URL = "https://api.cursor.com";
export const GROK_BUILD_DEFAULT_TIMEOUT_MS = 30 * 60 * 1_000;
export const GROK_BUILD_DEFAULT_POLL_INTERVAL_MS = 2_000;
export const GROK_BUILD_PREFLIGHT_TIMEOUT_MS = 8_000;
export const GROK_BUILD_COMMAND = "grok-build-cloud";

const TERMINAL_RUN_STATUSES = new Set([
  "FINISHED",
  "ERROR",
  "CANCELLED",
  "EXPIRED",
]);

export type GrokBuildFetchImpl = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>;

export type GrokBuildSleepImpl = (ms: number, signal?: AbortSignal) => Promise<void>;

export interface GrokBuildModelParam {
  id: string;
  value: string;
}

export interface GrokBuildModelInfo {
  id: string;
  name: string;
  params: GrokBuildModelParam[];
  /** Raw parameter definitions from GET /v1/models (optional). */
  parameters?: unknown;
  aliases?: string[];
  description?: string;
}

export interface GrokBuildLaunchRequest {
  prompt: string;
  repositoryUrl?: string;
  baseRef?: string;
  model?: { id: string; params?: GrokBuildModelParam[] };
  autoCreatePr?: boolean;
  name?: string;
  signal?: AbortSignal;
}

export interface GrokBuildLaunchResult {
  agentId: string;
  runId: string;
  status: string;
  url?: string;
}

export interface GrokBuildAgentSnapshot {
  agentId: string;
  status: string;
  name?: string;
  url?: string;
  latestRunId?: string;
  branch?: string;
  prUrl?: string;
  summary?: string;
  autoCreatePr?: boolean;
}

export interface GrokBuildRunSnapshot {
  runId: string;
  agentId: string;
  status: string;
  result?: string;
  durationMs?: number;
  branch?: string;
  prUrl?: string;
  git?: {
    branches?: Array<{
      repoUrl?: string;
      branch?: string;
      prUrl?: string;
    }>;
  };
}

export interface GrokBuildAdapterOptions {
  /** Override API base URL (default env `GROK_BUILD_API_URL` or api.cursor.com). */
  baseUrl?: string;
  /**
   * Explicit API key. Prefer env `GROK_BUILD_API_KEY` (or fallback
   * `CURSOR_API_KEY`) in production — never hardcode.
   */
  apiKey?: string;
  /** Default repository URL when launching (also `GROK_BUILD_REPOSITORY_URL`). */
  repositoryUrl?: string;
  /** Default starting ref / branch (also `GROK_BUILD_BASE_REF`). */
  baseRef?: string;
  /** Optional default model selection. */
  model?: { id: string; params?: GrokBuildModelParam[] };
  /** Open a PR when the cloud run finishes (Create An Agent `autoCreatePR`). */
  autoCreatePr?: boolean;
  pollIntervalMs?: number;
  defaultTimeoutMs?: number;
  /** Injected fetch for deterministic offline unit tests. */
  fetchImpl?: GrokBuildFetchImpl;
  /** Injected sleep (tests). */
  sleepImpl?: GrokBuildSleepImpl;
  /**
   * Persist / auto-resume durable agent ids under
   * `.projectos/runtime-sessions.json`. Default true.
   */
  persistSessions?: boolean;
  /** When true, probe also hits GET /v1/models with a short timeout. */
  probeModels?: boolean;
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(abortError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function abortError(): Error {
  const err = new Error("Aborted");
  err.name = "AbortError";
  return err;
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof Error && error.name === "AbortError") ||
    (typeof error === "object" &&
      error !== null &&
      "name" in error &&
      (error as { name?: string }).name === "AbortError")
  );
}

/** Redact API keys / Authorization material from any diagnostic string. */
export function redactGrokBuildSecrets(
  text: string,
  apiKey?: string,
): string {
  let out = sanitizeErrorMessage(text);
  if (apiKey && apiKey.length > 0) {
    out = out.split(apiKey).join("[redacted]");
  }
  return out
    .replace(/\bBearer\s+[^\s"',}]+/giu, "Bearer [redacted]")
    .replace(
      /(["']?authorization["']?\s*[:=]\s*["']?)(?:Bearer\s+)?[^\s"',}]+/giu,
      "$1[redacted]",
    )
    .replace(
      /(["']?(?:api[_-]?key|token|secret|GROK_BUILD_API_KEY|CURSOR_API_KEY)["']?\s*[:=]\s*["']?)[^\s"',}]+/giu,
      "$1[redacted]",
    );
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function normalizeBaseUrl(raw: string): string {
  return raw.replace(/\/+$/u, "") || GROK_BUILD_DEFAULT_BASE_URL;
}

function extractGitMeta(git: unknown): { branch?: string; prUrl?: string } {
  const record = asRecord(git);
  const branches = Array.isArray(record?.branches) ? record.branches : [];
  for (const entry of branches) {
    const row = asRecord(entry);
    if (!row) continue;
    const branch = asString(row.branch);
    const prUrl = asString(row.prUrl);
    if (branch || prUrl) {
      return {
        ...(branch ? { branch } : {}),
        ...(prUrl ? { prUrl } : {}),
      };
    }
  }
  return {};
}

/**
 * Production-grade Cloud Agents adapter for Project OS Pure Path C.
 */
export class GrokBuildAdapter {
  readonly id = GROK_BUILD_RUNTIME_ID;
  readonly label = "Grok Build Cloud Agents";
  readonly command = GROK_BUILD_COMMAND;

  private readonly baseUrl: string;
  private readonly apiKey: string | undefined;
  private readonly repositoryUrl: string | undefined;
  private readonly baseRef: string | undefined;
  private readonly model: GrokBuildAdapterOptions["model"];
  private readonly autoCreatePr: boolean;
  private readonly pollIntervalMs: number;
  private readonly defaultTimeoutMs: number;
  private readonly fetchImpl: GrokBuildFetchImpl;
  private readonly sleepImpl: GrokBuildSleepImpl;
  private readonly persistSessions: boolean;
  private readonly probeModels: boolean;

  /** Active launch tracked for cancelAgent / AbortSignal. */
  private activeAgentId: string | undefined;
  private activeRunId: string | undefined;

  constructor(options: GrokBuildAdapterOptions = {}) {
    this.baseUrl = normalizeBaseUrl(
      options.baseUrl ??
        process.env.GROK_BUILD_API_URL ??
        GROK_BUILD_DEFAULT_BASE_URL,
    );
    const explicitKey = options.apiKey?.trim();
    const envKey =
      process.env.GROK_BUILD_API_KEY?.trim() ||
      process.env.CURSOR_API_KEY?.trim();
    this.apiKey = explicitKey || envKey || undefined;
    this.repositoryUrl =
      options.repositoryUrl?.trim() ||
      process.env.GROK_BUILD_REPOSITORY_URL?.trim() ||
      undefined;
    this.baseRef =
      options.baseRef?.trim() ||
      process.env.GROK_BUILD_BASE_REF?.trim() ||
      undefined;
    this.model = options.model;
    this.autoCreatePr = options.autoCreatePr === true;
    this.pollIntervalMs =
      options.pollIntervalMs ?? GROK_BUILD_DEFAULT_POLL_INTERVAL_MS;
    this.defaultTimeoutMs =
      options.defaultTimeoutMs ?? GROK_BUILD_DEFAULT_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleepImpl = options.sleepImpl ?? defaultSleep;
    this.persistSessions = options.persistSessions !== false;
    this.probeModels = options.probeModels === true;
  }

  get engineId(): typeof GROK_BUILD_RUNTIME_ID {
    return GROK_BUILD_RUNTIME_ID;
  }

  /** Cloud agents are not local argv binaries — return a stable descriptor. */
  buildArgv(
    input: Pick<RuntimeRunInput, "prompt" | "cwd" | "sessionId">,
  ): string[] {
    const prompt = input.prompt.trim();
    if (!prompt) throw new Error("Grok Build prompt must be non-empty");
    const argv = ["cloud", "run", "--prompt", prompt];
    if (input.sessionId?.trim()) {
      argv.push("--agent-id", input.sessionId.trim());
    }
    if (input.cwd?.trim()) {
      argv.push("--cwd", input.cwd.trim());
    }
    return argv;
  }

  /**
   * Preflight: require `GROK_BUILD_API_KEY` / `CURSOR_API_KEY` (or constructor
   * apiKey). Optionally probe `GET /v1/models` when `probeModels` is enabled.
   */
  async checkAvailability(): Promise<RuntimeProbeResult> {
    if (!this.apiKey) {
      return {
        id: GROK_BUILD_RUNTIME_ID,
        available: false,
        command: this.command,
        detail:
          "GROK_BUILD_API_KEY (or CURSOR_API_KEY) is unset. Set it in the environment (or pass apiKey in config) — never commit the key.",
      };
    }
    if (!this.probeModels) {
      return {
        id: GROK_BUILD_RUNTIME_ID,
        available: true,
        command: this.command,
        version: "cloud-agents-v1",
        detail: `Authenticated Cloud Agents client → ${this.baseUrl}`,
      };
    }
    try {
      const models = await this.listModels({
        timeoutMs: GROK_BUILD_PREFLIGHT_TIMEOUT_MS,
      });
      return {
        id: GROK_BUILD_RUNTIME_ID,
        available: true,
        command: this.command,
        version: "cloud-agents-v1",
        detail: `GET /v1/models ok (${models.length} model(s)) @ ${this.baseUrl}`,
      };
    } catch (error) {
      const message = this.safeErrorMessage(error);
      return {
        id: GROK_BUILD_RUNTIME_ID,
        available: false,
        command: this.command,
        detail: `Cloud Agents preflight failed: ${message}`,
      };
    }
  }

  async probe(): Promise<RuntimeProbeResult> {
    return this.checkAvailability();
  }

  /** GET /v1/models → normalized `{ id, name, params }[]`. */
  async listModels(opts?: {
    signal?: AbortSignal;
    timeoutMs?: number;
  }): Promise<GrokBuildModelInfo[]> {
    const json = await this.requestJson<unknown>("GET", "/v1/models", {
      ...(opts?.signal ? { signal: opts.signal } : {}),
      ...(opts?.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}),
    });
    const root = asRecord(json);
    const items = Array.isArray(root?.items)
      ? root.items
      : Array.isArray(json)
        ? json
        : [];
    const out: GrokBuildModelInfo[] = [];
    for (const item of items) {
      const row = asRecord(item);
      if (!row) continue;
      const id = asString(row.id);
      if (!id) continue;
      const name =
        asString(row.displayName) ?? asString(row.name) ?? id;
      const params: GrokBuildModelParam[] = [];
      const parameters = Array.isArray(row.parameters) ? row.parameters : [];
      for (const param of parameters) {
        const p = asRecord(param);
        const paramId = asString(p?.id);
        if (!paramId) continue;
        const values = Array.isArray(p?.values) ? p.values : [];
        const first = asRecord(values[0]);
        const value =
          asString(first?.value) ??
          (typeof first?.value === "boolean" || typeof first?.value === "number"
            ? String(first.value)
            : "true");
        params.push({ id: paramId, value });
      }
      // Prefer default variant params when present.
      const variants = Array.isArray(row.variants) ? row.variants : [];
      for (const variant of variants) {
        const v = asRecord(variant);
        if (v?.isDefault === true && Array.isArray(v.params)) {
          params.length = 0;
          for (const vp of v.params) {
            const p = asRecord(vp);
            const paramId = asString(p?.id);
            const value = asString(p?.value);
            if (paramId && value !== undefined) {
              params.push({ id: paramId, value });
            }
          }
          break;
        }
      }
      const description = asString(row.description);
      const aliases = Array.isArray(row.aliases)
        ? row.aliases.filter((a): a is string => typeof a === "string")
        : undefined;
      out.push({
        id,
        name,
        params,
        ...(row.parameters !== undefined ? { parameters: row.parameters } : {}),
        ...(aliases && aliases.length > 0 ? { aliases } : {}),
        ...(description ? { description } : {}),
      });
    }
    return out;
  }

  /** POST /v1/agents — create agent + enqueue initial run. */
  async launchAgent(
    req: GrokBuildLaunchRequest,
  ): Promise<GrokBuildLaunchResult> {
    const prompt = req.prompt.trim();
    if (!prompt) throw new Error("Grok Build launch requires a non-empty prompt");

    const repositoryUrl = (req.repositoryUrl ?? this.repositoryUrl)?.trim();
    const body: Record<string, unknown> = {
      prompt: { text: prompt },
    };
    if (repositoryUrl) {
      const repo: Record<string, string> = { url: repositoryUrl };
      const baseRef = (req.baseRef ?? this.baseRef)?.trim();
      if (baseRef) repo.startingRef = baseRef;
      body.repos = [repo];
    }
    const model = req.model ?? this.model;
    if (model?.id) {
      body.model = {
        id: model.id,
        ...(model.params && model.params.length > 0
          ? { params: model.params }
          : {}),
      };
    }
    const autoCreatePr = req.autoCreatePr ?? this.autoCreatePr;
    if (autoCreatePr) body.autoCreatePR = true;
    if (req.name?.trim()) body.name = req.name.trim();

    const json = await this.requestJson<unknown>("POST", "/v1/agents", {
      body,
      ...(req.signal ? { signal: req.signal } : {}),
    });
    const root = asRecord(json);
    const agent = asRecord(root?.agent) ?? root;
    const run = asRecord(root?.run);
    const agentId = asString(agent?.id);
    const runId =
      asString(run?.id) ??
      asString(agent?.latestRunId) ??
      asString(root?.runId);
    if (!agentId || !runId) {
      throw new Error(
        "Grok Build launch response missing agentId/runId",
      );
    }
    this.activeAgentId = agentId;
    this.activeRunId = runId;
    const url = asString(agent?.url);
    return {
      agentId,
      runId,
      status: asString(run?.status) ?? asString(agent?.status) ?? "CREATING",
      ...(url ? { url } : {}),
    };
  }

  /** GET /v1/agents/{id} (+ latest run snapshot when available). */
  async getAgent(agentId: string, opts?: { signal?: AbortSignal }): Promise<GrokBuildAgentSnapshot> {
    const id = agentId.trim();
    if (!id) throw new Error("Grok Build getAgent requires agentId");
    const json = await this.requestJson<unknown>("GET", `/v1/agents/${encodeURIComponent(id)}`, {
      ...(opts?.signal ? { signal: opts.signal } : {}),
    });
    const agent = asRecord(json) ?? {};
    const latestRunId = asString(agent.latestRunId);
    let branch: string | undefined;
    let prUrl: string | undefined;
    let summary: string | undefined;
    if (latestRunId) {
      try {
        const run = await this.getRun(id, latestRunId, opts);
        branch = run.branch;
        prUrl = run.prUrl;
        summary = run.result;
      } catch {
        // Agent metadata alone is still useful when the run fetch fails.
      }
    }
    const name = asString(agent.name);
    const url = asString(agent.url);
    return {
      agentId: asString(agent.id) ?? id,
      status: asString(agent.status) ?? "UNKNOWN",
      ...(name ? { name } : {}),
      ...(url ? { url } : {}),
      ...(latestRunId ? { latestRunId } : {}),
      ...(branch ? { branch } : {}),
      ...(prUrl ? { prUrl } : {}),
      ...(summary ? { summary } : {}),
      ...(typeof agent.autoCreatePR === "boolean"
        ? { autoCreatePr: agent.autoCreatePR }
        : {}),
    };
  }

  /** GET /v1/agents/{id}/runs/{runId}. */
  async getRun(
    agentId: string,
    runId: string,
    opts?: { signal?: AbortSignal },
  ): Promise<GrokBuildRunSnapshot> {
    const aid = agentId.trim();
    const rid = runId.trim();
    if (!aid || !rid) {
      throw new Error("Grok Build getRun requires agentId and runId");
    }
    const json = await this.requestJson<unknown>(
      "GET",
      `/v1/agents/${encodeURIComponent(aid)}/runs/${encodeURIComponent(rid)}`,
      {
        ...(opts?.signal ? { signal: opts.signal } : {}),
      },
    );
    const run = asRecord(json) ?? {};
    const gitMeta = extractGitMeta(run.git);
    const resultText = asString(run.result);
    const git =
      run.git !== null && typeof run.git === "object"
        ? (run.git as NonNullable<GrokBuildRunSnapshot["git"]>)
        : undefined;
    return {
      runId: asString(run.id) ?? rid,
      agentId: asString(run.agentId) ?? aid,
      status: asString(run.status) ?? "UNKNOWN",
      ...(resultText ? { result: resultText } : {}),
      ...(typeof run.durationMs === "number"
        ? { durationMs: run.durationMs }
        : {}),
      ...(gitMeta.branch ? { branch: gitMeta.branch } : {}),
      ...(gitMeta.prUrl ? { prUrl: gitMeta.prUrl } : {}),
      ...(git ? { git } : {}),
    };
  }

  /**
   * Follow-up prompt on an existing agent.
   * Official Cloud Agents v1 endpoint: `POST /v1/agents/{id}/runs`
   * (historically referred to as "followups").
   */
  async sendFollowup(
    agentId: string,
    prompt: string,
    opts?: { signal?: AbortSignal },
  ): Promise<GrokBuildLaunchResult> {
    const id = agentId.trim();
    const text = prompt.trim();
    if (!id) throw new Error("Grok Build sendFollowup requires agentId");
    if (!text) throw new Error("Grok Build sendFollowup requires a non-empty prompt");

    const json = await this.requestJson<unknown>(
      "POST",
      `/v1/agents/${encodeURIComponent(id)}/runs`,
      {
        body: { prompt: { text } },
        ...(opts?.signal ? { signal: opts.signal } : {}),
      },
    );
    const root = asRecord(json);
    const run = asRecord(root?.run) ?? root;
    const runId = asString(run?.id);
    if (!runId) {
      throw new Error("Grok Build follow-up response missing runId");
    }
    this.activeAgentId = id;
    this.activeRunId = runId;
    return {
      agentId: asString(run?.agentId) ?? id,
      runId,
      status: asString(run?.status) ?? "CREATING",
    };
  }

  /**
   * Cancel the active run for an agent (`POST …/runs/{runId}/cancel`).
   * When `runId` is omitted, uses the tracked active run or the agent's
   * `latestRunId`.
   */
  async cancelAgent(
    agentId: string,
    opts?: { runId?: string; signal?: AbortSignal },
  ): Promise<{ agentId: string; runId: string }> {
    const id = agentId.trim();
    if (!id) throw new Error("Grok Build cancelAgent requires agentId");
    let runId = opts?.runId?.trim() || this.activeRunId;
    if (!runId) {
      const agent = await this.getAgent(id, opts);
      runId = agent.latestRunId;
    }
    if (!runId) {
      throw new Error("Grok Build cancelAgent could not resolve an active runId");
    }
    await this.requestJson<unknown>(
      "POST",
      `/v1/agents/${encodeURIComponent(id)}/runs/${encodeURIComponent(runId)}/cancel`,
      {
        ...(opts?.signal ? { signal: opts.signal } : {}),
      },
    );
    return { agentId: id, runId };
  }

  /** Alias for {@link cancelAgent}. */
  async stop(
    agentId: string,
    opts?: { runId?: string; signal?: AbortSignal },
  ): Promise<{ agentId: string; runId: string }> {
    return this.cancelAgent(agentId, opts);
  }

  async run(input: RuntimeRunInput): Promise<RuntimeRunResult> {
    const workspaceRoot = input.worktree?.cwd ?? input.cwd;
    const events: RuntimeStreamEvent[] = [];
    const emit = (event: RuntimeStreamEvent): void => {
      events.push(event);
      input.onEvent?.(event);
    };

    const probe = await this.probe();
    if (!probe.available) {
      const message =
        probe.detail ??
        "Grok Build Cloud Agents unavailable (GROK_BUILD_API_KEY / CURSOR_API_KEY missing)";
      const errorEvent: RuntimeStreamEvent = {
        type: "error",
        message: this.redact(message),
        fatal: true,
      };
      emit(errorEvent);
      return {
        ok: false,
        cancelled: false,
        timedOut: false,
        exitCode: null,
        events,
        errorMessage: errorEvent.message,
      };
    }

    const timeoutMs = input.timeoutMs ?? this.defaultTimeoutMs;
    const startedAt = Date.now();
    let cancelled = false;
    let timedOut = false;
    let agentId =
      resolvePersistedSessionId({
        workspaceRoot,
        adapter: GROK_BUILD_RUNTIME_ID,
        ...(input.sessionId !== undefined ? { sessionId: input.sessionId } : {}),
        persistSessions: this.persistSessions,
      }) ?? undefined;

    const onAbort = (): void => {
      cancelled = true;
    };
    input.signal?.addEventListener("abort", onAbort, { once: true });

    try {
      let runId: string | undefined;
      let launchStatus = "CREATING";
      let agentUrl: string | undefined;

      if (agentId) {
        emit({ type: "session_id", sessionId: agentId });
        const followToolId = `grok_followup_${Date.now()}`;
        emit({
          type: "tool_start",
          toolCallId: followToolId,
          name: "grok_build_followup",
          input: { agentId },
        });
        const follow = await this.sendFollowup(agentId, input.prompt, {
          ...(input.signal ? { signal: input.signal } : {}),
        });
        runId = follow.runId;
        launchStatus = follow.status;
        emit({
          type: "tool_end",
          toolCallId: followToolId,
          name: "grok_build_followup",
          output: `runId=${runId} status=${launchStatus}`,
        });
      } else {
        const repoUrl = this.repositoryUrl;
        const startingRef =
          input.worktree?.baseRef?.trim() ||
          input.worktree?.branch?.trim() ||
          this.baseRef;
        const launchToolId = `grok_launch_${Date.now()}`;
        emit({
          type: "tool_start",
          toolCallId: launchToolId,
          name: "grok_build_launch",
          input: {
            ...(repoUrl ? { repositoryUrl: repoUrl } : {}),
            ...(startingRef ? { baseRef: startingRef } : {}),
          },
        });
        const launched = await this.launchAgent({
          prompt: input.prompt,
          ...(repoUrl ? { repositoryUrl: repoUrl } : {}),
          ...(startingRef ? { baseRef: startingRef } : {}),
          ...(input.signal ? { signal: input.signal } : {}),
        });
        agentId = launched.agentId;
        runId = launched.runId;
        launchStatus = launched.status;
        agentUrl = launched.url;
        emit({ type: "session_id", sessionId: agentId });
        emit({
          type: "tool_end",
          toolCallId: launchToolId,
          name: "grok_build_launch",
          output: [
            `agentId=${agentId}`,
            `runId=${runId}`,
            `status=${launchStatus}`,
            agentUrl ? `url=${agentUrl}` : undefined,
          ]
            .filter(Boolean)
            .join(" "),
        });
        if (this.persistSessions) {
          upsertRuntimeSession(workspaceRoot, {
            adapter: GROK_BUILD_RUNTIME_ID,
            workspaceRoot,
            externalSessionId: agentId,
            lastRunAt: new Date().toISOString(),
            lastStatus: "running",
          });
        }
      }

      if (!agentId || !runId) {
        throw new Error("Grok Build run failed to obtain agentId/runId");
      }

      const terminal = await this.pollUntilTerminal({
        agentId,
        runId,
        timeoutMs,
        startedAt,
        emit,
        ...(input.signal ? { signal: input.signal } : {}),
      });
      cancelled = cancelled || terminal.cancelled;
      timedOut = terminal.timedOut;

      if (terminal.run?.result) {
        emit({
          type: "assistant_delta",
          text: terminal.run.result,
        });
        emit({
          type: "text_delta",
          text: terminal.run.result,
        });
      }
      if (terminal.run?.prUrl || terminal.run?.branch) {
        emit({
          type: "file_diff",
          path: terminal.run.prUrl ?? terminal.run.branch ?? "cloud-branch",
          kind: "update",
          ...(terminal.run.prUrl
            ? { diff: `prUrl: ${terminal.run.prUrl}` }
            : terminal.run.branch
              ? { diff: `branch: ${terminal.run.branch}` }
              : {}),
        });
        emit({
          type: "diff_preview",
          path: terminal.run.prUrl ?? terminal.run.branch ?? "cloud-branch",
          kind: "update",
          ...(terminal.run.prUrl
            ? { diff: `prUrl: ${terminal.run.prUrl}` }
            : {}),
        });
      }

      const usage: RuntimeUsage | undefined =
        terminal.run?.durationMs !== undefined
          ? { durationMs: terminal.run.durationMs }
          : undefined;
      if (usage) emit({ type: "usage", usage });

      const status = terminal.run?.status ?? "";
      const failed =
        status === "ERROR" ||
        status === "EXPIRED" ||
        (status === "CANCELLED" && !cancelled);
      if (failed) {
        emit({
          type: "error",
          message: this.redact(
            terminal.run?.result ||
              `Grok Build run ended with status ${status || "ERROR"}`,
          ),
          fatal: true,
        });
      } else if (timedOut) {
        emit({
          type: "error",
          message: `Grok Build Cloud Agent timed out after ${timeoutMs}ms`,
          fatal: true,
        });
      } else if (cancelled) {
        emit({
          type: "error",
          message: "Grok Build Cloud Agent was cancelled",
          fatal: true,
        });
      }

      ensureDoneEvent(events, emit, {
        exitCode: failed || timedOut || cancelled ? 1 : 0,
        ...(terminal.run?.result ? { resultText: terminal.run.result } : {}),
        sessionId: agentId,
        ...(usage ? { usage } : {}),
      });

      const result = buildRunResult({
        events,
        cancelled,
        timedOut,
        exitCode: failed || timedOut || cancelled ? 1 : 0,
        ...(terminal.run?.result
          ? { resultTextOverride: terminal.run.result }
          : {}),
      });
      persistCompletedSession({
        workspaceRoot,
        adapter: GROK_BUILD_RUNTIME_ID,
        sessionId: agentId,
        ok: result.ok,
        cancelled: result.cancelled,
        timedOut: result.timedOut,
        persistSessions: this.persistSessions,
      });
      return result;
    } catch (error) {
      if (isAbortError(error) || input.signal?.aborted) {
        cancelled = true;
        if (this.activeAgentId && this.activeRunId) {
          try {
            await this.cancelAgent(this.activeAgentId, {
              runId: this.activeRunId,
            });
          } catch {
            // Best-effort cancel — never leak secrets if cancel fails.
          }
        }
        emit({
          type: "error",
          message: "Grok Build Cloud Agent was cancelled",
          fatal: true,
        });
        ensureDoneEvent(events, emit, {
          exitCode: 1,
          ...(agentId ? { sessionId: agentId } : {}),
        });
        const result = buildRunResult({
          events,
          cancelled: true,
          timedOut: false,
          exitCode: 1,
        });
        if (agentId) {
          persistCompletedSession({
            workspaceRoot,
            adapter: GROK_BUILD_RUNTIME_ID,
            sessionId: agentId,
            ok: false,
            cancelled: true,
            timedOut: false,
            persistSessions: this.persistSessions,
          });
        }
        return result;
      }
      const message = this.safeErrorMessage(error);
      emit({ type: "error", message, fatal: true });
      ensureDoneEvent(events, emit, {
        exitCode: 1,
        ...(agentId ? { sessionId: agentId } : {}),
      });
      const result = buildRunResult({
        events,
        cancelled: false,
        timedOut: false,
        exitCode: 1,
        spawnError: message,
      });
      if (agentId) {
        persistCompletedSession({
          workspaceRoot,
          adapter: GROK_BUILD_RUNTIME_ID,
          sessionId: agentId,
          ok: false,
          cancelled: false,
          timedOut: false,
          persistSessions: this.persistSessions,
        });
      }
      return result;
    } finally {
      input.signal?.removeEventListener("abort", onAbort);
    }
  }

  async resumeSession(
    sessionId: string,
    followUpPrompt: string,
    input: Omit<RuntimeRunInput, "prompt" | "sessionId">,
  ): Promise<RuntimeRunResult> {
    const sid = sessionId.trim();
    if (!sid) {
      throw new Error("Grok Build resume requires a non-empty sessionId (agent id)");
    }
    return this.run({
      ...input,
      prompt: followUpPrompt,
      sessionId: sid,
    });
  }

  asCodingSession(): CodingRuntimeSession {
    return {
      engineId: GROK_BUILD_RUNTIME_ID,
      label: this.label,
      command: this.command,
      probe: () => this.probe(),
      run: (input: CodingRuntimeRunInput) =>
        this.run(toRuntimeRunInput(input)),
      resumeSession: (
        sessionId: string,
        followUpPrompt: string,
        input?: Omit<CodingRuntimeRunInput, "prompt" | "sessionId">,
      ) => {
        if (!input) {
          return Promise.reject(
            new Error("Grok Build resume requires worktree binding"),
          );
        }
        return this.resumeSession(
          sessionId,
          followUpPrompt,
          toRuntimeRunInput({ ...input, prompt: followUpPrompt }),
        );
      },
    };
  }

  private async pollUntilTerminal(input: {
    agentId: string;
    runId: string;
    timeoutMs: number;
    startedAt: number;
    signal?: AbortSignal;
    emit: (event: RuntimeStreamEvent) => void;
  }): Promise<{
    run?: GrokBuildRunSnapshot;
    cancelled: boolean;
    timedOut: boolean;
  }> {
    let lastStatus = "";
    let poll = 0;
    while (true) {
      if (input.signal?.aborted) {
        try {
          await this.cancelAgent(input.agentId, { runId: input.runId });
        } catch {
          // ignore
        }
        return { cancelled: true, timedOut: false };
      }
      if (Date.now() - input.startedAt >= input.timeoutMs) {
        try {
          await this.cancelAgent(input.agentId, { runId: input.runId });
        } catch {
          // ignore
        }
        return { cancelled: false, timedOut: true };
      }

      const run = await this.getRun(input.agentId, input.runId, {
        ...(input.signal ? { signal: input.signal } : {}),
      });
      if (run.status !== lastStatus) {
        lastStatus = run.status;
        poll += 1;
        input.emit({
          type: "tool_start",
          toolCallId: `grok_poll_${poll}`,
          name: "grok_build_poll",
          input: { status: run.status, runId: run.runId },
        });
        input.emit({
          type: "tool_end",
          toolCallId: `grok_poll_${poll}`,
          name: "grok_build_poll",
          output: run.status,
        });
        if (run.status === "RUNNING" || run.status === "CREATING") {
          input.emit({
            type: "assistant_delta",
            text: `Cloud agent ${run.status.toLowerCase()}…`,
          });
        }
      }
      if (TERMINAL_RUN_STATUSES.has(run.status)) {
        return {
          run,
          cancelled: run.status === "CANCELLED",
          timedOut: false,
        };
      }
      await this.sleepImpl(this.pollIntervalMs, input.signal);
    }
  }

  private async requestJson<T>(
    method: string,
    path: string,
    opts: {
      body?: unknown;
      signal?: AbortSignal;
      timeoutMs?: number;
    } = {},
  ): Promise<T> {
    if (!this.apiKey) {
      throw new Error(
        "GROK_BUILD_API_KEY (or CURSOR_API_KEY) is unset. Set it in the environment (or pass apiKey in config).",
      );
    }
    const url = `${this.baseUrl}${path.startsWith("/") ? path : `/${path}`}`;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.apiKey}`,
      Accept: "application/json",
    };
    if (opts.body !== undefined) {
      headers["Content-Type"] = "application/json";
    }

    const controller = new AbortController();
    const timeoutMs = opts.timeoutMs;
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (timeoutMs !== undefined && timeoutMs > 0) {
      timer = setTimeout(() => controller.abort(), timeoutMs);
    }
    const onExternalAbort = (): void => controller.abort();
    opts.signal?.addEventListener("abort", onExternalAbort, { once: true });

    try {
      const response = await this.fetchImpl(url, {
        method,
        headers,
        ...(opts.body !== undefined
          ? { body: JSON.stringify(opts.body) }
          : {}),
        signal: controller.signal,
      });
      const rawText = await response.text().catch(() => "");
      if (!response.ok) {
        const safeBody = this.redact(rawText).slice(0, 240);
        throw new Error(
          this.redact(
            `Grok Build API ${method} ${path} failed (HTTP ${response.status})${
              safeBody ? `: ${safeBody}` : ""
            }`,
          ),
        );
      }
      if (!rawText.trim()) return {} as T;
      try {
        return JSON.parse(rawText) as T;
      } catch {
        throw new Error(
          this.redact(
            `Grok Build API ${method} ${path} returned non-JSON response`,
          ),
        );
      }
    } catch (error) {
      if (isAbortError(error)) throw error;
      throw new Error(this.safeErrorMessage(error));
    } finally {
      if (timer) clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onExternalAbort);
    }
  }

  private redact(text: string): string {
    return redactGrokBuildSecrets(text, this.apiKey);
  }

  private safeErrorMessage(error: unknown): string {
    if (error instanceof Error) return this.redact(error.message);
    return this.redact(String(error));
  }
}

/** RuntimeAdapter-shaped facade for eval runner / registry registration. */
export function grokBuildAsLegacyRuntimeFacade(
  adapter: GrokBuildAdapter,
): RuntimeAdapter {
  return {
    id: GROK_BUILD_RUNTIME_ID as unknown as RuntimeAdapter["id"],
    label: adapter.label,
    command: adapter.command,
    buildArgv: (input) => adapter.buildArgv(input),
    probe: () => adapter.probe(),
    run: (input) => adapter.run(input),
    resumeSession: (sessionId, followUpPrompt, input) => {
      if (!input) {
        return Promise.reject(
          new Error("Grok Build resume requires RuntimeRunInput (cwd/worktree)"),
        );
      }
      return adapter.resumeSession(sessionId, followUpPrompt, input);
    },
  };
}
