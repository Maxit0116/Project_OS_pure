import { migrateToV2, parseSerializedState } from "../core/schema.ts";
import type { Clock } from "../core/clock.ts";
import type { JobRecord } from "../core/types.ts";
import type { StateStore } from "../store/state-store.ts";
import type { CliResult } from "./types.ts";

/**
 * Import serialized state. MUST accept both v1 and v2 payloads,
 * migrating v1 → v2 via the shared schema helper.
 */
export function importJobs(
  raw: unknown,
  state: StateStore,
  clock: Clock,
): CliResult {
  try {
    const parsed = parseSerializedState(raw);
    const v2 = migrateToV2(parsed, clock.now());
    state.clear();
    for (const job of v2.jobs) {
      state.upsert(job as JobRecord);
    }
    return {
      ok: true,
      output: `imported ${v2.jobs.length} jobs (schema v${v2.version})`,
      data: {
        count: v2.jobs.length,
        version: v2.version,
        exportedAt: v2.exportedAt,
      },
    };
  } catch (e) {
    return {
      ok: false,
      output: e instanceof Error ? e.message : String(e),
    };
  }
}
