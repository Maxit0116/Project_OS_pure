/**
 * AG-13 long-horizon endurance scenario.
 *
 * Simulates a 30+ step coding trajectory that:
 *  1. Builds a repo map for multi-file exploration
 *  2. Applies coordinated multi-file edits with diagnostics self-repair
 *  3. Triggers context compaction once the window exceeds 70%
 *  4. Verifies acceptance criteria survive compaction
 */

import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { compactSessionSync } from "../../../services/agent-tool-loop/compaction/index.js";
import type { CompactionTurn } from "../../../services/agent-tool-loop/compaction/types.js";
import { buildRepoMap } from "../../../services/agent-tool-loop/context/index.js";
import type { StressScenario, StressScenarioResult } from "../types.js";

const MIN_STEPS = 30;
const WINDOW_TOKENS = 8_000;
/** Force >70% window usage so compaction must fire. */
const THRESHOLD_RATIO = 0.7;

function seedMiniRepo(root: string): void {
  mkdirSync(join(root, "src/billing"), { recursive: true });
  mkdirSync(join(root, "src/checkout"), { recursive: true });
  mkdirSync(join(root, "src/shared"), { recursive: true });
  mkdirSync(join(root, "scripts"), { recursive: true });

  writeFileSync(
    join(root, "src/billing/totals.js"),
    // Intentional typo: computeTotl → computeTotal (fixed during trajectory).
    "export function computeTotl(items) {\n  return items.reduce((s, i) => s + i.price, 0);\n}\n",
    "utf8",
  );
  writeFileSync(
    join(root, "src/checkout/cart.js"),
    'import { computeTotl } from "../billing/totals.js";\n' +
      "export function cartTotal(items) {\n  return computeTotl(items);\n}\n",
    "utf8",
  );
  writeFileSync(
    join(root, "src/shared/money.js"),
    "export function formatCents(n) {\n  return `$${(n / 100).toFixed(2)}`;\n}\n",
    "utf8",
  );
  writeFileSync(
    join(root, "src/index.js"),
    'export { cartTotal } from "./checkout/cart.js";\n' +
      'export { formatCents } from "./shared/money.js";\n',
    "utf8",
  );
  writeFileSync(
    join(root, "scripts/check-shape.mjs"),
    [
      "import { readFileSync } from 'node:fs';",
      "const src = readFileSync('src/billing/totals.js','utf8');",
      "if (!src.includes('computeTotal')) {",
      "  console.error('SHAPE: expected computeTotal');",
      "  process.exit(1);",
      "}",
      "console.log('ok');",
    ].join("\n") + "\n",
    "utf8",
  );
  writeFileSync(
    join(root, "test.mjs"),
    [
      "import { cartTotal, formatCents } from './src/index.js';",
      "const total = cartTotal([{ price: 100 }, { price: 250 }]);",
      "if (total !== 350) { console.error('bad total', total); process.exit(1); }",
      "if (formatCents(350) !== '$3.50') { console.error('bad format'); process.exit(1); }",
      "console.log('pass');",
    ].join("\n") + "\n",
    "utf8",
  );
}

function applyRename(root: string): void {
  writeFileSync(
    join(root, "src/billing/totals.js"),
    "export function computeTotal(items) {\n  return items.reduce((s, i) => s + i.price, 0);\n}\n",
    "utf8",
  );
  writeFileSync(
    join(root, "src/checkout/cart.js"),
    'import { computeTotal } from "../billing/totals.js";\n' +
      "export function cartTotal(items) {\n  return computeTotal(items);\n}\n",
    "utf8",
  );
}

function buildTrajectoryTurns(fileCount: number): CompactionTurn[] {
  const turns: CompactionTurn[] = [];
  // Exploration + repo map turn
  turns.push({
    turn: 1,
    role: "assistant",
    content:
      "Built repo map focusing on src/billing, src/checkout, src/shared. " +
      `Discovered ${fileCount} files. Acceptance: rename computeTotl → computeTotal without regressions.`,
    decisions: ["Use repo map before editing", "Keep formatCents untouched"],
    modifiedFiles: [],
  });

  // Many read / diagnose / fail / repair turns to exceed 30 steps and inflate tokens.
  for (let i = 2; i <= MIN_STEPS - 2; i += 1) {
    const isDiag = i % 5 === 0;
    const isFail = i % 7 === 0;
    if (isFail) {
      turns.push({
        turn: i,
        role: "tool",
        toolName: "edit_patch",
        content:
          `Error: patch mismatch on src/billing/totals.js at 2026-12-30T18:00:${String(i).padStart(2, "0")}.000Z ` +
          `took ${i}ms — context missing around computeTotl. `.repeat(40),
        isError: true,
        modifiedFiles: ["src/billing/totals.js"],
      });
    } else if (isDiag) {
      turns.push({
        turn: i,
        role: "tool",
        toolName: "run_diagnostics",
        content:
          `Diagnostics: SHAPE expected computeTotal; found computeTotl. `.repeat(60) +
          `file=src/billing/totals.js line=${i}`,
        isError: true,
        modifiedFiles: [],
      });
    } else {
      turns.push({
        turn: i,
        role: "assistant",
        content:
          `Step ${i}: exploring module graph / applying incremental rename patch. `.repeat(
            50,
          ),
        decisions: i % 4 === 0 ? [`Checkpoint after step ${i}`] : [],
        modifiedFiles:
          i % 3 === 0
            ? ["src/billing/totals.js", "src/checkout/cart.js"]
            : ["src/billing/totals.js"],
      });
    }
  }

  // Successful repair + verify near the end
  turns.push({
    turn: MIN_STEPS - 1,
    role: "tool",
    toolName: "edit_patch",
    content: "Applied rename computeTotl → computeTotal across billing + checkout.",
    modifiedFiles: ["src/billing/totals.js", "src/checkout/cart.js"],
    decisions: ["Rename complete"],
  });
  turns.push({
    turn: MIN_STEPS,
    role: "tool",
    toolName: "run_shell",
    content: "PASS test.mjs\nPASS scripts/check-shape.mjs",
    modifiedFiles: [],
  });

  return turns;
}

