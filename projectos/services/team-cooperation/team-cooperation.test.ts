import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  applyMeetingDraft,
  buildCollaborationDirectory,
  claimNode,
  continueHandoff,
  createQuickIdea,
  deleteDecision,
  endWork,
  getCollaborationChat,
  getTeamSnapshot,
  importMeetingNotes,
  markNodePlanned,
  resolveAcceptance,
  saveCollaborationChat,
  saveDecision,
  setActivePerson,
  submitAcceptance,
  updateDecision,
  upsertRosterPerson,
} from "./index.js";
import { teamCooperationStatePath } from "./paths.js";
import { runCollaborationAgentTurn } from "./collaboration-chat-service.js";

describe("team-cooperation persistence", () => {
  const roots: string[] = [];

  afterEach(() => {
    for (const root of roots.splice(0)) {
      rmSync(root, { recursive: true, force: true });
    }
  });

  function tempRoot(): string {
    const root = mkdtempSync(join(tmpdir(), "projectos-team-"));
    roots.push(root);
    return root;
  }

  it("persists roster, claims, acceptance, handoffs, decisions, meetings, and ideas across reload", async () => {
    const root = tempRoot();
    const projectId = "proj_test";

    let snap = upsertRosterPerson(
      root,
      {
        displayName: "Alice",
        githubLogin: "alice",
        roleTags: ["frontend"],
        departmentId: "dept_platform",
      },
      projectId,
    );
    const alice = snap.roster.find((person) => person.displayName === "Alice");
    expect(alice).toBeTruthy();

    snap = setActivePerson(root, alice!.id, projectId);
    expect(snap.activePersonId).toBe(alice!.id);

    snap = claimNode(root, "feat_login", undefined, projectId);
    expect(snap.collab.find((entry) => entry.nodeId === "feat_login")?.collabStatus).toBe(
      "in_progress",
    );
    expect(snap.collab.find((entry) => entry.nodeId === "feat_login")?.ownerPersonId).toBe(
      alice!.id,
    );

    snap = markNodePlanned(root, "feat_settings", projectId);
    expect(snap.collab.find((entry) => entry.nodeId === "feat_settings")?.collabStatus).toBe(
      "planned",
    );

    snap = submitAcceptance(root, "feat_login", projectId);
    expect(snap.acceptances.some((item) => item.nodeId === "feat_login" && item.status === "open")).toBe(
      true,
    );
    expect(snap.collab.find((entry) => entry.nodeId === "feat_login")?.collabStatus).toBe(
      "waiting_acceptance",
    );

    snap = resolveAcceptance(
      root,
      { nodeId: "feat_login", action: "accept", reviewerNote: "LGTM" },
      projectId,
    );
    expect(snap.acceptances.find((item) => item.nodeId === "feat_login")?.status).toBe("accepted");
    expect(snap.collab.find((entry) => entry.nodeId === "feat_login")?.collabStatus).toBe(
      "accepted",
    );

    snap = saveDecision(
      root,
      {
        title: "Use HttpOnly cookies",
        date: "2026-03-22T00:00:00.000Z",
        participantPersonIds: [alice!.id],
        choice: "HttpOnly",
        reasons: ["Safer for demo"],
        alternativesConsidered: ["localStorage"],
        relatedNodeIds: ["feat_login"],
      },
      projectId,
    );
    const decisionId = snap.decisions[0]!.id;
    snap = updateDecision(
      root,
      { id: decisionId, choice: "HttpOnly + SameSite=Lax" },
      projectId,
    );
    expect(snap.decisions[0]!.choice).toContain("SameSite");

    snap = createQuickIdea(root, "Ship regression tests from harness logs", projectId);
    expect(snap.ideas[0]!.rawText).toContain("regression");

    const imported = importMeetingNotes(
      root,
      "Standup",
      "Alice: We decided to keep Google OAuth.\nBob: Action: session timeout reminder",
      projectId,
    );
    expect(imported.meetingDraft.proposedDecisions.length).toBeGreaterThan(0);
    expect(imported.meetingDraft.proposedNodes.length).toBeGreaterThan(0);

    snap = applyMeetingDraft(
      root,
      imported.meetingDraft.id,
      imported.meetingDraft.proposedDecisions.map((item) => item.tempRef),
      imported.meetingDraft.proposedNodes.map((item) => item.tempRef),
      projectId,
    );
    expect(snap.meetings.find((item) => item.id === imported.meetingDraft.id)?.status).toBe(
      "applied",
    );
    expect(snap.decisions.some((item) => /Google OAuth/i.test(item.title + item.choice))).toBe(
      true,
    );

    snap = endWork(
      root,
      { summary: "Handing off login polish", toPersonId: "person_me", nodeId: "feat_settings" },
      projectId,
    );
    expect(snap.handoffs[0]!.currentSummary).toContain("Handing off");
    const handoffId = snap.handoffs[0]!.id;

    // Simulate process restart by reading from disk again.
    const reloaded = getTeamSnapshot(root, projectId);
    expect(reloaded.roster.some((person) => person.displayName === "Alice")).toBe(true);
    expect(reloaded.decisions.length).toBeGreaterThan(0);
    expect(reloaded.ideas.length).toBeGreaterThan(0);
    expect(reloaded.handoffs[0]!.id).toBe(handoffId);

    const continued = continueHandoff(root, handoffId, true, projectId);
    expect(continued.kind).toBe("ok");
    if (continued.kind === "ok") {
      expect(continued.snapshot.handoffs.find((item) => item.id === handoffId)?.continuedAt).toBeTruthy();
    }

    // Atomic durable write landed under .projectos/team/
    const raw = JSON.parse(readFileSync(teamCooperationStatePath(root), "utf8")) as {
      roster: unknown[];
    };
    expect(Array.isArray(raw.roster)).toBe(true);

    snap = deleteDecision(root, decisionId, projectId);
    expect(snap.decisions.some((item) => item.id === decisionId)).toBe(false);
  });

  it("builds collaboration directory from roster without hardcoded MOCK_PEOPLE", () => {
    const root = tempRoot();
    upsertRosterPerson(root, {
      id: "person_bob",
      displayName: "Bob",
      githubLogin: "bob",
      roleTags: ["backend"],
      departmentId: "dept_platform",
    });
    const snapshot = getTeamSnapshot(root);
    const directory = buildCollaborationDirectory({
      snapshot,
      agents: [
        {
          id: "agent_fe",
          displayName: "Frontend Specialist",
          roleLabel: "Frontend",
          departmentId: "workforce",
          departmentLabel: "Workforce",
          responsibilities: "",
          boundaries: "",
          capabilities: "",
          taskTypes: "",
          installed: true,
        },
      ],
      repoKey: "acme/app",
    });
    expect(directory.people.some((person) => person.displayName === "Bob")).toBe(true);
    expect(directory.people.some((person) => person.isSelf)).toBe(true);
    expect(directory.agents[0]?.id).toBe("agent_fe");
    expect(directory.repos[0]?.key).toBe("acme/app");
  });

  it("persists collaboration chat threads and messages across reload", () => {
    const root = tempRoot();
    const saved = saveCollaborationChat(root, {
      version: 1,
      mode: "chat",
      lens: "direct",
      threads: [
        {
          id: "dm:person_bob",
          kind: "dm",
          title: "Bob",
          memberIds: ["person_me", "person_bob"],
          personId: "person_bob",
          unread: 0,
          updatedAt: Date.now(),
        },
      ],
      messages: [
        {
          id: "msg_1",
          threadId: "dm:person_bob",
          authorId: "person_me",
          body: "Hello Bob",
          createdAt: Date.now(),
          kind: "text",
          status: "sent",
        },
      ],
      tasks: [],
      profiles: {},
      updatedAt: new Date().toISOString(),
    });
    expect(saved.messages).toHaveLength(1);
    const reloaded = getCollaborationChat(root);
    expect(reloaded.threads[0]?.id).toBe("dm:person_bob");
    expect(reloaded.messages[0]?.body).toBe("Hello Bob");
  });

  it("dispatches collaboration agent turns through the ask runner (no hardcoded ack)", async () => {
    const result = await runCollaborationAgentTurn({
      request: {
        projectId: "p1",
        threadId: "agent:agent_fe",
        agentId: "agent_fe",
        message: "What owns the login feature?",
        history: [],
      },
      ask: async (question) => {
        expect(question).toContain("agent_fe");
        expect(question).toContain("login feature");
        return { answer: "feat_login owns the login surface.", id: "ans_1" };
      },
    });
    expect(result.status).toBe("ok");
    expect(result.body).toBe("feat_login owns the login surface.");
    expect(result.body).not.toMatch(/Acknowledged/i);
  });

  it("surfaces agent errors instead of fake acknowledgements", async () => {
    const result = await runCollaborationAgentTurn({
      request: {
        projectId: "p1",
        threadId: "agent:agent_fe",
        agentId: "agent_fe",
        message: "ping",
        history: [],
      },
      ask: async () => {
        throw new Error("model offline");
      },
    });
    expect(result.status).toBe("error");
    expect(result.body).toContain("model offline");
  });
});
