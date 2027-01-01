/**
 * Process bootstrap — best-effort wiring of DiskQuotaGc, LocalStoreMigrator,
 * and GracefulShutdown for the backend LocalApi / CLI process.
 *
 * Defaults are conservative: disk GC is dry-run unless explicitly opted into
 * wet mode, startup work is deferred (non-blocking), and signal install is
 * skipped under Vitest.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  runDiskQuotaGc,
  type DiskQuotaGcReport,
} from "./disk-quota-gc.js";
import {
  GracefulShutdown,
  installGracefulShutdown,
  type ShutdownHook,
} from "./graceful-shutdown.js";
import {
  migrateJsonStore,
  type JsonStoreDocument,
  type MigrationResult,
} from "./local-store-migrator.js";
import { ensureCorpProxyProcessEnv } from "./provider-proxy-dispatch.js";

export type RuntimeHygieneBootstrapOptions = {
  /**
   * Absolute path used for hygiene state + optional GC (userData or a
   * `.projectos` root). When omitted, GC/migration are no-ops.
   */
  rootDir?: string;
  /** Active run IDs — never deleted by GC. */
  activeRunIds?: readonly string[];
  /**
   * When true, GC deletes. Default false (dry-run). Override with
   * PROJECTOS_DISK_GC_WET=1 for wet mode.
   */
  wetGc?: boolean;
  /** Install SIGINT/SIGTERM listeners. Default: false under Vitest. */
  installSignals?: boolean;
  /** Extra shutdown hooks (reverse order on shutdown). */
  shutdownHooks?: readonly ShutdownHook[];
  /** Injected scheduler (tests). */
  defer?: (fn: () => void) => void;
  /** Optional logger (never throws). */
  onEvent?: (event: RuntimeHygieneEvent) => void;
};

export type RuntimeHygieneEvent =
  | { type: "proxy_env"; keys: string[] }
  | { type: "gc"; report: DiskQuotaGcReport }
  | { type: "migrate"; result: MigrationResult }
  | { type: "migrate_skipped"; reason: string }
  | { type: "gc_skipped"; reason: string }
  | { type: "error"; phase: string; message: string };

export type RuntimeHygieneStartupReport = {
  proxyKeys: string[];
  gc: DiskQuotaGcReport | null;
  migration: MigrationResult | null;
};

export type RuntimeHygieneHandle = {
  shutdown: GracefulShutdown;
  /** Schedule deferred, non-blocking startup hygiene. Idempotent. */
  scheduleStartupHygiene: () => void;
  /** Run startup hygiene immediately (tests). */
  runStartupHygieneNow: () => Promise<RuntimeHygieneStartupReport>;
  /** Schedule a dry-run-safe GC for an additional `.projectos` root. */
  scheduleProjectGc: (
    projectOsRoot: string,
    activeRunIds?: readonly string[],
  ) => void;
};

const HYGIENE_STATE_DIR = "runtime-hygiene";
const HYGIENE_STATE_FILE = "state.json";
const HYGIENE_SCHEMA_VERSION = 1;

type HygieneStateDoc = JsonStoreDocument & {
  schemaVersion: number;
  createdAt?: string;
  updatedAt?: string;
};

let singleton: RuntimeHygieneHandle | null = null;

function defaultDefer(fn: () => void): void {
  if (typeof setImmediate === "function") {
    setImmediate(fn);
    return;
  }
  setTimeout(fn, 0);
}

function shouldInstallSignals(options: RuntimeHygieneBootstrapOptions): boolean {
  if (typeof options.installSignals === "boolean") return options.installSignals;
  return !process.env.VITEST;
}

function wetGcEnabled(options: RuntimeHygieneBootstrapOptions): boolean {
  if (typeof options.wetGc === "boolean") return options.wetGc;
  return process.env.PROJECTOS_DISK_GC_WET === "1";
}

function hygieneStatePath(rootDir: string): string {
  return join(rootDir, HYGIENE_STATE_DIR, HYGIENE_STATE_FILE);
}

