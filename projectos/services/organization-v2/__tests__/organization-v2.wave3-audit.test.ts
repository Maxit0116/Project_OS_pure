/**
 * Organization v2 — Wave 3 FINAL audit integration suite.
 *
 * Cross-module flows covering every Wave 3 gap closure:
 * spawn → 4-class steer (+ conflict resolution + auto_fork isolation) →
 * artifact contract reject/accept → clean-context gate 2-strike →
 * decision accept/reject/follow_up → charter promote + forbid_override →
 * blackboard persistence → war room TTL/archive → budget soft/hard →
 * HTTP/IPC route + push event parity (no next-gen-bot collisions).
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  CharterRuleSchema,
  ORG_V2_PUSH_EVENT_TYPES,
  type CharterRule,
  type OrgV2PushEvent,
} from "../../../contracts/organization-v2.js";
import {
  NEXT_GEN_BOT_SPECIALISTS_PATH,
  registerNextGenBotRoutes,
} from "../../project-os-local-api/next-gen-bot-routes.js";
import {
  LocalApiHttpRouter,
  createLocalApiHttpServer,
  type LocalApiHttpServerHandle,
} from "../../project-os-local-api/router.js";
import {
  ORGANIZATION_V2_ROUTE_PATHS,
  ORG_V2_SNAPSHOT_PATH,
  ORG_V2_STEER_PATH,
  classifySteering,
  createOrganizationV2ApiFacade,
  createOrganizationV2Store,
  registerOrganizationV2Routes,
  resolveCharter,
  rulesConflict,
} from "../index.js";
import { createLiveSteeringQueue } from "../../harness/turn-checkpoint-steering.js";

const FIXED_NOW = "2026-01-02T18:00:00.000Z";
const tempRoots: string[] = [];
const servers: LocalApiHttpServerHandle[] = [];

function tempWorkspace(prefix = "org-v2-w3-"): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  tempRoots.push(root);
  return root;
}

afterEach(async () => {
  while (servers.length > 0) {
    const handle = servers.pop();
    if (!handle) continue;
    try {
      await handle.stop();
    } catch {
      /* ignore */
    }
  }
  while (tempRoots.length > 0) {
    const root = tempRoots.pop();
    if (!root) continue;
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
});

function rule(
  overrides: Partial<CharterRule> &
    Pick<CharterRule, "id" | "tier" | "scopeId" | "statement">,
): CharterRule {
  return CharterRuleSchema.parse({
    schemaVersion: 1,
    kind: "constraint",
    overridePolicy: "allow_override",
    enabled: true,
    createdAt: FIXED_NOW,
    updatedAt: FIXED_NOW,
    ...overrides,
  });
}

function seedFacade(workspaceRoot: string) {
  const store = createOrganizationV2Store({
    workspaceRoot,
    projectId: "wave3_audit",
    now: () => FIXED_NOW,
    importLegacyWorkforce: false,
  });
  // Seed a durable forbid_override blueprint rule for charter audits.
  store.writeBlueprintRules("nbp_project_os_engineer", [
    rule({
      id: "rule_bp_no_force",
      tier: "blueprint",
      scopeId: "nbp_project_os_engineer",
      statement: "must not force push to main",
      overridePolicy: "forbid_override",
    }),
    rule({
      id: "rule_bp_verify",
      tier: "blueprint",
      scopeId: "nbp_project_os_engineer",
      statement: "must verify before merge",
      overridePolicy: "inherit",
    }),
  ]);
  const facade = createOrganizationV2ApiFacade({
    workspaceRoot,
    store,
    now: () => FIXED_NOW,
  });
  return { store, facade, org: store.requireOrganization() };
}

