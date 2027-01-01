/**
 * Lazy multi-language LSP pool (JSON-RPC 2.0 over stdio).
 *
 * Spawns language servers on demand with a strict max-concurrent cap, LRU idle
 * eviction, crash backoff, request timeouts, and SymbolGraph fallback when a
 * binary is missing. `disposeAll()` guarantees child-process teardown.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";

import {
  languageServerSpecsFromRegistry,
  lspLanguageForSupported,
} from "./language-registry.js";
import { SymbolGraph, languageForPath, normalizeRel } from "./symbol-graph.js";
import type {
  LspDiagnostic,
  LspLanguageId,
  LspLocation,
  LspPoolOptions,
  LspPoolStatus,
  LspQueryResult,
  LspServerSpec,
  LspServerStatus,
} from "./types.js";

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface ManagedServer {
  language: LspLanguageId;
  binary: string;
  child: ChildProcess | null;
  state: LspServerStatus["state"];
  lastUsedAt: number;
  requestCount: number;
  lastError?: string;
  nextId: number;
  pending: Map<number, PendingRequest>;
  buffer: Buffer;
  initializing: Promise<void> | null;
  crashCount: number;
  backoffUntil: number;
  /** True while we are intentionally stopping the process (not a crash). */
  intentionalStop: boolean;
}

const DEFAULT_IDLE_MS = 60_000;
const DEFAULT_REQUEST_MS = 8_000;
const DEFAULT_MAX_CONCURRENT = 2;
const DEFAULT_CRASH_BACKOFF_MS = 1_000;
const MAX_CRASH_BACKOFF_MS = 30_000;

/** Canonical language-server specs for warm-start / status reporting. */
export const LANGUAGE_SERVER_SPECS: readonly LspServerSpec[] =
  languageServerSpecsFromRegistry().map((spec) => {
    const entry: LspServerSpec = {
      language: spec.language,
      command: spec.command,
      args: spec.args,
    };
    if (spec.alternateCommands.length > 0) {
      entry.alternateCommands = spec.alternateCommands;
    }
    return entry;
  });

const LANGUAGE_BINARIES: Record<
  LspLanguageId,
  {
    command: string;
    args: string[];
    alternateCommands: readonly { command: string; args: string[] }[];
  }
> = Object.fromEntries(
  LANGUAGE_SERVER_SPECS.map((spec) => [
    spec.language,
    {
      command: spec.command,
      args: spec.args,
      alternateCommands: spec.alternateCommands ?? [],
    },
  ]),
) as Record<
  LspLanguageId,
  {
    command: string;
    args: string[];
    alternateCommands: readonly { command: string; args: string[] }[];
  }
>;

/** Ordered LSP language ids for status / warm-start. */
export const LSP_POOL_LANGUAGES: readonly LspLanguageId[] =
  LANGUAGE_SERVER_SPECS.map((spec) => spec.language);

export class LspPool {
  readonly workspaceRoot: string;
  private readonly graph: SymbolGraph;
  private readonly idleTimeoutMs: number;
  private readonly requestTimeoutMs: number;
  private readonly maxConcurrentServers: number;
  private readonly crashBackoffMs: number;
  private readonly spawnServer: NonNullable<LspPoolOptions["spawnServer"]>;
  private readonly resolveBinary: NonNullable<LspPoolOptions["resolveBinary"]>;
  private readonly servers = new Map<LspLanguageId, ManagedServer>();
  private reapTimer: ReturnType<typeof setInterval> | null = null;
  private disposed = false;
  /** Live child PIDs (or mock handles) for leak assertions. */
  private readonly liveChildren = new Set<ChildProcess>();

