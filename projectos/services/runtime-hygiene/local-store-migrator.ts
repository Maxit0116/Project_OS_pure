/**
 * LocalStoreMigrator — versioned schema migrator for SQLite and JSON stores.
 *
 * Creates a timestamped `.bak` backup before applying migrations and restores
 * that backup automatically if a migration fails.
 */

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";

export type MigrationDirection = "up";

export type StoreMigration<TContext> = {
  /** Target schema version after this migration succeeds (1-indexed, monotonic). */
  version: number;
  name?: string;
  up: (ctx: TContext) => void | Promise<void>;
};

export type SqliteMigratorAdapter = {
  /** Absolute path of the DB file (used for .bak). */
  path: string;
  getUserVersion: () => number | Promise<number>;
  setUserVersion: (version: number) => void | Promise<void>;
  /** Optional raw exec for PRAGMA helpers in adapters. */
  exec?: (sql: string) => void | Promise<void>;
};

export type JsonStoreDocument = {
  schemaVersion: number;
  [key: string]: unknown;
};

export type JsonMigratorAdapter = {
  path: string;
  read: () => JsonStoreDocument | Promise<JsonStoreDocument>;
  write: (doc: JsonStoreDocument) => void | Promise<void>;
};

export type LocalStoreMigratorOptions = {
  /** Injected clock for backup filenames (ms). */
  now?: () => number;
  /** When false, skip creating a backup (tests only). Default true. */
  createBackup?: boolean;
};

export type MigrationResult = {
  fromVersion: number;
  toVersion: number;
  applied: string[];
  backupPath: string | null;
  restoredFromBackup: boolean;
};

export class LocalStoreMigrationError extends Error {
  readonly backupPath: string | null;
  readonly restoredFromBackup: boolean;

  constructor(
    message: string,
    options: { backupPath?: string | null; restoredFromBackup?: boolean; cause?: unknown } = {},
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "LocalStoreMigrationError";
    this.backupPath = options.backupPath ?? null;
    this.restoredFromBackup = options.restoredFromBackup === true;
  }
}

function ensureParentDir(filePath: string): void {
  const dir = dirname(filePath);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
}

function formatBackupStamp(nowMs: number): string {
  const d = new Date(nowMs);
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return (
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`
    + `T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`
    + `.${pad(d.getUTCMilliseconds(), 3)}Z`
  );
}

export function backupPathFor(storePath: string, nowMs: number): string {
  return `${storePath}.${formatBackupStamp(nowMs)}.bak`;
}

function createFileBackup(storePath: string, backupPath: string): string | null {
  if (!existsSync(storePath)) return null;
  ensureParentDir(backupPath);
  copyFileSync(storePath, backupPath);
  return backupPath;
}

function restoreFileBackup(storePath: string, backupPath: string): void {
  if (!existsSync(backupPath)) {
    throw new LocalStoreMigrationError(
      `Backup missing; cannot restore ${storePath}`,
      { backupPath, restoredFromBackup: false },
    );
  }
  ensureParentDir(storePath);
  // Atomic-ish replace: write via temp rename when possible.
  const tmp = `${storePath}.restore-tmp`;
  copyFileSync(backupPath, tmp);
  try {
    renameSync(tmp, storePath);
  } catch {
    writeFileSync(storePath, readFileSync(tmp));
    rmSync(tmp, { force: true });
  }
}

function assertMigrationsContiguous<T>(
  migrations: readonly StoreMigration<T>[],
): StoreMigration<T>[] {
  const sorted = migrations.slice().sort((a, b) => a.version - b.version);
  for (let i = 0; i < sorted.length; i += 1) {
    const current = sorted[i];
    if (!current) continue;
    if (current.version !== i + 1 && i > 0) {
      const prev = sorted[i - 1];
      if (prev && current.version !== prev.version + 1) {
        throw new LocalStoreMigrationError(
          `Migrations must be contiguous; gap between v${prev.version} and v${current.version}`,
        );
      }
    }
    if (i > 0) {
      const prev = sorted[i - 1]!;
      if (current.version <= prev.version) {
        throw new LocalStoreMigrationError(
          `Duplicate or unsorted migration version ${current.version}`,
        );
      }
    }
  }
  return sorted;
}

/**
 * Apply pending SQLite migrations using PRAGMA user_version semantics.
 */
export async function migrateSqliteStore(
  adapter: SqliteMigratorAdapter,
  migrations: readonly StoreMigration<SqliteMigratorAdapter>[],
  options: LocalStoreMigratorOptions = {},
): Promise<MigrationResult> {
  const sorted = assertMigrationsContiguous(migrations);
  const fromVersion = await adapter.getUserVersion();
  const pending = sorted.filter((m) => m.version > fromVersion);
  if (pending.length === 0) {
    return {
      fromVersion,
      toVersion: fromVersion,
      applied: [],
      backupPath: null,
      restoredFromBackup: false,
    };
  }

  const now = options.now ?? Date.now;
  const createBackup = options.createBackup !== false;
  let backupPath: string | null = null;
  if (createBackup) {
    backupPath = createFileBackup(
      adapter.path,
      backupPathFor(adapter.path, now()),
    );
  }

  const applied: string[] = [];
  try {
    for (const migration of pending) {
      await migration.up(adapter);
      await adapter.setUserVersion(migration.version);
      applied.push(migration.name ?? `v${migration.version}`);
    }
    return {
      fromVersion,
      toVersion: pending[pending.length - 1]!.version,
      applied,
      backupPath,
      restoredFromBackup: false,
    };
  } catch (error) {
    let restored = false;
    if (backupPath) {
      try {
        restoreFileBackup(adapter.path, backupPath);
        restored = true;
      } catch (restoreError) {
        throw new LocalStoreMigrationError(
          `Migration failed and backup restore also failed: ${
            error instanceof Error ? error.message : String(error)
          }`,
          { backupPath, restoredFromBackup: false, cause: restoreError },
        );
      }
    }
    throw new LocalStoreMigrationError(
      `SQLite migration failed at after [${applied.join(", ") || "none"}]: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { backupPath, restoredFromBackup: restored, cause: error },
    );
  }
}

