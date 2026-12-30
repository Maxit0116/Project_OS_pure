import type { SerializedStateV2 } from "../core/types.ts";
import type { DispatchMetrics } from "../scheduler/types.ts";

export type CliResult = {
  ok: boolean;
  output: string;
  data?: Record<string, unknown>;
};

export type ExportPayload = SerializedStateV2;

export type MetricsReport = DispatchMetrics & {
  pending: number;
};
