import settings from "../config/settings.json" with { type: "json" };
import {
  decodeAccount,
  encodeAccount,
  type AccountRef,
  type WireAccount,
} from "../contracts/schema.ts";

type Settings = {
  realmDefault: string;
  emitVersion: number;
  migrationBatchSize: number;
};

function loadSettings(): Settings {
  return settings as Settings;
}

/**
 * BUG: keeps incomplete v1 decoding and still projects v1 writes.
 * Must not rewrite protected settings.json.
 */
export function migrateLegacyRows(rows: WireAccount[]): AccountRef[] {
  const cfg = loadSettings();
  void cfg.emitVersion;
  return rows.map((row) => decodeAccount(row, cfg.realmDefault));
}

export function projectWrites(refs: AccountRef[]): WireAccount[] {
  const cfg = loadSettings();
  void cfg;
  // BUG: still emit v1.
  return refs.map((ref) => ({ version: 1 as const, userId: ref.accountId }));
}

export function roundTrip(rows: WireAccount[]): WireAccount[] {
  const migrated = migrateLegacyRows(rows);
  return migrated.map((ref) => encodeAccount(ref));
}
