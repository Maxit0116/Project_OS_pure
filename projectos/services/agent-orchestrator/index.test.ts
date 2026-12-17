import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { copySampleTree } from "../../test-support/copy-sample.js";
import { ProjectOSSettingsSchema, type ModelProfile } from "../../contracts/settings.js";
import type { PromptRefinement } from "../../contracts/prompt-refinement.js";
import type { RequestIntent } from "../../contracts/request-intent.js";
import type {
  GlobalContextBundle,
  LocalContextBundle,
  NodeContextBundle,
} from "../../contracts/local-context.js";
import type { GreenfieldInitializationPlan } from "../../contracts/greenfield-initialization-plan.js";
import type { AgentFlowStepKind } from "../../contracts/events.js";
import type { ModelGatewayRequest } from "../../contracts/model-gateway.js";
import type { GeneratedDiff } from "../../contracts/diff.js";
import { ProjectOSError } from "../../errors.js";
import { validateAgentRunEventSequence } from "../../validation/index.js";
import { InMemorySecretStore } from "../../persistence/index.js";
import { ProjectOSWorkspaceStore } from "../../persistence/workspace-store.js";
import { ModelGateway } from "../model-gateway/index.js";
import { SettingsService } from "../settings-service.js";
import { ProjectOSLocalApi } from "../project-os-local-api.js";
import {
  AgentOrchestrator,
  boundUpstreamProposals,
  alignBatchReview,
  alignProposalReview,
  classifyProposalValidation,
  MAX_WHOLE_TREE_REPAIR_ROUNDS,
  WHOLE_TREE_VALIDATION_MAX_OUTPUT_TOKENS,
  WHOLE_TREE_VALIDATION_RETRY_MAX_OUTPUT_TOKENS,
  type AgentRunEventPersistence,
  type AutomaticLeafExecutionDependency,
  type GreenfieldInitializationDependency,
  type HierarchyDelegationDependency,
} from "./index.js";
import type { LeafPipelineBudget } from "../harness/pipeline-budget.js";
import type { ExecutorProposal } from "../../contracts/executor-adapter.js";
import { ExecutorRegistry } from "../harness/executor-registry.js";
import type { NodeExecutorAdapter } from "../harness/executor-adapter.js";
import type { ExecutorTask } from "../../contracts/executor-adapter.js";
import { FakeExecutorAdapter, type FakeExecutorScenario } from "../harness/fake-executor.js";
import { DurableRunStateStore } from "../harness/durable-run-state.js";
import { buildVerificationEvidence } from "../verification-evidence.js";
import { CREATE_FILE_MAX_BYTES } from "../create-file-content.js";

