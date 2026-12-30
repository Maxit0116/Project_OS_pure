import { describe, expect, it } from "vitest";
import type { MainPromptRouteRequest, PromptSurfaceId, PromptTargetId } from "../../contracts/main-prompt.js";
import { routeMainPromptLocally } from "./rules.js";

function request(
  text: string,
  currentTarget: PromptTargetId,
  currentSurface: PromptSurfaceId,
): MainPromptRouteRequest {
  return { text, currentTarget, currentSurface };
}

const CORPUS: Array<{
  text: string;
  currentTarget: PromptTargetId;
  currentSurface: PromptSurfaceId;
  target: PromptTargetId;
  navigateOnly?: boolean;
  disposition?: "auto" | "choose" | "clarify";
}> = [
  { text: "解释这里", currentTarget: "code", currentSurface: "code", target: "code" },
  { text: "Explain this", currentTarget: "code", currentSurface: "code", target: "code" },
  { text: "把这段逻辑画成流程图", currentTarget: "code", currentSurface: "code", target: "diagram" },
  { text: "Draw a sequence diagram of this login flow", currentTarget: "code", currentSurface: "code", target: "diagram" },
  { text: "看看谁改过这里", currentTarget: "code", currentSurface: "code", target: "github" },
  { text: "Who changed this file? Show the commit history", currentTarget: "code", currentSurface: "code", target: "github" },
  { text: "每天早上检查这里的测试", currentTarget: "code", currentSurface: "code", target: "loops" },
  { text: "Run a loop every morning to check these tests", currentTarget: "code", currentSurface: "code", target: "loops" },
  { text: "明天提醒我重构这里", currentTarget: "code", currentSurface: "code", target: "reminder" },
  { text: "Remind me tomorrow to refactor this", currentTarget: "code", currentSurface: "code", target: "reminder" },
  { text: "画一张提醒功能的流程图", currentTarget: "diagram", currentSurface: "diagram", target: "diagram" },
  { text: "Draw a flowchart of the reminder feature", currentTarget: "chat", currentSurface: "chat", target: "diagram" },
  { text: "提醒", currentTarget: "diagram", currentSurface: "diagram", target: "reminder", disposition: "choose" },
  { text: "打开 Reminder Graph", currentTarget: "diagram", currentSurface: "diagram", target: "reminder", navigateOnly: true },
  { text: "Open settings", currentTarget: "chat", currentSurface: "chat", target: "settings", navigateOnly: true },
  { text: "画一版登录页线框", currentTarget: "chat", currentSurface: "chat", target: "wireframe" },
  { text: "Create a wireframe for the login screen", currentTarget: "function-map", currentSurface: "function-map", target: "wireframe" },
  { text: "show the current C4 function map", currentTarget: "chat", currentSurface: "chat", target: "function-map" },
  { text: "打开功能地图", currentTarget: "code", currentSurface: "code", target: "function-map", navigateOnly: true },
  { text: "修复这些错误", currentTarget: "terminal", currentSurface: "bottom-diagnostics", target: "code" },
  { text: "Fix these errors in this file", currentTarget: "chat", currentSurface: "chat", target: "chat" },
];

describe("main prompt routing corpus", () => {
  for (const item of CORPUS) {
    it(`${item.currentTarget}: ${item.text}`, () => {
      const decision = routeMainPromptLocally(
        request(item.text, item.currentTarget, item.currentSurface),
      );
      expect(decision.target).toBe(item.target);
      if (item.navigateOnly != null) expect(decision.navigateOnly).toBe(item.navigateOnly);
      if (item.disposition) expect(decision.disposition).toBe(item.disposition);
    });
  }
});