  constructor(options: LspPoolOptions) {
    this.workspaceRoot = resolve(options.workspaceRoot);
    this.graph =
      options.symbolGraph ?? new SymbolGraph({ root: this.workspaceRoot });
    this.idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_MS;
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_MS;
    this.maxConcurrentServers = Math.max(
      1,
      options.maxConcurrentServers ?? DEFAULT_MAX_CONCURRENT,
    );
    this.crashBackoffMs = Math.max(
      50,
      options.crashBackoffMs ?? DEFAULT_CRASH_BACKOFF_MS,
    );
    this.spawnServer =
      options.spawnServer ??
      ((language, command, args, cwd) => {
        try {
          return spawn(command, args, {
            cwd,
            stdio: ["pipe", "pipe", "pipe"],
            env: process.env,
          });
        } catch {
          void language;
          return null;
        }
      });
    this.resolveBinary =
      options.resolveBinary ??
      ((language) => {
        const spec = LANGUAGE_BINARIES[language];
        const primary = whichSync(spec.command);
        if (primary) return primary;
        for (const alt of spec.alternateCommands) {
          const found = whichSync(alt.command);
          if (found) return found;
        }
        return null;
      });

    this.reapTimer = setInterval(
      () => this.reapIdle(),
      Math.min(5_000, this.idleTimeoutMs),
    );
    // Allow process to exit naturally in tests/CI.
    if (typeof this.reapTimer.unref === "function") this.reapTimer.unref();
  }

  getPoolStatus(): LspPoolStatus {
    const languages: LspLanguageId[] = [...LSP_POOL_LANGUAGES];
    const servers: LspServerStatus[] = languages.map((language) => {
      const managed = this.servers.get(language);
      const binary =
        managed?.binary ??
        this.resolveBinary(language) ??
        LANGUAGE_BINARIES[language].command;
      if (!managed) {
        const missing = this.resolveBinary(language) === null;
        return {
          language,
          state: missing ? "missing" : "idle",
          requestCount: 0,
          binary,
        };
      }
      const status: LspServerStatus = {
        language,
        state: managed.state,
        requestCount: managed.requestCount,
        binary: managed.binary,
      };
      if (managed.child?.pid) status.pid = managed.child.pid;
      if (managed.lastUsedAt) status.lastUsedAt = managed.lastUsedAt;
      if (managed.lastError) status.lastError = managed.lastError;
      return status;
    });
    return {
      servers,
      idleTimeoutMs: this.idleTimeoutMs,
      requestTimeoutMs: this.requestTimeoutMs,
      maxConcurrentServers: this.maxConcurrentServers,
      activeCount: this.countActiveServers(),
    };
  }

  /** Number of child processes still tracked as live (tests / leak checks). */
  getLiveChildCount(): number {
    return this.liveChildren.size;
  }

  /**
   * Lazily warm-start language servers up to the concurrency cap.
   * Missing binaries are skipped without throwing.
   */
  async warmStart(languages?: readonly LspLanguageId[]): Promise<void> {
    if (this.disposed) return;
    const order = languages?.length
      ? [...languages]
      : LANGUAGE_SERVER_SPECS.map((spec) => spec.language);
    for (const language of order) {
      if (this.countActiveServers() >= this.maxConcurrentServers) break;
      await this.ensureServer(language);
    }
  }

  async getDefinition(
    file: string,
    line: number,
    col: number,
  ): Promise<LspQueryResult<LspLocation[]>> {
    return this.withLanguage(file, async (language, server) => {
      if (!server) {
        return {
          ok: true,
          language,
          fallbackUsed: true,
          result: this.fallbackDefinition(file, line, col),
        };
      }
      try {
        const uri = pathToUri(this.workspaceRoot, file);
        await this.ensureOpened(server, file);
        const raw = await this.request(server, "textDocument/definition", {
          textDocument: { uri },
          position: {
            line: Math.max(0, line - 1),
            character: Math.max(0, col - 1),
          },
        });
        return {
          ok: true,
          language,
          fallbackUsed: false,
          result: normalizeLocations(this.workspaceRoot, raw),
        };
      } catch (error) {
        return {
          ok: true,
          language,
          fallbackUsed: true,
          result: this.fallbackDefinition(file, line, col),
          error: error instanceof Error ? error.message : String(error),
        };
      }
    });
  }

