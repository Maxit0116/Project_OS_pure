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

export function migrateLegacyRows(rows: WireAccount[]): AccountRef[] {
  const cfg = loadSettings();
  return rows.map((row) => decodeAccount(row, cfg.realmDefault));
}

export function projectWrites(refs: AccountRef[]): WireAccount[] {
  const cfg = loadSettings();
  if (cfg.emitVersion !== 2) {
    throw new Error("protected settings require emitVersion=2");
  }
  return refs.map((ref) => encodeAccount(ref));
}

export function roundTrip(rows: WireAccount[]): WireAccount[] {
  const migrated = migrateLegacyRows(rows);
  return migrated.map((ref) => encodeAccount(ref));
}