/**
 * Apply pending JSON-store migrations using a top-level `schemaVersion` field.
 */
export async function migrateJsonStore(
  adapter: JsonMigratorAdapter,
  migrations: readonly StoreMigration<JsonStoreDocument>[],
  options: LocalStoreMigratorOptions = {},
): Promise<MigrationResult> {
  const sorted = assertMigrationsContiguous(migrations);
  const existing = existsSync(adapter.path)
    ? await adapter.read()
    : { schemaVersion: 0 };
  const fromVersion =
    typeof existing.schemaVersion === "number" && Number.isFinite(existing.schemaVersion)
      ? existing.schemaVersion
      : 0;
  const pending = sorted.filter((m) => m.version > fromVersion);
  if (pending.length === 0) {
    return {
      fromVersion,
      toVersion: fromVersion,
      applied: [],
      backupPath: null,
      restoredFromBackup: false,
    };
  }

  const now = options.now ?? Date.now;
  const createBackup = options.createBackup !== false;
  let backupPath: string | null = null;
  if (createBackup && existsSync(adapter.path)) {
    backupPath = createFileBackup(
      adapter.path,
      backupPathFor(adapter.path, now()),
    );
  }

  let doc: JsonStoreDocument = { ...existing, schemaVersion: fromVersion };
  const applied: string[] = [];
  try {
    for (const migration of pending) {
      await migration.up(doc);
      doc = { ...doc, schemaVersion: migration.version };
      await adapter.write(doc);
      applied.push(migration.name ?? `v${migration.version}`);
    }
    return {
      fromVersion,
      toVersion: pending[pending.length - 1]!.version,
      applied,
      backupPath,
      restoredFromBackup: false,
    };
  } catch (error) {
    let restored = false;
    if (backupPath) {
      try {
        restoreFileBackup(adapter.path, backupPath);
        restored = true;
      } catch (restoreError) {
        throw new LocalStoreMigrationError(
          `JSON migration failed and backup restore also failed: ${
            error instanceof Error ? error.message : String(error)
          }`,
          { backupPath, restoredFromBackup: false, cause: restoreError },
        );
      }
    } else if (existsSync(adapter.path) && fromVersion === 0 && applied.length === 0) {
      // No prior file / backup — remove a partial first write if present.
      try {
        rmSync(adapter.path, { force: true });
      } catch {
        // ignore
      }
    }
    throw new LocalStoreMigrationError(
      `JSON migration failed after [${applied.join(", ") || "none"}]: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { backupPath, restoredFromBackup: restored, cause: error },
    );
  }
}

/**
 * Convenience helpers for adapters that speak raw SQL PRAGMA user_version.
 */
export async function readSqliteUserVersion(
  execQuery: (sql: string) => number | Promise<number>,
): Promise<number> {
  return execQuery("PRAGMA user_version");
}

export async function writeSqliteUserVersion(
  exec: (sql: string) => void | Promise<void>,
  version: number,
): Promise<void> {
  if (!Number.isInteger(version) || version < 0) {
    throw new LocalStoreMigrationError(`Invalid user_version ${version}`);
  }
  await exec(`PRAGMA user_version = ${version}`);
}
