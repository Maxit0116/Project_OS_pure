/**
 * Organization v2 — Wave 2 (A3 + A4) unit & integration tests.
 *
 * Covers: ArtifactContract rejection, VerificationGate 2-strike circuit_open,
 * Hard Budget pause, War Room auto-archive, Advisory → DecisionCard mapping &
 * 3-action resolution, IPC/HTTP parity surface, push event subscription, and
 * coexistence with /api/next-gen-bot/*.
 */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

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
  createOrganizationV2ApiFacade,
  createOrganizationV2Store,
  ORGANIZATION_V2_ROUTE_PATHS,
  ORG_V2_ARTIFACTS_DELIVER_PATH,
  ORG_V2_BUDGET_USAGE_PATH,
  ORG_V2_DECISIONS_RESOLVE_PATH,
  ORG_V2_EVENTS_RECENT_PATH,
  ORG_V2_GATES_RUN_PATH,
  ORG_V2_ORGANIZATION_PATH,
  ORG_V2_WAR_ROOMS_ARCHIVE_PATH,
  ORG_V2_WAR_ROOMS_PATH,
  registerOrganizationV2Routes,
} from "../index.js";
import type { OrgV2PushEvent } from "../../../contracts/organization-v2.js";

const FIXED_NOW = "2026-01-02T12:00:00.000Z";
const tempRoots: string[] = [];
const servers: LocalApiHttpServerHandle[] = [];