  async getReferences(
    file: string,
    line: number,
    col: number,
  ): Promise<LspQueryResult<LspLocation[]>> {
    return this.withLanguage(file, async (language, server) => {
      if (!server) {
        return {
          ok: true,
          language,
          fallbackUsed: true,
          result: this.fallbackReferences(file, line, col),
        };
      }
      try {
        const uri = pathToUri(this.workspaceRoot, file);
        await this.ensureOpened(server, file);
        const raw = await this.request(server, "textDocument/references", {
          textDocument: { uri },
          position: {
            line: Math.max(0, line - 1),
            character: Math.max(0, col - 1),
          },
          context: { includeDeclaration: true },
        });
        return {
          ok: true,
          language,
          fallbackUsed: false,
          result: normalizeLocations(this.workspaceRoot, raw),
        };
      } catch (error) {
        return {
          ok: true,
          language,
          fallbackUsed: true,
          result: this.fallbackReferences(file, line, col),
          error: error instanceof Error ? error.message : String(error),
        };
      }
    });
  }

  async getDiagnostics(
    file: string,
  ): Promise<LspQueryResult<LspDiagnostic[]>> {
    return this.withLanguage(file, async (language, server) => {
      if (!server) {
        return {
          ok: true,
          language,
          fallbackUsed: true,
          result: [],
        };
      }
      try {
        await this.ensureOpened(server, file);
        // Prefer pull diagnostics when available; otherwise return empty (push model).
        const uri = pathToUri(this.workspaceRoot, file);
        const raw = await this.request(server, "textDocument/diagnostic", {
          textDocument: { uri },
        }).catch(() => null);
        return {
          ok: true,
          language,
          fallbackUsed: false,
          result: normalizeDiagnostics(this.workspaceRoot, file, raw),
        };
      } catch (error) {
        return {
          ok: true,
          language,
          fallbackUsed: true,
          result: [],
          error: error instanceof Error ? error.message : String(error),
        };
      }
    });
  }

  async disposeAll(): Promise<void> {
    this.disposed = true;
    if (this.reapTimer) {
      clearInterval(this.reapTimer);
      this.reapTimer = null;
    }
    const languages = [...this.servers.keys()];
    await Promise.all(languages.map((language) => this.stopServer(language)));
    this.servers.clear();
    // Hard guarantee: kill anything still tracked.
    for (const child of [...this.liveChildren]) {
      try {
        child.kill();
      } catch {
        // ignore
      }
      this.liveChildren.delete(child);
    }
  }

  /** Force idle reaping (tests). */
  reapIdleNow(): void {
    this.reapIdle();
  }

  /** Force LRU eviction down to maxConcurrentServers (tests). */
  enforceConcurrencyNow(): void {
    this.evictLruUntilUnderCap();
  }

  private countActiveServers(): number {
    let count = 0;
    for (const server of this.servers.values()) {
      if (server.state === "ready" || server.state === "starting") count += 1;
    }
    return count;
  }

  private async withLanguage<T>(
    file: string,
    fn: (
      language: LspLanguageId | "unknown",
      server: ManagedServer | null,
    ) => Promise<LspQueryResult<T>>,
  ): Promise<LspQueryResult<T>> {
    if (this.disposed) {
      return {
        ok: false,
        language: "unknown",
        fallbackUsed: true,
        result: [] as unknown as T,
        error: "pool disposed",
      };
    }
    const language = lspLanguageForPath(file);
    if (!language) {
      return {
        ok: true,
        language: "unknown",
        fallbackUsed: true,
        result: [] as unknown as T,
        error: "unsupported language",
      };
    }
    const server = await this.ensureServer(language);
    return fn(language, server);
  }

