import { describe, expect, it } from "vitest";
import {
  composerPinFromLegacyMode,
  normalizeChatSessionMode,
} from "./chat-mode-normalize.js";

describe("normalizeChatSessionMode", () => {
  it("maps legacy ask/plan/anchored to change", () => {
    expect(normalizeChatSessionMode("ask")).toBe("change");
    expect(normalizeChatSessionMode("plan")).toBe("change");
    expect(normalizeChatSessionMode("anchored")).toBe("change");
    expect(normalizeChatSessionMode("team_memory")).toBe("change");
  });

  it("keeps deeptalk and debug", () => {
    expect(normalizeChatSessionMode("deeptalk")).toBe("deeptalk");
    expect(normalizeChatSessionMode("debug")).toBe("debug");
  });

  it("maps first_principles askSubMode to deeptalk", () => {
    expect(normalizeChatSessionMode("ask", "first_principles")).toBe("deeptalk");
  });
});

describe("composerPinFromLegacyMode", () => {
  it("pins answer for ask/anchored and plan for plan", () => {
    expect(composerPinFromLegacyMode("ask")).toBe("answer");
    expect(composerPinFromLegacyMode("anchored")).toBe("answer");
    expect(composerPinFromLegacyMode("plan")).toBe("plan");
    expect(composerPinFromLegacyMode("change")).toBe("auto");
  });
});