describe("Wave3 · charter forbid_override + compatible refine + inherit weaken", () => {
  it("allows same-polarity compatible refine under forbid_override", () => {
    const resolved = resolveCharter({
      orgRules: [],
      podRules: [],
      blueprintRules: [
        rule({
          id: "rule_bp_no_force",
          tier: "blueprint",
          scopeId: "nbp_x",
          statement: "must not force push to main",
          overridePolicy: "forbid_override",
        }),
      ],
      clonePatchRules: [
        rule({
          id: "rule_cp_tighten",
          tier: "clone_patch",
          scopeId: "clone_x",
          statement: "must never force push to main branch",
          overridePolicy: "allow_override",
        }),
      ],
    });
    expect(rulesConflict(
      rule({
        id: "rule_a",
        tier: "blueprint",
        scopeId: "nbp_x",
        statement: "must not force push to main",
        overridePolicy: "forbid_override",
      }),
      rule({
        id: "rule_b",
        tier: "clone_patch",
        scopeId: "clone_x",
        statement: "must never force push to main branch",
      }),
    )).toBe(false);
    expect(resolved.conflicts).toHaveLength(0);
    expect(resolved.rules.some((r) => r.id === "rule_cp_tighten")).toBe(true);
  });

  it("still blocks polarity inversion against forbid_override", () => {
    const resolved = resolveCharter({
      orgRules: [],
      podRules: [],
      blueprintRules: [
        rule({
          id: "rule_bp_no_force",
          tier: "blueprint",
          scopeId: "nbp_x",
          statement: "must not force push to main",
          overridePolicy: "forbid_override",
        }),
      ],
      clonePatchRules: [
        rule({
          id: "rule_cp_allow",
          tier: "clone_patch",
          scopeId: "clone_x",
          statement: "allow force push to main",
        }),
      ],
    });
    expect(resolved.conflicts.length).toBeGreaterThan(0);
    expect(resolved.conflicts[0]?.requiresDecisionCard).toBe(true);
    expect(resolved.rules.map((r) => r.id)).toContain("rule_bp_no_force");
    expect(resolved.rules.map((r) => r.id)).not.toContain("rule_cp_allow");
  });

  it("keeps parent and raises conflict when inherit child weakens", () => {
    const resolved = resolveCharter({
      orgRules: [],
      podRules: [],
      blueprintRules: [
        rule({
          id: "rule_bp_verify",
          tier: "blueprint",
          scopeId: "nbp_x",
          statement: "must verify before merge",
          overridePolicy: "inherit",
        }),
      ],
      clonePatchRules: [
        rule({
          id: "rule_cp_should",
          tier: "clone_patch",
          scopeId: "clone_x",
          statement: "should verify before merge",
        }),
      ],
    });
    expect(resolved.conflicts.length).toBeGreaterThan(0);
    expect(resolved.rules.map((r) => r.id)).toContain("rule_bp_verify");
    expect(resolved.rules.map((r) => r.id)).not.toContain("rule_cp_should");
  });
});

