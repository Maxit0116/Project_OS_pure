import { describe, expect, it } from "vitest";

import {
  looksLikeVisionPrompt,
  type FirstPrinciplesThesis,
} from "../../contracts/first-principles.js";
import {
  answerFirstPrinciplesScopeRound,
  answerFirstPrinciplesTurn,
  buildHandoffPayload,
  confirmFirstPrinciplesThesis,
  createFirstPrinciplesSession,
} from "./session-ops.js";

function walkStanceToL4(
  session: ReturnType<typeof createFirstPrinciplesSession>,
  picks: string[],
) {
  let next = session;
  for (const optionId of picks) {
    next = answerFirstPrinciplesTurn(next, {
      questionId: next.activeQuestion!.id,
      kind: "option",
      selectedOptionId: optionId,
    });
  }
  return next;
}

function answerRecommendedScope(
  session: ReturnType<typeof createFirstPrinciplesSession>,
) {
  let next = session;
  while (next.status === "scope_active") {
    const questions = next.activeScopeQuestions ?? [];
    next = answerFirstPrinciplesScopeRound(
      next,
      questions.map((question) => ({
        questionId: question.id,
        kind: "option" as const,
        selectedOptionId:
          question.recommendedOptionId ?? question.options?.[0]?.id,
      })),
    );
  }
  return next;
}

describe("looksLikeVisionPrompt", () => {
  it("detects fuzzy feature impulses", () => {
    expect(looksLikeVisionPrompt("我想加一个 AI 助手，感觉会很酷")).toBe(true);
  });

  it("ignores concrete file questions", () => {
    expect(
      looksLikeVisionPrompt("这个函数 src/foo.ts 做什么？"),
    ).toBe(false);
  });
});

describe("first principles session flow", () => {
  it("carries the inbox-idea origin through the whole session", () => {
    const origin = { kind: "reminder_memo" as const, memoId: "memo_1" };
    let session = createFirstPrinciplesSession({
      projectId: "proj_1",
      vision: "让用户把灵感拖进 AI Chat",
      origin,
    });
    expect(session.origin).toEqual(origin);
    session = answerFirstPrinciplesTurn(session, {
      questionId: session.activeQuestion!.id,
      kind: "option",
      selectedOptionId: "l0_user_pain",
    });
    expect(session.origin).toEqual(origin);
    // No origin stays no origin (legacy sessions parse unchanged).
    expect(
      createFirstPrinciplesSession({ projectId: "proj_1", vision: "x" }).origin,
    ).toBeUndefined();
  });

  it("walks L0–L4 to thesis_review then concludes go", () => {
    let session = createFirstPrinciplesSession({
      projectId: "proj_1",
      vision: "我想加一个订阅功能，感觉会很酷",
    });
    expect(session.status).toBe("layer_active");
    expect(session.activeQuestion?.layerId).toBe("L0");

    session = walkStanceToL4(session, [
      "l0_user_pain",
      "l1_save_time",
      "l2_pass",
      "l3_single_happy",
      "l4_skip_diagram",
    ]);
    expect(session.status).toBe("scope_active");
    expect(session.activeScopeQuestions?.length).toBeGreaterThanOrEqual(2);

    session = answerRecommendedScope(session);
    expect(session.status).toBe("thesis_review");
    expect(session.thesis?.verdict).toBe("go");
    expect(session.thesis?.decidedClauses?.length).toBeGreaterThan(0);

    const thesis: FirstPrinciplesThesis = {
      ...session.thesis!,
      confidence: 4,
      verdict: "go",
    };
    session = confirmFirstPrinciplesThesis(session, thesis);
    expect(session.status).toBe("concluded");

    const handoff = buildHandoffPayload(session, "plan");
    expect(handoff.brief).toContain("Verdict: go");
    expect(handoff.brief).toContain("Decided clauses:");
    expect(handoff.clarifyingAnswers.length).toBeGreaterThan(0);
    expect(handoff.decidedClauses?.length).toBeGreaterThan(0);
  });

  it("enters scope after a go stance and keeps kill on thesis", () => {
    let session = createFirstPrinciplesSession({
      projectId: "proj_1",
      vision: "我想加一个导出功能",
    });
    session = walkStanceToL4(session, [
      "l0_user_pain",
      "l1_save_time",
      "l2_pass",
      "l3_single_happy",
      "l4_skip_diagram",
    ]);
    expect(session.status).toBe("scope_active");
    expect(() =>
      answerFirstPrinciplesTurn(session, {
        questionId: session.activeScopeQuestions![0]!.id,
        kind: "option",
        selectedOptionId: session.activeScopeQuestions![0]!.recommendedOptionId,
      }),
    ).toThrow(/Cannot answer in status scope_active/);
    const firstRound = session.activeScopeQuestions ?? [];
    session = answerFirstPrinciplesScopeRound(
      session,
      firstRound.map((question) => ({
        questionId: question.id,
        kind: "option" as const,
        selectedOptionId:
          question.recommendedOptionId ?? question.options?.[0]?.id,
      })),
    );
    expect(session.status).toBe("scope_active");
    expect(session.scopeRoundIndex).toBe(1);
    expect(
      session.activeScopeQuestions?.some((question) => question.scenario),
    ).toBe(true);
  });

  it("kill path refuses plan handoff", () => {
    let session = createFirstPrinciplesSession({
      projectId: "proj_1",
      vision: "随便加个东西",
    });
    for (const optionId of [
      "l0_self_pain",
      "l1_status",
      "l2_only_me",
      "l3_manual_path",
      "l4_skip_diagram",
    ]) {
      session = answerFirstPrinciplesTurn(session, {
        questionId: session.activeQuestion!.id,
        kind: "option",
        selectedOptionId: optionId,
      });
    }
    expect(session.thesis?.verdict).toBe("kill");
    session = confirmFirstPrinciplesThesis(session, session.thesis!);
    expect(() => buildHandoffPayload(session, "agent")).toThrow(/go verdict/i);
  });

  it("requires acknowledgeLowConfidence for go with confidence 2", () => {
    let session = createFirstPrinciplesSession({
      projectId: "proj_1",
      vision: "vision",
    });
    session = walkStanceToL4(session, [
      "l0_user_pain",
      "l1_save_time",
      "l2_pass",
      "l3_single_happy",
      "l4_skip_diagram",
    ]);
    session = answerRecommendedScope(session);
    const thesis = { ...session.thesis!, confidence: 2 as const, verdict: "go" as const };
    expect(() => confirmFirstPrinciplesThesis(session, thesis)).toThrow(
      /confidence ≤ 2/i,
    );
    session = confirmFirstPrinciplesThesis(session, thesis, true);
    expect(session.status).toBe("concluded");
  });
});
