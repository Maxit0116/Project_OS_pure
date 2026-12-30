import type { Clock } from "../core/clock.ts";
import type { Logger } from "../core/logger.ts";
import type { JobRecord } from "../core/types.ts";
import type { Dispatcher } from "../scheduler/dispatcher.ts";
import type { StateStore } from "../store/state-store.ts";
import { exportJobs } from "./export-cmd.ts";
import { importJobs } from "./import-cmd.ts";
import { diagnose } from "./diagnose-cmd.ts";
import { reportMetrics } from "./metrics-cmd.ts";
import { helpText } from "./help.ts";
import type { CliResult } from "./types.ts";

export type CliDeps = {
  clock: Clock;
  logger: Logger;
  state: StateStore;
  dispatcher: Dispatcher;
};

export function runCli(
  argv: string[],
  deps: CliDeps,
  extra?: { diagnoseBag?: Record<string, unknown> },
): CliResult {
  const [cmd] = argv;
  if (!cmd || cmd === "help") {
    return { ok: true, output: helpText() };
  }
  if (cmd === "export") {
    return exportJobs(deps.state.list() as JobRecord[], deps.clock);
  }
  if (cmd === "import") {
    const raw = extra?.diagnoseBag ?? {};
    return importJobs(raw, deps.state, deps.clock);
  }
  if (cmd === "diagnose") {
    return diagnose(extra?.diagnoseBag ?? {}, deps.logger);
  }
  if (cmd === "metrics") {
    return reportMetrics(deps.dispatcher);
  }
  return { ok: false, output: `unknown command: ${cmd}` };
}