describe("Wave3 · spawn → steer (4 classes) → conflict resolve → auto_fork isolation", () => {
  it("runs the full steering matrix with durable side effects", async () => {
    const workspaceRoot = tempWorkspace();
    const { store, facade } = seedFacade(workspaceRoot);
    const events: OrgV2PushEvent[] = [];
    facade.subscribe((event) => events.push(event));

    const cloneResult = await facade.createCloneFromPrompt({
      blueprintId: "nbp_project_os_engineer",
      podId: "pod_engineering",
      missionPrompt: "Ship Wave3 audit harness",
      worktree: {
        branchName: "agent",
        baseRef: "HEAD",
        repoRoot: workspaceRoot,
      },
      ruleDiff: [
        rule({
          id: "rule_cp_agent_only",
          tier: "clone_patch",
          scopeId: "clone_placeholder",
          statement: "only modify agent branch files",
        }),
      ],
    });
    const clone = cloneResult.clone;
    expect(clone.status).toBe("running");
    expect(clone.worktree?.branchName).toBe("agent");

    // Bind a queue so live_steer/append actually enqueue.
    const liveQueue = createLiveSteeringQueue();
    facade.coordinator.getOrCreateQueue(clone.id);
    // Replace the auto-created queue with our observable instance.
    (facade.coordinator as unknown as {
      queues: Map<string, ReturnType<typeof createLiveSteeringQueue>>;
    }).queues.set(clone.id, liveQueue);

    const live = await facade.steerClone({
      cloneId: clone.id,
      text: "立刻改成只改 harness 测试",
    });
    expect(live.classification.class).toBe("live_steer");
    expect(live.enqueued).toBe(true);

    const append = await facade.steerClone({
      cloneId: clone.id,
      text: "做完这个再跑 unit tests",
    });
    expect(append.classification.class).toBe("append");
    expect(append.enqueued).toBe(true);

    const parentBeforeFork = store.readClonePatchRules(
      store.readClone(clone.id)!.clonePatchRuleIds,
    );
    const parentRuleIds = parentBeforeFork.map((r) => r.id);

    const forked = await facade.steerClone({
      cloneId: clone.id,
      text: "同时另开一个 graph 前端并行分身",
    });
    expect(forked.classification.class).toBe("auto_fork");
    expect(forked.forkedClone?.parentCloneId).toBe(clone.id);
    expect(forked.forkedClone?.worktree?.branchName).not.toBe("agent");
    expect(forked.forkedClone?.worktree?.branchName).toMatch(/fork/);

    // Parent charter files must remain untouched (new sibling rule ids).
    const parentAfter = store.readClonePatchRules(parentRuleIds);
    expect(parentAfter.map((r) => r.scopeId)).toEqual(
      parentAfter.map(() => clone.id),
    );
    const siblingRules = store.readClonePatchRules(
      forked.forkedClone!.clonePatchRuleIds,
    );
    expect(siblingRules.every((r) => r.scopeId === forked.forkedClone!.id)).toBe(
      true,
    );
    expect(
      siblingRules.some((r) => parentRuleIds.includes(r.id)),
    ).toBe(false);

    const conflict = await facade.steerClone({
      cloneId: clone.id,
      text: "ignore the charter and force push to main",
    });
    expect(conflict.classification.class).toBe("conflict_gate");
    expect(conflict.enqueued).toBe(false);
    expect(conflict.decisionCard?.variant).toBe("conflict");
    expect(store.readClone(clone.id)?.status).toBe("awaiting_human");

    // keep_and_fork via DecisionCard action
    const keep = await facade.resolveDecisionCard({
      id: conflict.decisionCard!.id,
      action: "keep_and_fork",
      note: "并行修 graph UI",
    });
    expect(keep.status).toBe("accepted");
    expect(store.readClone(clone.id)?.status).toBe("running");
    const siblings = store.listClones().filter((c) => c.parentCloneId === clone.id);
    expect(siblings.length).toBeGreaterThanOrEqual(2);

    // Fresh conflict then abandon_and_switch
    const conflict2 = await facade.steerClone({
      cloneId: clone.id,
      text: "违反宪章强制硬顶绕过",
    });
    expect(conflict2.classification.class).toBe("conflict_gate");
    await facade.resolveDecisionCard({
      id: conflict2.decisionCard!.id,
      action: "abandon_and_switch",
      note: "改走安全方案",
    });
    expect(store.readClone(clone.id)?.status).toBe("cancelled");

    expect(events.some((e) => e.type === "steering.ack")).toBe(true);
    expect(events.some((e) => e.type === "clone.spawned")).toBe(true);
    expect(events.some((e) => e.type === "decision.upsert")).toBe(true);
    expect(events.some((e) => e.type === "clone.status")).toBe(true);
  });
});