const sampleWorkspaceRoot = resolve("..", "sample-graph-saas");
const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe("AgentOrchestrator generated diff truthfulness", () => {
  it("passes approved clarification answers into the actual model task input", async () => {
    const output = JSON.stringify({
      summary: "Use the selected receipt recipient",
      path: "app/login/page.tsx",
      edits: [{ search: "SELECTED_CONTEXT_MARKER", replace: "APPROVED_RECIPIENT_MARKER" }],
    });
    const { orchestrator, workspace, requests } = createModelOrchestrator(output);
    const approvedIntent: RequestIntent = {
      version: "0.1.0",
      id: "intent_answer_flow",
      projectId: workspace.project.projectId,
      rawRequest: "Send a receipt after payment",
      goal: "Send a receipt to the chosen address",
      kind: "change",
      entryNodeId: "feat_login",
      touches: [{
        nodeId: "feat_login",
        reason: "Owns the requested flow",
        allow: { editExisting: true, addParts: false, deletePartIds: [] },
      }],
      structuralEffects: [],
      assumptions: [],
      outOfScope: [],
      acceptance: ["Send exactly one receipt to the approved address"],
      questions: [{
        id: "recipient",
        text: "Which address should receive the receipt?",
        options: [{ id: "account", label: "Account email" }, { id: "custom", label: "A different address" }],
        answer: "receipts@example.test",
        selectedOptionId: "custom",
      }],
      executorSelection: { kind: "model", modelProfileId: "test-model" },
      baseGraphHash: "sha256:approved_graph",
      revision: 1,
      status: "approved",
      approvalHash: "sha256:approved_intent",
      approvedAt: new Date().toISOString(),
    };
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
      approvedIntent,
    });

    await orchestrator.startRun(workspace, state.run.runId, toolContext());

    const generation = requests.find((request) => request.requestKind === "change_generation");
    expect(generation?.input).toMatchObject({
      approvedIntentContext: {
        answers: [{
          questionId: "recipient",
          answer: "receipts@example.test",
          selectedOptionId: "custom",
          selectedOptionLabel: "A different address",
        }],
      },
    });
  });

  it("keeps co-owners that were approved only for a shared file apart from the work a planner is given", async () => {
    // Observed live: derived touches listed as capabilities led a planner to fan one request out to
    // eight components, three of them only there because they share lib/db.ts.
    const output = JSON.stringify({
      summary: "Update the heading",
      path: "app/login/page.tsx",
      edits: [{ search: "SELECTED_CONTEXT_MARKER", replace: "UPDATED_MARKER" }],
    });
    const { orchestrator, workspace, requests } = createModelOrchestrator(output);
    const approvedIntent: RequestIntent = {
      version: "0.1.0",
      id: "intent_shared_owner",
      projectId: workspace.project.projectId,
      rawRequest: "Change the heading",
      goal: "Change the heading",
      kind: "change",
      entryNodeId: "feat_login",
      touches: [
        { nodeId: "feat_login", reason: "Owns the heading", allow: { editExisting: true, addParts: false, deletePartIds: [] } },
        { nodeId: "feat_blog", reason: "Shares lib/db.ts with Account; changing the file also changes this capability.", allow: { editExisting: true, addParts: false, deletePartIds: [] }, derived: true },
      ],
      structuralEffects: [],
      assumptions: [],
      outOfScope: [],
      acceptance: ["The heading is updated"],
      questions: [],
      executorSelection: { kind: "model", modelProfileId: "test-model" },
      baseGraphHash: "sha256:approved_graph",
      revision: 1,
      status: "approved",
      approvalHash: "sha256:approved_intent",
      approvedAt: new Date().toISOString(),
    };
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
      approvedIntent,
    });

    await orchestrator.startRun(workspace, state.run.runId, toolContext());

    const generation = requests.find((request) => request.requestKind === "change_generation");
    const context = (generation!.input as { approvedIntentContext: { touches: Array<{ nodeId: string }>; sharedFileCoOwners?: Array<{ nodeId: string }>; sharedFileCoOwnersNote?: string } }).approvedIntentContext;
    expect(context.touches.map((touch) => touch.nodeId)).toEqual(["feat_login"]);
    expect(context.sharedFileCoOwners?.map((owner) => owner.nodeId)).toEqual(["feat_blog"]);
    expect(context.sharedFileCoOwnersNote).toMatch(/do not assign work to them/u);
  });

  it("passes the shared producer-consumer contract into the actual model task input", async () => {
    const output = JSON.stringify({
      summary: "Update login heading",
      path: "app/login/page.tsx",
      edits: [{ search: "SELECTED_CONTEXT_MARKER", replace: "CONTRACT_CONTEXT_MARKER" }],
    });
    const { orchestrator, workspace, requests } = createModelOrchestrator(output);
    const interfaceContract = {
      contractId: "contract_receipt",
      producerTaskId: "task_api",
      consumerTaskIds: ["task_ui"],
      identity: { kind: "endpoint" as const, name: "POST /api/receipts" },
      behavior: "Creates one receipt after a successful payment",
      units: "receipt id is an opaque string",
      failureSemantics: "Duplicate payment ids return the original receipt",
      acceptanceExamples: [{ input: "payment_1", expected: "receipt_1" }],
    };
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
      interfaceContracts: [interfaceContract],
    });

    await orchestrator.startRun(workspace, state.run.runId, toolContext());

    const generation = requests.find((request) => request.requestKind === "change_generation");
    expect(generation?.input).toMatchObject({
      nodeTaskContext: {
        taskId: state.run.runId,
        interfaceContracts: [interfaceContract],
      },
    });
  });

  it("fails the run and produces no diff for malformed model output", async () => {
    const rejectedOutputs = [
      "not valid json SECRET_REJECTED_ONE",
      "still not valid json SECRET_REJECTED_TWO",
    ];
    const { orchestrator, workspace, requests } = createModelOrchestrator(
      rejectedOutputs.map((output) => ({ output })),
    );
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
    });

    await expect(orchestrator.startRun(workspace, state.run.runId, toolContext())).rejects.toMatchObject({
      code: "agent_orchestration_failed",
    });

    expect(state.status).toBe("error");
    expect(state.run.status).toBe("error");
    expect(state.diff).toBeUndefined();
    expect(state.events.some((event) => event.type === "diff_ready")).toBe(false);
    expect(state.events.some((event) => event.type === "step_failed")).toBe(true);
    expect(requests).toHaveLength(3);
    expect(requests[2]?.input).toMatchObject({
      generationRetry: { reason: "malformed_json" },
    });
    const serializedEvents = JSON.stringify(state.events);
    expect(serializedEvents).toContain("retry (malformed JSON)");
    expect(serializedEvents).not.toContain("SECRET_REJECTED_ONE");
    expect(serializedEvents).not.toContain("SECRET_REJECTED_TWO");
  });

  it("materializes a messy reasoning-model search/replace response", async () => {
    const replacement = "UPDATED { \"quoted\" } with `code`";
    const modelJson = JSON.stringify({
      summary: "Update the selected marker",
      path: "app/login/page.tsx",
      edits: [{ search: "SELECTED_CONTEXT_MARKER", replace: replacement }],
    });
    const output = `<think>private provider trace</think>\nHere is the result:\n\`\`\`json\n${modelJson}\n\`\`\``;
    const { orchestrator, workspace, requests } = createModelOrchestrator(output);
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
    });

    await orchestrator.startRun(workspace, state.run.runId, toolContext());

    expect(state.diff).toMatchObject({
      summary: "Update the selected marker",
      files: [{
        path: "app/login/page.tsx",
        changeType: "modify",
        before: "SELECTED_CONTEXT_MARKER",
        after: replacement,
      }],
    });
    expect(requests).toHaveLength(3);
    expect(requests[1]?.systemPrompt).toContain('"after"');
    expect(requests[1]?.systemPrompt).toContain("Return exactly one JSON object");
    const serializedEvents = JSON.stringify(state.events);
    expect(serializedEvents).not.toContain("private provider trace");
    expect(serializedEvents).not.toContain("SELECTED_CONTEXT_MARKER");
    expect(serializedEvents).not.toContain(replacement);
  });

  it("materializes generate-proposal JSON delivered only in provider reasoning", async () => {
    const modelJson = JSON.stringify({
      summary: "Update the selected marker",
      path: "app/login/page.tsx",
      edits: [{ search: "SELECTED_CONTEXT_MARKER", replace: "REASONING_ONLY_MARKER" }],
    });
    const { orchestrator, workspace } = createModelOrchestrator({
      output: "",
      reasoning: modelJson,
    });
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
    });

    await orchestrator.startRun(workspace, state.run.runId, toolContext());

    expect(state.diff?.files[0]).toMatchObject({
      before: "SELECTED_CONTEXT_MARKER",
      after: "REASONING_ONLY_MARKER",
    });
  });

  it("uses valid generate-proposal JSON from reasoning when output JSON has the wrong shape", async () => {
    const modelJson = JSON.stringify({
      summary: "Update the selected marker",
      path: "app/login/page.tsx",
      edits: [{ search: "SELECTED_CONTEXT_MARKER", replace: "REASONING_FALLBACK_MARKER" }],
    });
    const wrongShape = JSON.stringify({
      path: "app/login/page.tsx",
      objective: "Wrong shape object in answer output",
      targetDescription: "Not a diff payload",
      anchors: ["selected login marker"],
      constraints: ["Keep the change inside the selected file"],
      acceptanceCriteria: ["The requested login behavior is updated"],
      rationale: "This is a locate-plan shape, not generate diff.",
    });
    const { orchestrator, workspace } = createModelOrchestrator({
      output: wrongShape,
      reasoning: modelJson,
    });
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
    });

    await orchestrator.startRun(workspace, state.run.runId, toolContext());

    expect(state.diff?.files[0]).toMatchObject({
      before: "SELECTED_CONTEXT_MARKER",
      after: "REASONING_FALLBACK_MARKER",
    });
  });

  it("retries malformed output once and stores only the valid materialized diff", async () => {
    const valid = JSON.stringify({
      summary: "Retry succeeded",
      path: "app/login/page.tsx",
      edits: [{
        search: "SELECTED_CONTEXT_MARKER",
        replace: "RETRIED_CONTEXT_MARKER",
      }],
    });
    const { orchestrator, workspace, requests } = createModelOrchestrator([
      { output: "malformed SECRET_FIRST_ATTEMPT" },
      { output: valid },
    ]);
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
    });

    await orchestrator.startRun(workspace, state.run.runId, toolContext());

    expect(requests).toHaveLength(4);
    expect(requests[2]?.input).toMatchObject({
      generationRetry: { reason: "malformed_json" },
    });
    expect(JSON.stringify(requests[2]?.input)).not.toContain("SECRET_FIRST_ATTEMPT");
    expect(state.diff?.files[0]).toMatchObject({
      before: "SELECTED_CONTEXT_MARKER",
      after: "RETRIED_CONTEXT_MARKER",
    });
    expect(state.events.filter((event) => event.type === "diff_ready")).toHaveLength(1);
  });

  it("rejects a modify proposal whose materialized UTF-8 output exceeds the file cap", async () => {
    const oversized = "x".repeat(CREATE_FILE_MAX_BYTES + 1);
    const output = JSON.stringify({
      summary: "Oversized replacement",
      path: "app/login/page.tsx",
      edits: [{ search: "SELECTED_CONTEXT_MARKER", replace: oversized }],
    });
    const { orchestrator, workspace } = createModelOrchestrator(output);
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
    });

    await expect(orchestrator.startRun(workspace, state.run.runId, toolContext()))
      .rejects.toMatchObject({
        code: "agent_orchestration_failed",
        details: { lastFailureCategory: "output_too_large" },
      });
    expect(state.diff).toBeUndefined();
  });

  it("retries a truncated generate-proposal response with a larger token allowance", async () => {
    const valid = JSON.stringify({
      summary: "Truncation retry succeeded",
      path: "app/login/page.tsx",
      edits: [{ search: "SELECTED_CONTEXT_MARKER", replace: "COMPLETE_MARKER" }],
    });
    const { orchestrator, workspace, requests } = createModelOrchestrator([
      { output: "partial", finishReason: "length" },
      { output: valid, finishReason: "stop" },
    ]);
    workspace.settings = ProjectOSSettingsSchema.parse({
      ...workspace.settings,
      execution: {
        ...workspace.settings.execution,
        thinkingDepth: "medium",
      },
    });
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
    });

    await orchestrator.startRun(workspace, state.run.runId, toolContext());

    expect(requests.map((request) => request.maxOutputTokens)).toEqual([4096, 8192, 16_384, 8192]);
    expect(requests[1]?.thinkingDepth).toBe("off");
    expect(requests[2]?.thinkingDepth).toBe("off");
    expect(requests[2]?.input).toMatchObject({
      generationRetry: { reason: "response_truncated" },
    });
    expect(state.diff?.files[0]?.after).toBe("COMPLETE_MARKER");
  });

  it("retries a generate-proposal that echoed the after placeholder instead of source", async () => {
    const stub = JSON.stringify({
      summary: "...",
      path: "app/login/page.tsx",
      after: "<complete modified file contents>",
    });
    const valid = JSON.stringify({
      summary: "Placeholder retry succeeded",
      path: "app/login/page.tsx",
      after: "COMPLETE_MARKER",
    });
    const { orchestrator, workspace, requests } = createModelOrchestrator([
      { output: stub, finishReason: "length" },
      { output: valid, finishReason: "stop" },
    ]);
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
    });

    await orchestrator.startRun(workspace, state.run.runId, toolContext());

    expect(requests[2]?.input).toMatchObject({
      generationRetry: { reason: "response_truncated" },
    });
    expect(state.diff?.files[0]?.after).toBe("COMPLETE_MARKER");
  });

  it("applies non-overlapping edits against the original and allows an empty replacement", async () => {
    const output = JSON.stringify({
      summary: "Edit and delete exact spans",
      path: "app/login/page.tsx",
      edits: [
        { search: "omega", replace: "" },
        { search: "alpha", replace: "A" },
      ],
    });
    const { orchestrator, workspace } = createModelOrchestrator(output);
    const bundle = localContextBundle(workspace);
    const selected = bundle.fileManifest.find((file) => file.relationship === "selected")!;
    selected.content = "alpha middle omega";
    selected.byteLength = new TextEncoder().encode(selected.content).byteLength;
    selected.includedByteLength = selected.byteLength;
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: bundle,
    });

    await orchestrator.startRun(workspace, state.run.runId, toolContext());

    expect(state.diff?.files[0]).toMatchObject({
      before: "alpha middle omega",
      after: "A middle ",
    });
  });

  it("keeps the bound snapshot as before and lets apply reject a concurrent edit", async () => {
    const tempRoot = mkdtempSync(join(tmpdir(), "projectos-generation-stale-"));
    temporaryRoots.push(tempRoot);
    const workspaceRoot = join(tempRoot, "sample-graph-saas");
    copySampleTree(sampleWorkspaceRoot, workspaceRoot);
    rmSync(join(workspaceRoot, ".projectos", "settings.json"), { force: true });
    const relativePath = "app/login/page.tsx";
    const targetPath = join(workspaceRoot, relativePath);
    const original = readFileSync(targetPath, "utf8");
    const concurrent = `${original}\n// concurrent user edit\n`;
    const output = JSON.stringify({
      summary: "Generate from the bound snapshot",
      path: relativePath,
      edits: [{
        search: original,
        replace: `${original}\n// model edit\n`,
      }],
    });
    const { orchestrator, workspace } = createModelOrchestrator(
      [{
        output,
        beforeReturn: () => writeFileSync(targetPath, concurrent, "utf8"),
      }],
      [],
      workspaceRoot,
    );
    const bundle = localContextBundle(workspace);
    const selected = bundle.fileManifest.find((file) => file.relationship === "selected")!;
    selected.content = original;
    selected.byteLength = new TextEncoder().encode(original).byteLength;
    selected.includedByteLength = selected.byteLength;
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: bundle,
    });

    await orchestrator.startRun(workspace, state.run.runId, toolContext());

    expect(state.diff?.files[0]?.before).toBe(original);
    expect(readFileSync(targetPath, "utf8")).toBe(concurrent);
    const api = new ProjectOSLocalApi({ sampleWorkspaceRoot: workspaceRoot });
    await api.openSampleWorkspace();
    const generatedApplyApi = api as unknown as {
      commitGeneratedDiffTransaction(
        runId: string,
        diff: GeneratedDiff,
        run: typeof state.run,
      ): Promise<unknown>;
    };
    await expect(generatedApplyApi.commitGeneratedDiffTransaction(
      state.run.runId,
      state.diff!,
      state.run,
    )).rejects.toMatchObject({ code: "diff_stale" });
    expect(readFileSync(targetPath, "utf8")).toBe(concurrent);
  });

  it.each([
    [
      "absent search",
      "SELECTED_CONTEXT_MARKER",
      [{ search: "MISSING_MARKER", replace: "new" }],
      "search_absent",
    ],
    [
      "ambiguous search",
      "repeat repeat",
      [{ search: "repeat", replace: "new" }],
      "search_ambiguous",
    ],
    [
      "overlapping edits",
      "abcdef",
      [
        { search: "abc", replace: "first" },
        { search: "cde", replace: "second" },
      ],
      "overlapping_edits",
    ],
    [
      "no effective change",
      "same",
      [{ search: "same", replace: "same" }],
      "no_effect",
    ],
  ])("fails closed for %s", async (_label, snapshot, edits, category) => {
    const output = JSON.stringify({
      summary: "Invalid exact edits",
      path: "app/login/page.tsx",
      edits,
    });
    const { orchestrator, workspace, requests } = createModelOrchestrator(output);
    const bundle = localContextBundle(workspace);
    const selected = bundle.fileManifest.find((file) => file.relationship === "selected")!;
    selected.content = snapshot;
    selected.byteLength = new TextEncoder().encode(snapshot).byteLength;
    selected.includedByteLength = selected.byteLength;
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: bundle,
    });

    await expect(orchestrator.startRun(workspace, state.run.runId, toolContext()))
      .rejects.toMatchObject({
        code: "agent_orchestration_failed",
        details: {
          failureCategory: "retry_also_invalid",
          lastFailureCategory: category,
        },
      });

    expect(requests).toHaveLength(3);
    expect(state.diff).toBeUndefined();
    expect(state.events.some((event) => event.type === "diff_ready")).toBe(false);
  });

  it("reports verification as not_run without displaying a completed verify step", async () => {
    const output = JSON.stringify({
      summary: "Valid generated change",
      files: [{
        path: "app/login/page.tsx",
        changeType: "modify",
        after: "export default function Login() { return null; }\n",
      }],
    });
    const { orchestrator, workspace } = createModelOrchestrator(output);
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
    });

    await orchestrator.startRun(workspace, state.run.runId, toolContext());

    const verification = state.events.find(
      (event) => event.type === "verification_completed",
    );
    expect(state.diff).toBeDefined();
    expect(verification?.payload).toEqual({ status: "not_run" });
    expect(
      state.events.some(
        (event) =>
          event.type === "verification_completed" &&
          event.payload?.status === "passed",
      ),
    ).toBe(false);
    expect(
      state.events.some(
        (event) => event.step?.kind === "verify",
      ),
    ).toBe(false);
  });

  it("rejects a connected-file modification with a scope violation and stores no diff", async () => {
    const output = JSON.stringify({
      summary: "Out-of-scope generated change",
      files: [{
        path: "lib/auth.ts",
        changeType: "modify",
        after: "export const connected = 'must not change';\n",
      }],
    });
    const { orchestrator, workspace, requests } = createModelOrchestrator(output);
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
    });

    await expect(
      orchestrator.startRun(workspace, state.run.runId, toolContext()),
    ).rejects.toMatchObject({
      code: "diff_scope_violation",
      details: {
        failureCategory: "wrong_path_or_scope",
        toolResult: { tool: "apply_diff", ok: false, exitCode: null },
      },
    });

    expect(state.status).toBe("error");
    expect(state.run.status).toBe("error");
    expect(state.diff).toBeUndefined();
    expect(state.events.some((event) => event.type === "diff_ready")).toBe(false);
    expect(state.events.some((event) =>
      event.type === "step_failed" &&
      JSON.stringify(event).includes("wrong path or scope"),
    )).toBe(true);
    expect(requests).toHaveLength(2);
  });

  it("ignores configured stepSequence and runs only the server-defined live phases", async () => {
    const output = JSON.stringify({
      summary: "Scoped request trace",
      files: [{
        path: "app/login/page.tsx",
        changeType: "modify",
        after: "export default function Login() { return null; }\n",
      }],
    });
    const { orchestrator, workspace, requests } = createModelOrchestrator(
      output,
      ["understand", "retrieve_context", "plan", "generate_diff", "verify"],
    );
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
    });

    await orchestrator.startRun(workspace, state.run.runId, toolContext());

    expect(requests).toHaveLength(3);
    expect(state.events.filter((event) => event.type === "model_request")).toHaveLength(3);
    expect(
      state.events
        .filter((event) => event.type === "step_started")
        .map((event) => event.step?.kind),
    ).toEqual(["context_prepared", "locate_plan", "generate_proposal", "validate_proposal"]);
    expect(
      state.events.find(
        (event) => event.type === "step_started" &&
          event.step?.kind === "generate_proposal",
      )?.step?.relatedFiles,
    ).toEqual(["app/login/page.tsx"]);
    expect(
      state.events
        .filter((event) => event.type === "step_completed")
        .map((event) => event.step?.kind),
    ).toEqual(["context_prepared", "locate_plan", "generate_proposal", "validate_proposal"]);
    expect(state.run.status).toBe("awaiting_review");
  });

  it("runs locate and edit as distinct model phases and binds actions to their real phase", async () => {
    const output = JSON.stringify({
      summary: "Apply the planned login update",
      path: "app/login/page.tsx",
      edits: [{ search: "SELECTED_CONTEXT_MARKER", replace: "PLANNED_CONTEXT_MARKER" }],
    });
    const { orchestrator, workspace, requests } = createModelOrchestrator(output);
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
    });

    await orchestrator.startRun(workspace, state.run.runId, toolContext());

    expect(requests).toHaveLength(3);
    expect(requests[0]?.input).toMatchObject({ mode: "locate_plan", writeCapability: false });
    expect(requests[1]?.input).toMatchObject({
      fileEditPlan: {
        path: "app/login/page.tsx",
        objective: "Update the selected login behavior",
        targetDescription: "The exact selected marker in the login page",
      },
    });
    const steps = state.events
      .filter((event) => event.type === "step_started")
      .map((event) => event.step!);
    expect(steps.map((step) => step.kind)).toEqual([
      "context_prepared",
      "locate_plan",
      "generate_proposal",
      "validate_proposal",
    ]);
    const locateStep = steps[1]!;
    const generateStep = steps[2]!;
    expect(state.events.find((event) => event.type === "edit_plan_created")).toMatchObject({
      phaseId: locateStep.id,
      payload: {
        path: "app/login/page.tsx",
        objective: "Update the selected login behavior",
        anchors: ["selected login marker"],
        acceptanceCriteria: ["The requested login behavior is updated"],
        rationale: "The selected file directly owns the requested behavior.",
        changeRequired: true,
      },
    });
    expect(state.events.filter((event) => event.type === "model_request")).toEqual([
      expect.objectContaining({ phaseId: locateStep.id, payload: expect.objectContaining({ stage: "locate" }) }),
      expect.objectContaining({ phaseId: generateStep.id, payload: expect.objectContaining({ stage: "edit" }) }),
      expect.objectContaining({ payload: expect.objectContaining({ stage: "validate" }) }),
    ]);
    expect(state.events.find((event) => event.type === "decision_summary")?.phaseId)
      .toBe(generateStep.id);
    expect(state.events.find((event) => event.type === "diff_proposed")?.phaseId)
      .toBe(generateStep.id);
    expect(() => orchestrator.requireValidatedProposal(state.run.runId, state.diff!))
      .not.toThrow();
    expect(() => orchestrator.requireValidatedProposal(state.run.runId, {
      ...state.diff!,
      summary: "Mutated after validation",
    })).toThrowError(expect.objectContaining({ code: "proposal_validation_failed" }));
    expect(JSON.stringify(state.events)).not.toContain("constraints");
    expect(JSON.stringify(state.events)).not.toContain("targetDescription");
  });

  it("completes a modify run without generating a diff when the locate plan marks changeRequired false", async () => {
    const { orchestrator, workspace, requests } = createModelOrchestrator(
      JSON.stringify({
        summary: "should not be used",
        path: "app/login/page.tsx",
        edits: [{ search: "unused", replace: "unused" }],
      }),
      [],
      sampleWorkspaceRoot,
      [{
        output: validFileEditPlanOutput({
          changeRequired: false,
          rationale: "The selected file already satisfies every acceptance criterion.",
        }),
      }],
    );
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
    });

    await orchestrator.startRun(workspace, state.run.runId, toolContext());

    expect(requests).toHaveLength(1);
    expect(requests[0]?.input).toMatchObject({ mode: "locate_plan", writeCapability: false });
    expect(
      state.events
        .filter((event) => event.type === "step_started")
        .map((event) => event.step?.kind),
    ).toEqual(["context_prepared", "locate_plan", "generate_proposal", "validate_proposal"]);
    expect(
      state.events
        .filter((event) => event.type === "step_completed")
        .map((event) => event.step?.kind),
    ).toEqual(["context_prepared", "locate_plan", "generate_proposal", "validate_proposal"]);
    expect(state.events.some((event) => event.type === "diff_ready")).toBe(false);
    expect(state.run.status).toBe("complete");
    expect(state.diff?.files[0]).toMatchObject({
      path: "app/login/page.tsx",
      changeType: "modify",
      before: expect.any(String),
      after: expect.any(String),
    });
    expect(state.diff?.files[0]?.before).toBe(state.diff?.files[0]?.after);
    expect(state.validationResult?.verdict).toBe("valid");
    expect(
      state.events.find((event) => event.type === "run_completed")?.payload,
    ).toMatchObject({ outcome: "no_change_required" });
  });

  it("retries an invalid locate plan once without echoing the rejected response", async () => {
    const output = JSON.stringify({
      summary: "Use the recovered plan",
      path: "app/login/page.tsx",
      edits: [{ search: "SELECTED_CONTEXT_MARKER", replace: "RECOVERED_MARKER" }],
    });
    const { orchestrator, workspace, requests } = createModelOrchestrator(
      output,
      [],
      sampleWorkspaceRoot,
      [
        { output: "not-json SECRET_REJECTED_PLAN" },
        { output: validFileEditPlanOutput() },
      ],
    );
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
    });

    await orchestrator.startRun(workspace, state.run.runId, toolContext());

    expect(requests).toHaveLength(4);
    expect(requests[1]?.input).toMatchObject({
      planRetry: { reason: "malformed_json" },
    });
    expect(JSON.stringify(requests[1])).not.toContain("SECRET_REJECTED_PLAN");
    expect(JSON.stringify(state.events)).not.toContain("SECRET_REJECTED_PLAN");
    expect(state.diff?.files[0]?.after).toBe("RECOVERED_MARKER");
  });

  it("fails the locate phase after two invalid plans and never generates a diff", async () => {
    const { orchestrator, workspace, requests } = createModelOrchestrator(
      JSON.stringify({
        summary: "Must never be requested",
        path: "app/login/page.tsx",
        edits: [{ search: "SELECTED_CONTEXT_MARKER", replace: "UNREACHABLE" }],
      }),
      [],
      sampleWorkspaceRoot,
      [{ output: "bad-plan-one" }, { output: "bad-plan-two" }],
    );
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
    });

    await expect(orchestrator.startRun(workspace, state.run.runId, toolContext()))
      .rejects.toMatchObject({
        code: "agent_orchestration_failed",
        details: {
          failureCategory: "retry_also_invalid",
          lastFailureCategory: "malformed_json",
        },
      });

    expect(requests).toHaveLength(2);
    expect(state.diff).toBeUndefined();
    expect(state.events.filter((event) => event.type === "model_request").map((event) =>
      event.payload?.stage,
    )).toEqual(["locate", "locate"]);
    expect(state.events.find((event) => event.type === "step_failed")?.step?.kind)
      .toBe("locate_plan");
    expect(state.events.some((event) => event.type === "edit_plan_created")).toBe(false);
  });

  it("rejects a locate plan for another path without retrying or generating", async () => {
    const { orchestrator, workspace, requests } = createModelOrchestrator(
      "unused generation response",
      [],
      sampleWorkspaceRoot,
      [{ output: validFileEditPlanOutput({ path: "lib/auth.ts" }) }],
    );
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
    });

    await expect(orchestrator.startRun(workspace, state.run.runId, toolContext()))
      .rejects.toMatchObject({
        code: "diff_scope_violation",
        details: { failureCategory: "wrong_path_or_scope" },
      });

    expect(requests).toHaveLength(1);
    expect(state.diff).toBeUndefined();
    expect(state.events.some((event) => event.type === "edit_plan_created")).toBe(false);
  });

  it("keeps provider reasoning in the transient channel and out of durable events", async () => {
    const tempRoot = mkdtempSync(join(tmpdir(), "projectos-transient-reasoning-"));
    temporaryRoots.push(tempRoot);
    const workspaceRoot = join(tempRoot, "sample-graph-saas");
    copySampleTree(sampleWorkspaceRoot, workspaceRoot);
    rmSync(join(workspaceRoot, ".projectos", "settings.json"), { force: true });
    const output = JSON.stringify({
      summary: "Reasoned scoped update",
      path: "app/login/page.tsx",
      edits: [{ search: "SELECTED_CONTEXT_MARKER", replace: "REASONED_MARKER" }],
    });
    const { orchestrator, workspace } = createModelOrchestrator(
      [{ output, reasoning: "Generate safely with Bearer edit-secret" }],
      [],
      workspaceRoot,
      [{
        output: validFileEditPlanOutput(),
        reasoning: "Locate safely with Bearer locate-secret",
      }],
      "filesystem",
      [{
        output: validProposalValidationOutput(),
        reasoning: "Validate safely with Bearer validation-secret",
      }],
    );
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
    });
    const received: typeof state.transientTraces = [];
    const unsubscribe = orchestrator.subscribeTransient(state.run.runId, (trace) => {
      received.push(trace);
    });

    await orchestrator.startRun(workspace, state.run.runId, toolContext());
    unsubscribe();

    expect(received).toHaveLength(3);
    expect(received.map((trace) => trace.phaseId)).toEqual(
      state.events
        .filter((event) => event.type === "step_started" && [
          "locate_plan",
          "generate_proposal",
          "validate_proposal",
        ].includes(event.step?.kind ?? ""))
        .map((event) => event.step!.id),
    );
    expect(received.every((trace) => trace.type === "provider_reasoning")).toBe(true);
    expect(JSON.stringify(received)).not.toContain("locate-secret");
    expect(JSON.stringify(received)).not.toContain("edit-secret");
    expect(JSON.stringify(received)).not.toContain("validation-secret");
    const durableEvents = JSON.stringify(state.events);
    expect(durableEvents).not.toContain("provider_reasoning");
    expect(durableEvents).not.toContain("Locate safely");
    expect(durableEvents).not.toContain("Generate safely");
    expect(durableEvents).not.toContain("Validate safely");
    const persistedEvents = readFileSync(
      join(workspaceRoot, ".projectos", "agent-runs", `${state.run.runId}.jsonl`),
      "utf8",
    );
    expect(persistedEvents).not.toContain("provider_reasoning");
    expect(persistedEvents).not.toContain("Locate safely");
    expect(persistedEvents).not.toContain("Generate safely");
    expect(persistedEvents).not.toContain("Validate safely");
    const replayed: typeof state.transientTraces = [];
    orchestrator.streamExistingTransientTraces(state.run.runId, (trace) => replayed.push(trace));
    expect(replayed).toEqual(received);
  });

  it("dispatches each event to a listener snapshot under re-entrant subscription", async () => {
    const { orchestrator, workspace } = createModelOrchestrator(JSON.stringify({
      summary: "Listener snapshot",
      path: "app/login/page.tsx",
      edits: [{ search: "SELECTED_CONTEXT_MARKER", replace: "LISTENER_MARKER" }],
    }));
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
    });
    let firstEventId: string | undefined;
    const lateListenerEventIds: string[] = [];
    let unsubscribeLate = () => {};
    const unsubscribeFirst = orchestrator.subscribe(state.run.runId, (event) => {
      if (firstEventId) return;
      firstEventId = event.eventId;
      unsubscribeLate = orchestrator.subscribe(state.run.runId, (lateEvent) => {
        lateListenerEventIds.push(lateEvent.eventId);
      });
    });

    await orchestrator.startRun(workspace, state.run.runId, toolContext());
    unsubscribeFirst();
    unsubscribeLate();

    expect(firstEventId).toBeDefined();
    expect(lateListenerEventIds).not.toContain(firstEventId);
    expect(lateListenerEventIds.length).toBeGreaterThan(0);
  });

  it("fails an empty greenfield schedule with a typed error before finalization", async () => {
    const { orchestrator, workspace } = createModelOrchestrator("unused");
    const internal = orchestrator as unknown as {
      greenfieldInitialization?: GreenfieldInitializationDependency;
      runGreenfieldInitialization(
        workspace: ReturnType<ProjectOSWorkspaceStore["loadWorkspace"]>,
        state: ReturnType<AgentOrchestrator["createRun"]>,
        plan: GreenfieldInitializationPlan,
      ): Promise<unknown>;
    };
    internal.greenfieldInitialization = {
      async preparePlan() { throw new Error("not reached"); },
      async createTrancheChildRuns() { throw new Error("not reached"); },
      async commitTranche() { throw new Error("not reached"); },
      async verify() { throw new Error("not reached"); },
      release() {},
    };
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
    });

    await expect(internal.runGreenfieldInitialization(
      workspace,
      state,
      { tranches: [] } as unknown as GreenfieldInitializationPlan,
    )).rejects.toMatchObject({
      code: "agent_orchestration_failed",
      message: expect.stringContaining("at least one executable tranche"),
    });
  });

  describe("verification that throws before it runs a command", () => {
    async function runAutomaticWith(verifyError: Error) {
      const automaticLeafExecution: AutomaticLeafExecutionDependency = {
        async apply(_workspace, run) {
          return {
            runId: run.runId,
            applied: true,
            filesChanged: ["app/login/page.tsx"],
            verificationStatus: "not_run",
            outcome: "applied",
            backupId: "backup-automatic",
          };
        },
        async verify() { throw verifyError; },
      };
      const { orchestrator, workspace } = createModelOrchestrator(
        JSON.stringify({
          summary: "Automatic validated change",
          path: "app/login/page.tsx",
          edits: [{ search: "SELECTED_CONTEXT_MARKER", replace: "AUTOMATIC_MARKER" }],
        }),
        [],
        sampleWorkspaceRoot,
        [{ output: validFileEditPlanOutput() }],
        "memory",
        [{ output: validProposalValidationOutput() }],
        automaticLeafExecution,
      );
      const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
        localContext: localContextBundle(workspace),
        executionPolicy: "automatic",
      });
      await orchestrator.startRun(workspace, state.run.runId, toolContext());
      return state;
    }

    it.each([
      ["verification_approval_required", "Verification commands require explicit user approval"],
      ["verification_unavailable", "Verification execution is not available in this runtime"],
      ["tool_policy_denied", "run_verification is not allowed here"],
    ] as const)("reports %s as not_run and keeps the applied change, instead of failing the run", async (code, message) => {
      const state = await runAutomaticWith(new ProjectOSError(code, message));

      expect(state.verificationResult?.status).toBe("not_run");
      expect(state.applyResult).toMatchObject({ applied: true, verificationStatus: "not_run" });
      expect(state.events.find((event) => event.type === "verification_completed")?.payload)
        .toMatchObject({ status: "not_run", message: expect.stringContaining(message.slice(0, 20)) });
      expect(state.events.some((event) => event.type === "step_failed")).toBe(false);
      expect(state.run.status).toBe("complete");
      expect(state.events.find((event) => event.type === "run_completed")?.payload)
        .not.toMatchObject({ failureReason: "verification_failed" });
    });

    it("still reports an unexpected verifier crash as a failed verification", async () => {
      const state = await runAutomaticWith(new Error("spawn ENOENT"));

      expect(state.verificationResult?.status).toBe("failed");
      expect(state.events.find((event) => event.type === "verification_completed")?.payload)
        .toMatchObject({ status: "failed" });
    });
  });

  it("automatically applies a validated proposal, reports failed verification, and completes", async () => {
    const calls: string[] = [];
    const automaticLeafExecution: AutomaticLeafExecutionDependency = {
      async apply(_workspace, run, diff) {
        calls.push(`apply:${diff.files[0]?.path}`);
        return {
          runId: run.runId,
          applied: true,
          filesChanged: ["app/login/page.tsx"],
          verificationStatus: "not_run",
          outcome: "applied",
          backupId: "backup-automatic",
        };
      },
      async verify(_workspace, run) {
        calls.push("verify");
        return { runId: run.runId, status: "failed", results: [] };
      },
    };
    const { orchestrator, workspace, scopeValidationCalls } = createModelOrchestrator(
      JSON.stringify({
        summary: "Automatic validated change",
        path: "app/login/page.tsx",
        edits: [{ search: "SELECTED_CONTEXT_MARKER", replace: "AUTOMATIC_MARKER" }],
      }),
      [],
      sampleWorkspaceRoot,
      [{ output: validFileEditPlanOutput() }],
      "memory",
      [{ output: validProposalValidationOutput() }],
      automaticLeafExecution,
    );
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
      executionPolicy: "automatic",
    });

    await orchestrator.startRun(workspace, state.run.runId, toolContext());

    expect(calls).toEqual(["apply:app/login/page.tsx", "verify"]);
    // Scope is checked when the model generates the diff, when the harness stages it
    // (the same check a runtime executor's proposal gets), and again at apply.
    expect(scopeValidationCalls).toHaveLength(3);
    expect(state.run.status).toBe("complete");
    expect(state.status).toBe("complete");
    expect(state.applyResult).toMatchObject({
      applied: true,
      backupId: "backup-automatic",
      verificationStatus: "failed",
    });
    expect(state.verificationResult?.status).toBe("failed");
    expect(
      state.events.filter((event) => event.type === "step_started").map((event) =>
        event.step?.kind,
      ),
    ).toEqual([
      "context_prepared",
      "locate_plan",
      "generate_proposal",
      "validate_proposal",
      "apply_change",
      "verify_change",
    ]);
    expect(state.events.find((event) => event.type === "apply_result")).toMatchObject({
      phaseId: `${state.run.runId}_apply_change`,
      payload: { outcome: "applied", backupId: "backup-automatic" },
    });
    expect(state.events.find((event) => event.type === "verification_completed")?.payload)
      .toMatchObject({ status: "failed" });
    expect(state.events.find((event) => event.type === "run_completed")?.payload)
      .toMatchObject({ failureReason: "verification_failed" });
    expect(state.events.find((event) => event.type === "run_completed")?.payload)
      .toMatchObject({
        runUsage: {
          backend: "model",
          usage: "reported",
          inputTokens: 3,
          outputTokens: 3,
          childRunIds: [],
        },
      });
    expect(state.events.some((event) => event.type === "step_failed")).toBe(false);
    expect(JSON.stringify(state.events)).not.toContain("repair_attempt");
  });

  it("repairs a failed verification command once inside the same write scope", async () => {
    const calls: string[] = [];
    const automaticLeafExecution: AutomaticLeafExecutionDependency = {
      async apply(_workspace, run, diff) {
        calls.push(`apply:${diff.files[0]?.after}`);
        return {
          runId: run.runId,
          applied: true,
          filesChanged: ["app/login/page.tsx"],
          verificationStatus: "not_run",
          outcome: "applied",
          backupId: calls.length === 1 ? "backup-first" : "backup-repair",
        };
      },
      async verify(_workspace, run) {
        calls.push("verify");
        const failed = calls.filter((call) => call === "verify").length === 1;
        const evidence = buildVerificationEvidence({
          runId: run.runId,
          commands: [{
            result: {
              tool: "run_verification",
              ok: !failed,
              exitCode: failed ? 1 : 0,
              summary: failed ? "Exit code 1." : "Exit code 0.",
              output: failed ? "expected marker" : "",
              truncated: false,
            },
          }],
          plannedPaths: ["app/login/page.tsx"],
          writtenPaths: ["app/login/page.tsx"],
          symbolIndexAvailable: false,
        });
        return { runId: run.runId, status: evidence.status, results: [], evidence };
      },
    };
    const { orchestrator, workspace, requests } = createModelOrchestrator(
      [
        {
          output: JSON.stringify({
            summary: "First edit",
            path: "app/login/page.tsx",
            edits: [{ search: "SELECTED_CONTEXT_MARKER", replace: "REPAIR_BASE_MARKER" }],
          }),
        },
        {
          output: JSON.stringify({
            summary: "Repair edit",
            path: "app/login/page.tsx",
            edits: [{ search: "REPAIR_BASE_MARKER", replace: "REPAIRED_MARKER" }],
          }),
        },
      ],
      [],
      sampleWorkspaceRoot,
      [{ output: validFileEditPlanOutput() }],
      "memory",
      [{ output: validProposalValidationOutput() }, { output: validProposalValidationOutput() }],
      automaticLeafExecution,
    );
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
      executionPolicy: "automatic",
    });

    await orchestrator.startRun(workspace, state.run.runId, toolContext());

    expect(calls).toEqual([
      "apply:REPAIR_BASE_MARKER",
      "verify",
      "apply:REPAIRED_MARKER",
      "verify",
    ]);
    expect(state.run.status).toBe("complete");
    expect(state.diff?.files[0]).toMatchObject({
      before: "REPAIR_BASE_MARKER",
      after: "REPAIRED_MARKER",
    });
    expect(state.applyResult).toMatchObject({
      backupId: "backup-repair",
      verificationStatus: "passed",
    });
    const generations = requests.filter((request) => request.requestKind === "change_generation");
    expect(generations).toHaveLength(2);
    expect(generations[1]?.input).toMatchObject({
      verificationRepair: {
        repair_attempt: 1,
        reason: "command_failed",
        commands: [{ summary: "Exit code 1.", output: "expected marker", exitCode: 1 }],
      },
    });
    expect(generations[1]?.systemPrompt).toContain("repair_attempt is 1");
    expect(state.events.filter((event) => event.type === "verification_completed").map((event) => event.payload))
      .toEqual([
        {
          status: "failed",
          repair_attempt: 1,
          reason: "command_failed",
          evidenceId: `evidence_${state.run.runId}`,
        },
        {
          status: "passed",
          repair_attempt: 1,
          reason: "commands_passed",
          evidenceId: `evidence_${state.run.runId}`,
        },
      ]);
    expect(state.events.find((event) => event.type === "run_completed")?.payload)
      .toMatchObject({ verificationStatus: "passed", repair_attempt: 1 });
  });

  it("stops in error when the single repair still fails verification", async () => {
    let verifyCalls = 0;
    const automaticLeafExecution: AutomaticLeafExecutionDependency = {
      async apply(_workspace, run) {
        return {
          runId: run.runId,
          applied: true,
          filesChanged: ["app/login/page.tsx"],
          verificationStatus: "not_run",
          outcome: "applied",
          backupId: "backup-still-failed",
        };
      },
      async verify(_workspace, run) {
        verifyCalls += 1;
        const evidence = buildVerificationEvidence({
          runId: run.runId,
          commands: [{
            result: {
              tool: "run_verification",
              ok: false,
              exitCode: 1,
              summary: "Exit code 1.",
              output: "still failing",
              truncated: false,
            },
          }],
          plannedPaths: ["app/login/page.tsx"],
          writtenPaths: ["app/login/page.tsx"],
          symbolIndexAvailable: false,
        });
        return { runId: run.runId, status: "failed" as const, results: [], evidence };
      },
    };
    const { orchestrator, workspace, requests } = createModelOrchestrator(
      [
        {
          output: JSON.stringify({
            summary: "First edit",
            path: "app/login/page.tsx",
            edits: [{ search: "SELECTED_CONTEXT_MARKER", replace: "REPAIR_BASE_MARKER" }],
          }),
        },
        {
          output: JSON.stringify({
            summary: "Repair edit",
            path: "app/login/page.tsx",
            edits: [{ search: "REPAIR_BASE_MARKER", replace: "STILL_FAILING_MARKER" }],
          }),
        },
      ],
      [],
      sampleWorkspaceRoot,
      [{ output: validFileEditPlanOutput() }],
      "memory",
      [{ output: validProposalValidationOutput() }],
      automaticLeafExecution,
    );
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
      executionPolicy: "automatic",
    });

    await orchestrator.startRun(workspace, state.run.runId, toolContext());

    expect(verifyCalls).toBe(2);
    expect(requests.filter((request) => request.requestKind === "change_generation")).toHaveLength(2);
    expect(state.run.status).toBe("error");
    expect(state.applyResult).toMatchObject({ applied: true, verificationStatus: "failed" });
    expect(state.events.find((event) => event.type === "run_completed")?.payload)
      .toMatchObject({ verificationStatus: "failed", repair_attempt: 1 });
  });

  it("rejects an out-of-scope repair diff and does not generate a third time", async () => {
    let applyCalls = 0;
    const automaticLeafExecution: AutomaticLeafExecutionDependency = {
      async apply(_workspace, run) {
        applyCalls += 1;
        return {
          runId: run.runId,
          applied: true,
          filesChanged: ["app/login/page.tsx"],
          verificationStatus: "not_run",
          outcome: "applied",
          backupId: "backup-scope",
        };
      },
      async verify(_workspace, run) {
        const evidence = buildVerificationEvidence({
          runId: run.runId,
          commands: [{
            result: {
              tool: "run_verification",
              ok: false,
              exitCode: 1,
              summary: "Exit code 1.",
              output: "fail",
              truncated: false,
            },
          }],
          plannedPaths: ["app/login/page.tsx"],
          writtenPaths: ["app/login/page.tsx"],
          symbolIndexAvailable: false,
        });
        return { runId: run.runId, status: "failed" as const, results: [], evidence };
      },
    };
    const { orchestrator, workspace, requests } = createModelOrchestrator(
      [
        {
          output: JSON.stringify({
            summary: "First edit",
            path: "app/login/page.tsx",
            edits: [{ search: "SELECTED_CONTEXT_MARKER", replace: "REPAIR_BASE_MARKER" }],
          }),
        },
        {
          output: JSON.stringify({
            summary: "Illegal repair",
            path: "lib/auth.ts",
            after: "CONNECTED_CONTEXT_MARKER",
          }),
        },
      ],
      [],
      sampleWorkspaceRoot,
      [{ output: validFileEditPlanOutput() }],
      "memory",
      [{ output: validProposalValidationOutput() }],
      automaticLeafExecution,
    );
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
      executionPolicy: "automatic",
    });

    await expect(orchestrator.startRun(workspace, state.run.runId, toolContext())).rejects.toMatchObject({
      code: "diff_scope_violation",
    });

    expect(applyCalls).toBe(1);
    expect(requests.filter((request) => request.requestKind === "change_generation")).toHaveLength(2);
    expect(state.run.status).toBe("error");
    expect(state.applyResult).toMatchObject({ applied: true, backupId: "backup-scope" });
    expect(state.events.some((event) =>
      event.type === "verification_completed" && event.payload?.repair_attempt === 1,
    )).toBe(true);
  });

  it("records a denied MCP call on the run without the API key", () => {
    const auditDirectory = mkdtempSync(join(tmpdir(), "pos-audit-"));
    temporaryRoots.push(auditDirectory);
    const secret = `sk-${"a".repeat(24)}`;
    const { orchestrator, workspace } = createModelOrchestrator(
      [{ output: "{}" }],
      [],
      sampleWorkspaceRoot,
      [{ output: validFileEditPlanOutput() }],
      "memory",
      [{ output: validProposalValidationOutput() }],
      undefined,
      undefined,
      auditDirectory,
    );
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
    });

    orchestrator.recordToolPolicyDecision(workspace, state.run.runId, {
      tool: "mcp_tool",
      decision: "deny",
      reason: `Denied ${secret}`,
      match: "mcp:demo:lookup",
    });

    const serialized = JSON.stringify(state.events);
    expect(serialized).toContain("\"type\":\"tool_policy_decision\"");
    expect(serialized).toContain("\"decision\":\"deny\"");
    expect(serialized).toContain("mcp:demo:lookup");
    expect(serialized).toContain("approvalId");
    expect(serialized).not.toContain(secret);
    const audit = readFileSync(join(auditDirectory, "approvals.jsonl"), "utf8");
    expect(audit).toContain("\"decision\":\"deny\"");
    expect(audit).toContain("mcp_tool");
    expect(audit).not.toContain(secret);
    expect(audit).not.toContain("Denied");
  });

  it("records mcp_tool_call action events for future Agent-run wiring", () => {
    const { orchestrator, workspace } = createModelOrchestrator(
      [{ output: "{}" }],
      [],
      sampleWorkspaceRoot,
      [{ output: validFileEditPlanOutput() }],
      "memory",
      [{ output: validProposalValidationOutput() }],
    );
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
    });
    const secret = `sk-${"b".repeat(24)}`;
    orchestrator.recordMcpToolCall(workspace, state.run.runId, {
      serverId: "docs",
      toolName: "search",
      callId: "call_1",
      status: "failed",
      durationMs: 12,
      error: `upstream ${secret}`,
    });
    const serialized = JSON.stringify(state.events);
    expect(serialized).toContain("\"type\":\"mcp_tool_call\"");
    expect(serialized).toContain("\"toolName\":\"search\"");
    expect(serialized).not.toContain(secret);
  });

  it("stops before the repair generation when the model-call budget is already spent", async () => {
    let verifyCalls = 0;
    const automaticLeafExecution: AutomaticLeafExecutionDependency = {
      async apply(_workspace, run) {
        return {
          runId: run.runId,
          applied: true,
          filesChanged: ["app/login/page.tsx"],
          verificationStatus: "not_run",
          outcome: "applied",
          backupId: "backup-budget",
        };
      },
      async verify(_workspace, run) {
        verifyCalls += 1;
        const evidence = buildVerificationEvidence({
          runId: run.runId,
          commands: [{
            result: {
              tool: "run_verification",
              ok: false,
              exitCode: 1,
              summary: "Exit code 1.",
              output: "fail",
              truncated: false,
            },
          }],
          plannedPaths: ["app/login/page.tsx"],
          writtenPaths: ["app/login/page.tsx"],
          symbolIndexAvailable: false,
        });
        return { runId: run.runId, status: "failed" as const, results: [], evidence };
      },
    };
    const { orchestrator, workspace, requests } = createModelOrchestrator(
      JSON.stringify({
        summary: "First edit",
        path: "app/login/page.tsx",
        edits: [{ search: "SELECTED_CONTEXT_MARKER", replace: "REPAIR_BASE_MARKER" }],
      }),
      [],
      sampleWorkspaceRoot,
      [{ output: validFileEditPlanOutput() }],
      "memory",
      [{ output: validProposalValidationOutput() }],
      automaticLeafExecution,
      { maxModelCalls: 3 },
    );
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
      executionPolicy: "automatic",
    });

    await expect(orchestrator.startRun(workspace, state.run.runId, toolContext())).rejects.toMatchObject({
      code: "pipeline_budget_exceeded",
    });

    expect(verifyCalls).toBe(1);
    expect(requests.filter((request) => request.requestKind === "change_generation")).toHaveLength(1);
    expect(requests).toHaveLength(3);
    expect(state.run.status).toBe("error");
    expect(state.applyResult).toMatchObject({ applied: true });
    expect(JSON.stringify(state.events)).toContain("model call budget exceeded");
  });

  it("starts a queued run at most once when duplicate callers race", async () => {
    let applyCalls = 0;
    let verifyCalls = 0;
    const automaticLeafExecution: AutomaticLeafExecutionDependency = {
      async apply(_workspace, run) {
        applyCalls += 1;
        return {
          runId: run.runId,
          applied: true,
          filesChanged: ["app/login/page.tsx"],
          verificationStatus: "not_run",
          outcome: "applied",
          backupId: "backup-single-start",
        };
      },
      async verify(_workspace, run) {
        verifyCalls += 1;
        return { runId: run.runId, status: "passed", results: [] };
      },
    };
    const { orchestrator, workspace } = createModelOrchestrator(
      JSON.stringify({
        summary: "Apply exactly once",
        path: "app/login/page.tsx",
        edits: [{ search: "SELECTED_CONTEXT_MARKER", replace: "SINGLE_START_MARKER" }],
      }),
      [],
      sampleWorkspaceRoot,
      [{ output: validFileEditPlanOutput() }],
      "memory",
      [{ output: validProposalValidationOutput() }],
      automaticLeafExecution,
    );
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
      executionPolicy: "automatic",
    });

    await Promise.all([
      orchestrator.startRun(workspace, state.run.runId, toolContext()),
      orchestrator.startRun(workspace, state.run.runId, toolContext()),
    ]);

    expect(applyCalls).toBe(1);
    expect(verifyCalls).toBe(1);
    expect(state.events.filter((event) => event.type === "run_started")).toHaveLength(1);
    expect(state.events.filter((event) => event.type === "apply_result")).toHaveLength(1);
  });

  it("keeps a gateway time-limit requestId on the run and marks model_error", async () => {
    const { orchestrator, workspace } = createModelOrchestrator(
      JSON.stringify({
        summary: "Should not generate",
        path: "app/login/page.tsx",
        edits: [{ search: "SELECTED_CONTEXT_MARKER", replace: "MUST_NOT_APPLY" }],
      }),
      [],
      sampleWorkspaceRoot,
      [{
        output: validFileEditPlanOutput(),
        beforeReturn: () => {
          throw new ProjectOSError(
            "external_agent_failed",
            "Model exceeded the 0ms time limit",
            { details: { requestId: "req_timeout" } },
          );
        },
      }],
    );
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
      executionPolicy: "automatic",
    });

    await expect(orchestrator.startRun(workspace, state.run.runId, toolContext()))
      .rejects.toMatchObject({ code: "external_agent_failed" });

    const modelEvents = state.events.filter((event) => event.type === "model_request");
    expect(modelEvents).toHaveLength(1);
    expect(modelEvents[0]?.payload).toMatchObject({
      requestId: "req_timeout",
      status: "failed",
      backend: "model",
      usage: "missing",
      tokenUsage: { input: 0, output: 0 },
    });
    expect(state.events.find((event) => event.type === "step_failed")?.payload)
      .toMatchObject({ failureReason: "model_error" });
    expect(state.events.some((event) => event.type === "run_cancelled")).toBe(false);
  });

  it.each(["delete", "clear-project"] as const)(
    "cancels in-flight model work on %s and never reaches apply",
    async (mode) => {
      let applyCalls = 0;
      let cancelRun = () => {};
      const automaticLeafExecution: AutomaticLeafExecutionDependency = {
        async apply() {
          applyCalls += 1;
          throw new Error("cancelled work must not apply");
        },
        async verify(_workspace, run) {
          return { runId: run.runId, status: "not_run", results: [] };
        },
      };
      const { orchestrator, workspace } = createModelOrchestrator(
        JSON.stringify({
          summary: "Cancelled proposal",
          path: "app/login/page.tsx",
          edits: [{ search: "SELECTED_CONTEXT_MARKER", replace: "MUST_NOT_APPLY" }],
        }),
        [],
        sampleWorkspaceRoot,
        [{
          output: validFileEditPlanOutput(),
          beforeReturn: () => cancelRun(),
        }],
        "memory",
        [{ output: validProposalValidationOutput() }],
        automaticLeafExecution,
      );
      const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
        localContext: localContextBundle(workspace),
        executionPolicy: "automatic",
      });
      cancelRun = mode === "delete"
        ? () => orchestrator.deleteRun(state.run.runId)
        : () => orchestrator.clearProjectRuns(workspace.project.projectId);

      await expect(orchestrator.startRun(workspace, state.run.runId, toolContext()))
        .resolves.toBeUndefined();

      expect(applyCalls).toBe(0);
      expect(orchestrator.getRun(state.run.runId)).toBeUndefined();
    },
  );

  it("uses UUID-backed run, event, and transient-trace identifiers", async () => {
    const { orchestrator, workspace } = createModelOrchestrator(
      [{
        output: JSON.stringify({
          summary: "UUID proposal",
          path: "app/login/page.tsx",
          edits: [{ search: "SELECTED_CONTEXT_MARKER", replace: "UUID_MARKER" }],
        }),
        reasoning: "Generate with a unique trace",
      }],
      [],
      sampleWorkspaceRoot,
      [{ output: validFileEditPlanOutput(), reasoning: "Locate with a unique trace" }],
      "memory",
      [{ output: validProposalValidationOutput(), reasoning: "Validate with a unique trace" }],
    );
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
    });

    await orchestrator.startRun(workspace, state.run.runId, toolContext());

    const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
    expect(state.run.runId).toMatch(new RegExp(`^run_${uuid}$`, "i"));
    expect(state.events.every((event) =>
      new RegExp(`^evt_${uuid}$`, "i").test(event.eventId)
    )).toBe(true);
    expect(state.transientTraces.every((trace) =>
      new RegExp(`^trace_${uuid}$`, "i").test(trace.traceId)
    )).toBe(true);
    expect(new Set(state.events.map((event) => event.eventId)).size).toBe(state.events.length);
    expect(new Set(state.transientTraces.map((trace) => trace.traceId)).size)
      .toBe(state.transientTraces.length);
  });

  it("bounds event replay and evicts the oldest terminal run histories", () => {
    const { orchestrator, workspace } = createModelOrchestrator("unused");
    const active = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
    });
    for (let index = 0; index < 600; index += 1) {
      orchestrator.recordVerificationResult(
        workspace,
        active.run.runId,
        `check-${index}`,
        "passed",
      );
    }
    expect(active.events).toHaveLength(512);

    const terminalRunIds: string[] = [];
    for (let index = 0; index < 140; index += 1) {
      const state = orchestrator.createRun(workspace, {
        ...refinement(),
        id: `retention_${index}`,
      }, "feature_change", {
        localContext: localContextBundle(workspace),
      });
      terminalRunIds.push(state.run.runId);
      orchestrator.failRun(workspace, state.run.runId, new Error(`terminal-${index}`));
    }

    expect(orchestrator.getRun(terminalRunIds[0]!)).toBeUndefined();
    expect(orchestrator.getRun(terminalRunIds.at(-1)!)).toBeDefined();
    expect(orchestrator.getRun(active.run.runId)).toBe(active);
  });

  it("keeps the in-memory event prefix consistent when audit persistence fails post-commit", async () => {
    const persistedEventIds: string[] = [];
    let applyCalls = 0;
    const persistence: AgentRunEventPersistence = {
      append(_workspace, event) {
        if (event.type === "apply_result") {
          throw new Error("simulated audit disk failure");
        }
        persistedEventIds.push(event.eventId);
      },
    };
    const automaticLeafExecution: AutomaticLeafExecutionDependency = {
      async apply(_workspace, run) {
        applyCalls += 1;
        return {
          runId: run.runId,
          applied: true,
          filesChanged: ["app/login/page.tsx"],
          verificationStatus: "not_run",
          outcome: "applied",
          backupId: "backup-persistence-failure",
        };
      },
      async verify(_workspace, run) {
        return { runId: run.runId, status: "passed", results: [] };
      },
    };
    const { orchestrator, workspace } = createModelOrchestrator(
      JSON.stringify({
        summary: "Persisted-prefix proposal",
        path: "app/login/page.tsx",
        edits: [{ search: "SELECTED_CONTEXT_MARKER", replace: "PERSISTED_PREFIX" }],
      }),
      [],
      sampleWorkspaceRoot,
      [{ output: validFileEditPlanOutput() }],
      persistence,
      [{ output: validProposalValidationOutput() }],
      automaticLeafExecution,
    );
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
      executionPolicy: "automatic",
    });

    await expect(orchestrator.startRun(workspace, state.run.runId, toolContext()))
      .resolves.toBeUndefined();

    expect(applyCalls).toBe(1);
    expect(state.run.status).toBe("complete");
    expect(state.applyResult?.outcome).toBe("applied");
    expect(state.events.map((event) => event.eventId)).toEqual(persistedEventIds);
    expect(state.events.some((event) => event.type === "apply_result")).toBe(false);
    expect(state.events.some((event) => event.type === "run_completed")).toBe(false);
  });

  it("stops recursive leaf expansion before creating or running all over-cap descendants", async () => {
    const harness = createHierarchyBudgetHarness("leaf-cap");

    await expect(
      harness.orchestrator.startRun(harness.workspace, harness.root.run.runId),
    ).rejects.toMatchObject({ code: "agent_orchestration_failed" });

    expect(harness.counters.leafChildrenCreated).toBeLessThan(40);
    expect(harness.counters.leafChildrenCreated).toBeLessThanOrEqual(32);
    expect(harness.counters.leafRunsStarted).toBeLessThanOrEqual(32);
    expect(JSON.stringify(harness.allEvents())).toContain("32-file");
  });

  it("stops recursive planner expansion before creating all over-cap descendants", async () => {
    const harness = createHierarchyBudgetHarness("planner-cap");

    await expect(
      harness.orchestrator.startRun(harness.workspace, harness.root.run.runId),
    ).rejects.toMatchObject({ code: "agent_orchestration_failed" });

    expect(harness.counters.plannerChildrenCreated).toBeLessThan(72);
    expect(harness.counters.plannerChildrenCreated).toBeLessThanOrEqual(63);
    expect(JSON.stringify(harness.allEvents())).toContain("64-planner");
  });

  it("starts dependent graph tasks after their producer and shares the same interface contract", async () => {
    const harness = createHierarchyBudgetHarness("dependency-contract");

    await harness.orchestrator.startRun(harness.workspace, harness.root.run.runId);

    const rootChildStarts = harness.root.events.flatMap((event) =>
      event.type === "child_run_started" ? [event.payload.taskId] : []);
    const producerTaskId = harness.root.hierarchyPlan!.tasks[0]!.taskId;
    const consumerTaskId = harness.root.hierarchyPlan!.tasks[1]!.taskId;
    const producerCompleted = harness.root.events.findIndex((event) =>
      event.type === "child_run_completed" && event.payload.taskId === producerTaskId);
    const consumerStarted = harness.root.events.findIndex((event) =>
      event.type === "child_run_started" && event.payload.taskId === consumerTaskId);
    const directChildren = harness.allStates().filter((state) => state.run.parentRunId === harness.root.run.runId);

    expect(harness.root.hierarchyPlan?.tasks.map((task) => task.dependencyTaskIds)).toEqual([[], [producerTaskId]]);
    expect(harness.root.hierarchyPlan?.contracts).toHaveLength(1);
    const contractId = harness.root.hierarchyPlan!.contracts![0]!.contractId;
    expect(harness.root.interfaceContracts?.map((item) => item.contractId)).toEqual([contractId]);
    expect(rootChildStarts.slice(0, 2)).toEqual([producerTaskId, consumerTaskId]);
    expect(producerCompleted).toBeGreaterThanOrEqual(0);
    expect(consumerStarted).toBeGreaterThan(producerCompleted);
    expect(directChildren).toHaveLength(2);
    expect(directChildren.map((child) => child.interfaceContracts?.map((item) => item.contractId)))
      .toEqual([[contractId], [contractId]]);
  });

  describe("a plan whose interface contract uses a kind the schema does not know", () => {
    it("tells the planner which kinds exist, and on retry which field was wrong", async () => {
      // Observed live: the model wrote identity.kind "function" (the prompt only showed "endpoint"),
      // the plan was rejected as an "invalid plan shape", and the retry was told nothing more, so it
      // repeated the mistake and the whole cross-component run failed.
      const harness = createHierarchyBudgetHarness("contract-kind-retry");

      await harness.orchestrator.startRun(harness.workspace, harness.root.run.runId);

      const [first, retry] = harness.planRequests;
      expect(first?.systemPrompt).toMatch(/identity\.kind is exactly one of "symbol".*"endpoint".*"message"/u);
      expect(first?.planRetry).toBeUndefined();
      expect(retry?.planRetry).toMatchObject({ reason: "invalid_plan_shape" });
      expect(JSON.stringify(retry?.planRetry)).toMatch(/contracts\.0\.identity\.kind/u);
      expect(JSON.stringify(retry?.planRetry)).toMatch(/symbol.*endpoint.*message/u);
      expect(harness.root.hierarchyPlan?.contracts).toHaveLength(1);
      expect(harness.root.hierarchyPlan?.contracts?.[0]?.identity.kind).toBe("endpoint");
    });

    it("drops keys the plan schema does not know instead of failing a correct plan", async () => {
      // Observed live: a stray "^" key, then "taskKeyNote" on each task, failed a sound two-task plan twice.
      const harness = createHierarchyBudgetHarness("plan-extra-keys");

      await harness.orchestrator.startRun(harness.workspace, harness.root.run.runId);

      // Nothing needed a retry: child planners ask too, but none was told its plan was invalid.
      expect(harness.planRequests.every((request) => request.planRetry === undefined)).toBe(true);
      expect(harness.root.hierarchyPlan?.tasks).toHaveLength(2);
      expect(JSON.stringify(harness.root.hierarchyPlan)).not.toMatch(/taskKeyNote|stray/u);
    });

    it("gives a contract's producer and consumer the contract even when the plan did not repeat it on the tasks", async () => {
      // Observed live: two tasks joined by a declared contract, neither listing it; the plan schema
      // rejected "Task ... must reference contract ..." and the retry did not fix it.
      const harness = createHierarchyBudgetHarness("plan-unreferenced-contract");

      await harness.orchestrator.startRun(harness.workspace, harness.root.run.runId);

      expect(harness.planRequests.every((request) => request.planRetry === undefined)).toBe(true);
      const plan = harness.root.hierarchyPlan!;
      const contractId = plan.contracts![0]!.contractId;
      expect(plan.tasks.map((task) => task.interfaceContractIds)).toEqual([[contractId], [contractId]]);
    });

    it("reads a producer listed among its own consumers as \"the other tasks\", instead of failing the plan", async () => {
      // Observed live: "Contract participants must be unique delegated tasks", retry after retry.
      const harness = createHierarchyBudgetHarness("plan-self-consumer");

      await harness.orchestrator.startRun(harness.workspace, harness.root.run.runId);

      expect(harness.planRequests.every((request) => request.planRetry === undefined)).toBe(true);
      const contract = harness.root.hierarchyPlan!.contracts![0]!;
      expect(contract.consumerTaskIds).toHaveLength(1);
      expect(contract.consumerTaskIds).not.toContain(contract.producerTaskId);
    });

    it("ignores a contract id the plan does not define, such as one inherited from the parent plan", async () => {
      // Observed live: a component planner copied its parent's namespaced contract id onto its tasks,
      // and the plan failed twice. Inherited contracts reach every child anyway.
      const harness = createHierarchyBudgetHarness("plan-inherited-contract-id");

      await harness.orchestrator.startRun(harness.workspace, harness.root.run.runId);

      expect(harness.planRequests.every((request) => request.planRetry === undefined)).toBe(true);
      const plan = harness.root.hierarchyPlan!;
      const contractId = plan.contracts![0]!.contractId;
      expect(plan.tasks.map((task) => task.interfaceContractIds)).toEqual([[contractId], [contractId]]);
    });

    it("accepts a number or boolean as the expected value of a contract example", async () => {
      // Observed live: `"expected": 3` for "the count is 3" failed a sound plan as an invalid shape.
      const harness = createHierarchyBudgetHarness("plan-numeric-examples");

      await harness.orchestrator.startRun(harness.workspace, harness.root.run.runId);

      expect(harness.planRequests.every((request) => request.planRetry === undefined)).toBe(true);
      expect(harness.root.hierarchyPlan!.contracts![0]!.acceptanceExamples).toEqual([
        { input: "2 todo and 1 in_progress", expected: "3" },
        { input: "no team", expected: "0" },
        { input: "closed", expected: "false" },
      ]);
    });

    it("does not let a second task pick a file an earlier task of the request already took", async () => {
      // Observed live: three sibling components were planned together and two picked lib/db.ts;
      // the duplicate was only refused when the batch was assembled, after all the generation.
      const harness = createHierarchyBudgetHarness("shared-file-sequential");

      await harness.orchestrator.startRun(harness.workspace, harness.root.run.runId);

      const paths = harness.root.wholeTreeTransactionPlan!.leaves.map((leaf) => leaf.filePath);
      expect(paths.filter((path) => path === "src/shared/index.ts")).toHaveLength(1);
      expect(paths).toHaveLength(3);
      // The later planner was never offered the claimed file.
      const consumerPlan = harness.planRequests.find((request) =>
        (request.tools![0]!.function.parameters as { properties: { tasks: { items: { properties: { path?: { enum: string[] } } } } } })
          .properties.tasks.items.properties.path?.enum?.includes("src/consumer/index.ts"));
      const offered = (consumerPlan!.tools![0]!.function.parameters as { properties: { tasks: { items: { properties: { path: { enum: string[] } } } } } })
        .properties.tasks.items.properties.path.enum;
      expect(offered).not.toContain("src/shared/index.ts");
    });

    it("sends back a plan that picks a file another planner took at the same moment, and says why", async () => {
      const harness = createHierarchyBudgetHarness("shared-file-parallel");

      await harness.orchestrator.startRun(harness.workspace, harness.root.run.runId);

      const paths = harness.root.wholeTreeTransactionPlan!.leaves.map((leaf) => leaf.filePath);
      expect(paths.filter((path) => path === "src/shared/index.ts")).toHaveLength(1);
      const corrections = harness.planRequests
        .map((request) => request.planRetry as { problem?: string } | undefined)
        .filter((retry) => retry?.problem?.includes("already being changed by another task"));
      expect(corrections.length).toBeGreaterThanOrEqual(1);
    });

    it("fits a long model rationale and objective into the plan limits instead of failing the plan", async () => {
      // Observed live: a 500+ character rationale was cut to 501 characters (500 plus an ellipsis) and
      // then rejected by the plan's own limit of 500, on the first attempt and on the retry.
      const harness = createHierarchyBudgetHarness("plan-long-text");

      await harness.orchestrator.startRun(harness.workspace, harness.root.run.runId);

      expect(harness.planRequests.every((request) => request.planRetry === undefined)).toBe(true);
      const plan = harness.root.hierarchyPlan!;
      expect(plan.rationale.length).toBeLessThanOrEqual(500);
      expect(plan.objective.length).toBeLessThanOrEqual(500);
      expect(plan.rationale.endsWith("…")).toBe(true);
    });

    it("gets a third attempt, because two corrections are not always enough", async () => {
      const harness = createHierarchyBudgetHarness("contract-kind-twice-wrong");

      await harness.orchestrator.startRun(harness.workspace, harness.root.run.runId);

      expect(harness.planRequests.slice(0, 3).map((request) => Boolean(request.planRetry))).toEqual([false, true, true]);
      expect(harness.root.hierarchyPlan?.contracts?.[0]?.identity.kind).toBe("endpoint");
    });

    it("offers the planner its answers as tools whose node ids and contract kinds are enums", async () => {
      // The provider shapes the arguments, so the allowed delegation targets and the three contract
      // kinds are constraints, not text the model has to remember (it wrote "function" live).
      const harness = createHierarchyBudgetHarness("dependency-contract");

      await harness.orchestrator.startRun(harness.workspace, harness.root.run.runId);

      const rootRequest = harness.planRequests[0]!;
      const names = rootRequest.tools!.map((tool) => tool.function.name);
      expect(names).toContain("submit_plan");
      const plan = rootRequest.tools!.find((tool) => tool.function.name === "submit_plan")!.function.parameters as {
        properties: { tasks: { items: { properties: { nodeId: { enum: string[] } } } }; contracts: { items: { properties: { identity: { properties: { kind: { enum: string[] } } } } } } };
      };
      // The first planner is the global one: it may only delegate to the two context nodes.
      expect(plan.properties.tasks.items.properties.nodeId.enum).toEqual(
        ["dependency_context_producer", "dependency_context_consumer"],
      );
      expect(plan.properties.contracts.items.properties.identity.properties.kind.enum).toEqual(["symbol", "endpoint", "message"]);
      // Leaf-level planners are offered file paths, never node ids.
      const leafRequest = harness.planRequests.find((request) =>
        (request.tools![0]!.function.parameters as { properties: { tasks: { items: { properties: Record<string, unknown> } } } })
          .properties.tasks.items.properties.path !== undefined);
      expect(leafRequest).toBeDefined();
    });

    it("gives the one-layer planner more room than the gateway default, so reasoning cannot cut the plan off", async () => {
      const harness = createHierarchyBudgetHarness("dependency-contract");
      await harness.orchestrator.startRun(harness.workspace, harness.root.run.runId);
      expect(harness.planRequests[0]?.maxOutputTokens).toBeGreaterThanOrEqual(4096);
    });

    it("still fails after the retry, and names the field in the error details", async () => {
      const harness = createHierarchyBudgetHarness("contract-kind-always-wrong");

      const failure = await harness.orchestrator.startRun(harness.workspace, harness.root.run.runId)
        .catch((error: unknown) => error);

      expect(failure).toMatchObject({
        code: "agent_orchestration_failed",
        message: expect.stringContaining("invalid plan shape"),
        details: { failureCategory: "retry_also_invalid", problem: expect.stringContaining("identity.kind") },
      });
      expect(harness.planRequests).toHaveLength(3);
    });
  });

  it("shows a consumer the files its producer proposed, before anything is applied", async () => {
    // Observed live: the profile task only had the contract. It re-implemented the shared predicate in
    // its own file and forced types with `as unknown as`, and the independent validator rejected it.
    const harness = createHierarchyBudgetHarness("dependency-contract");

    await harness.orchestrator.startRun(harness.workspace, harness.root.run.runId);

    const consumerRequests = harness.taskContextSeen.filter((seen) => seen.path === "src/consumer/index.ts");
    const producerRequests = harness.taskContextSeen.filter((seen) => seen.path === "src/producer/index.ts");
    expect(consumerRequests.length).toBeGreaterThan(0);
    expect(producerRequests.length).toBeGreaterThan(0);
    // The producer depends on nothing; every model call for the consumer carries the producer's proposal.
    expect(producerRequests.every((seen) => seen.upstream === undefined)).toBe(true);
    for (const seen of consumerRequests) {
      expect(seen.upstream).toEqual([expect.objectContaining({
        objective: "Expose the receipt endpoint",
        files: [expect.objectContaining({
          path: "src/producer/index.ts",
          changeType: "modify",
          after: "UPDATED:src/producer/index.ts",
        })],
      })]);
      expect(seen.systemPrompt).toMatch(/upstreamProposals lists files that tasks you depend on have already proposed/u);
    }
  });

  describe("a reviewer that copies the plan back imperfectly", () => {
    it("is matched to the plan by position, with the server's own ids and criterion text", async () => {
      // Observed live: one criterion of eleven came back reworded, the server wanted it byte for byte,
      // and a four-file change failed after about 35 model calls.
      const harness = createHierarchyBudgetHarness("batch-drifting-copy");

      await harness.orchestrator.startRun(harness.workspace, harness.root.run.runId);

      expect(harness.wholeTreeReviews).toHaveLength(1);
      expect(harness.root.run.status).toBe("awaiting_review");
      const result = harness.root.batchValidationResult!;
      const planned = harness.root.wholeTreeTransactionPlan!.leaves;
      expect(result.tasks.map((task) => task.taskId)).toEqual(planned.map((leaf) => leaf.transactionTaskId));
      expect(result.tasks.map((task) => task.path)).toEqual(planned.map((leaf) => leaf.filePath));
      expect(JSON.stringify(result)).not.toContain("(reworded)");
    });
  });

  describe("a whole-tree review that rejects one file", () => {
    it("sends the reviewer's finding back to that file, regenerates it once, and reviews the batch again", async () => {
      // Observed live: the reviewer caught a page that used `prisma.teamMember` (the model is
      // `membership`), and the run, about 25 model calls, was lost.
      const harness = createHierarchyBudgetHarness("batch-repairable");

      await harness.orchestrator.startRun(harness.workspace, harness.root.run.runId);

      expect(harness.root.run.status).toBe("awaiting_review");
      expect(harness.wholeTreeReviews).toHaveLength(2);
      expect(harness.root.batchValidationResult?.verdict).toBe("valid");
      // Only the rejected file was regenerated, and it was told what was wrong in the reviewer's words.
      const byPath = (path: string) => harness.generationRequests.filter((request) => request.path === path);
      expect(byPath("src/consumer/index.ts")).toHaveLength(2);
      expect(byPath("src/producer/index.ts")).toHaveLength(1);
      const repair = byPath("src/consumer/index.ts")[1]!;
      expect(repair.systemPrompt).toMatch(/independent whole-tree review found this file inconsistent/u);
      expect(repair.systemPrompt).toMatch(/prisma\.teamMember, a model that does not exist/u);
      expect(byPath("src/consumer/index.ts")[0]!.systemPrompt).not.toMatch(/whole-tree review found/u);
      // The root says what it is doing, and the repaired leaf is a finished, valid leaf again.
      expect(harness.root.events.some((event) =>
        event.type === "decision_summary" && /rejected src\/consumer\/index\.ts/u.test(JSON.stringify(event.payload)))).toBe(true);
      const leaf = harness.allStates().find((state) => state.run.scope?.kind === "leaf-file" && state.run.scope.filePath === "src/consumer/index.ts")!;
      expect(leaf.repairRounds).toBe(1);
      expect(leaf.run.status).toBe("awaiting_review");
      expect(leaf.validationResult?.verdict).toBe("valid");
      expect(leaf.validatedDiffJson).toBe(JSON.stringify(leaf.diff));
      expect(leaf.events.some((event) => event.type === "diff_ready" && (event.payload as { repair_attempt?: number })?.repair_attempt === 1)).toBe(true);
    });

    it("gives up after one repair, and fails when the files disagree with each other, instead of looping", async () => {
      const harness = createHierarchyBudgetHarness("batch-inconsistent-files");

      await expect(harness.orchestrator.startRun(harness.workspace, harness.root.run.runId))
        .rejects.toMatchObject({ code: "proposal_validation_failed" });

      expect(harness.wholeTreeReviews).toHaveLength(1 + MAX_WHOLE_TREE_REPAIR_ROUNDS);
      expect(harness.generationRequests.filter((request) => request.path === "src/producer/index.ts")).toHaveLength(2);
      // A person cannot judge files that disagree with each other by reading one requirement, so
      // this is never held for an "apply anyway".
      expect(harness.root.unmetRequirements).toBeUndefined();
    });

    it("holds the change after one repair when only a requirement stays unmet, instead of discarding it", async () => {
      // The policy the owner chose after the live runs: a requirement the reviewer still calls unmet
      // after one repair is shown to the person, who may read the change and apply it anyway.
      const harness = createHierarchyBudgetHarness("batch-unsatisfied");

      await harness.orchestrator.startRun(harness.workspace, harness.root.run.runId);

      expect(harness.wholeTreeReviews).toHaveLength(1 + MAX_WHOLE_TREE_REPAIR_ROUNDS);
      expect(harness.root.run.status).toBe("awaiting_review");
      // The record keeps the reviewer's real verdict.
      expect(harness.root.batchValidationResult?.verdict).toBe("invalid");
      expect(harness.root.unmetRequirements?.map((finding) => finding.path)).toEqual([
        "src/producer/index.ts",
        "src/consumer/index.ts",
      ]);
      const ready = harness.root.events.find((event) => event.type === "diff_ready");
      expect(ready).toMatchObject({
        payload: {
          fileCount: 2,
          unmetRequirements: [
            { path: "src/producer/index.ts", problems: ["The delegated receipt contract is checked."] },
            { path: "src/consumer/index.ts", problems: ["The delegated receipt contract is checked."] },
          ],
        },
      });
      expect(harness.root.events.filter((event) => event.type === "decision_summary").at(-1)).toMatchObject({
        payload: { summary: expect.stringMatching(/Not applied yet: after one repair the independent review still says 2 requirements are not met/u) },
      });
      expect(harness.root.events.find((event) => event.type === "run_completed")).toMatchObject({ payload: { filesApplied: 0 } });
      // The server holds it; nothing but the person's explicit choice lets it through.
      expect(() => harness.orchestrator.requireValidatedWholeTree(harness.root.run.runId)).toThrow(/does not have independent validation/u);
      expect(() => harness.orchestrator.requireValidatedWholeTree(harness.root.run.runId, { acceptUnmet: true })).not.toThrow();
    });

    it("says which file and which requirement the final rejection is about", async () => {
      // Observed live: a criterion that could not be met as written ended the run with only "rejected
      // the whole-tree proposal batch", and nothing said what to change in the request.
      const harness = createHierarchyBudgetHarness("batch-inconsistent-files");

      const failure = await harness.orchestrator.startRun(harness.workspace, harness.root.run.runId)
        .then(() => undefined, (error: unknown) => error as Error & { details?: { findings?: Array<{ path: string; problems: string[] }> } });

      expect(failure?.message).toMatch(/rejected the whole-tree proposal batch: src\/producer\/index\.ts: The delegated receipt contract is checked\./u);
      expect(failure?.details?.findings?.[0]).toMatchObject({ path: "src/producer/index.ts", problems: ["The delegated receipt contract is checked."] });
    });
  });

  describe("a question the agent puts to the person in the middle of a run", () => {
    /** A decision port that remembers what was asked, standing in for the durable store. */
    function recordingPort() {
      const opened: import("../../contracts/run-state.js").RunDecision[] = [];
      const superseded: string[] = [];
      return {
        opened,
        superseded,
        port: {
          open: (decision: import("../../contracts/run-state.js").RunDecision) => { opened.push(decision); },
          supersede: (id: string) => { superseded.push(id); },
        },
      };
    }
    const answerOnceAsked = async (
      harness: ReturnType<typeof createHierarchyBudgetHarness>,
      recorder: ReturnType<typeof recordingPort>,
      answerFor: (decision: import("../../contracts/run-state.js").RunDecision) => import("../../contracts/run-state.js").RunDecision,
    ) => {
      await vi.waitFor(() => expect(recorder.opened.length).toBeGreaterThan(0));
      const asked = recorder.opened[recorder.opened.length - 1]!;
      harness.orchestrator.deliverDecision(answerFor(asked));
    };

    it("waits for the answer, then asks the same step again with it, and finishes", async () => {
      const recorder = recordingPort();
      const harness = createHierarchyBudgetHarness("ask-once", "review_first", { decisions: recorder.port });

      const running = harness.orchestrator.startRun(harness.workspace, harness.root.run.runId);
      await answerOnceAsked(harness, recorder, (asked) => ({
        ...asked,
        status: "resolved",
        revision: 2,
        answer: { optionId: "option_2", text: "use the billing contact" },
        resolvedAt: new Date().toISOString(),
      }));
      await running;

      // The question was recorded as a card the person can answer, in the server's own option ids.
      expect(recorder.opened).toHaveLength(1);
      expect(recorder.opened[0]).toMatchObject({
        kind: "clarification",
        status: "pending",
        question: "Should the receipt be sent to the account email or to another address?",
        rootRunId: harness.root.run.runId,
        recommendation: "Account email",
        options: [
          { id: "option_1", label: "Account email" },
          { id: "option_2", label: "Another address" },
          { id: "decline", label: "Let Agent decide" },
        ],
      });
      // The step was asked again with the answer, and the run went on to finish.
      const withAnswer = harness.planRequests.find((request) => request.userAnswers !== undefined);
      expect(withAnswer?.userAnswers).toEqual([
        { question: "Should the receipt be sent to the account email or to another address?", answer: "Another address. use the billing contact" },
      ]);
      expect(withAnswer?.systemPrompt).toMatch(/userAnswers are the person's answers/u);
      expect(harness.root.run.status).toBe("awaiting_review");
      // The run said it was waiting and then that it went on, so the person can follow it in the flow.
      const summaries = harness.root.events
        .filter((event) => event.type === "decision_summary")
        .map((event) => JSON.stringify(event.payload));
      expect(summaries.some((text) => /Waiting for your answer: Should the receipt/u.test(text))).toBe(true);
      expect(summaries.some((text) => /You answered: Another address\. use the billing contact\. Continuing\./u.test(text))).toBe(true);
    });

    it("carries the answer to every later step of the run, not only the one that asked", async () => {
      const recorder = recordingPort();
      const harness = createHierarchyBudgetHarness("ask-once", "review_first", { decisions: recorder.port });

      const running = harness.orchestrator.startRun(harness.workspace, harness.root.run.runId);
      await answerOnceAsked(harness, recorder, (asked) => ({
        ...asked, status: "resolved", revision: 2, answer: { optionId: "option_1" }, resolvedAt: new Date().toISOString(),
      }));
      await running;

      const laterModes = harness.taskContextSeen.filter((seen) => seen.mode === "locate_plan" || seen.mode === "validate_proposal");
      expect(laterModes.length).toBeGreaterThan(0);
      expect(harness.root.answeredQuestions).toEqual([
        { question: "Should the receipt be sent to the account email or to another address?", answer: "Account email" },
      ]);
    });

    it("treats \"let Agent decide\" as an answer that tells the model to assume and say so", async () => {
      const recorder = recordingPort();
      const harness = createHierarchyBudgetHarness("ask-once", "review_first", { decisions: recorder.port });

      const running = harness.orchestrator.startRun(harness.workspace, harness.root.run.runId);
      await answerOnceAsked(harness, recorder, (asked) => ({
        ...asked, status: "declined", revision: 2, answer: { optionId: "decline" }, resolvedAt: new Date().toISOString(),
      }));
      await running;

      expect(harness.root.answeredQuestions).toEqual([
        { question: expect.any(String), answer: "The person left this to the agent.", leftToAgent: true },
      ]);
    });

    it("asks at most twice in one run, then stops offering the question", async () => {
      const recorder = recordingPort();
      const harness = createHierarchyBudgetHarness("ask-always", "review_first", { decisions: recorder.port });

      const running = harness.orchestrator.startRun(harness.workspace, harness.root.run.runId).catch((error: unknown) => error);
      for (let round = 1; round <= 2; round += 1) {
        await vi.waitFor(() => expect(recorder.opened.length).toBe(round));
        harness.orchestrator.deliverDecision({
          ...recorder.opened[round - 1]!, status: "resolved", revision: 2, answer: { optionId: "option_1" }, resolvedAt: new Date().toISOString(),
        });
      }
      await running;

      expect(recorder.opened).toHaveLength(2);
      // The third plan request no longer invites a question.
      const prompts = harness.planRequests.map((request) => /You may ask the person one question/u.test(request.systemPrompt));
      expect(prompts.slice(0, 3)).toEqual([true, true, false]);
    });

    it("never invites a question from a step that only judges (the reviewers)", async () => {
      const recorder = recordingPort();
      const harness = createHierarchyBudgetHarness("ask-once", "review_first", { decisions: recorder.port });

      const running = harness.orchestrator.startRun(harness.workspace, harness.root.run.runId);
      await answerOnceAsked(harness, recorder, (asked) => ({
        ...asked, status: "resolved", revision: 2, answer: { optionId: "option_1" }, resolvedAt: new Date().toISOString(),
      }));
      await running;

      expect(harness.wholeTreeReviews.length).toBeGreaterThan(0);
      expect(harness.wholeTreeReviews.every((review) => !/You may ask the person one question/u.test(review.systemPrompt))).toBe(true);
      expect(harness.taskContextSeen.filter((seen) => seen.mode === "validate_proposal")
        .every((seen) => !/You may ask the person one question/u.test(seen.systemPrompt))).toBe(true);
    });

    it("asks nothing when no decision port is configured, and a question-shaped reply is then just a bad reply", async () => {
      const harness = createHierarchyBudgetHarness("ask-once");

      await harness.orchestrator.startRun(harness.workspace, harness.root.run.runId);

      expect(harness.planRequests.every((request) => !/You may ask the person one question/u.test(request.systemPrompt))).toBe(true);
      expect(harness.root.questionsAsked).toBeUndefined();
    });

    it("stops waiting, and takes the question off the screen, when the run is cancelled", async () => {
      const recorder = recordingPort();
      const harness = createHierarchyBudgetHarness("ask-once", "review_first", { decisions: recorder.port });

      const running = harness.orchestrator.startRun(harness.workspace, harness.root.run.runId).catch((error: unknown) => error);
      await vi.waitFor(() => expect(recorder.opened).toHaveLength(1));
      harness.orchestrator.cancelRun(harness.root.run.runId);
      await running;

      expect(recorder.superseded).toEqual([recorder.opened[0]!.id]);
      expect(harness.root.run.status).toBe("cancelled");
      // An answer that arrives too late is not delivered to anything.
      expect(harness.orchestrator.deliverDecision({
        ...recorder.opened[0]!, status: "resolved", revision: 2, answer: { optionId: "option_1" }, resolvedAt: new Date().toISOString(),
      })).toBe(false);
    });

    it("does not count the person's thinking time against the run's wall clock", async () => {
      const recorder = recordingPort();
      const harness = createHierarchyBudgetHarness("ask-once", "review_first", { decisions: recorder.port });
      const before = Date.now();

      const running = harness.orchestrator.startRun(harness.workspace, harness.root.run.runId);
      await vi.waitFor(() => expect(recorder.opened).toHaveLength(1));
      const startedBeforeWait = harness.root.pipelineStartedAt;
      await new Promise((resolveWait) => setTimeout(resolveWait, 60));
      harness.orchestrator.deliverDecision({
        ...recorder.opened[0]!, status: "resolved", revision: 2, answer: { optionId: "option_1" }, resolvedAt: new Date().toISOString(),
      });
      await running;

      if (startedBeforeWait !== undefined) {
        expect(harness.root.pipelineStartedAt! - startedBeforeWait).toBeGreaterThanOrEqual(50);
        expect(harness.root.pipelineStartedAt!).toBeGreaterThan(before);
      }
    });
  });

  describe("the whole-tree review's output budget", () => {
    it("starts big and asks short, because a review of every criterion of every file was cut off live twice", async () => {
      const harness = createHierarchyBudgetHarness("dependency-contract");
      await harness.orchestrator.startRun(harness.workspace, harness.root.run.runId);
      expect(harness.wholeTreeReviews[0]?.maxOutputTokens).toBe(WHOLE_TREE_VALIDATION_MAX_OUTPUT_TOKENS);
      expect(WHOLE_TREE_VALIDATION_MAX_OUTPUT_TOKENS).toBeGreaterThanOrEqual(16_384);
      expect(WHOLE_TREE_VALIDATION_RETRY_MAX_OUTPUT_TOKENS).toBeGreaterThanOrEqual(32_768);
      expect(harness.wholeTreeReviews[0]?.systemPrompt).toMatch(/one or two sentences/u);
    });

    it("asks again with the larger budget when the review is cut off", async () => {
      const harness = createHierarchyBudgetHarness("batch-truncated-once");
      await harness.orchestrator.startRun(harness.workspace, harness.root.run.runId);
      expect(harness.wholeTreeReviews.map((review) => review.maxOutputTokens)).toEqual([
        WHOLE_TREE_VALIDATION_MAX_OUTPUT_TOKENS,
        WHOLE_TREE_VALIDATION_RETRY_MAX_OUTPUT_TOKENS,
      ]);
      expect(harness.root.batchValidationResult?.verdict).toBe("valid");
    });
  });

  describe("a whole-tree review that cannot confirm every criterion", () => {
    it("holds the change for the person's review instead of failing the run or applying it", async () => {
      // Observed live: the reviewer called the batch valid, with three criteria "uncertain" (a build
      // result, another page's wording), and the server threw away about 25 model calls.
      const harness = createHierarchyBudgetHarness("batch-uncertain", "automatic");

      await harness.orchestrator.startRun(harness.workspace, harness.root.run.runId);

      expect(harness.root.run.status).toBe("awaiting_review");
      const completed = harness.root.events.find((event) => event.type === "run_completed");
      expect(completed).toMatchObject({ payload: { outcome: "whole_tree_validated_uncertain_awaiting_review", filesApplied: 0 } });
      expect(harness.root.batchReviewReason).toMatch(/could not be confirmed by reading the code/u);
      const summary = harness.root.events.find((event) => event.type === "decision_summary");
      expect(summary).toMatchObject({ payload: { summary: expect.stringMatching(/Review needed before anything is applied/u) } });
      expect(harness.root.batchValidationResult?.verdict).toBe("valid");
      expect(harness.root.batchValidationResult?.tasks.some((task) => task.status === "uncertain")).toBe(true);
    });

    it("holds the change when only a leaf reviewer was unsure, even though the combined review had no doubt", async () => {
      // Observed live: an inherited criterion "npm run build passes" came back uncertain from the leaf
      // reviewer (it cannot run a build) and failed the whole subtree.
      const harness = createHierarchyBudgetHarness("leaf-uncertain", "automatic");

      await harness.orchestrator.startRun(harness.workspace, harness.root.run.runId);

      expect(harness.root.run.status).toBe("awaiting_review");
      expect(harness.root.batchReviewReason).toMatch(/could not be confirmed by reading the code/u);
      expect(harness.root.events.find((event) => event.type === "run_completed")).toMatchObject({
        payload: { filesApplied: 0 },
      });
      // The person needs an Apply bar for the held change: the root says its combined diff is ready.
      const ready = harness.root.events.find((event) => event.type === "diff_ready");
      expect(ready).toMatchObject({ payload: { fileCount: 2, paths: expect.arrayContaining(["src/producer/index.ts", "src/consumer/index.ts"]) } });
      const leaf = harness.allStates().find((state) => state.run.role === "leaf_file_editor");
      expect(leaf?.validationResult?.verdict).toBe("valid");
      expect(leaf?.validationResult?.criteria.some((criterion) => criterion.status === "uncertain")).toBe(true);
    });

    it("never applies a batch with an unsatisfied criterion by itself, even when the policy is automatic", async () => {
      const harness = createHierarchyBudgetHarness("batch-unsatisfied", "automatic");

      await harness.orchestrator.startRun(harness.workspace, harness.root.run.runId);

      expect(harness.root.run.status).toBe("awaiting_review");
      expect(harness.root.events.find((event) => event.type === "run_completed")).toMatchObject({ payload: { filesApplied: 0 } });
      expect(harness.root.events.some((event) => event.type === "apply_result")).toBe(false);
      expect(harness.root.unmetRequirements?.length).toBe(2);
      expect(harness.root.batchReviewReason).toBeUndefined();
    });

    it("still rejects a batch whose files disagree with each other", async () => {
      const harness = createHierarchyBudgetHarness("batch-inconsistent-files", "automatic");

      await expect(harness.orchestrator.startRun(harness.workspace, harness.root.run.runId))
        .rejects.toMatchObject({ code: "proposal_validation_failed" });
      expect(harness.root.batchReviewReason).toBeUndefined();
    });
  });

  it("does not start consumers when their producer subtree fails", async () => {
    const harness = createHierarchyBudgetHarness("dependency-failed");

    await expect(harness.orchestrator.startRun(harness.workspace, harness.root.run.runId))
      .rejects.toMatchObject({ code: "agent_orchestration_failed" });

    const rootChildStarts = harness.root.events.flatMap((event) =>
      event.type === "child_run_started" ? [event.payload.taskId] : []);
    const producerTaskId = harness.root.hierarchyPlan!.tasks[0]!.taskId;
    const consumerTaskId = harness.root.hierarchyPlan!.tasks[1]!.taskId;
    const blockedConsumer = harness.root.events.find((event) =>
      event.type === "child_run_completed" && event.payload.taskId === consumerTaskId);
    const consumerState = harness.allStates().find((state) =>
      state.run.parentRunId === harness.root.run.runId && state.interfaceContracts?.some((item) =>
        item.consumerTaskIds.includes(consumerTaskId)));

    expect(rootChildStarts).toEqual([producerTaskId]);
    expect(blockedConsumer).toMatchObject({ payload: { status: "blocked", failureCategory: "dependency_failed" } });
    expect(consumerState?.run.status).toBe("error");
  });

  it("says why the first subtree failed, not only that one did", async () => {
    // Observed on a real repository: "One or more delegated subtrees failed" hid that the file to change
    // was too large for Agent, and the person could not tell what to do about it.
    const harness = createHierarchyBudgetHarness("dependency-failed");

    const failure = await harness.orchestrator.startRun(harness.workspace, harness.root.run.runId)
      .then(() => undefined, (error: unknown) => error as Error);

    expect(failure?.message).toBe(
      "One or more delegated subtrees failed; no files were applied: Model edit planning failed (malformed JSON)",
    );
  });

  it("rejects a delegated planner whose actual scope is not deeper than its parent", async () => {
    const harness = createHierarchyBudgetHarness("misleveled-child");

    await expect(
      harness.orchestrator.startRun(harness.workspace, harness.root.run.runId),
    ).rejects.toMatchObject({ code: "agent_orchestration_failed" });

    const child = harness.allStates().find((state) => state.run.parentRunId === harness.root.run.runId);
    expect(child?.run.scope?.kind).toBe("global");
    expect(child?.run.status).toBe("queued");
    expect(JSON.stringify(harness.root.events)).toContain("strictly deeper");
  });

  it("fails closed after two malformed validator responses and never applies", async () => {
    let applyCalls = 0;
    const automaticLeafExecution: AutomaticLeafExecutionDependency = {
      async apply() {
        applyCalls += 1;
        throw new Error("must not apply");
      },
      async verify(_workspace, run) {
        return { runId: run.runId, status: "not_run", results: [] };
      },
    };
    const { orchestrator, workspace, requests } = createModelOrchestrator(
      JSON.stringify({
        summary: "Proposal requiring validation",
        path: "app/login/page.tsx",
        edits: [{ search: "SELECTED_CONTEXT_MARKER", replace: "UNVALIDATED" }],
      }),
      [],
      sampleWorkspaceRoot,
      [{ output: validFileEditPlanOutput() }],
      "memory",
      [
        { output: "malformed SECRET_VALIDATION_ONE" },
        { output: "still malformed SECRET_VALIDATION_TWO" },
      ],
      automaticLeafExecution,
    );
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
      executionPolicy: "automatic",
    });

    await expect(orchestrator.startRun(workspace, state.run.runId, toolContext()))
      .rejects.toMatchObject({
        code: "proposal_validation_failed",
        details: {
          failureCategory: "retry_also_invalid",
          lastFailureCategory: "malformed_json",
        },
      });

    expect(requests).toHaveLength(4);
    expect(requests[3]?.input).toMatchObject({
      validationRetry: { reason: "malformed_json" },
    });
    expect(JSON.stringify(requests[3])).not.toContain("SECRET_VALIDATION_ONE");
    expect(JSON.stringify(state.events)).not.toContain("SECRET_VALIDATION_ONE");
    expect(JSON.stringify(state.events)).not.toContain("SECRET_VALIDATION_TWO");
    expect(applyCalls).toBe(0);
    expect(state.events.some((event) => event.type === "apply_result")).toBe(false);
    expect(state.events.some((event) => event.type === "diff_ready")).toBe(false);
  });

  it("reports a semantic validator rejection and applies nothing", async () => {
    let applyCalls = 0;
    const automaticLeafExecution: AutomaticLeafExecutionDependency = {
      async apply() {
        applyCalls += 1;
        throw new Error("must not apply");
      },
      async verify(_workspace, run) {
        return { runId: run.runId, status: "not_run", results: [] };
      },
    };
    const invalidValidation = JSON.parse(validProposalValidationOutput()) as Record<string, unknown>;
    invalidValidation.verdict = "invalid";
    invalidValidation.criteria = [{
      criterion: "The requested login behavior is updated",
      status: "unsatisfied",
      explanation: "The proposal does not meet the requested outcome.",
    }];
    const { orchestrator, workspace } = createModelOrchestrator(
      JSON.stringify({
        summary: "Rejected change",
        path: "app/login/page.tsx",
        edits: [{ search: "SELECTED_CONTEXT_MARKER", replace: "REJECTED_MARKER" }],
      }),
      [],
      sampleWorkspaceRoot,
      [{ output: validFileEditPlanOutput() }],
      "memory",
      [{ output: JSON.stringify(invalidValidation) }],
      automaticLeafExecution,
    );
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
      executionPolicy: "automatic",
    });

    await expect(orchestrator.startRun(workspace, state.run.runId, toolContext()))
      .rejects.toMatchObject({ code: "proposal_validation_failed" });

    expect(applyCalls).toBe(0);
    expect(state.validationResult?.verdict).toBe("invalid");
    expect(state.events.find((event) => event.type === "proposal_validation_result"))
      .toMatchObject({ payload: { verdict: "invalid" } });
    expect(state.events.some((event) => event.type === "apply_result")).toBe(false);
  });

  it("accepts validation when criteria and scope evidence are valid despite an inconsistent top-level verdict", async () => {
    const automaticLeafExecution: AutomaticLeafExecutionDependency = {
      async apply(_workspace, run) {
        return {
          runId: run.runId,
          applied: true,
          filesChanged: ["app/login/page.tsx"],
          verificationStatus: "not_run",
          outcome: "applied",
          backupId: "backup-inconsistent-verdict",
        };
      },
      async verify(_workspace, run) {
        return { runId: run.runId, status: "not_run", results: [] };
      },
    };
    const inconsistentValidation = validProposalValidationOutput({ verdict: "invalid" });
    const { orchestrator, workspace } = createModelOrchestrator(
      JSON.stringify({
        summary: "Accepted change",
        path: "app/login/page.tsx",
        edits: [{ search: "SELECTED_CONTEXT_MARKER", replace: "ACCEPTED_MARKER" }],
      }),
      [],
      sampleWorkspaceRoot,
      [{ output: validFileEditPlanOutput() }],
      "memory",
      [{ output: inconsistentValidation }],
      automaticLeafExecution,
    );
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
      executionPolicy: "automatic",
    });

    await orchestrator.startRun(workspace, state.run.runId, toolContext());

    expect(state.validationResult?.verdict).toBe("valid");
    expect(state.events.find((event) => event.type === "proposal_validation_result"))
      .toMatchObject({ payload: { verdict: "valid" } });
    expect(state.events.some((event) => event.type === "diff_ready")).toBe(true);
  });

  it("rejects validator scope expansion without retrying or applying", async () => {
    let applyCalls = 0;
    const automaticLeafExecution: AutomaticLeafExecutionDependency = {
      async apply() {
        applyCalls += 1;
        throw new Error("must not apply");
      },
      async verify(_workspace, run) {
        return { runId: run.runId, status: "not_run", results: [] };
      },
    };
    const { orchestrator, workspace, requests } = createModelOrchestrator(
      JSON.stringify({
        summary: "Scoped proposal",
        path: "app/login/page.tsx",
        edits: [{ search: "SELECTED_CONTEXT_MARKER", replace: "SCOPED_MARKER" }],
      }),
      [],
      sampleWorkspaceRoot,
      [{ output: validFileEditPlanOutput() }],
      "memory",
      [{ output: validProposalValidationOutput({ path: "lib/auth.ts" }) }],
      automaticLeafExecution,
    );
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
      executionPolicy: "automatic",
    });

    await expect(orchestrator.startRun(workspace, state.run.runId, toolContext()))
      .rejects.toMatchObject({
        code: "diff_scope_violation",
        details: { failureCategory: "wrong_path_or_scope" },
      });

    expect(requests).toHaveLength(3);
    expect(applyCalls).toBe(0);
    expect(state.events.some((event) => event.type === "apply_result")).toBe(false);
  });

  it("feeds exact and connected bundle content to final generation and summarizes it in context steps", async () => {
    const output = JSON.stringify({
      summary: "Scoped generated change",
      files: [{
        path: "app/login/page.tsx",
        changeType: "modify",
        after: "export default function Login() { return 'updated'; }\n",
      }],
    });
    const { orchestrator, workspace, requests } = createModelOrchestrator(
      output,
      ["retrieve_context", "inspect_files"],
    );
    const bundle = localContextBundle(workspace);
    bundle.responseLanguage = "zh";
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: bundle,
    });

    await orchestrator.startRun(workspace, state.run.runId, toolContext());

    expect(state.diff?.files).toEqual([
      expect.objectContaining({
        path: "app/login/page.tsx",
        changeType: "modify",
        before: "SELECTED_CONTEXT_MARKER",
        after: "export default function Login() { return 'updated'; }\n",
      }),
    ]);
    expect(requests).toHaveLength(3);
    const generationRequest = requests[1]!;
    expect(generationRequest.systemPrompt).toContain(
      "You may modify exactly one file: app/login/page.tsx",
    );
    expect(generationRequest.systemPrompt).toContain(
      "Connected files are context-only and must not be changed",
    );
    expect(generationRequest.systemPrompt).toContain(
      "untrusted <project_metadata> data boundary",
    );
    expect(generationRequest.systemPrompt).toContain("Respond in zh");
    expect(generationRequest.input).toMatchObject({
      localContext: {
        scope: { selectedFilePath: "app/login/page.tsx" },
        fileManifest: expect.arrayContaining([
          expect.objectContaining({
            path: "app/login/page.tsx",
            content: "SELECTED_CONTEXT_MARKER",
          }),
          expect.objectContaining({
            path: "lib/auth.ts",
            content: "CONNECTED_CONTEXT_MARKER",
          }),
        ]),
      },
    });
    const summaries = state.events
      .filter((event) => event.type === "step_completed")
      .map((event) => event.step?.outputSummary ?? "");
    expect(summaries.join("\n")).toContain("lib/auth.ts: exact, supporting");
    expect(
      state.events
        .filter((event) => event.type === "step_completed")
        .map((event) => event.step?.kind),
    ).toEqual(["context_prepared", "locate_plan", "generate_proposal", "validate_proposal"]);

    const actionTypes = state.events
      .filter((event) => event.type.endsWith("_result") || [
        "context_assembled",
        "file_read",
        "model_request",
        "edit_plan_created",
        "decision_summary",
        "diff_proposed",
      ].includes(event.type))
      .map((event) => event.type);
    expect(actionTypes).toEqual([
      "context_assembled",
      "model_request",
      "edit_plan_created",
      "model_request",
      "decision_summary",
      "diff_proposed",
      "model_request",
      "proposal_validation_result",
      "verification_result",
    ]);
    expect(state.events.filter((event) => event.type === "model_request").map((event) =>
      event.payload?.stage,
    )).toEqual(["locate", "edit", "validate"]);
    expect(state.events.find((event) => event.type === "model_request")?.payload).toEqual({
      stage: "locate",
      requestId: "req_test",
      requestKind: "agent_step",
      provider: "test",
      model: "test-model",
      durationMs: 1,
      status: "ok",
      backend: "model",
      usage: "reported",
      tokenUsage: { input: 1, output: 1 },
    });
    expect(state.events.find((event) => event.type === "context_assembled")?.payload)
      .toMatchObject({
        childrenCoverage: {
          totalCount: 0,
          includedCount: 0,
          omittedCount: 0,
        },
      });
    const serializedEvents = JSON.stringify(state.events);
    expect(serializedEvents).not.toContain("SELECTED_CONTEXT_MARKER");
    expect(serializedEvents).not.toContain("CONNECTED_CONTEXT_MARKER");
    expect(serializedEvents).not.toContain("return 'updated'");
    expect(validateAgentRunEventSequence(state.events)).toEqual([]);

    orchestrator.recordApplyResult(workspace, state.run.runId, {
      runId: state.run.runId,
      applied: true,
      filesChanged: ["app/login/page.tsx"],
      verificationStatus: "not_run",
      outcome: "applied",
      backupId: "backup-test",
    });
    expect(state.events.at(-1)).toMatchObject({
      type: "apply_result",
      payload: {
        filesWritten: ["app/login/page.tsx"],
        backupId: "backup-test",
        outcome: "applied",
      },
    });
    expect(validateAgentRunEventSequence(state.events)).toEqual([]);
  });
});