  private async ensureServer(
    language: LspLanguageId,
  ): Promise<ManagedServer | null> {
    const existing = this.servers.get(language);
    if (existing?.state === "ready" && existing.child) {
      existing.lastUsedAt = Date.now();
      return existing;
    }
    if (existing?.initializing) {
      await existing.initializing;
      return existing.state === "ready" ? existing : null;
    }

    const now = Date.now();
    if (existing && existing.backoffUntil > now) {
      existing.lastError = `crash backoff until ${new Date(existing.backoffUntil).toISOString()}`;
      return null;
    }

    const binary = this.resolveBinary(language);
    const managed: ManagedServer = existing ?? {
      language,
      binary: binary ?? LANGUAGE_BINARIES[language].command,
      child: null,
      state: "idle",
      lastUsedAt: Date.now(),
      requestCount: 0,
      nextId: 1,
      pending: new Map(),
      buffer: Buffer.alloc(0),
      initializing: null,
      crashCount: 0,
      backoffUntil: 0,
      intentionalStop: false,
    };
    if (!binary) {
      managed.state = "missing";
      managed.lastError = `binary not found for ${language}`;
      this.servers.set(language, managed);
      return null;
    }

    // Cap concurrent ready/starting servers via LRU eviction before we become
    // an active starter ourselves.
    if (this.countActiveServers() >= this.maxConcurrentServers) {
      this.evictLruUntilUnderCap(language);
    }

    managed.binary = binary;
    managed.state = "starting";
    managed.intentionalStop = false;
    this.servers.set(language, managed);

    managed.initializing = (async () => {
      const spec = LANGUAGE_BINARIES[language];
      const argsForBinary = (() => {
        if (basenameCommand(binary) === spec.command) return spec.args;
        for (const alt of spec.alternateCommands) {
          if (basenameCommand(binary) === alt.command) return alt.args;
        }
        return spec.args;
      })();
      const child = this.spawnServer(
        language,
        binary,
        [...argsForBinary],
        this.workspaceRoot,
      );
      if (!child || !child.stdin || !child.stdout) {
        managed.state = "missing";
        managed.lastError = `failed to spawn ${binary}`;
        managed.child = null;
        return;
      }
      managed.child = child;
      this.liveChildren.add(child);
      child.stdout.on("data", (chunk: Buffer) => this.onStdout(managed, chunk));
      child.on("exit", () => {
        this.liveChildren.delete(child);
        managed.child = null;
        for (const [, pending] of managed.pending) {
          clearTimeout(pending.timer);
          pending.reject(new Error("LSP server exited"));
        }
        managed.pending.clear();
        if (managed.intentionalStop || this.disposed) {
          managed.state = "idle";
          return;
        }
        // Unexpected crash → exponential backoff.
        managed.crashCount += 1;
        const delay = Math.min(
          MAX_CRASH_BACKOFF_MS,
          this.crashBackoffMs * 2 ** Math.max(0, managed.crashCount - 1),
        );
        managed.backoffUntil = Date.now() + delay;
        managed.state = "error";
        managed.lastError = `crashed; backing off ${delay}ms`;
      });
      child.on("error", (error) => {
        managed.state = "error";
        managed.lastError = error.message;
      });

      try {
        await this.request(managed, "initialize", {
          processId: process.pid,
          rootUri: pathToUri(this.workspaceRoot, ""),
          rootPath: this.workspaceRoot,
          capabilities: {
            textDocument: {
              definition: { linkSupport: true },
              references: {},
              diagnostic: {},
            },
          },
          workspaceFolders: [
            {
              uri: pathToUri(this.workspaceRoot, ""),
              name: "workspace",
            },
          ],
        });
        await this.notify(managed, "initialized", {});
        managed.state = "ready";
        managed.lastUsedAt = Date.now();
        managed.crashCount = 0;
        managed.backoffUntil = 0;
      } catch (error) {
        managed.state = "error";
        managed.lastError =
          error instanceof Error ? error.message : String(error);
        await this.stopServer(language);
      }
    })();

    await managed.initializing;
    managed.initializing = null;
    // State is mutated inside the initialize closure; read via unknown to avoid
    // control-flow narrowing stuck on the pre-await "starting" assignment.
    const state = managed.state as ManagedServer["state"];
    return state === "ready" ? managed : null;
  }

