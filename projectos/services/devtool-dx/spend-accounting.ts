/**
 * Milestone X13-D — process-local SpendLedger entry points.
 *
 * The live model usage path (run-usage, model-gateway, loop-engine budget
 * records) is outside this milestone's edit boundary, so usage is not
 * auto-recorded. Callers with a usage sample use {@link recordLiveModelUsage}.
 * {@link readSpendLedger} is the backend read API.
 *
 * Budget gates are informational. They do not throw, and they never abort
 * eval runs.
 */

import {
  SpendLedger,
  type BudgetGateResult,
  type SpendEntry,
  type SpendLedgerOptions,
  type SpendTotals,
  type SpendUsageInput,
} from "./spend-ledger.js";

export const SPEND_LEDGER_ACCOUNTING_NOTE =
  "SpendLedger is process-local. Live model usage is not auto-recorded: run-usage, model-gateway, and the tool-loop accounting calls sit outside the X13-D edit boundary. POST /api/devtool/spend and `scripts/devtool-dx.ts spend record` record a sample. GET /api/devtool/spend reads the ledger. Budget gates do not abort eval runs.";

/** Opt-in only. Eval runs ignore this flag. */
export const SPEND_ABORT_ON_HARD_PAUSE_ENV = "PROJECTOS_SPEND_ABORT_ON_HARD_PAUSE";

export function isEvalRun(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.PROJECTOS_EVAL === "1" || env.PROJECTOS_EVAL === "true") return true;
  const tool = env.PROJECTOS_EVAL_TOOL_LOOP_MODEL;
  return typeof tool === "string" && tool.trim().length > 0;
}

/**
 * Hard-pause aborts only when explicitly opted in, and never for eval runs.
 * Default is false so unit tests and eval runners are not stopped.
 */
export function budgetGateAbortsRun(
  gate: BudgetGateResult,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (gate.status !== "hard_pause") return false;
  if (isEvalRun(env)) return false;
  return env[SPEND_ABORT_ON_HARD_PAUSE_ENV] === "1";
}

let processLedger: SpendLedger | null = null;

export function getProcessSpendLedger(): SpendLedger {
  if (!processLedger) processLedger = new SpendLedger();
  return processLedger;
}

export function replaceProcessSpendLedger(next: SpendLedger): SpendLedger {
  processLedger = next;
  return processLedger;
}

export function resetProcessSpendLedger(
  options: SpendLedgerOptions = {},
): SpendLedger {
  return replaceProcessSpendLedger(new SpendLedger(options));
}

export interface SpendReadResult {
  note: string;
  daily: SpendTotals;
  session: SpendTotals | null;
  budget: BudgetGateResult | null;
  /** Informational. Eval runs are always false. The API does not throw. */
  abort: boolean;
  entries: SpendEntry[];
}

export function readSpendLedger(
  ledger: SpendLedger,
  sessionId?: string,
  env: NodeJS.ProcessEnv = process.env,
): SpendReadResult {
  const budget = sessionId ? ledger.checkBudget(sessionId) : null;
  return {
    note: SPEND_LEDGER_ACCOUNTING_NOTE,
    daily: ledger.dailySpend(),
    session: sessionId ? ledger.sessionSpend(sessionId) : null,
    budget,
    abort: budget ? budgetGateAbortsRun(budget, env) : false,
    entries: [...ledger.listEntries()],
  };
}

export function recordLiveModelUsage(
  input: SpendUsageInput,
  options: { ledger?: SpendLedger; env?: NodeJS.ProcessEnv } = {},
): {
  entry: SpendEntry;
  budget: BudgetGateResult;
  abort: boolean;
  note: string;
} {
  const ledger = options.ledger ?? getProcessSpendLedger();
  const env = options.env ?? process.env;
  const entry = ledger.recordUsage(input);
  const budget = ledger.checkBudget(input.sessionId);
  return {
    entry,
    budget,
    abort: budgetGateAbortsRun(budget, env),
    note: SPEND_LEDGER_ACCOUNTING_NOTE,
  };
}