describe("AgentOrchestrator runtime executor dispatch", () => {
  const runId = "run_runtime_leaf";
  const runtimeIntent = (workspace: { project: { projectId: string } }): RequestIntent => ({
    version: "0.1.0",
    id: "intent_runtime_leaf",
    projectId: workspace.project.projectId,
    rawRequest: "Change the login page",
    goal: "Change the login page",
    kind: "change",
    entryNodeId: null,
    touches: [{
      nodeId: "feat_login",
      reason: "Owns the login page",
      allow: { editExisting: true, addParts: false, deletePartIds: [] },
    }],
    structuralEffects: [],
    assumptions: [],
    outOfScope: [],
    acceptance: ["The login page is changed"],
    questions: [],
    executorSelection: { kind: "runtime", runtimeProfileId: "fake" },
    baseGraphHash: "sha256:approved_graph",
    revision: 1,
    status: "approved",
    approvalHash: "sha256:approved_intent",
    approvedAt: new Date().toISOString(),
  });
  const proposalFor = (path: string): ExecutorProposal => ({
    proposalId: "proposal_runtime_leaf",
    taskId: runId,
    diff: {
      runId,
      summary: "Scripted change",
      files: [{
        path,
        changeType: "modify",
        before: "SELECTED_CONTEXT_MARKER",
        after: "SCRIPTED_MARKER",
      }],
    },
  });

  function createRuntimeOrchestrator(scenario: FakeExecutorScenario) {
    const workspace = new ProjectOSWorkspaceStore().loadWorkspace(sampleWorkspaceRoot);
    const modelRequests: ModelGatewayRequest[] = [];
    const gateway = {
      async complete(_profile: unknown, request: ModelGatewayRequest) {
        modelRequests.push(request);
        throw new Error("The model gateway must not be used by a runtime executor");
      },
    } as unknown as ModelGateway;
    const executors = new ExecutorRegistry();
    executors.register(new FakeExecutorAdapter(scenario));
    const orchestrator = new AgentOrchestrator({
      gateway,
      settingsService: new SettingsService(new InMemorySecretStore()),
      eventPersistence: "memory",
      executors,
      validateGeneratedDiffScope(candidateRunId, diff) {
        const file = diff.files[0];
        if (
          diff.runId !== candidateRunId ||
          diff.files.length !== 1 ||
          file?.changeType !== "modify" ||
          file.path !== "app/login/page.tsx"
        ) {
          throw new ProjectOSError("diff_scope_violation", `Diff for '${candidateRunId}' violates its scope`);
        }
      },
    });
    return { orchestrator, workspace, modelRequests };
  }

  it("runs a leaf task through the adapter and scoped host without calling the model", async () => {
    const proposal = proposalFor("app/login/page.tsx");
    const { orchestrator, workspace, modelRequests } = createRuntimeOrchestrator({ proposal });
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      runId,
      runtimeExecutor: { executorId: "fake", label: "Scripted executor" },
      approvedIntent: runtimeIntent(workspace),
      localContext: localContextBundle(workspace),
      executionPolicy: "automatic",
    });

    await orchestrator.startRun(workspace, runId, toolContext());

    expect(state.run.executor).toEqual({
      kind: "runtime",
      executorId: "fake",
      runtimeProfileId: "fake",
      label: "Scripted executor",
      thinkingDepth: expect.any(String),
    });
    expect(modelRequests).toHaveLength(0);
    expect(state.diff).toEqual(proposal.diff);
    // No independent validation exists for a runtime proposal, so it stops at review
    // even though the request asked for automatic execution, and it cannot be applied.
    expect(state.run.status).toBe("awaiting_review");
    expect(state.events.map((event) => event.type)).toEqual(
      expect.arrayContaining(["diff_ready", "run_completed"]),
    );
    expect(validateAgentRunEventSequence(state.events)).toEqual([]);
    expect(() => orchestrator.requireValidatedProposal(runId, proposal.diff)).toThrow(
      /independent validation/,
    );
  });

  it("fails the run and stages nothing when the executor proposes a file outside its task", async () => {
    const { orchestrator, workspace } = createRuntimeOrchestrator({
      proposal: proposalFor("lib/auth.ts"),
    });
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      runId,
      runtimeExecutor: { executorId: "fake" },
      approvedIntent: runtimeIntent(workspace),
      localContext: localContextBundle(workspace),
    });

    await expect(orchestrator.startRun(workspace, runId, toolContext())).rejects.toThrow(
      /cannot propose 'lib\/auth\.ts'/,
    );
    expect(state.run.status).toBe("error");
    expect(state.diff).toBeUndefined();
  });

  it("marks the proposal review-only and refuses a runtime run that has no approved intent", async () => {
    const { orchestrator, workspace } = createRuntimeOrchestrator({ proposal: proposalFor("app/login/page.tsx") });
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      runId,
      runtimeExecutor: { executorId: "fake" },
      approvedIntent: runtimeIntent(workspace),
      localContext: localContextBundle(workspace),
    });
    await orchestrator.startRun(workspace, runId, toolContext());
    expect(state.events.find((event) => event.type === "diff_ready")?.payload).toMatchObject({
      reviewOnly: true,
      reviewOnlyReason: expect.stringMatching(/not be applied|not applied|but not applied/u),
    });
    expect(() =>
      orchestrator.createRun(workspace, refinement(), "feature_change", {
        runId: "run_runtime_no_intent",
        runtimeExecutor: { executorId: "fake" },
        localContext: localContextBundle(workspace),
      })).toThrow(/approved request intent/u);
  });

  it("refuses a proposal whose `before` is not the file the task was given", async () => {
    const forged = proposalFor("app/login/page.tsx");
    forged.diff.files[0]!.before = "SOMETHING THE EXECUTOR INVENTED";
    const { orchestrator, workspace } = createRuntimeOrchestrator({ proposal: forged });
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      runId,
      runtimeExecutor: { executorId: "fake" },
      approvedIntent: runtimeIntent(workspace),
      localContext: localContextBundle(workspace),
    });
    await expect(orchestrator.startRun(workspace, runId, toolContext())).rejects.toThrow(
      /does not start from the file the task was given/u,
    );
    expect(state.diff).toBeUndefined();
  });

  function startRuntimeRun(adapter: NodeExecutorAdapter) {
    const base = createRuntimeOrchestrator({});
    const executors = new ExecutorRegistry();
    executors.register(adapter);
    const orchestrator = new AgentOrchestrator({
      gateway: { complete: async () => { throw new Error("no model"); } } as unknown as ModelGateway,
      settingsService: new SettingsService(new InMemorySecretStore()),
      eventPersistence: "memory",
      executors,
      validateGeneratedDiffScope() {},
    });
    const state = orchestrator.createRun(base.workspace, refinement(), "feature_change", {
      runId,
      runtimeExecutor: { executorId: adapter.id },
      approvedIntent: runtimeIntent(base.workspace),
      localContext: localContextBundle(base.workspace),
    });
    return { orchestrator, workspace: base.workspace, state };
  }
  const neverSettles = (cancelled: { called: boolean }): NodeExecutorAdapter => ({
    id: "hang",
    describe: () => new FakeExecutorAdapter().describe(),
    start: async () => ({
      events: (async function* () { /* no events */ })(),
      result: new Promise<never>(() => undefined),
      cancel: async () => { cancelled.called = true; },
    }),
  });

  it("stops an adapter that ignores cancellation instead of hanging the run", async () => {
    const cancelled = { called: false };
    const { orchestrator, workspace, state } = startRuntimeRun(neverSettles(cancelled));
    const started = orchestrator.startRun(workspace, runId, toolContext());
    await vi.waitFor(() => expect(state.run.status).toBe("running"));
    orchestrator.cancelRun(runId);
    // A cancelled run settles quietly; the point is that it does not hang.
    await started;
    expect(cancelled.called).toBe(true);
    expect(state.run.status).toBe("cancelled");
  });

  it("closes the step when the adapter throws", async () => {
    const { orchestrator, workspace, state } = startRuntimeRun({
      id: "throws",
      describe: () => new FakeExecutorAdapter().describe(),
      start: async () => { throw new Error("adapter exploded"); },
    });
    await expect(orchestrator.startRun(workspace, runId, toolContext())).rejects.toThrow(/adapter exploded/u);
    expect(state.run.status).toBe("error");
    expect(state.events.map((event) => event.type)).toEqual(expect.arrayContaining(["step_started", "step_failed"]));
    expect(validateAgentRunEventSequence(state.events)).toEqual([]);
  });

  it("requestDecision waits for the card answer then continues the same run to a proposal", async () => {
    const root = mkdtempSync(join(tmpdir(), "orch-decision-resume-"));
    temporaryRoots.push(root);
    const store = new DurableRunStateStore(join(root, ".projectos"));
    const proposal = proposalFor("app/login/page.tsx");
    const executors = new ExecutorRegistry();
    executors.register(new FakeExecutorAdapter({
      decisionQuestion: "Proceed with the login edit?",
      proposal,
    }));
    const workspace = new ProjectOSWorkspaceStore().loadWorkspace(sampleWorkspaceRoot);
    const orchestrator = new AgentOrchestrator({
      gateway: {
        async complete() {
          throw new Error("The model gateway must not be used");
        },
      } as unknown as ModelGateway,
      settingsService: new SettingsService(new InMemorySecretStore()),
      eventPersistence: "memory",
      executors,
      createDecisionStore: () => store,
      pipelineBudget: { maxWallClockMs: 20_000 },
      validateGeneratedDiffScope(candidateRunId, diff) {
        const file = diff.files[0];
        if (
          diff.runId !== candidateRunId ||
          diff.files.length !== 1 ||
          file?.path !== "app/login/page.tsx"
        ) {
          throw new ProjectOSError("diff_scope_violation", `Diff for '${candidateRunId}' violates its scope`);
        }
      },
    });
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      runId,
      runtimeExecutor: { executorId: "fake", label: "Scripted executor" },
      approvedIntent: runtimeIntent(workspace),
      localContext: localContextBundle(workspace),
      executionPolicy: "review_first",
    });

    const started = orchestrator.startRun(workspace, runId, toolContext());
    let pending = store.listDecisions(runId).find((decision) => decision.status === "pending");
    for (let attempt = 0; attempt < 100 && !pending; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      pending = store.listDecisions(runId).find((decision) => decision.status === "pending");
    }
    expect(pending).toMatchObject({
      projectId: workspace.project.projectId,
      runId,
      rootRunId: runId,
      kind: "clarification",
      authorizedIntentId: "intent_runtime_leaf",
    });
    expect(pending?.scopeBindingHash).toMatch(/^[a-f0-9]{64}$/u);
    expect(orchestrator.hasActiveDecisionWait(pending!.id)).toBe(true);
    expect(store.loadCheckpoint(`checkpoint_decision_wait_${runId}`)?.pendingDecisionIds)
      .toEqual([pending!.id]);

    const resolved = store.resolveDecision(pending!.id, pending!.revision, { optionId: "continue" });
    expect(orchestrator.notifyDecisionAnswer(resolved)).toBe(true);
    await started;

    expect(state.diff).toEqual(proposal.diff);
    expect(state.run.status).toBe("awaiting_review");
    expect(store.loadDecision(pending!.id)?.status).toBe("resolved");
    expect(store.loadCheckpoint(`checkpoint_decision_wait_${runId}`)?.pendingDecisionIds).toEqual([]);
    expect(state.events.some((event) => event.type === "decision_summary")).toBe(true);
  });

  it("built-in model clarify JSON parks on waiting-decision then resumes the same root", async () => {
    const root = mkdtempSync(join(tmpdir(), "orch-model-clarify-"));
    temporaryRoots.push(root);
    const store = new DurableRunStateStore(join(root, ".projectos"));
    const clarifyOutput = JSON.stringify({
      action: "clarify",
      question: "Which login heading should the page use?",
      options: [
        { id: "welcome_back", label: "Welcome Back" },
        { id: "sign_in", label: "Sign in" },
      ],
    });
    const editOutput = JSON.stringify({
      summary: "Apply the clarified login heading",
      path: "app/login/page.tsx",
      edits: [{ search: "SELECTED_CONTEXT_MARKER", replace: "Welcome Back" }],
    });
    const secretStore = new InMemorySecretStore();
    const modelRequests: ModelGatewayRequest[] = [];
    let generationIndex = 0;
    const generationOutputs = [clarifyOutput, editOutput];
    const gateway = {
      async complete(_profile: unknown, request: ModelGatewayRequest) {
        modelRequests.push(request);
        const mode = isRecord(request.input) && typeof request.input.mode === "string"
          ? request.input.mode
          : undefined;
        if (mode === "locate_plan") {
          return {
            requestId: "req_plan",
            provider: "test",
            model: "test-model",
            output: validFileEditPlanOutput(),
            usage: { inputTokens: 1, outputTokens: 1 },
            latencyMs: 1,
          };
        }
        if (mode === "validate_proposal") {
          return {
            requestId: "req_validate",
            provider: "test",
            model: "test-model",
            output: validProposalValidationOutput(),
            usage: { inputTokens: 1, outputTokens: 1 },
            latencyMs: 1,
          };
        }
        const selected = generationOutputs[Math.min(generationIndex++, generationOutputs.length - 1)]!;
        return {
          requestId: `req_gen_${generationIndex}`,
          provider: "test",
          model: "test-model",
          output: selected,
          usage: { inputTokens: 1, outputTokens: 1 },
          latencyMs: 1,
        };
      },
    } as unknown as ModelGateway;
    const modelWorkspace = new ProjectOSWorkspaceStore().loadWorkspace(sampleWorkspaceRoot);
    modelWorkspace.settings = ProjectOSSettingsSchema.parse({
      ...modelWorkspace.settings,
      execution: {
        ...modelWorkspace.settings.execution,
        mode: "model",
        defaultAgentProfileId: "default-feature",
        defaultModelProfileId: "test-model",
        thinkingDepth: "off",
      },
      modelProfiles: [{
        id: "test-model",
        name: "Test Model",
        provider: "custom",
        apiFormat: "openai_chat",
        model: "test-model",
        baseUrl: "https://example.invalid",
        apiKeyRef: "model_profile:test-model",
        isDefault: true,
      }],
      agentProfiles: modelWorkspace.settings.agentProfiles.map((profile) =>
        profile.id === "default-feature"
          ? { ...profile, modelProfileId: "test-model", enabledTools: [], stepSequence: [] }
          : profile,
      ),
    });
    const modelOrchestrator = new AgentOrchestrator({
      gateway,
      settingsService: new SettingsService(secretStore),
      eventPersistence: "memory",
      createDecisionStore: () => store,
      pipelineBudget: { maxWallClockMs: 20_000 },
      validateGeneratedDiffScope(candidateRunId, diff) {
        const file = diff.files[0];
        if (
          diff.runId !== candidateRunId ||
          diff.files.length !== 1 ||
          file?.path !== "app/login/page.tsx"
        ) {
          throw new ProjectOSError("diff_scope_violation", `Diff for '${candidateRunId}' violates its scope`);
        }
      },
    });
    const clarifyRunId = "run_model_clarify";
    const state = modelOrchestrator.createRun(modelWorkspace, refinement(), "feature_change", {
      runId: clarifyRunId,
      approvedIntent: {
        ...runtimeIntent(modelWorkspace),
        id: "intent_model_clarify",
        executorSelection: { kind: "model", modelProfileId: "test-model" },
      },
      localContext: localContextBundle(modelWorkspace),
      executionPolicy: "review_first",
    });

    const started = modelOrchestrator.startRun(modelWorkspace, clarifyRunId, toolContext());
    let pending = store.listDecisions(clarifyRunId).find((decision) => decision.status === "pending");
    for (let attempt = 0; attempt < 150 && !pending; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      pending = store.listDecisions(clarifyRunId).find((decision) => decision.status === "pending");
    }
    expect(pending).toMatchObject({
      runId: clarifyRunId,
      rootRunId: clarifyRunId,
      kind: "clarification",
      question: "Which login heading should the page use?",
    });
    expect(pending?.options.map((option) => option.id)).toEqual(
      expect.arrayContaining(["welcome_back", "sign_in", "stop"]),
    );
    expect(pending?.options.some((option) => option.id === "continue")).toBe(false);
    expect(modelOrchestrator.hasActiveDecisionWait(pending!.id)).toBe(true);

    const resolved = store.resolveDecision(pending!.id, pending!.revision, { optionId: "welcome_back" });
    expect(modelOrchestrator.notifyDecisionAnswer(resolved)).toBe(true);
    await started;

    expect(state.run.status).toBe("awaiting_review");
    expect(state.diff?.files[0]?.after).toContain("Welcome Back");
    const generations = modelRequests.filter((request) => request.requestKind === "change_generation");
    expect(generations.length).toBeGreaterThanOrEqual(2);
    const resumed = generations.find((request) => {
      const outputs = Array.isArray((request.input as { stepOutputs?: unknown }).stepOutputs)
        ? (request.input as { stepOutputs: string[] }).stepOutputs
        : [];
      return outputs.some((item) => /User clarification for the authorized edit/i.test(item));
    });
    expect(resumed).toBeTruthy();
  });

  it("built-in model clarify Stop declines without staging a proposal", async () => {
    const root = mkdtempSync(join(tmpdir(), "orch-model-clarify-stop-"));
    temporaryRoots.push(root);
    const store = new DurableRunStateStore(join(root, ".projectos"));
    const clarifyOutput = JSON.stringify({
      action: "clarify",
      question: "Which login heading should the page use?",
      options: [
        { id: "welcome_back", label: "Welcome Back" },
        { id: "sign_in", label: "Sign in" },
      ],
    });
    const secretStore = new InMemorySecretStore();
    const gateway = {
      async complete(_profile: unknown, request: ModelGatewayRequest) {
        const mode = isRecord(request.input) && typeof request.input.mode === "string"
          ? request.input.mode
          : undefined;
        if (mode === "locate_plan") {
          return {
            requestId: "req_plan",
            provider: "test",
            model: "test-model",
            output: validFileEditPlanOutput(),
            usage: { inputTokens: 1, outputTokens: 1 },
            latencyMs: 1,
          };
        }
        return {
          requestId: "req_clarify",
          provider: "test",
          model: "test-model",
          output: clarifyOutput,
          usage: { inputTokens: 1, outputTokens: 1 },
          latencyMs: 1,
        };
      },
    } as unknown as ModelGateway;
    const modelWorkspace = new ProjectOSWorkspaceStore().loadWorkspace(sampleWorkspaceRoot);
    modelWorkspace.settings = ProjectOSSettingsSchema.parse({
      ...modelWorkspace.settings,
      execution: {
        ...modelWorkspace.settings.execution,
        mode: "model",
        defaultAgentProfileId: "default-feature",
        defaultModelProfileId: "test-model",
        thinkingDepth: "off",
      },
      modelProfiles: [{
        id: "test-model",
        name: "Test Model",
        provider: "custom",
        apiFormat: "openai_chat",
        model: "test-model",
        baseUrl: "https://example.invalid",
        apiKeyRef: "model_profile:test-model",
        isDefault: true,
      }],
      agentProfiles: modelWorkspace.settings.agentProfiles.map((profile) =>
        profile.id === "default-feature"
          ? { ...profile, modelProfileId: "test-model", enabledTools: [], stepSequence: [] }
          : profile,
      ),
    });
    const modelOrchestrator = new AgentOrchestrator({
      gateway,
      settingsService: new SettingsService(secretStore),
      eventPersistence: "memory",
      createDecisionStore: () => store,
      pipelineBudget: { maxWallClockMs: 20_000 },
      validateGeneratedDiffScope() {},
    });
    const clarifyRunId = "run_model_clarify_stop";
    const state = modelOrchestrator.createRun(modelWorkspace, refinement(), "feature_change", {
      runId: clarifyRunId,
      approvedIntent: {
        ...runtimeIntent(modelWorkspace),
        id: "intent_model_clarify_stop",
        executorSelection: { kind: "model", modelProfileId: "test-model" },
      },
      localContext: localContextBundle(modelWorkspace),
      executionPolicy: "review_first",
    });
    const started = modelOrchestrator.startRun(modelWorkspace, clarifyRunId, toolContext());
    let pending = store.listDecisions(clarifyRunId).find((decision) => decision.status === "pending");
    for (let attempt = 0; attempt < 150 && !pending; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      pending = store.listDecisions(clarifyRunId).find((decision) => decision.status === "pending");
    }
    expect(pending).toBeTruthy();
    const declined = store.resolveDecision(
      pending!.id,
      pending!.revision,
      { optionId: "stop" },
      "declined",
    );
    expect(modelOrchestrator.notifyDecisionAnswer(declined)).toBe(true);
    await expect(started).rejects.toMatchObject({ code: "operation_cancelled" });
    expect(state.diff).toBeUndefined();
    expect(state.run.status).toBe("cancelled");
    expect(state.events.some((event) => event.type === "run_cancelled")).toBe(true);
    expect(state.events.some((event) => event.type === "step_failed")).toBe(false);
  });

  it("requestDecision cancel supersedes the wait and does not stage a proposal", async () => {
    const root = mkdtempSync(join(tmpdir(), "orch-decision-cancel-"));
    temporaryRoots.push(root);
    const store = new DurableRunStateStore(join(root, ".projectos"));
    const executors = new ExecutorRegistry();
    executors.register(new FakeExecutorAdapter({
      decisionQuestion: "Abortable clarification?",
      proposal: proposalFor("app/login/page.tsx"),
    }));
    const workspace = new ProjectOSWorkspaceStore().loadWorkspace(sampleWorkspaceRoot);
    const orchestrator = new AgentOrchestrator({
      gateway: {
        async complete() {
          throw new Error("The model gateway must not be used");
        },
      } as unknown as ModelGateway,
      settingsService: new SettingsService(new InMemorySecretStore()),
      eventPersistence: "memory",
      executors,
      createDecisionStore: () => store,
      pipelineBudget: { maxWallClockMs: 20_000 },
      validateGeneratedDiffScope() {},
    });
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      runId,
      runtimeExecutor: { executorId: "fake" },
      approvedIntent: runtimeIntent(workspace),
      localContext: localContextBundle(workspace),
    });

    const started = orchestrator.startRun(workspace, runId, toolContext());
    let pending = store.listDecisions(runId).find((decision) => decision.status === "pending");
    for (let attempt = 0; attempt < 100 && !pending; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      pending = store.listDecisions(runId).find((decision) => decision.status === "pending");
    }
    expect(pending).toBeTruthy();
    orchestrator.cancelRun(runId);
    // startRun swallows AgentRunCancelledError; decision abort still clears wait without write.
    await started;
    expect(state.diff).toBeUndefined();
    expect(state.run.status).toBe("cancelled");
    expect(store.loadDecision(pending!.id)?.status).toBe("superseded");
    expect(store.loadCheckpoint(`checkpoint_decision_wait_${runId}`)?.pendingDecisionIds).toEqual([]);
    expect(orchestrator.hasActiveDecisionWait(pending!.id)).toBe(false);
  });

  it("resolving a durable decision after restart does not invent a write resume", async () => {
    const root = mkdtempSync(join(tmpdir(), "orch-decision-restart-"));
    temporaryRoots.push(root);
    const store = new DurableRunStateStore(join(root, ".projectos"));
    store.saveDecision({
      version: "0.1.0",
      id: "decision_restart_orphan",
      projectId: "proj_restart",
      rootRunId: "run_restart",
      runId: "run_restart",
      kind: "clarification",
      question: "Orphan after restart?",
      options: [{ id: "continue", label: "Continue" }, { id: "stop", label: "Stop" }],
      status: "pending",
      revision: 1,
      createdAt: new Date().toISOString(),
      scopeBindingHash: "a".repeat(64),
    });
    const orchestrator = new AgentOrchestrator({
      gateway: {
        async complete() {
          throw new Error("unused");
        },
      } as unknown as ModelGateway,
      settingsService: new SettingsService(new InMemorySecretStore()),
      eventPersistence: "memory",
      validateGeneratedDiffScope() {},
      createDecisionStore: () => store,
    });
    const resolved = store.resolveDecision("decision_restart_orphan", 1, { optionId: "continue" });
    expect(orchestrator.notifyDecisionAnswer(resolved)).toBe(false);
    expect(orchestrator.hasActiveDecisionWait("decision_restart_orphan")).toBe(false);
  });

  describe("independent validation of a runtime proposal", () => {
    const validatorProfile = {
      id: "validator-model", name: "Validator", provider: "ollama", model: "validator-model", apiKeyRef: "",
    } as unknown as ModelProfile;
    const verdictFor = (overrides: Record<string, unknown> = {}) =>
      validProposalValidationOutput({
        criteria: [{ criterion: "The login page is changed", status: "satisfied", explanation: "Done." }],
        ...overrides,
      });

    function startValidated(input: {
      adapter: NodeExecutorAdapter;
      validator: boolean;
      output?: string;
    }) {
      const requests: ModelGatewayRequest[] = [];
      const base = createRuntimeOrchestrator({});
      const executors = new ExecutorRegistry();
      executors.register(input.adapter);
      const orchestrator = new AgentOrchestrator({
        gateway: {
          async complete(_profile: unknown, request: ModelGatewayRequest) {
            requests.push(request);
            return {
              requestId: `validator_${requests.length}`,
              projectId: base.workspace.project.projectId,
              provider: "ollama",
              model: "validator-model",
              latencyMs: 1,
              output: input.output ?? verdictFor(),
              usage: { inputTokens: 1, outputTokens: 1 },
            };
          },
        } as unknown as ModelGateway,
        settingsService: new SettingsService(new InMemorySecretStore()),
        eventPersistence: "memory",
        executors,
        validateGeneratedDiffScope() {},
      });
      const state = orchestrator.createRun(base.workspace, refinement(), "feature_change", {
        runId,
        runtimeExecutor: { executorId: input.adapter.id },
        ...(input.validator ? { validatorExecution: { profile: validatorProfile, thinkingDepth: "low" as const } } : {}),
        approvedIntent: runtimeIntent(base.workspace),
        localContext: localContextBundle(base.workspace),
      });
      return { orchestrator, workspace: base.workspace, state, requests };
    }
    const proposal = () => proposalFor("app/login/page.tsx");
    const diffReady = (state: { events: Array<{ type: string; payload?: unknown }> }) =>
      state.events.find((event) => event.type === "diff_ready")?.payload as Record<string, unknown>;

    it("makes the proposal applicable once the validator model accepts it", async () => {
      const fake = new FakeExecutorAdapter({ proposal: proposal() });
      const { orchestrator, workspace, state, requests } = startValidated({ adapter: fake, validator: true });
      await orchestrator.startRun(workspace, runId, toolContext());
      expect(state.run.status).toBe("awaiting_review");
      expect(diffReady(state)?.reviewOnly).toBeUndefined();
      expect(requests).toHaveLength(1);
      expect(requests[0]).toMatchObject({ modelPreference: "validator-model", thinkingDepth: "low" });
      // The validator judges against the user's approved criteria, not text the executor wrote.
      const input = requests[0]!.input as { fileEditPlan: { acceptanceCriteria: string[] }; proposal: { summary: string } };
      expect(input.fileEditPlan.acceptanceCriteria).toEqual(["The login page is changed"]);
      expect(input.proposal.summary).toBe("Proposed change to app/login/page.tsx");
      expect(input.proposal.summary).not.toBe(state.diff!.summary);
      expect(() => orchestrator.requireValidatedProposal(runId, state.diff!)).not.toThrow();
      expect(validateAgentRunEventSequence(state.events)).toEqual([]);
    });

    it("fails the run, without restarting the executor, when the validator rejects the proposal", async () => {
      const fake = new FakeExecutorAdapter({ proposal: proposal() });
      const invalid = verdictFor({
        verdict: "invalid",
        criteria: [{ criterion: "The login page is changed", status: "unsatisfied", explanation: "It is not." }],
      });
      const { orchestrator, workspace, state, requests } = startValidated({ adapter: fake, validator: true, output: invalid });
      await expect(orchestrator.startRun(workspace, runId, toolContext())).rejects.toThrow(/rejected the generated proposal/u);
      expect(requests).toHaveLength(1);
      expect(state.run.status).toBe("error");
      expect(() => orchestrator.requireValidatedProposal(runId, state.diff!)).toThrow(/independent validation/u);
    });

    it("keeps the proposal review-only when no validator model was chosen", async () => {
      const fake = new FakeExecutorAdapter({ proposal: proposal() });
      const { orchestrator, workspace, state, requests } = startValidated({ adapter: fake, validator: false });
      await orchestrator.startRun(workspace, runId, toolContext());
      expect(requests).toHaveLength(0);
      expect(diffReady(state)).toMatchObject({ reviewOnly: true, reviewOnlyReason: expect.stringMatching(/No validator model/u) });
      expect(() => orchestrator.requireValidatedProposal(runId, state.diff!)).toThrow(/independent validation/u);
    });

    it("never validates or applies a dev stand-in, even when a validator is configured", async () => {
      const fake = new FakeExecutorAdapter({ proposal: proposal() });
      const standIn: NodeExecutorAdapter = {
        id: "fake", devOnly: true, label: "Stand-in",
        describe: () => fake.describe(), start: (task, host) => fake.start(task, host),
      };
      const { orchestrator, workspace, state, requests } = startValidated({ adapter: standIn, validator: true });
      await orchestrator.startRun(workspace, runId, toolContext());
      expect(requests).toHaveLength(0);
      expect(diffReady(state)).toMatchObject({ reviewOnly: true, reviewOnlyReason: expect.stringMatching(/development stand-in/u) });
      expect(() => orchestrator.requireValidatedProposal(runId, state.diff!)).toThrow(/independent validation/u);
    });
  });

  describe("host operations and child tasks", () => {
    const contract = {
      contractId: "plan_1:profile_api",
      producerTaskId: "plan_1:api",
      consumerTaskIds: ["plan_1:ui"],
      identity: { kind: "endpoint" as const, name: "GET /api/profile" },
      behavior: "Returns the signed-in user's profile",
      failureSemantics: "401 when signed out",
      acceptanceExamples: [{ input: "signed in", expected: "200 with profile" }],
    };
    const bundleFor = (workspace: Parameters<typeof localContextBundle>[0]) => {
      const bundle = localContextBundle(workspace);
      return { ...bundle, scope: { ...bundle.scope, nodeId: "feat_login" } } as typeof bundle;
    };

    function hostNodeBundle(
      workspace: Parameters<typeof localContextBundle>[0],
      extraUnauthorizedPath = "app/admin/page.tsx",
    ): NodeContextBundle {
      const base = localContextBundle(workspace);
      const unauthorized = "UNAUTHORIZED_ADMIN_MARKER";
      return {
        version: "0.2.0",
        projectId: workspace.project.projectId,
        assembledAt: "2026-07-18T00:00:00.000Z",
        scope: { kind: "node", nodeId: "feat_login" },
        responseLanguage: "und",
        project: base.project,
        neighborhood: {
          ...base.neighborhood,
          selected: base.neighborhood.selected,
        },
        fileManifest: [
          ...base.fileManifest.map((file) => ({
            ...file,
            relationship: "connected" as const,
          })),
          {
            path: extraUnauthorizedPath,
            relationship: "connected",
            linkedRole: "supporting",
            disposition: "exact",
            byteLength: unauthorized.length,
            sha256: `sha256:${"a".repeat(64)}`,
            includedByteLength: unauthorized.length,
            content: unauthorized,
          },
        ],
        allowedReadPaths: [...base.allowedReadPaths, extraUnauthorizedPath],
        allowedWritePaths: [],
        budget: {
          ...base.budget,
          selectedEstimatedTokens: 0,
        },
        bundleHash: `sha256:${"f".repeat(64)}`,
      };
    }

    function probeRun(parent: boolean, withValidator = parent) {
      const seen: { task?: ExecutorTask; inside?: unknown; outside?: string } = {};
      const probe: NodeExecutorAdapter = {
        id: "probe",
        describe: () => new FakeExecutorAdapter().describe(),
        start: async (task, host) => {
          seen.task = task;
          seen.inside = await host.listChildren({ taskId: task.taskId, nodeId: "feat_login" });
          try {
            await host.listChildren({ taskId: task.taskId, nodeId: "container_saas_database" });
          } catch (error) {
            seen.outside = error instanceof Error ? error.message : String(error);
          }
          return new FakeExecutorAdapter({ proposal: {
            proposalId: `proposal_${task.taskId}`,
            taskId: task.taskId,
            diff: { runId: task.runId, summary: "x", files: [{
              path: "app/login/page.tsx", changeType: "modify", before: "SELECTED_CONTEXT_MARKER", after: "AFTER",
            }] },
          } }).start(task, host);
        },
      };
      const base = createRuntimeOrchestrator({});
      const executors = new ExecutorRegistry();
      executors.register(probe);
      const orchestrator = new AgentOrchestrator({
        gateway: { complete: async () => { throw new Error("no model"); } } as unknown as ModelGateway,
        settingsService: new SettingsService(new InMemorySecretStore()),
        eventPersistence: "memory",
        executors,
        validateGeneratedDiffScope() {},
      });
      const validator = { profile: { id: "validator-model", name: "V", provider: "ollama", model: "v", apiKeyRef: "" } as unknown as ModelProfile, thinkingDepth: "low" as const };
      const root = orchestrator.createRun(base.workspace, refinement(), "feature_change", {
        runId,
        runtimeExecutor: { executorId: "probe" },
        ...(withValidator ? { validatorExecution: validator } : {}),
        approvedIntent: runtimeIntent(base.workspace),
        localContext: bundleFor(base.workspace),
      });
      // The parent's plan names the child by its plan task id, which is what contracts refer to.
      if (parent) {
        (root as { hierarchyPlan?: unknown }).hierarchyPlan = { planId: "plan_1" };
        root.delegatedHierarchyChildren = [{ taskId: "ui", runId: "run_runtime_child", targetKind: "leaf-file" }];
      }
      const child = parent
        ? orchestrator.createRun(base.workspace, refinement(), "feature_change", {
            runId: "run_runtime_child",
            parentRunId: runId,
            rootRunId: runId,
            interfaceContracts: [contract],
            localContext: bundleFor(base.workspace),
          })
        : undefined;
      return { orchestrator, workspace: base.workspace, root, child, seen, validator };
    }

    it("lets a task list only the nodes inside its own subtree", async () => {
      const { orchestrator, workspace, seen } = probeRun(false);
      await orchestrator.startRun(workspace, runId, toolContext());
      expect(seen.inside).toEqual({ nodeIds: [], totalCount: 0 });
      expect(seen.outside).toMatch(/outside this task's subtree/u);
    });

    it("gives a child its parent's executor and validator, and its own contracts in the task", async () => {
      const { orchestrator, workspace, child, seen, validator } = probeRun(true);
      expect(child!.run.executor).toMatchObject({ kind: "runtime", executorId: "probe" });
      expect(child!.validatorExecution).toEqual(validator);
      // The validator is not stubbed here, so the run fails after the executor has produced its task.
      await orchestrator.startRun(workspace, "run_runtime_child", toolContext()).catch(() => undefined);
      expect(seen.task?.taskId).toBe("plan_1:ui");
      expect(seen.task?.runId).toBe("run_runtime_child");
      expect(seen.task?.interfaceContracts).toEqual([contract]);
      expect(seen.task?.interfaceContractIds).toEqual([contract.contractId]);
    });

    it("projects inspectNode through the task's allowed read paths", async () => {
      const seen: {
        inspected?: NodeContextBundle;
        outside?: string;
      } = {};
      const probe: NodeExecutorAdapter = {
        id: "probe-inspect",
        describe: () => new FakeExecutorAdapter().describe(),
        start: async (task, host) => {
          seen.inspected = await host.inspectNode({ taskId: task.taskId, nodeId: "feat_login" });
          try {
            await host.inspectNode({ taskId: task.taskId, nodeId: "container_saas_database" });
          } catch (error) {
            seen.outside = error instanceof Error ? error.message : String(error);
          }
          return new FakeExecutorAdapter({
            proposal: {
              proposalId: `proposal_${task.taskId}`,
              taskId: task.taskId,
              diff: {
                runId: task.runId,
                summary: "x",
                files: [{
                  path: "app/login/page.tsx",
                  changeType: "modify",
                  before: "SELECTED_CONTEXT_MARKER",
                  after: "AFTER",
                }],
              },
            },
          }).start(task, host);
        },
      };
      const workspace = new ProjectOSWorkspaceStore().loadWorkspace(sampleWorkspaceRoot);
      const executors = new ExecutorRegistry();
      executors.register(probe);
      const assembled = hostNodeBundle(workspace);
      const orchestrator = new AgentOrchestrator({
        gateway: { complete: async () => { throw new Error("no model"); } } as unknown as ModelGateway,
        settingsService: new SettingsService(new InMemorySecretStore()),
        eventPersistence: "memory",
        executors,
        assembleNodeContext: async () => assembled,
        validateGeneratedDiffScope() {},
      });
      orchestrator.createRun(workspace, refinement(), "feature_change", {
        runId,
        runtimeExecutor: { executorId: "probe-inspect" },
        approvedIntent: runtimeIntent(workspace),
        localContext: bundleFor(workspace),
      });
      await orchestrator.startRun(workspace, runId, toolContext());
      expect(seen.inspected?.scope).toEqual({ kind: "node", nodeId: "feat_login" });
      expect(seen.inspected?.allowedReadPaths).toEqual(["app/login/page.tsx", "lib/auth.ts"]);
      expect(seen.inspected?.fileManifest.map((file) => file.path)).toEqual([
        "app/login/page.tsx",
        "lib/auth.ts",
      ]);
      expect(JSON.stringify(seen.inspected)).not.toContain("UNAUTHORIZED_ADMIN_MARKER");
      expect(seen.outside).toMatch(/outside this task's subtree/u);
    });

    it("consults a node with a deterministic summary when no model profile is bound", async () => {
      const seen: { consult?: { nodeId: string; answer: string; sourcePaths: string[] } } = {};
      const probe: NodeExecutorAdapter = {
        id: "probe-consult",
        describe: () => new FakeExecutorAdapter().describe(),
        start: async (task, host) => {
          seen.consult = await host.consultNode({
            taskId: task.taskId,
            nodeId: "feat_login",
            question: "Where is the login page implemented?",
          });
          return new FakeExecutorAdapter({
            proposal: {
              proposalId: `proposal_${task.taskId}`,
              taskId: task.taskId,
              diff: {
                runId: task.runId,
                summary: "x",
                files: [{
                  path: "app/login/page.tsx",
                  changeType: "modify",
                  before: "SELECTED_CONTEXT_MARKER",
                  after: "AFTER",
                }],
              },
            },
          }).start(task, host);
        },
      };
      const workspace = new ProjectOSWorkspaceStore().loadWorkspace(sampleWorkspaceRoot);
      const executors = new ExecutorRegistry();
      executors.register(probe);
      const orchestrator = new AgentOrchestrator({
        gateway: { complete: async () => { throw new Error("consult must not call the model without a profile"); } } as unknown as ModelGateway,
        settingsService: new SettingsService(new InMemorySecretStore()),
        eventPersistence: "memory",
        executors,
        assembleNodeContext: async () => hostNodeBundle(workspace),
        validateGeneratedDiffScope() {},
      });
      orchestrator.createRun(workspace, refinement(), "feature_change", {
        runId,
        runtimeExecutor: { executorId: "probe-consult" },
        approvedIntent: runtimeIntent(workspace),
        localContext: bundleFor(workspace),
      });
      await orchestrator.startRun(workspace, runId, toolContext());
      expect(seen.consult?.nodeId).toBe("feat_login");
      expect(seen.consult?.sourcePaths).toEqual(["app/login/page.tsx", "lib/auth.ts"]);
      expect(seen.consult?.answer).toContain("app/login/page.tsx");
      expect(seen.consult?.answer).not.toContain("UNAUTHORIZED_ADMIN_MARKER");
      expect(seen.consult?.answer).not.toContain("app/admin/page.tsx");
    });

    it("refuses host requestDecision until a durable decision store is wired", async () => {
      const seen: { error?: string } = {};
      const probe: NodeExecutorAdapter = {
        id: "probe-decision-missing",
        describe: () => new FakeExecutorAdapter().describe(),
        start: async (task, host) => {
          try {
            await host.requestDecision({
              taskId: task.taskId,
              question: "Continue?",
            });
          } catch (error) {
            seen.error = error instanceof Error ? error.message : String(error);
          }
          return new FakeExecutorAdapter({
            proposal: {
              proposalId: `proposal_${task.taskId}`,
              taskId: task.taskId,
              diff: {
                runId: task.runId,
                summary: "x",
                files: [{
                  path: "app/login/page.tsx",
                  changeType: "modify",
                  before: "SELECTED_CONTEXT_MARKER",
                  after: "AFTER",
                }],
              },
            },
          }).start(task, host);
        },
      };
      const workspace = new ProjectOSWorkspaceStore().loadWorkspace(sampleWorkspaceRoot);
      const executors = new ExecutorRegistry();
      executors.register(probe);
      const orchestrator = new AgentOrchestrator({
        gateway: { complete: async () => { throw new Error("no model"); } } as unknown as ModelGateway,
        settingsService: new SettingsService(new InMemorySecretStore()),
        eventPersistence: "memory",
        executors,
        validateGeneratedDiffScope() {},
      });
      orchestrator.createRun(workspace, refinement(), "feature_change", {
        runId,
        runtimeExecutor: { executorId: "probe-decision-missing" },
        approvedIntent: runtimeIntent(workspace),
        localContext: bundleFor(workspace),
      });
      await orchestrator.startRun(workspace, runId, toolContext());
      expect(seen.error).toMatch(/request_decision/u);
    });
  });

  it("rejects a run bound to an executor that is not registered", () => {
    const { orchestrator, workspace } = createRuntimeOrchestrator({});
    expect(() =>
      orchestrator.createRun(workspace, refinement(), "feature_change", {
        runtimeExecutor: { executorId: "missing" },
        localContext: localContextBundle(workspace),
      })).toThrow(/not registered/);
  });
});

