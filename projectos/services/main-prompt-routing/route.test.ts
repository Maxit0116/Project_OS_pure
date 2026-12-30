import { describe, expect, it } from "vitest";
import { parseSurfaceRouteDecision } from "./schema.js";
import { routeMainPrompt, routeMainPromptLocally } from "./route.js";
import type { MainPromptRouteRequest, PromptTargetId } from "../../contracts/main-prompt.js";

function request(
  text: string,
  currentTarget: PromptTargetId = "diagram",
  extras: Partial<MainPromptRouteRequest> = {},
): MainPromptRouteRequest {
  return {
    text,
    currentTarget,
    currentSurface: currentTarget === "function-map" ? "function-map" : currentTarget === "loops" ? "organization" : currentTarget === "session-graph" ? "sessions" : currentTarget === "chat" ? "chat" : currentTarget === "code" ? "code" : "diagram",
    ...extras,
  };
}

describe("routeMainPromptLocally", () => {
  it("sends a reminder sentence from Diagram to Reminder", () => {
    const decision = routeMainPromptLocally(
      request("提醒我明天下午 3 点检查这张登录流程图"),
    );
    expect(decision.target).toBe("reminder");
    expect(decision.navigateOnly).toBe(false);
    expect(decision.disposition).toBe("auto");
  });

  it("keeps a reminder-feature flowchart on Diagram", () => {
    const decision = routeMainPromptLocally(request("画一张提醒功能的流程图"));
    expect(decision.target).toBe("diagram");
  });

  it("routes English reminder phrasing", () => {
    const decision = routeMainPromptLocally(
      request("Remind me tomorrow afternoon to check this login diagram"),
    );
    expect(decision.target).toBe("reminder");
  });

  it("treats open Reminder Graph as navigate-only", () => {
    const decision = routeMainPromptLocally(request("打开 Reminder Graph", "chat"));
    expect(decision.target).toBe("reminder");
    expect(decision.navigateOnly).toBe(true);
  });

  it("asks the user to choose when the prompt is only 提醒", () => {
    const decision = routeMainPromptLocally(request("提醒"));
    expect(decision.disposition).toBe("choose");
    expect(decision.alternatives.map((item) => item.target)).toContain("reminder");
  });

  it("routes a sequence-diagram request from code to Diagram", () => {
    const decision = routeMainPromptLocally(
      request("把这段逻辑画成流程图", "code"),
    );
    expect(decision.target).toBe("diagram");
  });

  it("routes git history questions to GitHub", () => {
    const decision = routeMainPromptLocally(request("看看谁改过这里", "code"));
    expect(decision.target).toBe("github");
  });

  it("routes daily checks to Loops", () => {
    const decision = routeMainPromptLocally(
      request("每天早上检查这里的测试", "code"),
    );
    expect(decision.target).toBe("loops");
  });

  it("keeps explain-here on the current code surface", () => {
    const decision = routeMainPromptLocally(request("解释这里", "code"));
    expect(decision.target).toBe("code");
  });

  it("honors a locked target over reminder wording", () => {
    const decision = routeMainPromptLocally(
      request("提醒我明天下午检查这张图", "diagram", { lockedTarget: "diagram" }),
    );
    expect(decision.target).toBe("diagram");
  });

  it("routes wireframe wording away from Diagram", () => {
    const decision = routeMainPromptLocally(request("画一版登录页线框", "chat"));
    expect(decision.target).toBe("wireframe");
  });
});

describe("routeMainPrompt", () => {
  it("falls back to local rules when the model times out", async () => {
    const decision = await routeMainPrompt(request("提醒"), {
      timeoutMs: 10,
      classify: () => new Promise(() => undefined),
    });
    expect(decision.disposition).toBe("choose");
    expect(decision.confidence).toBe("low");
  });

  it("rejects a model target that is not registered", async () => {
    const decision = await routeMainPrompt(request("提醒"), {
      classify: async () => ({
        target: "not-a-target",
        action: "author",
        navigateOnly: false,
        confidence: "high",
        disposition: "auto",
        alternatives: [],
        missing: [],
        carryRefIds: [],
        reason: "bad",
      }),
    });
    expect(decision.disposition).toBe("choose");
  });
});

describe("parseSurfaceRouteDecision", () => {
  it("rejects unknown targets", () => {
    expect(
      parseSurfaceRouteDecision({
        target: "nope",
        action: "stay",
        navigateOnly: false,
        confidence: "high",
        disposition: "auto",
        alternatives: [],
        missing: [],
        carryRefIds: [],
        reason: "x",
      }),
    ).toBeNull();
  });
});