  private evictLruUntilUnderCap(reserveLanguage?: LspLanguageId): void {
    while (this.countActiveServers() >= this.maxConcurrentServers) {
      let victim: ManagedServer | null = null;
      for (const server of this.servers.values()) {
        if (server.language === reserveLanguage) continue;
        if (server.state !== "ready" && server.state !== "starting") continue;
        if (server.pending.size > 0) continue;
        if (!victim || server.lastUsedAt < victim.lastUsedAt) victim = server;
      }
      if (!victim) break;
      void this.stopServer(victim.language);
      // stopServer is async but mutates state synchronously enough for counting.
      victim.state = "idle";
    }
  }

  private async ensureOpened(
    server: ManagedServer,
    file: string,
  ): Promise<void> {
    const abs = resolve(this.workspaceRoot, file);
    const uri = pathToUri(this.workspaceRoot, file);
    let text = "";
    try {
      text = readFileSync(abs, "utf8");
    } catch {
      text = "";
    }
    await this.notify(server, "textDocument/didOpen", {
      textDocument: {
        uri,
        languageId: lspLanguageIdToTextDocument(server.language),
        version: 1,
        text,
      },
    });
  }

  private request(
    server: ManagedServer,
    method: string,
    params: unknown,
  ): Promise<unknown> {
    if (!server.child?.stdin) {
      return Promise.reject(new Error("LSP stdin unavailable"));
    }
    const id = server.nextId;
    server.nextId += 1;
    server.requestCount += 1;
    server.lastUsedAt = Date.now();
    const payload = JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      params,
    });
    const message = `Content-Length: ${Buffer.byteLength(payload, "utf8")}\r\n\r\n${payload}`;
    return new Promise((resolvePromise, reject) => {
      const timer = setTimeout(() => {
        server.pending.delete(id);
        reject(new Error(`LSP request timeout: ${method}`));
      }, this.requestTimeoutMs);
      server.pending.set(id, { resolve: resolvePromise, reject, timer });
      server.child!.stdin!.write(message, (error) => {
        if (error) {
          clearTimeout(timer);
          server.pending.delete(id);
          reject(error);
        }
      });
    });
  }

  private notify(
    server: ManagedServer,
    method: string,
    params: unknown,
  ): Promise<void> {
    if (!server.child?.stdin) return Promise.resolve();
    const payload = JSON.stringify({ jsonrpc: "2.0", method, params });
    const message = `Content-Length: ${Buffer.byteLength(payload, "utf8")}\r\n\r\n${payload}`;
    return new Promise((resolvePromise, reject) => {
      server.child!.stdin!.write(message, (error) => {
        if (error) reject(error);
        else resolvePromise();
      });
    });
  }

  private onStdout(server: ManagedServer, chunk: Buffer): void {
    server.buffer = Buffer.concat([server.buffer, chunk]);
    while (true) {
      const headerEnd = server.buffer.indexOf("\r\n\r\n");
      if (headerEnd < 0) return;
      const header = server.buffer.slice(0, headerEnd).toString("utf8");
      const match = /Content-Length:\s*(\d+)/iu.exec(header);
      if (!match || !match[1]) {
        server.buffer = server.buffer.slice(headerEnd + 4);
        continue;
      }
      const length = Number(match[1]);
      const bodyStart = headerEnd + 4;
      if (server.buffer.length < bodyStart + length) return;
      const body = server.buffer
        .slice(bodyStart, bodyStart + length)
        .toString("utf8");
      server.buffer = server.buffer.slice(bodyStart + length);
      try {
        const message = JSON.parse(body) as {
          id?: number;
          result?: unknown;
          error?: { message?: string };
          method?: string;
        };
        if (typeof message.id === "number") {
          const pending = server.pending.get(message.id);
          if (!pending) continue;
          clearTimeout(pending.timer);
          server.pending.delete(message.id);
          if (message.error) {
            pending.reject(new Error(message.error.message ?? "LSP error"));
          } else {
            pending.resolve(message.result);
          }
        }
      } catch {
        // ignore malformed frames
      }
    }
  }

  private reapIdle(): void {
    const now = Date.now();
    for (const [language, server] of this.servers) {
      if (server.state !== "ready") continue;
      if (server.pending.size > 0) continue;
      if (now - server.lastUsedAt < this.idleTimeoutMs) continue;
      void this.stopServer(language);
    }
  }

  private async stopServer(language: LspLanguageId): Promise<void> {
    const server = this.servers.get(language);
    if (!server) return;
    server.intentionalStop = true;
    server.state = "stopping";
    for (const [, pending] of server.pending) {
      clearTimeout(pending.timer);
      pending.reject(new Error("LSP server stopping"));
    }
    server.pending.clear();
    const child = server.child;
    server.child = null;
    if (child?.stdin) {
      try {
        const payload = JSON.stringify({
          jsonrpc: "2.0",
          id: server.nextId++,
          method: "shutdown",
          params: null,
        });
        child.stdin.write(
          `Content-Length: ${Buffer.byteLength(payload, "utf8")}\r\n\r\n${payload}`,
        );
        const exitPayload = JSON.stringify({
          jsonrpc: "2.0",
          method: "exit",
        });
        child.stdin.write(
          `Content-Length: ${Buffer.byteLength(exitPayload, "utf8")}\r\n\r\n${exitPayload}`,
        );
      } catch {
        // ignore
      }
    }
    try {
      child?.kill();
    } catch {
      // ignore
    }
    if (child) this.liveChildren.delete(child);
    server.state = "idle";
  }

  private fallbackDefinition(
    file: string,
    line: number,
    _col: number,
  ): LspLocation[] {
    this.graph.index([normalizeRel(file)]);
    const record = this.graph.getFile(file);
    if (!record) return [];
    const atLine = record.symbols.filter(
      (symbol) => symbol.startLine <= line && symbol.endLine >= line,
    );
    const focus = atLine[0] ?? record.symbols.find((s) => s.startLine === line);
    if (!focus) return [];
    const defs = this.graph.findSymbolDefinitions(focus.name);
    return defs.map((symbol) => ({
      path: symbol.path,
      name: symbol.name,
      range: {
        start: { line: symbol.startLine - 1, character: 0 },
        end: { line: symbol.endLine - 1, character: 0 },
      },
    }));
  }

  private fallbackReferences(
    file: string,
    line: number,
    _col: number,
  ): LspLocation[] {
    this.graph.index([normalizeRel(file)]);
    const record = this.graph.getFile(file);
    if (!record) return [];
    const focus =
      record.symbols.find(
        (symbol) => symbol.startLine <= line && symbol.endLine >= line,
      ) ?? record.symbols.find((symbol) => symbol.startLine === line);
    if (!focus) return [];
    return this.graph.findSymbolReferences(focus.name).map((ref) => ({
      path: ref.path,
      name: ref.name,
      range: {
        start: { line: ref.line - 1, character: 0 },
        end: { line: ref.line - 1, character: Math.max(1, ref.name.length) },
      },
    }));
  }
}