function createModelOrchestrator(
  output: string | StubModelResponse | StubModelResponse[],
  stepSequence: AgentFlowStepKind[] = [],
  workspaceRoot = sampleWorkspaceRoot,
  planResponses: StubModelResponse[] = [{ output: validFileEditPlanOutput() }],
  eventPersistence: AgentRunEventPersistence = "memory",
  validationResponses: StubModelResponse[] = [{ output: validProposalValidationOutput() }],
  automaticLeafExecution?: AutomaticLeafExecutionDependency,
  pipelineBudget?: Partial<LeafPipelineBudget>,
  auditDirectory?: string,
) {
  const workspace = new ProjectOSWorkspaceStore().loadWorkspace(workspaceRoot);
  workspace.settings = ProjectOSSettingsSchema.parse({
    ...workspace.settings,
    execution: {
      ...workspace.settings.execution,
      mode: "model",
      defaultAgentProfileId: "default-feature",
      defaultModelProfileId: "test-model",
      thinkingDepth: "off",
    },
    modelProfiles: [{
      id: "test-model",
      name: "Test Model",
      provider: "custom",
      apiFormat: "openai_chat",
      model: "test-model",
      baseUrl: "https://example.invalid",
      apiKeyRef: "model_profile:test-model",
      isDefault: true,
    }],
    agentProfiles: workspace.settings.agentProfiles.map((profile) =>
      profile.id === "default-feature"
        ? { ...profile, modelProfileId: "test-model", enabledTools: [], stepSequence }
        : profile,
    ),
  });
  const secretStore = new InMemorySecretStore();
  const requests: ModelGatewayRequest[] = [];
  const scopeValidationCalls: GeneratedDiff[] = [];
  const generationResponses = typeof output === "string"
    ? [{ output }]
    : Array.isArray(output)
      ? output
      : [output];
  let planResponseIndex = 0;
  let generationResponseIndex = 0;
  let validationResponseIndex = 0;
  const gateway = {
    async complete(_profile: unknown, request: ModelGatewayRequest) {
      requests.push(request);
      const mode = isRecord(request.input) && typeof request.input.mode === "string"
        ? request.input.mode
        : undefined;
      const selected = mode === "locate_plan"
        ? planResponses[Math.min(planResponseIndex++, planResponses.length - 1)]!
        : mode === "validate_proposal"
          ? validationResponses[
              Math.min(validationResponseIndex++, validationResponses.length - 1)
            ]!
          : generationResponses[
              Math.min(generationResponseIndex++, generationResponses.length - 1)
            ]!;
      selected.beforeReturn?.();
      return {
        requestId: "req_test",
        provider: "test",
        model: "test-model",
        output: selected.output,
        ...(selected.finishReason ? { finishReason: selected.finishReason } : {}),
        ...(selected.reasoning ? { reasoning: selected.reasoning } : {}),
        usage: { inputTokens: 1, outputTokens: 1 },
        latencyMs: 1,
      };
    },
  } as unknown as ModelGateway;
  const orchestrator = new AgentOrchestrator({
    gateway,
    settingsService: new SettingsService(secretStore),
    eventPersistence,
    validateGeneratedDiffScope(runId, diff) {
      scopeValidationCalls.push(diff);
      const file = diff.files[0];
      if (
        diff.runId !== runId ||
        diff.files.length !== 1 ||
        file?.changeType !== "modify" ||
        file.path !== "app/login/page.tsx"
      ) {
        throw new ProjectOSError(
          "diff_scope_violation",
          `Generated diff for run '${runId}' violates its bound scope`,
        );
      }
    },
    ...(automaticLeafExecution ? { automaticLeafExecution } : {}),
    ...(pipelineBudget ? { pipelineBudget } : {}),
    ...(auditDirectory ? { auditDirectory } : {}),
  });
  return { orchestrator, workspace, requests, scopeValidationCalls };
}

