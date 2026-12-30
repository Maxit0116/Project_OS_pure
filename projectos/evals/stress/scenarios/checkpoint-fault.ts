/**
 * AG-13 crash & checkpoint resume fault-injection scenario.
 *
 * Abort mid-run after N verified tool steps (with a corrupt trailing journal
 * line), then resume via CheckpointStore / nativeResume and finish the coding
 * task without corrupting files or repeating completed edits.
 */

import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  CheckpointStore,
  nativeResume,
  shouldSkipSideEffect,
} from "../../../services/agent-tool-loop/checkpoint/index.js";
import type {
  CheckpointStepRecord,
  CheckpointTokenUsage,
  NativeResumeContext,
} from "../../../services/agent-tool-loop/checkpoint/types.js";
import type { StressScenario, StressScenarioResult } from "../types.js";

const ABORT_AFTER_STEP = 4;
const TOTAL_MUTATIONS = 7;

function usage(step: number): CheckpointTokenUsage {
  return {
    inputTokens: step * 80,
    outputTokens: step * 30,
    toolCalls: 1,
  };
}

function seedWorkspace(root: string): void {
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(
    join(root, "src/greet.js"),
    'export const GREETNG = "hello";\nexport function greet(name) {\n  return `${GREETNG}, ${name}`;\n}\n',
    "utf8",
  );
  writeFileSync(
    join(root, "src/other.js"),
    "export const KEEP = true;\n",
    "utf8",
  );
  writeFileSync(
    join(root, "test.mjs"),
    [
      "import { greet } from './src/greet.js';",
      "if (greet('Ada') !== 'hello, Ada') { console.error('fail'); process.exit(1); }",
      "console.log('pass');",
    ].join("\n") + "\n",
    "utf8",
  );
}

function fileForSideEffect(id: string): string {
  if (id === "fx_rename_const") return "src/greet.js";
  if (id === "fx_fix_body") return "src/greet.js";
  return "src/greet.js";
}

function applyMutation(root: string, id: string, applied: string[]): void {
  if (shouldSkipSideEffect(new Set(applied), id)) {
    throw new Error(`Attempted duplicate side effect: ${id}`);
  }
  if (id === "fx_rename_const") {
    writeFileSync(
      join(root, "src/greet.js"),
      'export const GREETING = "hello";\nexport function greet(name) {\n  return `${GREETNG}, ${name}`;\n}\n',
      "utf8",
    );
  } else if (id === "fx_fix_body") {
    writeFileSync(
      join(root, "src/greet.js"),
      'export const GREETING = "hello";\nexport function greet(name) {\n  return `${GREETING}, ${name}`;\n}\n',
      "utf8",
    );
  } else {
    // Non-mutating exploration / diagnostics markers — touch a ledger only.
    const ledger = join(root, ".projectos", "mutation-ledger.jsonl");
    mkdirSync(join(root, ".projectos"), { recursive: true });
    appendFileSync(ledger, `${id}\n`, "utf8");
  }
  applied.push(id);
}

function appendStep(
  store: CheckpointStore,
  root: string,
  step: number,
  sideEffectId: string,
  priorMessages: CheckpointStepRecord["messages"],
): CheckpointStepRecord["messages"] {
  const messages = [
    ...priorMessages,
    {
      role: "assistant" as const,
      content: `step ${step}: ${sideEffectId}`,
      toolCalls: [
        {
          id: `call_${step}`,
          name: "edit_patch",
          arguments: {
            path: fileForSideEffect(sideEffectId),
            sideEffectId,
          },
        },
      ],
    },
    {
      role: "tool" as const,
      toolCallId: `call_${step}`,
      content: `applied ${sideEffectId}`,
    },
  ];
  store.appendVerifiedStep(
    {
      step,
      messages,
      toolCalls: [
        {
          id: `call_${step}`,
          name: "edit_patch",
          arguments: {
            path: fileForSideEffect(sideEffectId),
            sideEffectId,
          },
        },
      ],
      toolResults: [
        {
          callId: `call_${step}`,
          toolName: "edit_patch",
          ok: true,
          content: `applied ${sideEffectId}`,
          durationMs: 3,
        },
      ],
      tokenUsage: usage(step),
      gitAnchor: {
        headSha: `sha${step}`,
        dirtyFiles: [fileForSideEffect(sideEffectId)],
      },
      completedSideEffectIds: [sideEffectId],
      meta: { finishReason: "tool_calls" },
    },
    { workspaceRoot: root, status: "running" },
  );
  return messages;
}

const PLANNED: string[] = [
  "fx_read_greet",
  "fx_read_other",
  "fx_diag_typo",
  "fx_rename_const",
  "fx_fix_body", // crash happens after step 4; this is step 5+
  "fx_run_tests",
  "fx_finalize",
];