export function lspLanguageForPath(path: string): LspLanguageId | null {
  const language = languageForPath(path);
  return lspLanguageForSupported(language);
}

function lspLanguageIdToTextDocument(language: LspLanguageId): string {
  switch (language) {
    case "typescript":
      return "typescript";
    case "python":
      return "python";
    case "go":
      return "go";
    case "rust":
      return "rust";
    case "java":
      return "java";
    case "cpp":
      return "cpp";
    case "csharp":
      return "csharp";
    case "php":
      return "php";
    case "swift":
      return "swift";
    default: {
      const _exhaustive: never = language;
      return _exhaustive;
    }
  }
}

function basenameCommand(command: string): string {
  const normalized = command.replace(/\\/g, "/");
  const parts = normalized.split("/");
  return parts[parts.length - 1] ?? command;
}

function pathToUri(root: string, relOrAbs: string): string {
  const abs = relOrAbs
    ? isAbsolute(relOrAbs)
      ? relOrAbs
      : resolve(root, relOrAbs)
    : root;
  const normalized = abs.replace(/\\/g, "/");
  if (/^[A-Za-z]:/u.test(normalized)) {
    return `file:///${normalized}`;
  }
  return `file://${normalized.startsWith("/") ? normalized : `/${normalized}`}`;
}