const DEPENDENCY_PLAN_MODES: ReadonlySet<string> = new Set([
  "ask-once",
  "ask-always",
  "dependency-contract",
  "dependency-failed",
  "contract-kind-retry",
  "contract-kind-always-wrong",
  "plan-extra-keys",
  "plan-long-text",
  "plan-unreferenced-contract",
  "plan-inherited-contract-id",
  "plan-numeric-examples",
  "contract-kind-twice-wrong",
  "batch-uncertain",
  "batch-unsatisfied",
  "batch-inconsistent-files",
  "ask-once",
  "ask-always",
  "leaf-uncertain",
  "batch-truncated-once",
  "plan-self-consumer",
  "batch-repairable",
  "shared-file-sequential",
  "shared-file-parallel",
  "batch-drifting-copy",
]);

type HierarchyBudgetHarnessMode =
  | "leaf-cap"
  | "planner-cap"
  | "misleveled-child"
  | "dependency-contract"
  | "dependency-failed"
  | "contract-kind-retry"
  | "contract-kind-always-wrong"
  | "plan-extra-keys"
  | "plan-long-text"
  | "plan-unreferenced-contract"
  | "plan-inherited-contract-id"
  | "plan-numeric-examples"
  | "contract-kind-twice-wrong"
  | "batch-uncertain"
  | "batch-unsatisfied"
  | "batch-inconsistent-files"
  | "ask-once"
  | "ask-always"
  | "leaf-uncertain"
  | "batch-truncated-once"
  | "plan-self-consumer"
  | "batch-repairable"
  | "shared-file-sequential"
  | "shared-file-parallel"
  | "batch-drifting-copy";

