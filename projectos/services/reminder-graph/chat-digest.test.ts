import { describe, expect, it } from "vitest";
import {
  defaultBoardDigestSchedule,
  emptyTeamBoardDocument,
  type ChatDigestMessageInput,
  type ChatDigestThreadInput,
} from "../../contracts/team-board.js";
import {
  applyProposalApproval,
  approvalPolicyForThread,
  buildCardAiContextPrompt,
  collectDigestBatches,
  computeCardImportanceScore,
  dismissProposal,
  expireStaleProposals,
  extractRelatedRefs,
  heuristicExtractInsights,
  isNoiseMessage,
  isThreadCaptureEnabled,
  runHeuristicDigestPipeline,
  shouldRunChatDigest,
} from "./chat-digest.js";

const channelThread: ChatDigestThreadInput = {
  id: "ch_web_general",
  kind: "channel",
  title: "#general",
  repoKey: "acme/app-web",
  isAgentThread: false,
  memberIds: ["person_me", "person_alice", "person_bob"],
  humanMemberIds: ["person_me", "person_alice", "person_bob"],
  participantNames: {
    person_me: "You",
    person_alice: "Alice",
    person_bob: "Bob",
  },
};

const dmThread: ChatDigestThreadInput = {
  id: "dm_bob",
  kind: "dm",
  title: "Bob",
  isAgentThread: false,
  memberIds: ["person_me", "person_bob"],
  humanMemberIds: ["person_me", "person_bob"],
  participantNames: { person_me: "You", person_bob: "Bob" },
};

const agentThread: ChatDigestThreadInput = {
  id: "agent_fe",
  kind: "dm",
  title: "Frontend Specialist",
  isAgentThread: true,
  memberIds: ["person_me", "agent_fe"],
  humanMemberIds: ["person_me"],
  participantNames: { person_me: "You", agent_fe: "Frontend Specialist" },
};