export const checkpointFaultScenario: StressScenario = {
  id: "stress-checkpoint-midrun-abort",
  name: "Crash mid-run then resume without duplicate edits",
  category: "fault_injection",
  timeoutMs: 20_000,
  async run(signal?: AbortSignal): Promise<StressScenarioResult> {
    const started = Date.now();
    const reasons: string[] = [];
    const root = mkdtempSync(join(tmpdir(), "po-stress-ckpt-"));
    const applied: string[] = [];

    try {
      if (signal?.aborted) {
        return failResult(started, ["Aborted before start"], "unknown");
      }
      seedWorkspace(root);
      const runId = "eval_ckpt_fault_1";
      const store = new CheckpointStore({
        runId,
        workspaceRoot: root,
        projectId: "eval_stress",
        now: () => "2026-12-30T19:00:00.000Z",
      });

      let messages: CheckpointStepRecord["messages"] = [
        { role: "system", content: "coding agent" },
        { role: "user", content: "Fix GREETNG → GREETING typo so tests pass." },
      ];

      // Execute first ABORT_AFTER_STEP mutations and checkpoint each one.
      for (let i = 0; i < ABORT_AFTER_STEP; i += 1) {
        const id = PLANNED[i]!;
        applyMutation(root, id, applied);
        messages = appendStep(store, root, i + 1, id, messages);
      }

      // Inject crash: corrupt trailing journal line (partial step write).
      appendFileSync(
        store.journalPath(),
        `{"step":${ABORT_AFTER_STEP + 1},"verifiedAt":"CRASH","messages":[{"role":"assistant","content":"partial`,
        "utf8",
      );

      // Process restart: new store + nativeResume.
      const reloaded = new CheckpointStore({
        runId,
        workspaceRoot: root,
        projectId: "eval_stress",
      });
      const journal = reloaded.loadJournal();
      if (!journal.recoveredCorruptTrailingLine) {
        reasons.push("expected corrupt trailing journal recovery");
      }
      if (journal.steps.length !== ABORT_AFTER_STEP) {
        reasons.push(
          `expected ${ABORT_AFTER_STEP} verified steps, got ${journal.steps.length}`,
        );
      }

      const otherBefore = readFileSync(join(root, "src/other.js"), "utf8");

      const result = await nativeResume(runId, {
        store: reloaded,
        workspaceRoot: root,
        ...(signal ? { signal } : {}),
        continueFrom: async (ctx: NativeResumeContext) => {
          if (ctx.resumeAfterStep !== ABORT_AFTER_STEP) {
            throw new Error(
              `resumeAfterStep=${ctx.resumeAfterStep}, expected ${ABORT_AFTER_STEP}`,
            );
          }
          let step = ctx.nextStep;
          const executed: string[] = [];
          for (const id of PLANNED) {
            if (shouldSkipSideEffect(ctx.completedSideEffectIds, id)) {
              continue;
            }
            applyMutation(root, id, applied);
            messages = appendStep(ctx.store, root, step, id, [
              ...ctx.messages,
            ]);
            executed.push(id);
            step += 1;
          }
          return {
            status: "completed" as const,
            stopReason: "task_complete",
            lastVerifiedStep: step - 1,
            executedSideEffectIds: executed,
          };
        },
      });

      if (result.status !== "completed") {
        reasons.push(`resume status=${result.status}: ${result.error ?? ""}`);
      }
      if (result.duplicateSideEffectsAvoided < ABORT_AFTER_STEP) {
        reasons.push(
          `duplicatesAvoided=${result.duplicateSideEffectsAvoided} < ${ABORT_AFTER_STEP}`,
        );
      }
      if (applied.length !== TOTAL_MUTATIONS) {
        reasons.push(
          `applied ${applied.length} mutations, expected ${TOTAL_MUTATIONS} (duplicates?)`,
        );
      }
      if (new Set(applied).size !== applied.length) {
        reasons.push("duplicate side-effect ids present in applied log");
      }

      const greet = readFileSync(join(root, "src/greet.js"), "utf8");
      if (!greet.includes("GREETING") || greet.includes("GREETNG")) {
        reasons.push("greet.js not fully repaired after resume");
      }
      const otherAfter = readFileSync(join(root, "src/other.js"), "utf8");
      if (otherAfter !== otherBefore) {
        reasons.push("src/other.js corrupted across crash/resume");
      }

      const passed = reasons.length === 0;
      return {
        scenarioId: "stress-checkpoint-midrun-abort",
        name: checkpointFaultScenario.name,
        category: "fault_injection",
        passed,
        durationMs: Math.max(1, Date.now() - started),
        reasons,
        failureTaxonomy: passed ? null : "unknown",
        metrics: {
          steps: result.lastVerifiedStep,
          duplicatesAvoided: result.duplicateSideEffectsAvoided,
          abortedAfter: ABORT_AFTER_STEP,
          appliedMutations: applied.length,
        },
        notes: `resumedFrom=${result.resumedFromStep}; status=${result.status}`,
      };
    } catch (err) {
      return failResult(
        started,
        [err instanceof Error ? err.message : String(err)],
        "unknown",
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
};

function failResult(
  started: number,
  reasons: string[],
  taxonomy: StressScenarioResult["failureTaxonomy"],
): StressScenarioResult {
  return {
    scenarioId: "stress-checkpoint-midrun-abort",
    name: checkpointFaultScenario.name,
    category: "fault_injection",
    passed: false,
    durationMs: Math.max(1, Date.now() - started),
    reasons,
    failureTaxonomy: taxonomy,
    metrics: { steps: 0 },
  };
}