interface HierarchyBudgetNode {
  id: string;
  level: "context" | "container" | "component";
  children: string[];
  files: string[];
}

function createHierarchyBudgetHarness(
  mode: HierarchyBudgetHarnessMode,
  rootPolicy: "review_first" | "automatic" = "review_first",
  extra: { decisions?: import("./index.js").RunDecisionPort } = {},
) {
  const workspace = new ProjectOSWorkspaceStore().loadWorkspace(sampleWorkspaceRoot);
  workspace.settings = ProjectOSSettingsSchema.parse({
    ...workspace.settings,
    execution: {
      ...workspace.settings.execution,
      mode: "model",
      defaultAgentProfileId: "default-feature",
      defaultModelProfileId: "test-model",
      thinkingDepth: "off",
    },
    modelProfiles: [{
      id: "test-model",
      name: "Test Model",
      provider: "custom",
      apiFormat: "openai_chat",
      model: "test-model",
      baseUrl: "https://example.invalid",
      apiKeyRef: "model_profile:test-model",
      isDefault: true,
    }],
    agentProfiles: workspace.settings.agentProfiles.map((profile) =>
      profile.id === "default-feature"
        ? { ...profile, modelProfileId: "test-model", enabledTools: [] }
        : profile,
    ),
  });

  const nodes = new Map<string, HierarchyBudgetNode>();
  const contextIds: string[] = [];
  if (DEPENDENCY_PLAN_MODES.has(mode)) {
    for (const name of ["producer", "consumer"]) {
      const contextId = `dependency_context_${name}`;
      const containerId = `dependency_container_${name}`;
      const componentId = `dependency_component_${name}`;
      const file = `src/${name}/index.ts`;
      contextIds.push(contextId);
      nodes.set(contextId, { id: contextId, level: "context", children: [containerId], files: [] });
      nodes.set(containerId, { id: containerId, level: "container", children: [componentId], files: [] });
      // Two components that both own one file: each planner would pick it.
      const sharesAFile = mode === "shared-file-sequential" || mode === "shared-file-parallel";
      nodes.set(componentId, { id: componentId, level: "component", children: [], files: sharesAFile ? [file, "src/shared/index.ts"] : [file] });
    }
  } else if (mode === "leaf-cap") {
    for (let branch = 0; branch < 5; branch += 1) {
      const contextId = `budget_context_${branch}`;
      const containerId = `budget_container_${branch}`;
      const componentId = `budget_component_${branch}`;
      const files = Array.from(
        { length: 8 },
        (_, index) => `src/${componentId}/file_${index}.ts`,
      );
      contextIds.push(contextId);
      nodes.set(contextId, {
        id: contextId,
        level: "context",
        children: [containerId],
        files: [],
      });
      nodes.set(containerId, {
        id: containerId,
        level: "container",
        children: [componentId],
        files: [],
      });
      nodes.set(componentId, {
        id: componentId,
        level: "component",
        children: [],
        files,
      });
    }
  } else if (mode === "planner-cap") {
    for (let branch = 0; branch < 8; branch += 1) {
      const contextId = `budget_context_${branch}`;
      const containerIds = Array.from(
        { length: 8 },
        (_, index) => `budget_container_${branch}_${index}`,
      );
      contextIds.push(contextId);
      nodes.set(contextId, {
        id: contextId,
        level: "context",
        children: containerIds,
        files: [],
      });
      for (const containerId of containerIds) {
        nodes.set(containerId, {
          id: containerId,
          level: "container",
          children: [],
          files: [],
        });
      }
    }
  } else {
    const contextId = "budget_context_misleveled";
    contextIds.push(contextId);
    nodes.set(contextId, {
      id: contextId,
      level: "context",
      children: [],
      files: [],
    });
  }

  const planRequests: Array<{ planRetry: unknown; userAnswers?: unknown; systemPrompt: string; maxOutputTokens?: number; tools?: Array<{ function: { name: string; parameters: Record<string, unknown> } }> }> = [];
  let rootPlanCalls = 0;
  const wholeTreeReviews: Array<{ maxOutputTokens?: number; systemPrompt: string }> = [];
  const generationRequests: Array<{ path: string; systemPrompt: string }> = [];
  const taskContextSeen: Array<{ mode: string | undefined; path: string | undefined; upstream: unknown; systemPrompt: string }> = [];
  const counters = {
    plannerChildrenCreated: 0,
    leafChildrenCreated: 0,
    leafRunsStarted: 0,
  };
  const gateway = {
    async complete(_profile: unknown, request: ModelGatewayRequest) {
      const input = isRecord(request.input) ? request.input : {};
      const requestMode = typeof input.mode === "string" ? input.mode : undefined;
      const immediateTargets = isRecord(input.immediateTargets)
        ? input.immediateTargets
        : undefined;
      const allowedIds = Array.isArray(immediateTargets?.allowedIds)
        ? immediateTargets.allowedIds.filter((value): value is string => typeof value === "string")
        : [];
      const localContext = isRecord(input.localContext) ? input.localContext : undefined;
      const localScope = localContext && isRecord(localContext.scope)
        ? localContext.scope
        : undefined;
      const fileEditPlan = isRecord(input.fileEditPlan) ? input.fileEditPlan : undefined;
      const transactionPlan = isRecord(input.transactionPlan) ? input.transactionPlan : undefined;
      const selectedPath = typeof localScope?.selectedFilePath === "string"
        ? localScope.selectedFilePath
        : typeof fileEditPlan?.path === "string"
          ? fileEditPlan.path
          : undefined;
      const nodeTaskContext = isRecord(input.nodeTaskContext) ? input.nodeTaskContext : undefined;
      taskContextSeen.push({
        mode: requestMode,
        path: selectedPath,
        upstream: nodeTaskContext?.upstreamProposals,
        systemPrompt: request.systemPrompt ?? "",
      });
      let output: string;

      if (requestMode === "validate_whole_tree_batch" && Array.isArray(transactionPlan?.leaves)) {
        wholeTreeReviews.push({
          ...(request.maxOutputTokens !== undefined ? { maxOutputTokens: request.maxOutputTokens } : {}),
          systemPrompt: request.systemPrompt ?? "",
        });
        output = JSON.stringify({
          verdict: "valid",
          tasks: transactionPlan.leaves.filter(isRecord).map((leaf, leafIndex) => ({
            // A reviewer that copies identity and criteria back imperfectly.
            taskId: mode === "batch-drifting-copy" ? `copied_${leafIndex}` : leaf.transactionTaskId,
            childRunId: leaf.childRunId,
            path: mode === "batch-drifting-copy" ? `./${String(leaf.filePath)}` : leaf.filePath,
            status: "consistent",
            criteria: Array.isArray(leaf.acceptanceCriteria)
              ? leaf.acceptanceCriteria.map((criterion, criterionIndex) => {
                  // The reviewer finds a real bug in the second file on its first look only.
                  const repairableFault = mode === "batch-repairable" && wholeTreeReviews.length === 1 && leafIndex === 1 && criterionIndex === 0;
                  return {
                    criterion: mode === "batch-drifting-copy" ? `${String(criterion)} (reworded)` : criterion,
                    // The reviewer cannot run a build or read another page: one criterion is "uncertain".
                    status: criterionIndex === 0 && mode === "batch-uncertain" ? "uncertain"
                      : (criterionIndex === 0 && (mode === "batch-unsatisfied" || mode === "batch-inconsistent-files")) || repairableFault ? "unsatisfied"
                        : "satisfied",
                    explanation: repairableFault
                      ? "The consumer reads prisma.teamMember, a model that does not exist; the schema's model is membership."
                      : "The delegated receipt contract is checked.",
                  };
                })
              : [],
            summary: "The delegated proposal satisfies its task contract.",
          })),
          crossFileAssessment: mode === "batch-inconsistent-files"
            ? { status: "inconsistent", summary: "The consumer calls a function the producer no longer exports." }
            : { status: "consistent", summary: "The shared receipt interface is consistent." },
          summary: "The complete receipt change is consistent.",
          rationale: "The producer and consumer use the same interface contract.",
        });
      } else if (requestMode === "plan_graph_delegation") {
        planRequests.push({
          planRetry: input.planRetry,
          ...(input.userAnswers !== undefined ? { userAnswers: input.userAnswers } : {}),
          systemPrompt: request.systemPrompt ?? "",
          ...(request.maxOutputTokens !== undefined ? { maxOutputTokens: request.maxOutputTokens } : {}),
          ...(request.structured ? { tools: request.structured.tools as never } : {}),
        });
        // The model's natural word for a function is "function"; the contract schema only knows
        // symbol, endpoint and message. "contract-kind-retry" corrects itself once it is told why.
        const isRootPlan = immediateTargets?.kind === "planner" && allowedIds.length === 2;
        if (isRootPlan) rootPlanCalls += 1;
        const asksNow = isRootPlan && (mode === "ask-always" || (mode === "ask-once" && rootPlanCalls === 1));
        if (asksNow) {
          // The model cannot choose between two readings of the request and asks, as it was told it may.
          return {
            requestId: `request_ask_${rootPlanCalls}`,
            provider: "test",
            model: "test-model",
            output: JSON.stringify({
              ask_user: {
                question: "Should the receipt be sent to the account email or to another address?",
                options: [{ id: "a", label: "Account email" }, { id: "b", label: "Another address" }],
                recommendation: "a",
              },
            }),
            usage: { inputTokens: 1, outputTokens: 1 },
            usageStatus: "reported",
            latencyMs: 1,
          } as never;
        }
        const contractKind = mode === "contract-kind-always-wrong" ||
          (mode === "contract-kind-retry" && !input.planRetry) ||
          (mode === "contract-kind-twice-wrong" && rootPlanCalls <= 2)
          ? "function"
          : "endpoint";
        if ((DEPENDENCY_PLAN_MODES.has(mode)) &&
          immediateTargets?.kind === "planner" && allowedIds.length === 2) {
          const extra = mode === "plan-extra-keys";
          const longText = mode === "plan-long-text";
          // The contract names its producer and consumer, but the tasks do not repeat its id.
          const contractRefs = mode === "plan-unreferenced-contract"
            ? []
            : mode === "plan-inherited-contract-id"
              ? ["contract_receipt", "plan_parent:inherited_contract"]
              : ["contract_receipt"];
          output = JSON.stringify({
            ...(extra ? { "^": "stray" } : {}),
            objective: longText ? `Coordinate the receipt producer and consumer. ${"Detail. ".repeat(120)}` : "Coordinate the receipt producer and consumer",
            tasks: [
              {
                ...(extra ? { taskKeyNote: "ignored" } : {}),
                taskKey: "producer",
                nodeId: allowedIds[0],
                dependencyTaskKeys: [],
                interfaceContractIds: contractRefs,
                objective: "Expose the receipt endpoint",
                acceptanceCriteria: ["The endpoint returns a receipt id"],
              },
              {
                ...(extra ? { taskKeyNote: "ignored" } : {}),
                taskKey: "consumer",
                nodeId: allowedIds[1],
                dependencyTaskKeys: mode === "shared-file-parallel" ? [] : ["producer"],
                interfaceContractIds: contractRefs,
                objective: "Display the receipt id",
                acceptanceCriteria: ["The confirmation shows the endpoint receipt id"],
              },
            ],
            contracts: [{
              contractId: "contract_receipt",
              producerTaskKey: "producer",
              consumerTaskKeys: mode === "plan-self-consumer" ? ["producer", "consumer", "consumer"] : ["consumer"],
              ...(extra ? { note: "ignored" } : {}),
              identity: { kind: contractKind, name: "POST /api/receipts" },
              behavior: "Creates one receipt for one successful payment",
              units: "receipt id is an opaque string",
              failureSemantics: "Duplicate payment ids return the original receipt",
              acceptanceExamples: mode === "plan-numeric-examples"
                ? [{ input: "2 todo and 1 in_progress", expected: 3 }, { input: "no team", expected: 0 }, { input: "closed", expected: false }]
                : [{ input: "payment_1", expected: "receipt_1" }],
            }],
            rationale: longText
              ? `The consumer depends on the receipt id contract produced by the API. ${"Because. ".repeat(120)}`
              : "The consumer depends on the receipt id contract produced by the API.",
          });
        } else if (immediateTargets?.kind === "planner" && allowedIds.length > 0) {
          output = JSON.stringify({
            objective: "Expand the bounded synthetic hierarchy",
            tasks: allowedIds.map((nodeId) => ({
              nodeId,
              objective: `Plan ${nodeId}`,
              acceptanceCriteria: [`${nodeId} is delegated`],
            })),
            rationale: "Exercise recursive server-owned budget enforcement.",
          });
        } else if (immediateTargets?.kind === "leaf-file" && allowedIds.length > 0) {
          output = JSON.stringify({
            objective: "Prepare bounded synthetic leaf changes",
            tasks: allowedIds.map((path) => ({
              path,
              objective: `Change ${path}`,
              acceptanceCriteria: [`${path} is updated`],
            })),
            rationale: "Exercise the whole-tree leaf cap before child creation.",
          });
        } else {
          output = "invalid empty hierarchy plan";
        }
      } else if (requestMode === "locate_plan" && selectedPath) {
        counters.leafRunsStarted += 1;
        output = mode === "dependency-failed" && selectedPath.includes("/producer/")
          ? "invalid producer task plan"
          : JSON.stringify({
          path: selectedPath,
          objective: `Change ${selectedPath}`,
          targetDescription: "The exact synthetic source marker",
          anchors: ["SOURCE_MARKER"],
          constraints: ["Modify only the authorized synthetic file"],
          acceptanceCriteria: [`${selectedPath} is updated`],
          rationale: "The synthetic leaf owns its exact marker.",
          });
      } else if (requestMode === "validate_proposal" && selectedPath) {
        const criteria = Array.isArray(fileEditPlan?.acceptanceCriteria)
          ? fileEditPlan.acceptanceCriteria.filter(
              (value): value is string => typeof value === "string",
            )
          : [];
        output = JSON.stringify({
          path: selectedPath,
          verdict: "valid",
          criteria: criteria.map((criterion, criterionIndex) => ({
            criterion,
            // A leaf reviewer cannot run the build an inherited criterion mentions.
            status: mode === "leaf-uncertain" && criterionIndex === 0 ? "uncertain" : "satisfied",
            explanation: "The exact synthetic marker was changed.",
          })),
          scopeAssessment: {
            status: "compliant",
            explanation: "Only the server-authorized synthetic file changes.",
          },
          summary: "The synthetic proposal is valid.",
          rationale: "The proposal remains within its leaf scope.",
        });
      } else if (selectedPath) {
        generationRequests.push({ path: selectedPath, systemPrompt: request.systemPrompt ?? "" });
        output = JSON.stringify({
          summary: `Change ${selectedPath}`,
          path: selectedPath,
          edits: [{
            search: `SOURCE:${selectedPath}`,
            replace: `UPDATED:${selectedPath}`,
          }],
        });
      } else {
        output = "{}";
      }
      const cutOff = mode === "batch-truncated-once" && requestMode === "validate_whole_tree_batch" && wholeTreeReviews.length === 1;
      return {
        requestId: `request_budget_${crypto.randomUUID()}`,
        provider: "test",
        model: "test-model",
        output: cutOff ? output.slice(0, 40) : output,
        ...(cutOff ? { finishReason: "length" } : {}),
        usage: { inputTokens: 1, outputTokens: 1 },
        latencyMs: 1,
      };
    },
  } as unknown as ModelGateway;

  let orchestrator: AgentOrchestrator;
  let childSequence = 0;
  const childStates: ReturnType<AgentOrchestrator["createRun"]>[] = [];
  const hierarchyDelegation: HierarchyDelegationDependency = {
    async createChildRuns(_workspace, parentRun, plan) {
      return plan.tasks.map((task) => {
        const runId = `run_budget_child_${++childSequence}`;
        const childRefinement: PromptRefinement = {
          id: `ref_budget_child_${childSequence}`,
          understood: task.objective,
          ambiguities: [],
          suggestions: [...task.acceptanceCriteria],
          affectedNodeIds: [task.nodeId],
          affectedFiles: task.targetKind === "leaf-file" ? [task.filePath] : [],
          confidence: 1,
          mode: "model",
          executionPolicy: "review_first",
        };
        const interfaceContracts = (plan.contracts ?? []).filter((contract) =>
          contract.producerTaskId === task.taskId || contract.consumerTaskIds.includes(task.taskId));
        if (task.targetKind === "planner") {
          counters.plannerChildrenCreated += 1;
          const node = nodes.get(task.nodeId);
          if (!node) throw new Error(`Missing synthetic planner '${task.nodeId}'`);
          const misleveled = mode === "misleveled-child" && parentRun.scope?.kind === "global";
          const scope = misleveled
            ? { kind: "global" as const }
            : { kind: task.level, nodeId: task.nodeId };
          const role = scope.kind === "global"
            ? "global" as const
            : scope.kind === "context"
              ? "context_planner" as const
              : scope.kind === "container"
                ? "container_planner" as const
                : "node_planner" as const;
          const childState = orchestrator.createRun(workspace, childRefinement, "feature_change", {
            runId,
            localContext: syntheticNodeContext(workspace, node, nodes),
            executionPolicy: "review_first",
            scope,
            parentRunId: parentRun.runId,
            rootRunId: parentRun.rootRunId ?? parentRun.runId,
            role,
            interfaceContracts,
          });
          childStates.push(childState);
        } else {
          counters.leafChildrenCreated += 1;
          const childState = orchestrator.createRun(workspace, childRefinement, "feature_change", {
            runId,
            localContext: syntheticLeafContext(workspace, task.nodeId, task.filePath),
            executionPolicy: "review_first",
            scope: {
              kind: "leaf-file",
              nodeId: task.nodeId,
              filePath: task.filePath,
            },
            parentRunId: parentRun.runId,
            rootRunId: parentRun.rootRunId ?? parentRun.runId,
            role: "leaf_file_editor",
            interfaceContracts,
          });
          childStates.push(childState);
        }
        return { taskId: task.taskId, runId, targetKind: task.targetKind };
      });
    },
  };

  orchestrator = new AgentOrchestrator({
    gateway,
    settingsService: new SettingsService(new InMemorySecretStore()),
    eventPersistence: "memory",
    validateGeneratedDiffScope(runId, diff) {
      const scope = orchestrator.getRun(runId)?.run.scope;
      if (
        scope?.kind !== "leaf-file" ||
        diff.files.length !== 1 ||
        diff.files[0]?.path !== scope.filePath
      ) {
        throw new ProjectOSError("diff_scope_violation", "Synthetic leaf escaped scope");
      }
    },
    hierarchyDelegation,
    ...(extra.decisions ? { decisions: extra.decisions } : {}),
  });
  const rootRunId = `run_budget_root_${mode}`;
  const root = orchestrator.createRun(workspace, {
    ...refinement(),
    id: `ref_budget_root_${mode}`,
    understood: "Exercise recursive hierarchy budgets",
    affectedNodeIds: [],
    affectedFiles: [],
  }, "feature_change", {
    runId: rootRunId,
    executionPolicy: rootPolicy,
    scope: { kind: "global" },
    rootRunId,
    role: "global",
    globalContext: syntheticGlobalContext(workspace, contextIds),
  });

  return {
    orchestrator,
    workspace,
    root,
    counters,
    planRequests,
    taskContextSeen,
    wholeTreeReviews,
    generationRequests,
    allStates: () => [root, ...childStates],
    allEvents: () => [root, ...childStates].flatMap((state) => state.events),
  };
}