async function runJsonHygieneMigration(rootDir: string): Promise<MigrationResult> {
  const path = hygieneStatePath(rootDir);
  const dir = join(rootDir, HYGIENE_STATE_DIR);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });

  const adapter = {
    path,
    read: (): HygieneStateDoc => {
      if (!existsSync(path)) {
        return { schemaVersion: 0 };
      }
      const raw = JSON.parse(readFileSync(path, "utf8")) as HygieneStateDoc;
      return {
        ...raw,
        schemaVersion:
          typeof raw.schemaVersion === "number" ? raw.schemaVersion : 0,
      };
    },
    write: (doc: JsonStoreDocument) => {
      const updatedAt = new Date().toISOString();
      const createdAt =
        typeof doc.createdAt === "string" && doc.createdAt.length > 0
          ? doc.createdAt
          : updatedAt;
      const next: HygieneStateDoc = {
        ...doc,
        schemaVersion:
          typeof doc.schemaVersion === "number"
            ? doc.schemaVersion
            : HYGIENE_SCHEMA_VERSION,
        createdAt,
        updatedAt,
      };
      writeFileSync(path, `${JSON.stringify(next, null, 2)}\n`, "utf8");
    },
  };

  return migrateJsonStore(
    adapter,
    [
      {
        version: 1,
        name: "init-runtime-hygiene-state",
        up: (doc) => {
          doc.createdAt = doc.createdAt ?? new Date().toISOString();
        },
      },
    ],
  );
}

function runGcForRoot(
  rootDir: string,
  options: RuntimeHygieneBootstrapOptions,
  activeRunIds?: readonly string[],
): DiskQuotaGcReport {
  return runDiskQuotaGc({
    rootDir,
    dryRun: !wetGcEnabled(options),
    activeRunIds: activeRunIds ?? options.activeRunIds ?? [],
  });
}

/**
 * Install process-wide runtime hygiene once. Subsequent calls return the same
 * handle (hooks from later calls are still registered).
 */
export function bootstrapRuntimeHygiene(
  options: RuntimeHygieneBootstrapOptions = {},
): RuntimeHygieneHandle {
  if (singleton) {
    for (const hook of options.shutdownHooks ?? []) {
      singleton.shutdown.register(hook);
    }
    return singleton;
  }

  const emit = (event: RuntimeHygieneEvent) => {
    try {
      options.onEvent?.(event);
    } catch {
      /* never break callers */
    }
  };

  const shutdown = shouldInstallSignals(options)
    ? installGracefulShutdown({ timeoutMs: 5_000 })
    : new GracefulShutdown({ timeoutMs: 5_000 });

  for (const hook of options.shutdownHooks ?? []) {
    shutdown.register(hook);
  }

  let startupScheduled = false;
  const defer = options.defer ?? defaultDefer;

  const runStartupHygieneNow = async (): Promise<RuntimeHygieneStartupReport> => {
    const proxy = ensureCorpProxyProcessEnv();
    const proxyKeys = Object.keys(proxy);
    emit({ type: "proxy_env", keys: proxyKeys });

    let migration: MigrationResult | null = null;
    let gc: DiskQuotaGcReport | null = null;

    if (!options.rootDir) {
      emit({ type: "migrate_skipped", reason: "no_root_dir" });
      emit({ type: "gc_skipped", reason: "no_root_dir" });
      return { proxyKeys, gc, migration };
    }

    try {
      migration = await runJsonHygieneMigration(options.rootDir);
      emit({ type: "migrate", result: migration });
    } catch (error) {
      emit({
        type: "error",
        phase: "migrate",
        message: error instanceof Error ? error.message : String(error),
      });
    }

    try {
      gc = runGcForRoot(options.rootDir, options);
      emit({ type: "gc", report: gc });
    } catch (error) {
      emit({
        type: "error",
        phase: "gc",
        message: error instanceof Error ? error.message : String(error),
      });
    }

    return { proxyKeys, gc, migration };
  };

  const scheduleStartupHygiene = () => {
    if (startupScheduled) return;
    startupScheduled = true;
    defer(() => {
      void runStartupHygieneNow().catch((error: unknown) => {
        emit({
          type: "error",
          phase: "startup",
          message: error instanceof Error ? error.message : String(error),
        });
      });
    });
  };

  const scheduleProjectGc = (
    projectOsRoot: string,
    activeRunIds?: readonly string[],
  ) => {
    defer(() => {
      try {
        const report = runGcForRoot(projectOsRoot, options, activeRunIds);
        emit({ type: "gc", report });
      } catch (error) {
        emit({
          type: "error",
          phase: "project_gc",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    });
  };

  singleton = {
    shutdown,
    scheduleStartupHygiene,
    runStartupHygieneNow,
    scheduleProjectGc,
  };
  return singleton;
}

/** Test helper — drop the process singleton between cases. */
export function resetRuntimeHygieneBootstrapForTests(): void {
  if (singleton) {
    singleton.shutdown.uninstall();
  }
  singleton = null;
}
