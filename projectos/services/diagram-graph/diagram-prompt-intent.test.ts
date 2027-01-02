import { describe, expect, it } from "vitest";
import {
  extractDiagramNodeTitles,
  looksLikeNewDiagramRequest,
  namedNodeTitlesMentionedInPrompt,
} from "./diagram-prompt-intent.js";

describe("diagram prompt intent", () => {
  it("detects explicit new-diagram language in English and Chinese", () => {
    expect(looksLikeNewDiagramRequest("new diagram of login")).toBe(true);
    expect(looksLikeNewDiagramRequest("draw another sequence")).toBe(true);
    expect(looksLikeNewDiagramRequest("from scratch new architecture")).toBe(true);
    expect(looksLikeNewDiagramRequest("新建一张时序图")).toBe(true);
    expect(looksLikeNewDiagramRequest("再画一张流程图")).toBe(true);
    expect(looksLikeNewDiagramRequest("把失败分支改成先刷新 token 再重试")).toBe(
      false,
    );
    expect(
      looksLikeNewDiagramRequest("Draw a sequence diagram of bearer token refresh"),
    ).toBe(false);
  });

  it("includes named node titles from the current diagram HTML", () => {
    const html =
      '<svg><text x="1" y="2">Local API</text><text>Workbench</text><text>IPC</text></svg>';
    expect(extractDiagramNodeTitles(html)).toEqual(
      expect.arrayContaining(["Local API", "Workbench", "IPC"]),
    );
    expect(
      namedNodeTitlesMentionedInPrompt("Move Local API above Workbench", html),
    ).toEqual(["Local API", "Workbench"]);
    expect(namedNodeTitlesMentionedInPrompt("change the failure branch", html)).toEqual(
      [],
    );
  });
});
