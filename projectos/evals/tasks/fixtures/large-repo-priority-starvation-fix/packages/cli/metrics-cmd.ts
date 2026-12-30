import type { Dispatcher } from "../scheduler/dispatcher.ts";
import { pad, lines } from "./format.ts";
import type { CliResult } from "./types.ts";

export function reportMetrics(dispatcher: Dispatcher): CliResult {
  const m = dispatcher.metrics();
  // BUG: only prints dispatched/pending — operators cannot see aging
  const output = lines([
    pad("dispatched", m.dispatched),
    pad("pending", dispatcher.pending()),
  ]);
  return {
    ok: true,
    output,
    data: {
      dispatched: m.dispatched,
      pending: dispatcher.pending(),
    },
  };
}
