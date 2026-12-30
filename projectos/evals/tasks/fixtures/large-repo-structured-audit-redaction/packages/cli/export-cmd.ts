import type { Clock } from "../core/clock.ts";
import type { JobRecord, SerializedStateV2 } from "../core/types.ts";
import type { CliResult } from "./types.ts";

export function exportJobs(
  jobs: readonly JobRecord[],
  clock: Clock,
): CliResult {
  const payload: SerializedStateV2 = {
    version: 2,
    exportedAt: clock.now(),
    jobs: jobs.map((j) => ({ ...j, payload: { ...j.payload } })),
  };
  return {
    ok: true,
    output: JSON.stringify(payload, null, 2),
    data: payload as unknown as Record<string, unknown>,
  };
}
