import type { Clock } from "../core/clock.ts";
import type { JobRecord } from "../core/types.ts";
import type { StateStore } from "../store/state-store.ts";
import type { CliResult } from "./types.ts";

export function importJobs(
  raw: unknown,
  state: StateStore,
  _clock: Clock,
): CliResult {
  try {
    // BUG: does not use migrateToV2 / parseSerializedState
    const payload = raw as {
      version: number;
      jobs: JobRecord[];
      exportedAt?: number;
    };
    if (payload.version !== 2) {
      return { ok: false, output: `unsupported schema version: ${payload.version}` };
    }
    state.clear();
    for (const job of payload.jobs) {
      state.upsert(job);
    }
    return {
      ok: true,
      output: `imported ${payload.jobs.length} jobs (schema v2)`,
      data: {
        count: payload.jobs.length,
        version: 2,
        exportedAt: payload.exportedAt ?? 0,
      },
    };
  } catch (e) {
    return {
      ok: false,
      output: e instanceof Error ? e.message : String(e),
    };
  }
}