describe("chat-digest", () => {
  it("evaluates daily schedule with weekdays-only and catch-up", () => {
    const schedule = {
      ...defaultBoardDigestSchedule(),
      timeOfDay: "18:00",
      weekdaysOnly: true,
    };
    // Friday 2026-12-18 17:30 UTC
    const before = Date.parse("2026-12-18T17:30:00.000Z");
    expect(
      shouldRunChatDigest({ schedule, lastRunLocalDate: null, nowMs: before, timeZone: "UTC" }),
    ).toBe(false);

    // Friday 2026-12-18 19:15 UTC (catch-up after 18:00)
    const after = Date.parse("2026-12-18T19:15:00.000Z");
    expect(
      shouldRunChatDigest({ schedule, lastRunLocalDate: null, nowMs: after, timeZone: "UTC" }),
    ).toBe(true);

    // Already ran today
    expect(
      shouldRunChatDigest({
        schedule,
        lastRunLocalDate: "2026-12-18",
        nowMs: after,
        timeZone: "UTC",
      }),
    ).toBe(false);

    // Saturday 2026-12-19 19:15 UTC skipped when weekdaysOnly
    const saturday = Date.parse("2026-12-19T19:15:00.000Z");
    expect(
      shouldRunChatDigest({ schedule, lastRunLocalDate: null, nowMs: saturday, timeZone: "UTC" }),
    ).toBe(false);
  });

  it("applies default capture policies and per-thread overrides", () => {
    const schedule = defaultBoardDigestSchedule();
    expect(isThreadCaptureEnabled(channelThread, {}, schedule)).toBe(true);
    expect(isThreadCaptureEnabled(dmThread, {}, schedule)).toBe(false);
    expect(isThreadCaptureEnabled(agentThread, {}, schedule)).toBe(false);
    expect(isThreadCaptureEnabled(dmThread, { dm_bob: true }, schedule)).toBe(true);
    expect(isThreadCaptureEnabled(channelThread, { ch_web_general: false }, schedule)).toBe(
      false,
    );
  });

  it("filters noise messages and advances cursors without re-scanning", () => {
    expect(isNoiseMessage("ok")).toBe(true);
    expect(isNoiseMessage("收到！")).toBe(true);
    expect(isNoiseMessage("Login handoff is blocked on the session cookie shape.")).toBe(false);

    const messages: ChatDigestMessageInput[] = [
      {
        id: "m1",
        threadId: "ch_web_general",
        authorId: "person_alice",
        authorName: "Alice",
        body: "好的",
        createdAt: 1_000,
      },
      {
        id: "m2",
        threadId: "ch_web_general",
        authorId: "person_alice",
        authorName: "Alice",
        body: "Login handoff is blocked on the session cookie shape.",
        createdAt: 2_000,
      },
    ];

    const doc = emptyTeamBoardDocument();
    const first = runHeuristicDigestPipeline({
      document: doc,
      threads: [channelThread],
      messages,
      source: "manual",
      nowMs: 10_000,
    });
    expect(first.newProposals).toHaveLength(1);
    expect(first.newProposals[0]?.candidates[0]?.category).toBe("blocker");

    // Re-running with no new messages creates nothing
    const second = runHeuristicDigestPipeline({
      document: first.document,
      threads: [channelThread],
      messages,
      source: "manual",
      nowMs: 20_000,
    });
    expect(second.newProposals).toHaveLength(0);
  });

  it("enforces all-party approval for human DMs and single approval for channels", () => {
    expect(approvalPolicyForThread(dmThread)).toBe("all");
    expect(approvalPolicyForThread(channelThread)).toBe("any");

    const base = {
      ...emptyTeamBoardDocument(),
      threadPolicies: { dm_bob: true },
    };
    const dmMessages: ChatDigestMessageInput[] = [
      {
        id: "d1",
        threadId: "dm_bob",
        authorId: "person_bob",
        authorName: "Bob",
        body: "We should add a search filter feature for the team board.",
        createdAt: 5_000,
      },
    ];

    const run = runHeuristicDigestPipeline({
      document: base,
      threads: [dmThread],
      messages: dmMessages,
      source: "manual",
      nowMs: 10_000,
    });
    const proposal = run.newProposals[0]!;
    const proposalId = proposal.id;
    expect(proposal.approvalPolicy).toBe("all");
    expect(proposal.anonymousSource).toBe(true);

    // First participant confirms -> still pending
    const step1 = applyProposalApproval({
      document: run.document,
      proposalId,
      approverId: "person_me",
      nowMs: 11_000,
    });
    expect(step1.published).toBe(false);
    expect(step1.document.cards).toHaveLength(0);

    // Second participant confirms -> published with anonymized source
    const step2 = applyProposalApproval({
      document: step1.document,
      proposalId,
      approverId: "person_bob",
      nowMs: 12_000,
    });
    expect(step2.published).toBe(true);
    expect(step2.document.cards).toHaveLength(1);
    expect(step2.document.cards[0]?.signals[0]?.anonymous).toBe(true);
    expect(step2.document.cards[0]?.signals[0]?.threadTitle).toBe("Team discussion");
  });

  it("merges overlapping candidates into an existing card and expires stale proposals", () => {
    const doc = emptyTeamBoardDocument();
    const run1 = runHeuristicDigestPipeline({
      document: doc,
      threads: [channelThread],
      messages: [
        {
          id: "c1",
          threadId: "ch_web_general",
          authorId: "person_alice",
          authorName: "Alice",
          body: "Login handoff is blocked on the session cookie contract shape.",
          createdAt: 1_000,
        },
      ],
      source: "manual",
      nowMs: 10_000,
    });
    const pub1 = applyProposalApproval({
      document: run1.document,
      proposalId: run1.newProposals[0]!.id,
      approverId: "person_me",
      nowMs: 11_000,
    });
    expect(pub1.document.cards).toHaveLength(1);
    const existingCardId = pub1.document.cards[0]!.id;

    // Second message on the same topic suggests merging
    const batches = collectDigestBatches({
      threads: [channelThread],
      messages: [
        {
          id: "c2",
          threadId: "ch_web_general",
          authorId: "person_bob",
          authorName: "Bob",
          body: "Session cookie contract shape is still blocked on backend login handoff.",
          createdAt: 20_000,
        },
      ],
      cursors: pub1.document.cursors,
      threadPolicies: pub1.document.threadPolicies,
      schedule: pub1.document.schedule,
    });
    const batch0 = batches[0]!;
    const extracted = heuristicExtractInsights(batch0, pub1.document.cards, 25_000);
    expect(extracted[0]?.mergeTargetCardId).toBe(existingCardId);

    const run2 = runHeuristicDigestPipeline({
      document: pub1.document,
      threads: [channelThread],
      messages: batch0.messages,
      source: "manual",
      nowMs: 25_000,
    });
    const pub2 = applyProposalApproval({
      document: run2.document,
      proposalId: run2.newProposals[0]!.id,
      approverId: "person_me",
      nowMs: 26_000,
    });
    expect(pub2.document.cards).toHaveLength(1);
    expect(pub2.document.cards[0]?.signals).toHaveLength(2);

    // Stale pending proposal expires without publishing
    const run3 = runHeuristicDigestPipeline({
      document: pub2.document,
      threads: [channelThread],
      messages: [
        {
          id: "c3",
          threadId: "ch_web_general",
          authorId: "person_alice",
          authorName: "Alice",
          body: "Safari scroll freeze bug happens when opening long diffs.",
          createdAt: 30_000,
        },
      ],
      source: "manual",
      nowMs: 30_000,
    });
    const expired = expireStaleProposals(run3.document, 30_000 + 5 * 24 * 60 * 60 * 1000);
    expect(expired.expiredCount).toBe(1);
    expect(expired.document.cards).toHaveLength(1);
    expect(expired.document.proposals[0]?.status).toBe("expired");

    // Dismissing an already-expired proposal is a no-op
    const dismissed = dismissProposal({
      document: expired.document,
      proposalId: expired.document.proposals[0]!.id,
      actorId: "person_me",
    });
    expect(dismissed.proposals[0]?.status).toBe("expired");
  });

  it("extracts related refs, scores importance, and enforces privacy gate in AI prompt", () => {
    const refs = extractRelatedRefs(
      "API contract for /session is in `src/auth/session.ts` and acme/api-core/schema.json",
    );
    expect(refs).toContain("src/auth/session.ts");
    expect(refs).toContain("/session");
    expect(refs).toContain("acme/api-core/schema.json");

    const nowMs = Date.parse("2026-12-19T00:00:00.000Z");
    const blockerCard = {
      id: "c_blocker",
      title: "Session cookie blocker",
      summary: "Login handoff is blocked.",
      why: "Backend switched cookie format.",
      impact: "Blocks frontend login flow.",
      relatedRefs: ["/session"],
      category: "blocker" as const,
      status: "focus" as const,
      priority: "high" as const,
      signals: [
        {
          id: "s1",
          threadId: "dm_bob",
          threadTitle: "Bob",
          threadKind: "dm" as const,
          messageIds: ["m1"],
          excerpt: "TOP_SECRET_RAW_EXCERPT",
          participantIds: ["person_bob"],
          participantNames: ["Bob"],
          anonymous: true,
          hideExcerpt: true,
          summary: "Sanitized summary only",
          approvedByIds: ["person_me", "person_bob"],
          createdAt: "2026-12-18T23:00:00.000Z",
        },
      ],
      comments: [
        {
          id: "cmt_1",
          authorId: "person_alice",
          authorName: "Alice",
          body: "Pinned clarification: refers to v2 cookie.",
          mentions: [],
          pinned: true,
          createdAt: "2026-12-18T23:30:00.000Z",
        },
      ],
      archived: false,
      createdAt: "2026-12-18T23:00:00.000Z",
      updatedAt: "2026-12-18T23:00:00.000Z",
    };

    const lowFeatureCard = {
      ...blockerCard,
      id: "c_feat",
      category: "feature" as const,
      status: "proposed" as const,
      priority: "low" as const,
      updatedAt: "2026-12-01T00:00:00.000Z",
    };

    expect(computeCardImportanceScore(blockerCard, nowMs)).toBeGreaterThan(
      computeCardImportanceScore(lowFeatureCard, nowMs),
    );

    const prompt = buildCardAiContextPrompt({
      card: blockerCard,
      question: "Explain this",
      nearbyBySignalId: {
        s1: [{ id: "m0", authorName: "Bob", body: "TOP_SECRET_NEARBY_MSG" }],
      },
    });
    expect(prompt).toContain("Sanitized summary only");
    expect(prompt).toContain("Pinned clarification");
    expect(prompt).toContain("/session");
    expect(prompt).toContain("团队讨论（已匿名）");
    expect(prompt).not.toContain("TOP_SECRET_RAW_EXCERPT");
    expect(prompt).not.toContain("TOP_SECRET_NEARBY_MSG");
    expect(prompt).not.toContain("Bob");
  });
});