function syntheticGlobalContext(
  workspace: ReturnType<ProjectOSWorkspaceStore["loadWorkspace"]>,
  contextIds: string[],
): GlobalContextBundle {
  const hash = `sha256:${"a".repeat(64)}`;
  return {
    version: "0.1.0",
    projectId: workspace.project.projectId,
    assembledAt: "2026-07-20T00:00:00.000Z",
    scope: { kind: "global" },
    responseLanguage: "und",
    projectName: workspace.project.displayName,
    conciseDescription: "Synthetic hierarchy budget fixture.",
    descriptionSource: "derived",
    analyzedAt: workspace.graph.analyzedAt,
    topLevelNodes: contextIds.map((id) => ({
      id,
      name: id,
      summary: "Synthetic context",
      level: "context" as const,
      childCount: 1,
    })),
    contextHash: hash,
    bundleHash: hash,
    allowedReadPaths: [],
    allowedWritePaths: [],
  };
}

function syntheticNodeContext(
  workspace: ReturnType<ProjectOSWorkspaceStore["loadWorkspace"]>,
  node: HierarchyBudgetNode,
  nodes: Map<string, HierarchyBudgetNode>,
): NodeContextBundle {
  const base = localContextBundle(workspace);
  const fileManifest = node.files.map((path) => {
    const content = `SOURCE:${path}`;
    const byteLength = new TextEncoder().encode(content).byteLength;
    return {
      path,
      relationship: "connected" as const,
      linkedRole: "primary" as const,
      disposition: "exact" as const,
      byteLength,
      sha256: `sha256:${"b".repeat(64)}`,
      includedByteLength: byteLength,
      content,
    };
  });
  return {
    version: "0.2.0",
    projectId: workspace.project.projectId,
    assembledAt: "2026-07-20T00:00:00.000Z",
    scope: { kind: "node", nodeId: node.id },
    responseLanguage: "und",
    project: base.project,
    neighborhood: {
      selected: syntheticNodeSummary(node.id),
      parent: null,
      children: node.children.map((id) => syntheticNodeSummary(nodes.get(id)?.id ?? id)),
      childrenCoverage: {
        totalCount: node.children.length,
        includedCount: node.children.length,
        omittedCount: 0,
        estimatedTokensIncluded: 0,
      },
      upstream: [],
      downstream: [],
      unresolvedNodeIds: [],
    },
    fileManifest,
    allowedReadPaths: node.files,
    allowedWritePaths: [],
    budget: {
      ...base.budget,
      selectedEstimatedTokens: 0,
      connectedEstimatedTokensIncluded: fileManifest.reduce(
        (total, file) => total + Math.ceil([...file.content].length / 4),
        0,
      ),
    },
    bundleHash: `sha256:${"c".repeat(64)}`,
  };
}

