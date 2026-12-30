import type { Dispatcher } from "../scheduler/dispatcher.ts";
import { pad, lines } from "./format.ts";
import type { CliResult, MetricsReport } from "./types.ts";

/** Render dispatcher aging / fairness metrics for operators. */
export function reportMetrics(dispatcher: Dispatcher): CliResult {
  const m = dispatcher.metrics();
  const report: MetricsReport = {
    ...m,
    pending: dispatcher.pending(),
  };
  const output = lines([
    pad("dispatched", report.dispatched),
    pad("agedBoosts", report.agedBoosts),
    pad("starvedPrevented", report.starvedPrevented),
    pad("pending", report.pending),
  ]);
  return {
    ok: true,
    output,
    data: report as unknown as Record<string, unknown>,
  };
}