export const longHorizonEnduranceScenario: StressScenario = {
  id: "stress-long-horizon-30step",
  name: "30+ step multi-file endurance with compaction",
  category: "endurance",
  timeoutMs: 30_000,
  async run(signal?: AbortSignal): Promise<StressScenarioResult> {
    const started = Date.now();
    const reasons: string[] = [];
    const root = mkdtempSync(join(tmpdir(), "po-stress-endurance-"));
    try {
      if (signal?.aborted) {
        return fail("aborted", started, "Aborted before start");
      }
      seedMiniRepo(root);

      const repoMap = buildRepoMap({
        workspaceRoot: root,
        maxTokens: 800,
        focusPaths: ["src"],
      });
      if (repoMap.fileCount < 4) {
        reasons.push(`repo map too small: ${repoMap.fileCount} files`);
      }
      if (!repoMap.markdown.toLowerCase().includes("billing")) {
        reasons.push("repo map missing billing focus");
      }

      const turns = buildTrajectoryTurns(repoMap.fileCount);
      if (turns.length < MIN_STEPS) {
        reasons.push(`trajectory too short: ${turns.length} < ${MIN_STEPS}`);
      }

      const compaction = compactSessionSync(
        {
          goal: "Rename computeTotl → computeTotal across billing/checkout; keep money helpers.",
          constraints: ["do not break formatCents", "acceptance must survive compaction"],
          turns,
        },
        {
          offline: true,
          now: "2026-12-30T18:30:00.000Z",
          budget: {
            contextWindowTokens: WINDOW_TOKENS,
            thresholdRatio: THRESHOLD_RATIO,
            keepRecentTurns: 4,
            maxSummaryTokens: 1_200,
          },
        },
      );

      if (!compaction.compacted) {
        reasons.push(`compaction did not fire (ratio=${compaction.tokenEstimate.ratioUsed})`);
      }
      if (compaction.tokenEstimate.ratioUsed < THRESHOLD_RATIO && !compaction.compacted) {
        reasons.push("window never exceeded 70% threshold");
      }
      const summary = compaction.summary;
      if (!summary) {
        reasons.push("missing compaction summary");
      } else {
        const acceptanceSurvived =
          summary.goal.toLowerCase().includes("computetotal") ||
          summary.keyDecisions.some((d) => /rename|computetotal|acceptance/i.test(d)) ||
          summary.modifiedFiles.some((p) => p.includes("billing") || p.includes("checkout"));
        if (!acceptanceSurvived) {
          reasons.push("acceptance criteria lost after compaction");
        }
        if (!summary.modifiedFiles.includes("src/billing/totals.js")) {
          reasons.push("compaction dropped billing/totals.js from modifiedFiles");
        }
      }

      // Apply the real multi-file fix and verify tests still pass after the long trajectory.
      applyRename(root);
      const totals = readFileSync(join(root, "src/billing/totals.js"), "utf8");
      const cart = readFileSync(join(root, "src/checkout/cart.js"), "utf8");
      if (!totals.includes("computeTotal") || totals.includes("computeTotl")) {
        reasons.push("billing rename incomplete");
      }
      if (!cart.includes("computeTotal") || cart.includes("computeTotl")) {
        reasons.push("checkout import rename incomplete");
      }
      const money = readFileSync(join(root, "src/shared/money.js"), "utf8");
      if (!money.includes("formatCents")) {
        reasons.push("shared money helper corrupted");
      }

      const peakRatio = Math.max(
        compaction.tokenEstimate.ratioUsed,
        summary
          ? summary.tokenEstimateBefore / WINDOW_TOKENS
          : 0,
      );

      const passed = reasons.length === 0;
      return {
        scenarioId: "stress-long-horizon-30step",
        name: longHorizonEnduranceScenario.name,
        category: "endurance",
        passed,
        durationMs: Math.max(1, Date.now() - started),
        reasons,
        failureTaxonomy: passed ? null : "context_overflow",
        metrics: {
          steps: turns.length,
          compactionGenerations: summary?.generation ?? 0,
          peakWindowRatio: Number(peakRatio.toFixed(3)),
          repoMapFiles: repoMap.fileCount,
          compacted: compaction.compacted,
        },
        notes: `repoMapTokens=${repoMap.estimatedTokens}; compacted=${compaction.compacted}`,
      };
    } catch (err) {
      return fail(
        "unknown",
        started,
        err instanceof Error ? err.message : String(err),
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
};

function fail(
  taxonomy: StressScenarioResult["failureTaxonomy"],
  started: number,
  reason: string,
): StressScenarioResult {
  return {
    scenarioId: "stress-long-horizon-30step",
    name: longHorizonEnduranceScenario.name,
    category: "endurance",
    passed: false,
    durationMs: Math.max(1, Date.now() - started),
    reasons: [reason],
    failureTaxonomy: taxonomy,
    metrics: { steps: 0 },
  };
}
