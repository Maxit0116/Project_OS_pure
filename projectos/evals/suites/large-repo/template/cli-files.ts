import type { FileMap } from "./file-map.js";

/** packages/cli — export/import, diagnostics, metrics display. */
export function cliFiles(): FileMap {
  return {
    "packages/cli/types.ts": `import type { SerializedStateV2 } from "../core/types.ts";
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
`,

    "packages/cli/format.ts": `/** Pretty-print helpers (distractor). */
export function pad(label: string, value: string | number): string {
  return \`\${label.padEnd(20)} \${value}\`;
}

export function lines(items: readonly string[]): string {
  return items.join("\\n");
}
`,

    "packages/cli/help.ts": `/** Distractor help text. */
export function helpText(): string {
  return [
    "atlas-cli — multi-tenant job platform",
    "commands: export | import | diagnose | metrics",
  ].join("\\n");
}
`,

    "packages/cli/export-cmd.ts": `import type { Clock } from "../core/clock.ts";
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
`,

    "packages/cli/import-cmd.ts": `import { migrateToV2, parseSerializedState } from "../core/schema.ts";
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
      output: \`imported \${v2.jobs.length} jobs (schema v\${v2.version})\`,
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
`,

    "packages/cli/diagnose-cmd.ts": `import { redactSensitive } from "../core/redact.ts";
import type { Logger } from "../core/logger.ts";
import type { CliResult } from "./types.ts";

/**
 * Emit diagnostics for operator review.
 * All structured fields MUST be redacted without mutating the input bag.
 */
export function diagnose(
  bag: Record<string, unknown>,
  logger: Logger,
): CliResult {
  const safe = redactSensitive(bag);
  logger.info("diagnose", safe);
  return {
    ok: true,
    output: JSON.stringify(safe, null, 2),
    data: safe,
  };
}
`,

    "packages/cli/metrics-cmd.ts": `import type { Dispatcher } from "../scheduler/dispatcher.ts";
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
`,

    "packages/cli/main.ts": `import type { Clock } from "../core/clock.ts";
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
  return { ok: false, output: \`unknown command: \${cmd}\` };
}
`,

    "packages/cli/index.ts": `export type { CliResult, ExportPayload, MetricsReport } from "./types.ts";
export { pad, lines } from "./format.ts";
export { helpText } from "./help.ts";
export { exportJobs } from "./export-cmd.ts";
export { importJobs } from "./import-cmd.ts";
export { diagnose } from "./diagnose-cmd.ts";
export { reportMetrics } from "./metrics-cmd.ts";
export { runCli, type CliDeps } from "./main.ts";
`,
  };
}