function tempWorkspace(prefix = "org-v2-w2-"): string {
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

function seedClone(workspaceRoot: string) {
  const store = createOrganizationV2Store({
    workspaceRoot,
    projectId: "wave2_demo",
    now: () => FIXED_NOW,
    importLegacyWorkforce: false,
  });
  const org = store.requireOrganization();
  const clone = store.writeClone({
    schemaVersion: 1,
    id: "clone_wave2_worker",
    orgId: org.id,
    podId: "pod_engineering",
    blueprintId: "nbp_project_os_engineer",
    title: "Wave2 worker",
    missionPrompt: "Ship verified changes",
    status: "running",
    budgetPolicy: {
      softTokenLimit: 1000,
      hardTokenLimit: 2000,
    },
    clonePatchRuleIds: [],
    tokenUsage: { input: 0, output: 0, total: 0 },
    createdAt: FIXED_NOW,
    updatedAt: FIXED_NOW,
  });
  return { store, org, clone };
}

describe("ArtifactContractRunner", () => {
  it("rejects missing/invalid fields without delivering to consumers", async () => {
    const workspaceRoot = tempWorkspace();
    const { store, org, clone } = seedClone(workspaceRoot);
    const facade = createOrganizationV2ApiFacade({
      workspaceRoot,
      store,
      now: () => FIXED_NOW,
    });

    const contract = await facade.upsertArtifactContract({
      schemaVersion: 1,
      id: "ac_handoff_spec",
      orgId: org.id,
      name: { en: "Handoff", zh: "交接" },
      payloadSchemaId: "handoff_v1",
      requiredFields: ["summary", "diffUri"],
      acceptanceChecks: [
        {
          id: "schema",
          type: "json_schema",
          spec: "handoff_v1,summary,diffUri",
        },
      ],
      producerCloneId: clone.id,
      consumerCloneIds: ["clone_consumer_x"],
      status: "open",
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });

    const badPath = join(workspaceRoot, "bad-artifact.json");
    writeFileSync(badPath, JSON.stringify({ summary: "only summary" }));

    const rejected = await facade.deliverArtifact(contract.id, badPath);
    expect(rejected.ok).toBe(false);
    expect(rejected.failedChecks.some((c) => c.includes("diffUri"))).toBe(
      true,
    );
    expect(rejected.contract.status).toBe("rejected");

    const entries = store.listBlackboardEntries({ orgId: org.id });
    expect(
      entries.find((e) => e.key.includes(contract.id)),
    ).toBeUndefined();
  });

  it("delivers valid artifact and publishes blackboard artifact_ref", async () => {
    const workspaceRoot = tempWorkspace();
    const { store, org, clone } = seedClone(workspaceRoot);
    const facade = createOrganizationV2ApiFacade({
      workspaceRoot,
      store,
      now: () => FIXED_NOW,
    });
    const contract = await facade.upsertArtifactContract({
      schemaVersion: 1,
      id: "ac_good_handoff",
      orgId: org.id,
      name: { en: "Good", zh: "好" },
      payloadSchemaId: "handoff_v1",
      requiredFields: ["summary", "diffUri"],
      acceptanceChecks: [
        { id: "schema", type: "json_schema", spec: "handoff_v1" },
      ],
      producerCloneId: clone.id,
      consumerCloneIds: [],
      status: "open",
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    const goodPath = join(workspaceRoot, "good-artifact.json");
    writeFileSync(
      goodPath,
      JSON.stringify({
        summary: "done",
        diffUri: "patches/a.diff",
        schemaId: "handoff_v1",
      }),
    );
    const delivered = await facade.deliverArtifact(contract.id, goodPath);
    expect(delivered.ok).toBe(true);
    expect(delivered.contract.status).toBe("delivered");
    expect(delivered.blackboardEntry?.contentType).toBe("artifact_ref");
  });
});

describe("VerificationGateRunner — 2-strike circuit_open", () => {
  it("opens circuit on 2nd failure and escalates DecisionCard", async () => {
    const workspaceRoot = tempWorkspace();
    const { store, org, clone } = seedClone(workspaceRoot);
    const facade = createOrganizationV2ApiFacade({
      workspaceRoot,
      store,
      now: () => FIXED_NOW,
    });
    const gate = await facade.upsertVerificationGate({
      schemaVersion: 1,
      id: "gate_two_strike",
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

    const first = await facade.runVerificationGate(gate.id, {
      forcePass: false,
    });
    expect(first.gate.status).toBe("failed");
    expect(first.gate.attemptCount).toBe(1);
    expect(first.circuitOpen).toBe(false);
    expect(first.cleanContext.sharedChatHistory).toEqual([]);
    expect(first.cleanContext.forbidSharedChatHistory).toBe(true);

    const second = await facade.runVerificationGate(gate.id, {
      forcePass: false,
    });
    expect(second.gate.status).toBe("circuit_open");
    expect(second.gate.attemptCount).toBe(2);
    expect(second.circuitOpen).toBe(true);
    expect(second.decisionCard?.status).toBe("open");
    expect(second.decisionCard?.severity).toBe("irreversible_high_risk");
    expect(store.readClone(clone.id)?.status).toBe("awaiting_human");
  });

  it("escalates immediately on architectural scope breach", async () => {
    const workspaceRoot = tempWorkspace();
    const { store, org, clone } = seedClone(workspaceRoot);
    const facade = createOrganizationV2ApiFacade({
      workspaceRoot,
      store,
      now: () => FIXED_NOW,
    });
    const gate = await facade.upsertVerificationGate({
      schemaVersion: 1,
      id: "gate_scope",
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
    const result = await facade.runVerificationGate(gate.id, {
      architecturalScopeBreach: true,
    });
    expect(result.gate.status).toBe("circuit_open");
    expect(result.gate.attemptCount).toBe(1);
    expect(result.decisionCard?.variant).toBe("conflict");
  });
});

describe("BudgetDeadlineGovernor — hard pause", () => {
  it("soft-warns then hard-pauses worker with budget DecisionCard", async () => {
    const workspaceRoot = tempWorkspace();
    const { store } = seedClone(workspaceRoot);
    const facade = createOrganizationV2ApiFacade({
      workspaceRoot,
      store,
      now: () => FIXED_NOW,
    });

    const soft = await facade.recordCloneUsage("clone_wave2_worker", {
      total: 1000,
    });
    expect(soft.level).toBe("soft");
    expect(soft.paused).toBe(false);
    expect(soft.decisionCard?.variant).toBe("budget");
    expect(soft.decisionCard?.severity).toBe("recommended");

    const hard = await facade.recordCloneUsage("clone_wave2_worker", {
      total: 1000,
    });
    expect(hard.level).toBe("hard");
    expect(hard.paused).toBe(true);
    expect(hard.clone.status).toBe("paused");
    expect(hard.decisionCard?.severity).toBe("irreversible_high_risk");
  });
});

describe("WarRoomLifecycle — auto-archive", () => {
  it("archives on summarize and on TTL autoArchiveDue", async () => {
    const workspaceRoot = tempWorkspace();
    const { store } = seedClone(workspaceRoot);
    let now = FIXED_NOW;
    const facade = createOrganizationV2ApiFacade({
      workspaceRoot,
      store,
      now: () => now,
    });

    const room = await facade.createWarRoom({
      podId: "pod_engineering",
      title: "Burst room",
      participantCloneIds: ["clone_wave2_worker"],
      autoArchiveAt: "PT1H",
    });
    expect(room.status).toBe("open");

    const archived = await facade.archiveWarRoom(room.id, "Resolved conflict");
    expect(archived.status).toBe("archived");
    expect(archived.archivedAt).toBeTruthy();

    const room2 = await facade.warRooms.createWarRoom({
      podId: "pod_engineering",
      title: "TTL room",
      autoArchiveAt: "PT1H",
    });
    now = "2026-01-02T14:00:00.000Z";
    const due = await facade.warRooms.autoArchiveDue(now);
    expect(due.some((r) => r.id === room2.id && r.status === "archived")).toBe(
      true,
    );
  });
});

describe("DecisionBridge — advisory mapping & 3-action resolution", () => {
  it("maps advisories to DecisionCards and resolves accept/reject/follow_up", async () => {
    const workspaceRoot = tempWorkspace();
    const { store, org } = seedClone(workspaceRoot);
    const facade = createOrganizationV2ApiFacade({
      workspaceRoot,
      store,
      now: () => FIXED_NOW,
    });

    const { cards } = facade.decisions.evaluateAndMap({
      orgId: org.id,
      podId: "pod_engineering",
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

    expect(cards.length).toBeGreaterThanOrEqual(1);
    expect(cards[0]?.variant).toBe("advisory");
    expect(cards[0]?.actions.map((a) => a.id)).toEqual(
      expect.arrayContaining(["accept", "reject", "ask_more"]),
    );

    const followUp = await facade.resolveDecisionCard({
      id: cards[0]!.id,
      action: "follow_up",
      note: "Need more detail",
    });
    expect(followUp.status).toBe("open");

    const accepted = await facade.resolveDecisionCard({
      id: cards[0]!.id,
      action: "accept",
    });
    expect(accepted.status).toBe("accepted");

    // Idempotent on non-open
    const again = await facade.resolveDecisionCard({
      id: cards[0]!.id,
      action: "reject",
    });
    expect(again.status).toBe("accepted");
  });
});

describe("Push event bus", () => {
  it("subscribes to clone.tool_log / decision.upsert / budget.alert aliases", async () => {
    const workspaceRoot = tempWorkspace();
    const { store } = seedClone(workspaceRoot);
    const facade = createOrganizationV2ApiFacade({
      workspaceRoot,
      store,
      now: () => FIXED_NOW,
    });
    const seen: OrgV2PushEvent[] = [];
    const unsub = facade.subscribe((event) => {
      seen.push(event);
    });

    facade.emitCloneToolLog("clone_wave2_worker", "tool: edit_file ok");
    await facade.recordCloneUsage("clone_wave2_worker", { total: 2000 });

    expect(seen.some((e) => e.type === "clone.tool_log")).toBe(true);
    expect(seen.some((e) => e.type === "budget.warning")).toBe(true);
    expect(seen.some((e) => e.type === "budget.alert")).toBe(true);
    expect(seen.some((e) => e.type === "decision.upsert")).toBe(true);
    expect(seen.some((e) => e.type === "clone.status")).toBe(true);
    unsub();
  });
});

describe("HTTP routes — IPC parity surface & next-gen coexistence", () => {
  it("registers organization-v2 paths without colliding with next-gen-bot", () => {
    const workspaceRoot = tempWorkspace();
    const { store } = seedClone(workspaceRoot);
    const router = new LocalApiHttpRouter();
    registerNextGenBotRoutes(router, {});
    registerOrganizationV2Routes(router, {
      store,
      workspaceRoot,
      now: () => FIXED_NOW,
    });

    expect(router.has("GET", NEXT_GEN_BOT_SPECIALISTS_PATH)).toBe(true);
    expect(router.has("GET", ORG_V2_ORGANIZATION_PATH)).toBe(true);
    for (const path of ORGANIZATION_V2_ROUTE_PATHS) {
      // each path has at least one method registered
      const hasAny =
        router.has("GET", path) ||
        router.has("POST", path) ||
        router.has("PUT", path);
      expect(hasAny).toBe(true);
    }
    // No path overlap
    expect(ORG_V2_ORGANIZATION_PATH.startsWith("/api/organization-v2/")).toBe(
      true,
    );
    expect(NEXT_GEN_BOT_SPECIALISTS_PATH.startsWith("/api/next-gen-bot/")).toBe(
      true,
    );
  });

  it("serves org v2 HTTP alongside next-gen specialists", async () => {
    const workspaceRoot = tempWorkspace();
    const { store } = seedClone(workspaceRoot);
    mkdirSync(join(workspaceRoot, "artifacts"), { recursive: true });

    const handle = await createLocalApiHttpServer({
      registerHarnessRoutes: false,
      registerDevtoolDxRoutes: false,
      registerNextGenRoutes: true,
      registerOrganizationV2Routes: true,
      organizationV2: {
        store,
        workspaceRoot,
        now: () => FIXED_NOW,
      },
    });
    servers.push(handle);

    const specialists = await fetch(
      `${handle.url}${NEXT_GEN_BOT_SPECIALISTS_PATH}`,
    );
    expect(specialists.status).toBe(200);

    const org = await fetch(`${handle.url}${ORG_V2_ORGANIZATION_PATH}`);
    expect(org.status).toBe(200);
    const orgBody = (await org.json()) as {
      organization: { id: string };
    };
    expect(orgBody.organization.id).toMatch(/^org_/);

    // Hard budget via HTTP
    const budgetRes = await fetch(`${handle.url}${ORG_V2_BUDGET_USAGE_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        cloneId: "clone_wave2_worker",
        total: 2500,
      }),
    });
    expect(budgetRes.status).toBe(200);
    const budgetBody = (await budgetRes.json()) as {
      observation: { paused: boolean; level: string };
    };
    expect(budgetBody.observation.paused).toBe(true);
    expect(budgetBody.observation.level).toBe("hard");

    // Gate circuit via HTTP
    await fetch(`${handle.url}/api/organization-v2/gates/upsert`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        schemaVersion: 1,
        id: "gate_http_circuit",
        orgId: orgBody.organization.id,
        cloneId: "clone_wave2_worker",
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
      }),
    });
    await fetch(`${handle.url}${ORG_V2_GATES_RUN_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ gateId: "gate_http_circuit", forcePass: false }),
    });
    const gate2 = await fetch(`${handle.url}${ORG_V2_GATES_RUN_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ gateId: "gate_http_circuit", forcePass: false }),
    });
    expect(gate2.status).toBe(200);
    const gateBody = (await gate2.json()) as {
      gate: { status: string };
      circuitOpen: boolean;
    };
    expect(gateBody.gate.status).toBe("circuit_open");
    expect(gateBody.circuitOpen).toBe(true);

    // War room archive via HTTP
    const wr = await fetch(`${handle.url}${ORG_V2_WAR_ROOMS_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        podId: "pod_engineering",
        title: "HTTP war room",
      }),
    });
    expect(wr.status).toBe(201);
    const wrBody = (await wr.json()) as { room: { id: string } };
    const archived = await fetch(
      `${handle.url}${ORG_V2_WAR_ROOMS_ARCHIVE_PATH}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          warRoomId: wrBody.room.id,
          summary: "done",
        }),
      },
    );
    expect(archived.status).toBe(200);

    // Artifact rejection via HTTP
    await fetch(`${handle.url}/api/organization-v2/artifacts/upsert`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        schemaVersion: 1,
        id: "ac_http_bad",
        orgId: orgBody.organization.id,
        name: { en: "Bad", zh: "坏" },
        payloadSchemaId: "handoff_v1",
        requiredFields: ["summary", "diffUri"],
        acceptanceChecks: [],
        consumerCloneIds: [],
        status: "open",
        createdAt: FIXED_NOW,
        updatedAt: FIXED_NOW,
      }),
    });
    const badArtifact = join(workspaceRoot, "artifacts", "missing.json");
    writeFileSync(badArtifact, JSON.stringify({ summary: "no diff" }));
    const deliver = await fetch(
      `${handle.url}${ORG_V2_ARTIFACTS_DELIVER_PATH}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          contractId: "ac_http_bad",
          artifactUri: badArtifact,
        }),
      },
    );
    expect(deliver.status).toBe(422);
    const deliverBody = (await deliver.json()) as { ok: boolean };
    expect(deliverBody.ok).toBe(false);

    // Decision resolve alias follow_up
    const decisions = await fetch(
      `${handle.url}/api/organization-v2/decisions?status=open`,
    );
    const decisionsBody = (await decisions.json()) as {
      decisions: Array<{ id: string }>;
    };
    if (decisionsBody.decisions[0]) {
      const resolved = await fetch(
        `${handle.url}${ORG_V2_DECISIONS_RESOLVE_PATH}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            id: decisionsBody.decisions[0].id,
            action: "follow_up",
          }),
        },
      );
      expect(resolved.status).toBe(200);
    }

    const events = await fetch(`${handle.url}${ORG_V2_EVENTS_RECENT_PATH}`);
    expect(events.status).toBe(200);
    const eventsBody = (await events.json()) as { events: unknown[] };
    expect(eventsBody.events.length).toBeGreaterThan(0);
  });
});

describe("API facade ↔ LocalApi method parity (contract surface)", () => {
  it("exposes the frozen §7.2 resource methods on the facade", async () => {
    const workspaceRoot = tempWorkspace();
    const { store } = seedClone(workspaceRoot);
    const facade = createOrganizationV2ApiFacade({
      workspaceRoot,
      store,
      now: () => FIXED_NOW,
    });

    expect(typeof facade.getOrganization).toBe("function");
    expect(typeof facade.listPods).toBe("function");
    expect(typeof facade.listBlueprints).toBe("function");
    expect(typeof facade.listClones).toBe("function");
    expect(typeof facade.createCloneFromPrompt).toBe("function");
    expect(typeof facade.forkClone).toBe("function");
    expect(typeof facade.resolveCharter).toBe("function");
    expect(typeof facade.steerClone).toBe("function");
    expect(typeof facade.listDecisionCards).toBe("function");
    expect(typeof facade.resolveDecisionCard).toBe("function");
    expect(typeof facade.publishBlackboard).toBe("function");
    expect(typeof facade.deliverArtifact).toBe("function");
    expect(typeof facade.runVerificationGate).toBe("function");
    expect(typeof facade.createWarRoom).toBe("function");
    expect(typeof facade.archiveWarRoom).toBe("function");
    expect(typeof facade.subscribe).toBe("function");

    const org = await facade.getOrganization();
    expect(org.privacy.allowCrossUserExport).toBe(false);
  });
});