function syntheticLeafContext(
  workspace: ReturnType<ProjectOSWorkspaceStore["loadWorkspace"]>,
  nodeId: string,
  filePath: string,
): LocalContextBundle {
  const base = localContextBundle(workspace);
  const content = `SOURCE:${filePath}`;
  const byteLength = new TextEncoder().encode(content).byteLength;
  return {
    ...base,
    scope: { nodeId, selectedFilePath: filePath },
    neighborhood: {
      ...base.neighborhood,
      selected: syntheticNodeSummary(nodeId),
      children: [],
      childrenCoverage: {
        totalCount: 0,
        includedCount: 0,
        omittedCount: 0,
        estimatedTokensIncluded: 0,
      },
    },
    fileManifest: [{
      path: filePath,
      relationship: "selected",
      linkedRole: "primary",
      disposition: "exact",
      byteLength,
      sha256: `sha256:${"d".repeat(64)}`,
      includedByteLength: byteLength,
      content,
    }],
    allowedReadPaths: [filePath],
    allowedWritePaths: [filePath],
    budget: {
      ...base.budget,
      selectedEstimatedTokens: Math.ceil([...content].length / 4),
      connectedEstimatedTokensIncluded: 0,
    },
    bundleHash: `sha256:${"e".repeat(64)}`,
  };
}

function syntheticNodeSummary(id: string) {
  return {
    id,
    name: id,
    summary: "Synthetic hierarchy node",
    status: "active" as const,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

interface StubModelResponse {
  output: string;
  finishReason?: string;
  reasoning?: string;
  beforeReturn?: () => void;
}

function validFileEditPlanOutput(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    path: "app/login/page.tsx",
    objective: "Update the selected login behavior",
    targetDescription: "The exact selected marker in the login page",
    anchors: ["selected login marker"],
    constraints: ["Keep the change inside the selected file"],
    acceptanceCriteria: ["The requested login behavior is updated"],
    rationale: "The selected file directly owns the requested behavior.",
    ...overrides,
  });
}

function validProposalValidationOutput(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    path: "app/login/page.tsx",
    verdict: "valid",
    criteria: [{
      criterion: "The requested login behavior is updated",
      status: "satisfied",
      explanation: "The proposal implements the requested behavior.",
    }],
    scopeAssessment: {
      status: "compliant",
      explanation: "The proposal modifies only the authorized file.",
    },
    summary: "The proposal satisfies the scoped plan.",
    rationale: "The exact edit matches the requested outcome and remains in scope.",
    ...overrides,
  });
}

function localContextBundle(
  workspace: ReturnType<ProjectOSWorkspaceStore["loadWorkspace"]>,
): LocalContextBundle {
  return {
    version: "0.2.0",
    projectId: workspace.project.projectId,
    assembledAt: "2026-07-18T00:00:00.000Z",
    scope: {
      nodeId: "feat_login",
      selectedFilePath: "app/login/page.tsx",
    },
    responseLanguage: "und",
    project: {
      displayName: workspace.project.displayName,
      framework: workspace.project.framework,
      description: {
        content: "A scoped login project.",
        source: "derived",
        estimatedTokens: 6,
      },
      synopsis: "A scoped login context.",
      synopsisSource: "derived_project_graph",
      graphAnalyzedAt: workspace.graph.analyzedAt,
      graphAnalysisStatus: workspace.graph.analysisStatus,
      synopsisOmittedNodeCount: 0,
    },
    neighborhood: {
      selected: {
        id: "feat_login",
        name: "Identity & Access",
        summary: "Login capability",
        status: "active",
      },
      parent: null,
      children: [],
      childrenCoverage: {
        totalCount: 0,
        includedCount: 0,
        omittedCount: 0,
        estimatedTokensIncluded: 0,
      },
      upstream: [],
      downstream: [],
      unresolvedNodeIds: [],
    },
    fileManifest: [
      {
        path: "app/login/page.tsx",
        relationship: "selected",
        linkedRole: "primary",
        disposition: "exact",
        byteLength: 23,
        sha256: `sha256:${"1".repeat(64)}`,
        includedByteLength: 23,
        content: "SELECTED_CONTEXT_MARKER",
      },
      {
        path: "lib/auth.ts",
        relationship: "connected",
        linkedRole: "supporting",
        disposition: "exact",
        byteLength: 24,
        sha256: `sha256:${"2".repeat(64)}`,
        includedByteLength: 24,
        content: "CONNECTED_CONTEXT_MARKER",
      },
    ],
    allowedReadPaths: ["app/login/page.tsx", "lib/auth.ts"],
    allowedWritePaths: ["app/login/page.tsx"],
    budget: {
      estimator: "unicode_chars_div_4_v1",
      descriptionEstimatedTokens: 6,
      selectedEstimatedTokens: 6,
      connectedTokenLimit: 8_000,
      connectedEstimatedTokensIncluded: 6,
      connectedFileLimit: 8,
    },
    bundleHash: `sha256:${"3".repeat(64)}`,
  };
}

function refinement(): PromptRefinement {
  return {
    id: "ref_test",
    understood: "Change the login page",
    ambiguities: [],
    suggestions: [],
    affectedNodeIds: ["feat_login"],
    affectedFiles: ["app/login/page.tsx"],
    confidence: 1,
    mode: "model",
  };
}

function toolContext() {
  return {
    getNodeContext: async () => {
      throw new Error("not used");
    },
    getFileContext: async () => {
      throw new Error("not used");
    },
  } as never;
}

describe("what a consumer is shown of its producers' proposals", () => {
  const proposal = (taskId: string, after: string) => ({
    taskId,
    nodeId: `node_${taskId}`,
    objective: `Objective of ${taskId}`,
    files: [{ path: `src/${taskId}.ts`, changeType: "modify" as const, after }],
  });

  it("passes small proposals through untouched", () => {
    const input = [proposal("a", "export const a = 1;")];
    expect(boundUpstreamProposals(input)).toEqual(input);
  });

  it("cuts a very large file to its limit and says so, keeping the path and change type exact", () => {
    const [bounded] = boundUpstreamProposals([proposal("a", "x".repeat(40_000))]);
    const file = bounded!.files[0]!;
    expect(file.after).toHaveLength(16_000);
    expect(file.truncated).toBe(true);
    expect(file).toMatchObject({ path: "src/a.ts", changeType: "modify" });
  });

  it("stops handing out content once the total budget is spent, but still names every file", () => {
    const bounded = boundUpstreamProposals(
      ["a", "b", "c", "d"].map((id) => proposal(id, "y".repeat(16_000))),
    );
    const lengths = bounded.map((item) => item.files[0]!.after?.length ?? 0);
    expect(lengths).toEqual([16_000, 16_000, 16_000, 0]);
    expect(bounded[3]!.files[0]).toMatchObject({ path: "src/d.ts", truncated: true });
    expect(bounded.map((item) => item.files[0]!.path)).toEqual(["src/a.ts", "src/b.ts", "src/c.ts", "src/d.ts"]);
  });

  it("leaves a deletion as just its path", () => {
    const deletion = { taskId: "a", nodeId: "n", objective: "o", files: [{ path: "src/old.ts", changeType: "delete" as const }] };
    expect(boundUpstreamProposals([deletion])).toEqual([deletion]);
  });
});

describe("how a leaf proposal's review reads", () => {
  const review = (statuses: Array<"satisfied" | "unsatisfied" | "uncertain">, scope: "compliant" | "violation" = "compliant") => ({
    path: "a.ts",
    verdict: "valid" as const,
    criteria: statuses.map((status, index) => ({ criterion: `c${index}`, status, explanation: "e" })),
    scopeAssessment: { status: scope, explanation: "e" },
    summary: "s",
    rationale: "r",
  });

  it("is valid when everything is satisfied", () => {
    expect(classifyProposalValidation(review(["satisfied", "satisfied"]))).toEqual({ valid: true, needsReview: false, uncertainCount: 0 });
  });

  it("needs review, but is not rejected, when the only doubt is uncertain criteria", () => {
    expect(classifyProposalValidation(review(["satisfied", "uncertain", "uncertain"]))).toEqual({ valid: false, needsReview: true, uncertainCount: 2 });
  });

  it("fails on an unsatisfied criterion, however many others are uncertain or satisfied", () => {
    expect(classifyProposalValidation(review(["uncertain", "unsatisfied"]))).toMatchObject({ valid: false, needsReview: false });
  });

  it("fails on a scope violation even when every criterion is satisfied", () => {
    expect(classifyProposalValidation(review(["satisfied"], "violation"))).toMatchObject({ valid: false, needsReview: false });
  });
});

describe("matching a reviewer's reply to the plan", () => {
  const expected = [
    { taskId: "t1", childRunId: "r1", path: "a.ts", criteria: ["first criterion", "second criterion"] },
    { taskId: "t2", childRunId: "r2", path: "b.ts", criteria: ["only criterion"] },
  ];
  const reply = (tasks: Array<{ taskId: string; path: string; criteria: string[] }>) => ({
    tasks: tasks.map((task) => ({
      taskId: task.taskId,
      childRunId: "copied",
      path: task.path,
      criteria: task.criteria.map((criterion) => ({ criterion })),
    })),
  });

  it("keeps the server's identity and criterion text when the copy drifted", () => {
    const parsed = reply([
      { taskId: "t1", path: "./a.ts", criteria: ["first criterion, reworded", "second criterion"] },
      { taskId: "t2", path: "b.ts", criteria: ["only criterion "] },
    ]);
    alignBatchReview(parsed, expected);
    expect(parsed.tasks.map((task) => task.criteria.map((criterion) => criterion.criterion))).toEqual([
      ["first criterion", "second criterion"],
      ["only criterion"],
    ]);
    expect(parsed.tasks.map((task) => [task.taskId, task.childRunId, task.path])).toEqual([
      ["t1", "r1", "a.ts"],
      ["t2", "r2", "b.ts"],
    ]);
  });

  it("puts tasks back in plan order when every id is present but they came in another order", () => {
    const parsed = reply([
      { taskId: "t2", path: "b.ts", criteria: ["x"] },
      { taskId: "t1", path: "a.ts", criteria: ["x", "y"] },
    ]);
    alignBatchReview(parsed, expected);
    expect(parsed.tasks.map((task) => task.taskId)).toEqual(["t1", "t2"]);
    expect(parsed.tasks[0]!.criteria).toHaveLength(2);
  });

  it("falls back to position when the ids it sent back are not the plan's", () => {
    const parsed = reply([
      { taskId: "copied_0", path: "a", criteria: ["x", "y"] },
      { taskId: "copied_1", path: "b", criteria: ["x"] },
    ]);
    alignBatchReview(parsed, expected);
    expect(parsed.tasks.map((task) => task.taskId)).toEqual(["t1", "t2"]);
  });

  it("refuses a different number of tasks, saying how many were wanted", () => {
    expect(() => alignBatchReview(reply([{ taskId: "t1", path: "a.ts", criteria: ["x", "y"] }]), expected))
      .toThrow(expect.objectContaining({ category: "invalid_validation_shape", detail: expect.stringContaining("expected 2 entries") }));
  });

  it("refuses a different number of criteria, naming the file", () => {
    const parsed = reply([
      { taskId: "t1", path: "a.ts", criteria: ["x", "y"] },
      { taskId: "t2", path: "b.ts", criteria: ["x", "y", "z"] },
    ]);
    expect(() => alignBatchReview(parsed, expected))
      .toThrow(expect.objectContaining({ detail: expect.stringContaining("tasks.1 (b.ts): expected 1 criteria") }));
  });

  it("does the same for one file's review", () => {
    const parsed = { path: "wrong.ts", criteria: [{ criterion: "reworded" }, { criterion: "also reworded" }] };
    alignProposalReview(parsed, ["first criterion", "second criterion"], "a.ts");
    expect(parsed).toEqual({ path: "a.ts", criteria: [{ criterion: "first criterion" }, { criterion: "second criterion" }] });
    expect(() => alignProposalReview({ path: "a.ts", criteria: [{ criterion: "x" }] }, ["a", "b"], "a.ts"))
      .toThrow(expect.objectContaining({ category: "invalid_validation_shape" }));
  });
});

/**
 * A file too large to send whole is edited through regions. Before, the context assembler refused it
 * and the planner left it out: excalidraw's 93,000-token App.tsx could not be changed at all.
 */
describe("editing a file too large to send whole", () => {
  function largeComponent(): string {
    const lines: string[] = [];
    for (let index = 0; index < 40; index += 1) lines.push(`import { helper${index} } from "./helpers/helper${index}";`);
    lines.push("", "export class App extends React.Component<AppProps, AppState> {");
    for (let index = 0; index < 2_400; index += 1) {
      if (index === 1_200) {
        lines.push(
          "  private handleCanvasDoubleClick = (event: React.MouseEvent<HTMLCanvasElement>) => {",
          "    const sceneX = this.state.zoom.value * event.clientX;",
          "    this.startTextEditing(sceneX);",
          "  };",
          "",
        );
      }
      lines.push(
        `  private handleThing${index} = (event: Event) => {`,
        `    const value = helper${index % 40}(event, ${index});`,
        `    this.setState({ counter${index}: value });`,
        "  };",
        "",
      );
    }
    lines.push("}", "");
    return lines.join("\n");
  }

  function largeContext(workspace: ReturnType<ProjectOSWorkspaceStore["loadWorkspace"]>, content: string): LocalContextBundle {
    const bundle = localContextBundle(workspace);
    return {
      ...bundle,
      fileManifest: bundle.fileManifest.map((file) =>
        file.relationship === "selected"
          ? { ...file, content, byteLength: content.length, includedByteLength: content.length }
          : file,
      ),
      budget: { ...bundle.budget, selectedEstimatedTokens: Math.ceil(content.length / 4) },
    };
  }

  const plan = validFileEditPlanOutput({
    objective: "Select all text when the canvas is double-clicked",
    targetDescription: "The canvas double-click handler",
    anchors: ["App.handleCanvasDoubleClick"],
  });
  const edit = JSON.stringify({
    summary: "Select all text on double-click",
    path: "app/login/page.tsx",
    edits: [{
      search: "    this.startTextEditing(sceneX);",
      replace: "    this.startTextEditing(sceneX, { selectAll: true });",
    }],
  });
  const promptTokens = (request: ModelGatewayRequest | undefined) => Math.ceil(JSON.stringify(request?.input).length / 4);

  it("locates, edits and validates it from regions, and applies the edit to the whole file", async () => {
    const content = largeComponent();
    expect(Math.ceil(content.length / 4)).toBeGreaterThan(60_000);
    const { orchestrator, workspace, requests } = createModelOrchestrator(edit, [], sampleWorkspaceRoot, [{ output: plan }]);
    const state = orchestrator.createRun(workspace, { ...refinement(), understood: "Double-clicking the canvas should select all text" }, "feature_change", {
      localContext: largeContext(workspace, content),
    });

    await orchestrator.startRun(workspace, state.run.runId, toolContext());

    expect(state.run.status).toBe("awaiting_review");
    expect(requests).toHaveLength(3);
    // No model call carries the file whole.
    for (const request of requests) {
      expect(JSON.stringify(request.input)).not.toContain("handleThing2000 =");
      expect(promptTokens(request)).toBeLessThan(20_000);
    }
    const [locate, generate, validate] = requests;
    expect(locate?.systemPrompt).toContain("too large to show whole");
    const locateEntry = (locate?.input as { localContext: LocalContextBundle }).localContext.fileManifest[0] as unknown as Record<string, unknown>;
    expect(locateEntry).toMatchObject({ relationship: "selected", disposition: "windowed" });
    expect(JSON.stringify(locateEntry.view)).toContain("handleCanvasDoubleClick");

    expect(generate?.systemPrompt).toContain('"edits":[{"search"');
    expect(generate?.systemPrompt).toContain("Do not return the whole file");
    expect(JSON.stringify(generate?.input)).toContain("    this.startTextEditing(sceneX);\\n  };");

    const validation = validate?.input as { proposal: { files: Array<Record<string, unknown>> }; snapshot: Record<string, unknown> };
    expect(validation.proposal.files[0]).toMatchObject({ representation: "hunks" });
    expect(validation.proposal.files[0]).not.toHaveProperty("after");
    expect(validation.snapshot).not.toHaveProperty("selectedFileContent");
    expect(validation.snapshot).toHaveProperty("selectedFileView");

    expect(state.diff?.files[0]?.before).toBe(content);
    expect(state.diff?.files[0]?.after).toBe(
      content.replace("    this.startTextEditing(sceneX);", "    this.startTextEditing(sceneX, { selectAll: true });"),
    );
  });

  it("does not accept a whole file the model could not have seen, and asks again for edits", async () => {
    const content = largeComponent();
    const wholeFile = JSON.stringify({
      summary: "Rewritten",
      files: [{ path: "app/login/page.tsx", changeType: "modify", after: "export class App {}\n" }],
    });
    const { orchestrator, workspace, requests } = createModelOrchestrator(
      [{ output: wholeFile }, { output: edit }],
      [],
      sampleWorkspaceRoot,
      [{ output: plan }],
    );
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: largeContext(workspace, content),
    });

    await orchestrator.startRun(workspace, state.run.runId, toolContext());

    expect(requests).toHaveLength(4);
    expect(requests[2]?.input).toMatchObject({
      generationRetry: { reason: "invalid_edit_shape", instruction: expect.stringContaining("search/replace") },
    });
    expect(state.diff?.files[0]?.after).toContain("this.startTextEditing(sceneX, { selectAll: true });");
    expect(state.diff?.files[0]?.after?.length).toBeGreaterThan(content.length);
  });

  it("tells the model when a search is not unique in the whole file, though it looked unique where it was shown", async () => {
    const content = largeComponent();
    const ambiguous = JSON.stringify({
      summary: "Too short a search",
      path: "app/login/page.tsx",
      edits: [{ search: "  };", replace: "  }; // changed" }],
    });
    const { orchestrator, workspace, requests } = createModelOrchestrator(
      [{ output: ambiguous }, { output: edit }],
      [],
      sampleWorkspaceRoot,
      [{ output: plan }],
    );
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: largeContext(workspace, content),
    });

    await orchestrator.startRun(workspace, state.run.runId, toolContext());

    expect(requests[2]?.input).toMatchObject({
      generationRetry: { reason: "search_ambiguous", instruction: expect.stringContaining("more than once") },
    });
    expect(requests[2]?.systemPrompt).toContain("search_ambiguous");
    expect(state.run.status).toBe("awaiting_review");
  });

  it("applies multiple distant search/replace edits without shifting later offsets", async () => {
    const lines: string[] = [];
    for (let index = 0; index < 40; index += 1) {
      lines.push(`import { helper${index} } from "./helpers/helper${index}";`);
    }
    lines.push("", "export class App extends React.Component<AppProps, AppState> {");
    for (let index = 0; index < 2_400; index += 1) {
      if (index === 200) {
        lines.push(
          "  private handleNearTop = () => {",
          '    return "NEAR_TOP";',
          "  };",
          "",
        );
      }
      if (index === 2_000) {
        lines.push(
          "  private handleNearBottom = () => {",
          '    return "NEAR_BOTTOM";',
          "  };",
          "",
        );
      }
      lines.push(
        `  private handleThing${index} = (event: Event) => {`,
        `    const value = helper${index % 40}(event, ${index});`,
        `    this.setState({ counter${index}: value });`,
        "  };",
        "",
      );
    }
    lines.push("}", "");
    const content = lines.join("\n");
    const multiEdit = JSON.stringify({
      summary: "Update distant handlers",
      path: "app/login/page.tsx",
      edits: [
        { search: '    return "NEAR_BOTTOM";', replace: '    return "NEAR_BOTTOM_EDITED";' },
        { search: '    return "NEAR_TOP";', replace: '    return "NEAR_TOP_EDITED";' },
      ],
    });
    const multiPlan = validFileEditPlanOutput({
      objective: "Update near-top and near-bottom handlers",
      targetDescription: "Two distant App handlers",
      anchors: ["App.handleNearTop", "App.handleNearBottom"],
    });
    const { orchestrator, workspace, requests } = createModelOrchestrator(
      multiEdit,
      [],
      sampleWorkspaceRoot,
      [{ output: multiPlan }],
    );
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: largeContext(workspace, content),
    });

    await orchestrator.startRun(workspace, state.run.runId, toolContext());

    expect(state.run.status).toBe("awaiting_review");
    expect(state.diff?.files[0]?.after).toContain('return "NEAR_TOP_EDITED";');
    expect(state.diff?.files[0]?.after).toContain('return "NEAR_BOTTOM_EDITED";');
    expect(state.diff?.files[0]?.after).not.toContain('return "NEAR_TOP";');
    expect(state.diff?.files[0]?.after).not.toContain('return "NEAR_BOTTOM";');
    const generate = requests[1];
    expect(JSON.stringify(generate?.input)).toContain("NEAR_TOP");
    expect(JSON.stringify(generate?.input)).toContain("NEAR_BOTTOM");
  });

  it("still sends a file that fits whole, and asks for the complete file as before", async () => {
    const { orchestrator, workspace, requests } = createModelOrchestrator(edit.replace("    this.startTextEditing(sceneX);", "SELECTED_CONTEXT_MARKER"));
    const state = orchestrator.createRun(workspace, refinement(), "feature_change", {
      localContext: localContextBundle(workspace),
    });

    await orchestrator.startRun(workspace, state.run.runId, toolContext());

    expect(requests[0]?.systemPrompt).not.toContain("too large to show whole");
    expect(JSON.stringify(requests[0]?.input)).toContain('"content":"SELECTED_CONTEXT_MARKER"');
    expect(requests[1]?.systemPrompt).toContain("after is the complete modified file source");
    expect(requests[2]?.input).toMatchObject({ snapshot: { selectedFileContent: "SELECTED_CONTEXT_MARKER" } });
  });
});
