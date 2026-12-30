import { describe, expect, it } from "vitest";
import { routeTurn, stanceFromChatMode } from "./route-turn.js";
import type { RoutingSignals } from "./types.js";

function base(
  prompt: string,
  overrides: Partial<RoutingSignals> = {},
): RoutingSignals {
  return {
    prompt,
    stance: "change",
    pin: "auto",
    sticky: "none",
    specialty: null,
    ...overrides,
  };
}

describe("routeTurn", () => {
  it("sticky pending_plan stays on plan", () => {
    const d = routeTurn(
      base("anything", { sticky: "pending_plan" }),
    );
    expect(d.intent).toBe("plan");
    expect(d.disposition).toBe("auto");
    expect(d.envelope).toBe("plan_only");
  });

  it("pin answer forces readonly answer", () => {
    const d = routeTurn(base("implement login across three modules", { pin: "answer" }));
    expect(d.intent).toBe("answer");
    expect(d.envelope).toBe("readonly");
    expect(d.confidence).toBe("high");
  });

  it("slash /plan overrides auto", () => {
    const d = routeTurn(base("/plan ship oauth for the dashboard"));
    expect(d.intent).toBe("plan");
    expect(d.reasons.some((r) => r.startsWith("slash:"))).toBe(true);
  });

  it("specialty function_map short-circuits", () => {
    const d = routeTurn(
      base("show the function map", { specialty: "function_map" }),
    );
    expect(d.intent).toBe("specialty_function_map");
  });

  it("deeptalk stance short-circuits", () => {
    const d = routeTurn(base("hello", { stance: "deeptalk" }));
    expect(d.intent).toBe("deeptalk");
  });

  it("debug stance short-circuits", () => {
    const d = routeTurn(base("hello", { stance: "debug" }));
    expect(d.intent).toBe("debug_gate");
    expect(d.envelope).toBe("debug_gate");
  });

  it("clear Q&A routes to answer", () => {
    const d = routeTurn(base("What does this function do in auth.ts?"));
    expect(d.intent).toBe("answer");
    expect(d.envelope).toBe("readonly");
    expect(d.disposition).toBe("auto");
  });

  it("multi-step architecture prompt routes to plan or confirm", () => {
    const d = routeTurn(
      base(
        "Please implement a multi-file refactor of the auth architecture. Migrate sessions, update the API layer, and redesign the login flow across the workbench.",
      ),
    );
    expect(["plan", "implement"]).toContain(d.intent);
    expect(["auto", "confirm_card"]).toContain(d.disposition);
    expect(["plan_only", "write_scoped"]).toContain(d.envelope);
  });

  it("vague vision soft-suggests deeptalk and keeps answer primary", () => {
    const d = routeTurn(base("感觉要不要做一个协作助手功能会很酷"));
    expect(d.intent).toBe("suggest_deeptalk");
    expect(d.disposition).toBe("soft_suggest");
    expect(d.suggestedStance).toBe("deeptalk");
    expect(d.primaryIntent).toBe("answer");
  });

  it("bug language soft-suggests debug", () => {
    const d = routeTurn(
      base("Login still broken after the last fix, cannot reproduce? stack error on submit"),
    );
    expect(d.intent).toBe("suggest_debug");
    expect(d.disposition).toBe("soft_suggest");
    expect(d.suggestedStance).toBe("debug");
  });

  it("pin build maps to implement write_scoped", () => {
    const d = routeTurn(base("fix the button", { pin: "build" }));
    expect(d.intent).toBe("implement");
    expect(d.envelope).toBe("write_scoped");
  });

  it("routes the Function Map login failure-hint gold sentence to implement", () => {
    const d = routeTurn(base("给登录加上失败提示", { hasSelectedNode: true }));
    expect(d.intent).toBe("implement");
    expect(d.envelope).toBe("write_scoped");
  });

  it("still answers the Function Map node question gold sentence", () => {
    const d = routeTurn(base("这个节点做什么？", { hasSelectedNode: true }));
    expect(d.intent).toBe("answer");
    expect(d.envelope).toBe("readonly");
  });
});

describe("stanceFromChatMode", () => {
  it("maps first_principles ask submode to deeptalk", () => {
    expect(stanceFromChatMode("ask", "first_principles")).toBe("deeptalk");
  });

  it("maps ask/plan/anchored to change", () => {
    expect(stanceFromChatMode("ask")).toBe("change");
    expect(stanceFromChatMode("plan")).toBe("change");
    expect(stanceFromChatMode("anchored")).toBe("change");
    expect(stanceFromChatMode("change")).toBe("change");
  });
});