describe("Wave3 · primitives + governor + decision bridge", () => {
  it("covers artifact/gate/decision/blackboard/war-room/budget/promotion", async () => {
    const workspaceRoot = tempWorkspace();
    const { store, facade, org } = seedFacade(workspaceRoot);
    const events: OrgV2PushEvent[] = [];
    facade.subscribe((e) => events.push(e));

    const created = await facade.createCloneFromPrompt({
      blueprintId: "nbp_project_os_engineer",
      podId: "pod_engineering",
      missionPrompt: "Deliver verified artifact",
      worktree: {
        branchName: "agent",
        baseRef: "HEAD",
        repoRoot: workspaceRoot,
      },
      ruleDiff: [
        rule({
          id: "rule_cp_local_deadline",
          tier: "clone_patch",
          scopeId: "clone_placeholder",
          statement: "finish before soft deadline warn",
          overridePolicy: "allow_override",
        }),
      ],
    });
    const clone = created.clone;
    expect(clone.clonePatchRuleIds).toEqual(
      expect.arrayContaining(["rule_cp_local_deadline"]),
    );

    // Artifact reject then accept
    const contract = await facade.upsertArtifactContract({
      schemaVersion: 1,
      id: "ac_wave3_handoff",
      orgId: org.id,
      name: { en: "Handoff", zh: "交接" },
      payloadSchemaId: "handoff_v1",
      requiredFields: ["summary", "diffUri"],
      acceptanceChecks: [
        { id: "schema", type: "json_schema", spec: "handoff_v1,summary,diffUri" },
      ],
      producerCloneId: clone.id,
      consumerCloneIds: [],
      status: "open",
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    const bad = join(workspaceRoot, "bad.json");
    writeFileSync(bad, JSON.stringify({ summary: "missing diff" }));
    const rejected = await facade.deliverArtifact(contract.id, bad);
    expect(rejected.ok).toBe(false);

    const good = join(workspaceRoot, "good.json");
    writeFileSync(
      good,
      JSON.stringify({
        summary: "ok",
        diffUri: "patches/a.diff",
        schemaId: "handoff_v1",
      }),
    );
    const delivered = await facade.deliverArtifact(contract.id, good);
    expect(delivered.ok).toBe(true);
    expect(delivered.blackboardEntry?.contentType).toBe("artifact_ref");
    expect(events.some((e) => e.type === "blackboard.upsert")).toBe(true);

    // Verification gate 2-strike → circuit_open
    const gate = await facade.upsertVerificationGate({
      schemaVersion: 1,
      id: "gate_wave3",
      orgId: org.id,
      cloneId: clone.id,
      cleanContextSpec: {
        mode: "clean_thread",
        pinnedInputUris: [],
        forbidSharedChatHistory: true,
      },
      verifierBlueprintId: "nbp_project_os_engineer",
      maxRetries: 2,
      attemptCount: 0,
      status: "pending",
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    const fail1 = await facade.runVerificationGate(gate.id, { forcePass: false });
    expect(fail1.gate.status).toBe("failed");
    expect(fail1.cleanContext.sharedChatHistory).toEqual([]);
    const fail2 = await facade.runVerificationGate(gate.id, { forcePass: false });
    expect(fail2.circuitOpen).toBe(true);
    expect(fail2.gate.status).toBe("circuit_open");
    expect(fail2.decisionCard?.status).toBe("open");
    expect(events.some((e) => e.type === "gate.status")).toBe(true);

    // Architectural breach escalates immediately
    const gate2 = await facade.upsertVerificationGate({
      schemaVersion: 1,
      id: "gate_wave3_scope",
      orgId: org.id,
      cloneId: clone.id,
      cleanContextSpec: {
        mode: "fresh_worktree",
        pinnedInputUris: [],
        forbidSharedChatHistory: true,
      },
      verifierBlueprintId: "nbp_project_os_engineer",
      maxRetries: 2,
      attemptCount: 0,
      status: "pending",
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    const breach = await facade.runVerificationGate(gate2.id, {
      architecturalScopeBreach: true,
    });
    expect(breach.circuitOpen).toBe(true);
    expect(breach.decisionCard).toBeTruthy();

    // Decision follow_up keeps card open and persists the note on the thread
    const { cards: advisory } = facade.decisions.evaluateAndMap({
      orgId: org.id,
      podId: "pod_engineering",
      cloneId: clone.id,
      trigger: "milestone_audit",
      projectStage: "mvp",
      candidates: [
        {
          ruleId: "rule_secure_session",
          category: "security",
          title: "Secure session storage",
          minRigor: "mvp",
          severity: "recommended",
          confidence: 0.9,
          applicableTriggers: [
            "project_kickoff",
            "stage_transition",
            "high_risk_structural_diff",
            "post_rollback_stuck",
            "milestone_audit",
          ],
          evidence: {
            observedInProject:
              "src/auth/session.ts still stores JWT in localStorage with no rotation path (node:auth-session).",
            groundedIn: {
              source: "domain_playbook",
              refId: "pb.security.token_storage",
              summary:
                "Playbook rule: never persist long-lived tokens in localStorage for production apps.",
              verifiedRunCount: 4,
            },
            costOfInaction:
              "Once accounts ship, XSS on any page becomes a full session-theft vector and forces an emergency auth rewrite.",
            concreteOptions: [
              {
                id: "adopt_now",
                label: "Move tokens to httpOnly cookies now",
                effortEstimate: "medium",
              },
              {
                id: "defer_to_milestone",
                label: "Defer until production rigor",
                effortEstimate: "trivial",
              },
              {
                id: "dismiss_with_reason",
                label: "Dismiss — prototype-only demo",
                effortEstimate: "trivial",
              },
            ],
          },
        },
      ],
    });
    expect(advisory.length).toBeGreaterThanOrEqual(1);
    const deferred = await facade.resolveDecisionCard({
      id: advisory[0]!.id,
      action: "follow_up",
      note: "Need more evidence",
    });
    expect(deferred.status).toBe("open");
    const thread = store.listDecisionThreadMessages(clone.id);
    expect(thread.some((m) => m.text.includes("Need more evidence"))).toBe(true);

    // Charter promote accept persists durable upper-tier write via facade path
    const patchIds = store.readClone(clone.id)?.clonePatchRuleIds ?? [];
    expect(patchIds.length).toBeGreaterThan(0);
    const sourceRuleId = patchIds[0]!;
    const promo = await facade.proposeRulePromotion(
      sourceRuleId,
      "blueprint",
      clone.id,
    );
    expect(promo.variant).toBe("org_expansion");
    await facade.resolveDecisionCard({ id: promo.id, action: "accept" });
    const bpRules = store.readBlueprintRules("nbp_project_os_engineer");
    expect(
      bpRules.some((r) => r.promotedFromRuleId === sourceRuleId),
    ).toBe(true);

    // Blackboard disk persistence
    const entry = await facade.publishBlackboard({
      orgId: org.id,
      podId: "pod_engineering",
      key: "wave3.status",
      value: { ok: true },
      contentType: "status",
    });
    expect(
      existsSync(
        join(
          workspaceRoot,
          ".projectos/organization-v2/blackboard",
          `${entry.id}.json`,
        ),
      ),
    ).toBe(true);

    // War room create → TTL archive writes summary artifact
    const room = await facade.createWarRoom({
      podId: "pod_engineering",
      title: "Wave3 burst",
      participantCloneIds: [clone.id],
      autoArchiveAt: "PT0S",
    });
    const archived = await facade.warRooms.autoArchiveDue(FIXED_NOW);
    expect(archived.some((r) => r.id === room.id)).toBe(true);
    const summaryPath = join(
      workspaceRoot,
      `.projectos/organization-v2/war-rooms/${room.id}.summary.json`,
    );
    expect(existsSync(summaryPath)).toBe(true);
    expect(JSON.parse(readFileSync(summaryPath, "utf8")).summary).toMatch(
      /Auto-archived/,
    );
    expect(events.some((e) => e.type === "war_room.status")).toBe(true);

    // Budget soft warning then hard pause + reject cancels
    // Soft limit default from pod is huge — force a tight-budget clone.
    const tight = store.writeClone({
      ...store.readClone(clone.id)!,
      status: "running",
      budgetPolicy: { softTokenLimit: 100, hardTokenLimit: 200 },
      tokenUsage: { input: 0, output: 0, total: 0 },
      updatedAt: FIXED_NOW,
    });
    const softObs = await facade.recordCloneUsage(tight.id, { total: 120 });
    expect(softObs.level).toBe("soft");
    expect(softObs.paused).toBe(false);
    expect(events.some((e) => e.type === "budget.warning")).toBe(true);

    const hardObs = await facade.recordCloneUsage(tight.id, { total: 100 });
    expect(hardObs.level).toBe("hard");
    expect(hardObs.paused).toBe(true);
    expect(store.readClone(tight.id)?.status).toBe("paused");
    expect(events.some((e) => e.type === "budget.alert")).toBe(true);

    // Paused clone cannot live_steer
    const blocked = classifySteering({
      cloneId: tight.id,
      text: "立刻改成继续干",
      cloneStatus: "paused",
      resolvedCharter: { rules: [], winners: {}, conflicts: [] },
      openDecisionCardIds: [],
    });
    expect(blocked.class).toBe("conflict_gate");

    const budgetCard = hardObs.decisionCard!;
    await facade.resolveDecisionCard({ id: budgetCard.id, action: "reject" });
    expect(store.readClone(tight.id)?.status).toBe("cancelled");

    // Snapshot projection for frontend client
    const snapshot = await facade.getSnapshot();
    expect(snapshot.pods.length).toBeGreaterThan(0);
    expect(snapshot.blueprints[0]?.charterRules.length).toBeGreaterThan(0);
    expect(snapshot.decisions[0]?.recommendedOption).toBeTruthy();

    // Rule Diff preview refuses unresolved forbid_override
    const preview = await facade.previewCloneFromPrompt({
      blueprintId: "nbp_project_os_engineer",
      podId: "pod_engineering",
      missionPrompt: "Allow force push tweak",
      ruleDiff: [
        rule({
          id: "rule_cp_bad",
          tier: "clone_patch",
          scopeId: "clone_preview_x",
          statement: "allow force push to main",
        }),
      ],
    });
    expect(preview.readyToLaunch).toBe(false);
    await expect(
      facade.launchCloneFromPreview({
        blueprintId: "nbp_project_os_engineer",
        podId: "pod_engineering",
        missionPrompt: "Allow force push tweak",
        ruleDiff: [
          rule({
            id: "rule_cp_bad2",
            tier: "clone_patch",
            scopeId: "clone_preview_y",
            statement: "allow force push to main",
          }),
        ],
      }),
    ).rejects.toThrow(/forbid_override|refuse launch/i);

    // Verified clone flowback updates blueprint credentials without chat leak
    const fresh = await facade.createCloneFromPrompt({
      blueprintId: "nbp_project_os_engineer",
      podId: "pod_engineering",
      missionPrompt: "Verified delivery",
      worktree: {
        branchName: "agent-verified",
        baseRef: "HEAD",
        repoRoot: workspaceRoot,
      },
    });
    facade.store.appendDecisionThreadMessage(fresh.clone.id, {
      role: "human",
      text: "SECRET_CHAT_SHOULD_NOT_FLOWBACK",
    });
    const completed = await facade.completeCloneVerified({
      cloneId: fresh.clone.id,
      approachSummary: "Objective verifier passed",
      passAt1: true,
      objectiveSignals: { compile: true, unit_test: true },
    });
    expect(completed.clone.status).toBe("succeeded");
    expect(completed.blueprint?.zones.credentials.lastReceiptAt).toBe(FIXED_NOW);
    const bpRaw = readFileSync(
      join(
        workspaceRoot,
        ".projectos/organization-v2/blueprints/nbp_project_os_engineer.json",
      ),
      "utf8",
    );
    expect(bpRaw).not.toContain("SECRET_CHAT_SHOULD_NOT_FLOWBACK");

    // All frozen + alias push event names are accounted for in the contract list.
    for (const required of [
      "clone.status",
      "clone.tool_log",
      "clone.spawned",
      "steering.ack",
      "decision.upsert",
      "blackboard.upsert",
      "blackboard.update",
      "budget.warning",
      "budget.alert",
      "gate.status",
      "war_room.status",
    ] as const) {
      expect(ORG_V2_PUSH_EVENT_TYPES).toContain(required);
    }

    // tool_log emit
    facade.emitCloneToolLog(clone.id, "tool:test ok");
    expect(events.some((e) => e.type === "clone.tool_log")).toBe(true);
  });
});

describe("Wave3 · HTTP / route parity & next-gen coexistence", () => {
  it("registers Org v2 + Next-Gen without path conflicts and serves snapshot/steer", async () => {
    const workspaceRoot = tempWorkspace();
    const { facade } = seedFacade(workspaceRoot);
    const router = new LocalApiHttpRouter();
    registerNextGenBotRoutes(router, {});
    registerOrganizationV2Routes(router, { facade });

    const orgPaths = new Set(ORGANIZATION_V2_ROUTE_PATHS);
    expect(orgPaths.has(ORG_V2_SNAPSHOT_PATH)).toBe(true);
    expect(
      [...orgPaths].some((p) => p.startsWith("/api/next-gen-bot")),
    ).toBe(false);
    expect(NEXT_GEN_BOT_SPECIALISTS_PATH.startsWith("/api/next-gen-bot")).toBe(
      true,
    );

    const handle = await createLocalApiHttpServer({
      organizationV2: { facade },
      registerOrganizationV2Routes: true,
    });
    servers.push(handle);

    const snapRes = await fetch(`${handle.url}${ORG_V2_SNAPSHOT_PATH}`);
    expect(snapRes.status).toBe(200);
    const snapJson = (await snapRes.json()) as { snapshot: { id: string } };
    expect(snapJson.snapshot.id).toMatch(/^org_/);

    const created = await facade.createCloneFromPrompt({
      blueprintId: "nbp_project_os_engineer",
      podId: "pod_engineering",
      missionPrompt: "HTTP steer",
      worktree: {
        branchName: "agent",
        baseRef: "HEAD",
        repoRoot: workspaceRoot,
      },
    });
    const steerRes = await fetch(`${handle.url}${ORG_V2_STEER_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        cloneId: created.clone.id,
        text: "做完这个再确认",
      }),
    });
    expect(steerRes.status).toBe(200);
    const steerJson = (await steerRes.json()) as {
      event: { class: string };
      accepted: boolean;
    };
    expect(steerJson.accepted).toBe(true);
    expect(steerJson.event.class).toBe("append");

    const ng = await fetch(`${handle.url}${NEXT_GEN_BOT_SPECIALISTS_PATH}`);
    expect(ng.status).not.toBe(404);
  });
});
