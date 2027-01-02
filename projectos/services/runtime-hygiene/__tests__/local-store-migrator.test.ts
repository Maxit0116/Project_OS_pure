import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  LocalStoreMigrationError,
  migrateJsonStore,
  migrateSqliteStore,
  type JsonStoreDocument,
  type SqliteMigratorAdapter,
} from "../local-store-migrator.js";

const tempRoots: string[] = [];

function trackTemp(): string {
  const root = mkdtempSync(join(tmpdir(), "pos-migrator-"));
  tempRoots.push(root);
  return root;
}

afterEach(() => {
  while (tempRoots.length > 0) {
    const root = tempRoots.pop()!;
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

function makeSqliteAdapter(path: string, initial = 0): SqliteMigratorAdapter & {
  version: number;
  steps: string[];
} {
  const state = { version: initial, steps: [] as string[] };
  // Seed an empty DB file so backup has a source.
  writeFileSync(path, `sqlite-user-version=${initial}\n`);
  return {
    path,
    version: 0,
    steps: state.steps,
    getUserVersion: () => state.version,
    setUserVersion: (version) => {
      state.version = version;
      writeFileSync(path, `sqlite-user-version=${version}\n${state.steps.join("\n")}\n`);
    },
    exec: async () => undefined,
  };
}

describe("LocalStoreMigrator", () => {
  it("migrates a JSON store with schemaVersion and creates a .bak", async () => {
    const root = trackTemp();
    const path = join(root, "store.json");
    writeFileSync(path, JSON.stringify({ schemaVersion: 1, items: [] }));

    let doc: JsonStoreDocument = JSON.parse(readFileSync(path, "utf8"));
    const result = await migrateJsonStore(
      {
        path,
        read: () => doc,
        write: (next) => {
          doc = next;
          writeFileSync(path, JSON.stringify(next));
        },
      },
      [
        {
          version: 2,
          name: "add-flags",
          up: (current) => {
            current.flags = { enabled: true };
          },
        },
      ],
      { now: () => Date.UTC(2026, 0, 1, 0, 0, 0) },
    );

    expect(result.fromVersion).toBe(1);
    expect(result.toVersion).toBe(2);
    expect(result.applied).toEqual(["add-flags"]);
    expect(result.backupPath).toMatch(/\.bak$/u);
    expect(existsSync(result.backupPath!)).toBe(true);
    expect(doc.schemaVersion).toBe(2);
    expect(doc.flags).toEqual({ enabled: true });
  });

  it("restores the .bak when a JSON migration fails", async () => {
    const root = trackTemp();
    const path = join(root, "store.json");
    const original = { schemaVersion: 1, value: "safe" };
    writeFileSync(path, JSON.stringify(original));
    let doc: JsonStoreDocument = { ...original };

    await expect(
      migrateJsonStore(
        {
          path,
          read: () => doc,
          write: (next) => {
            doc = next;
            writeFileSync(path, JSON.stringify(next));
          },
        },
        [
          {
            version: 2,
            up: () => {
              throw new Error("boom");
            },
          },
        ],
        { now: () => Date.UTC(2026, 0, 2, 0, 0, 0) },
      ),
    ).rejects.toBeInstanceOf(LocalStoreMigrationError);

    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(original);
    const backups = readdirSync(root).filter((name) => name.endsWith(".bak"));
    expect(backups.length).toBe(1);
  });

  it("migrates SQLite via PRAGMA user_version semantics and rolls back on failure", async () => {
    const root = trackTemp();
    const path = join(root, "local.db");
    const adapter = makeSqliteAdapter(path, 0);

    const ok = await migrateSqliteStore(
      adapter,
      [
        {
          version: 1,
          name: "init",
          up: (ctx) => {
            (ctx as typeof adapter).steps.push("init");
            writeFileSync(path, "after-init\n");
          },
        },
      ],
      { now: () => Date.UTC(2026, 0, 3, 0, 0, 0) },
    );
    expect(ok.toVersion).toBe(1);
    expect(await adapter.getUserVersion()).toBe(1);

    await expect(
      migrateSqliteStore(
        adapter,
        [
          {
            version: 1,
            up: async () => undefined,
          },
          {
            version: 2,
            up: () => {
              writeFileSync(path, "corrupt-partial\n");
              throw new Error("migrate-fail");
            },
          },
        ],
        { now: () => Date.UTC(2026, 0, 3, 0, 1, 0) },
      ),
    ).rejects.toMatchObject({
      name: "LocalStoreMigrationError",
      restoredFromBackup: true,
    });

    // Restored content should not be the partial corrupt write.
    expect(readFileSync(path, "utf8")).not.toBe("corrupt-partial\n");
  });

  it("is a no-op when already at latest version", async () => {
    const root = trackTemp();
    const path = join(root, "store.json");
    writeFileSync(path, JSON.stringify({ schemaVersion: 2 }));
    const result = await migrateJsonStore(
      {
        path,
        read: () => JSON.parse(readFileSync(path, "utf8")),
        write: () => {
          throw new Error("should not write");
        },
      },
      [{ version: 1, up: () => undefined }, { version: 2, up: () => undefined }],
    );
    expect(result).toEqual({
      fromVersion: 2,
      toVersion: 2,
      applied: [],
      backupPath: null,
      restoredFromBackup: false,
    });
  });
});