function uriToPath(root: string, uri: string): string {
  let path = uri;
  if (path.startsWith("file://")) {
    path = path.slice("file://".length);
    if (/^\/[A-Za-z]:/u.test(path)) path = path.slice(1);
  }
  path = decodeURIComponent(path);
  const abs = resolve(path);
  const rel = normalizeRel(relative(root, abs));
  return rel.startsWith("..") ? abs : rel;
}

function normalizeLocations(root: string, raw: unknown): LspLocation[] {
  if (!raw) return [];
  const items = Array.isArray(raw) ? raw : [raw];
  const out: LspLocation[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const obj = item as {
      uri?: string;
      targetUri?: string;
      range?: {
        start?: { line?: number; character?: number };
        end?: { line?: number; character?: number };
      };
      targetRange?: {
        start?: { line?: number; character?: number };
        end?: { line?: number; character?: number };
      };
      targetSelectionRange?: {
        start?: { line?: number; character?: number };
        end?: { line?: number; character?: number };
      };
    };
    const uri = obj.uri ?? obj.targetUri;
    if (!uri) continue;
    const range =
      obj.range ??
      obj.targetSelectionRange ??
      obj.targetRange ?? {
        start: { line: 0, character: 0 },
        end: { line: 0, character: 0 },
      };
    out.push({
      path: uriToPath(root, uri),
      range: {
        start: {
          line: range.start?.line ?? 0,
          character: range.start?.character ?? 0,
        },
        end: {
          line: range.end?.line ?? 0,
          character: range.end?.character ?? 0,
        },
      },
    });
  }
  return out;
}

function normalizeDiagnostics(
  root: string,
  file: string,
  raw: unknown,
): LspDiagnostic[] {
  if (!raw) return [];
  const items =
    typeof raw === "object" &&
    raw !== null &&
    Array.isArray((raw as { items?: unknown }).items)
      ? (raw as { items: unknown[] }).items
      : Array.isArray(raw)
        ? raw
        : [];
  const out: LspDiagnostic[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const d = item as {
      message?: string;
      severity?: number;
      source?: string;
      code?: string | number;
      range?: {
        start?: { line?: number; character?: number };
        end?: { line?: number; character?: number };
      };
    };
    const severityMap = {
      1: "error",
      2: "warning",
      3: "information",
      4: "hint",
    } as const;
    const severity =
      severityMap[(d.severity ?? 1) as 1 | 2 | 3 | 4] ?? "information";
    const diagnostic: LspDiagnostic = {
      path: normalizeRel(file),
      range: {
        start: {
          line: d.range?.start?.line ?? 0,
          character: d.range?.start?.character ?? 0,
        },
        end: {
          line: d.range?.end?.line ?? 0,
          character: d.range?.end?.character ?? 0,
        },
      },
      severity,
      message: d.message ?? "",
    };
    if (d.source) diagnostic.source = d.source;
    if (d.code !== undefined) diagnostic.code = d.code;
    out.push(diagnostic);
  }
  void root;
  return out;
}

function whichSync(command: string): string | null {
  if (command.includes("/") || command.includes("\\")) {
    return existsSync(command) ? command : null;
  }
  const pathEnv = process.env.PATH ?? "";
  const parts = pathEnv.split(process.platform === "win32" ? ";" : ":");
  for (const part of parts) {
    if (!part) continue;
    const candidate = join(part, command);
    if (existsSync(candidate)) return candidate;
    if (process.platform === "win32" && existsSync(`${candidate}.cmd`)) {
      return `${candidate}.cmd`;
    }
  }
  return null;
}
