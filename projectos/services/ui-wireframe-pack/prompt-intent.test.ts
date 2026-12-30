import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { looksLikeWireframePackRequest } from "../../contracts/ui-wireframe-pack.js";
import {
  generateWireframePack,
  getWireframePack,
  isWireframePromptClarifyError,
  listWireframePacks,
  updateWireframePackDraft,
} from "./index.js";
import { interpretWireframePrompt } from "./prompt-intent.js";
import { planWireframePackUpdate } from "./prompt-mutate.js";

describe("wireframe prompt intent gold sentences", () => {
  it("builds list/detail/empty/error only because the user asked", () => {
    const intent = interpretWireframePrompt({
      prompt: "从 0 做团队协作看板，需要列表、详情、空态与错误态",
    });
    expect(intent.type).toBe("create");
    if (intent.type !== "create") return;
    const roles = intent.screens.map((screen) => screen.planRole);
    expect(roles).toEqual(expect.arrayContaining(["list", "detail", "empty", "error"]));
    expect(roles).not.toContain("settings");
  });

  it("builds settings + no-permission empty, not the canned four screens", () => {
    const intent = interpretWireframePrompt({
      prompt: "给设置页加角色选择，并补一个无权限空态",
    });
    expect(intent.type).toBe("create");
    if (intent.type !== "create") return;
    const roles = intent.screens.map((screen) => screen.planRole);
    expect(roles).toContain("settings");
    expect(roles).toContain("empty");
    expect(roles).not.toContain("list");
    expect(roles).not.toContain("detail");
    expect(roles).not.toContain("error");
    const settings = intent.screens.find((screen) => screen.planRole === "settings");
    expect(
      settings?.regions.some((region) => /角色选择|role picker/i.test(region.label)),
    ).toBe(true);
    const empty = intent.screens.find((screen) => screen.planRole === "empty");
    expect(empty?.title).toMatch(/无权限|permission/i);
  });

  it("clarifies when the screen list cannot be inferred", () => {
    const intent = interpretWireframePrompt({ prompt: "demo" });
    expect(intent.type).toBe("clarify");
    if (intent.type !== "clarify") return;
    expect(intent.question.length).toBeGreaterThan(4);
  });

  it("does not treat a login flowchart as a wireframe pack request", () => {
    expect(looksLikeWireframePackRequest("画一张登录流程图")).toBe(false);
  });
});

describe("wireframe prompt generate / update", () => {
  let root = "";

  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  it("persists settings and no-permission empty screens from the prompt", () => {
    root = mkdtempSync(join(tmpdir(), "wfp-settings-"));
    const pack = generateWireframePack(root, {
      prompt: "给设置页加角色选择，并补一个无权限空态",
    });
    expect(pack.screens.some((screen) => screen.role === "settings")).toBe(true);
    expect(
      pack.screens.some(
        (screen) => screen.role === "empty" && /无权限|permission/i.test(screen.title),
      ),
    ).toBe(true);
    expect(pack.screens.some((screen) => /· List|· Detail|· Error/i.test(screen.title))).toBe(
      false,
    );
  });

  it("persists the four screens the user named", () => {
    root = mkdtempSync(join(tmpdir(), "wfp-four-"));
    const pack = generateWireframePack(root, {
      prompt: "从 0 做团队协作看板，需要列表、详情、空态与错误态",
    });
    expect(pack.screens.some((screen) => /列表|list/i.test(screen.title))).toBe(true);
    expect(pack.screens.some((screen) => /详情|detail/i.test(screen.title))).toBe(true);
    expect(pack.screens.some((screen) => screen.role === "empty")).toBe(true);
    expect(pack.screens.some((screen) => screen.role === "error")).toBe(true);
  });

  it("does not persist a pack when the prompt is unparseable", () => {
    root = mkdtempSync(join(tmpdir(), "wfp-clarify-"));
    expect(() => generateWireframePack(root, { prompt: "demo" })).toThrowError(
      /screens|屏幕/,
    );
    try {
      generateWireframePack(root, { prompt: "demo" });
    } catch (error) {
      expect(isWireframePromptClarifyError(error)).toBe(true);
    }
    expect(listWireframePacks(root)).toHaveLength(0);
  });

  it("updates the current pack in place and keeps the pack id", () => {
    root = mkdtempSync(join(tmpdir(), "wfp-update-"));
    const pack = generateWireframePack(root, {
      prompt: "从 0 做团队协作看板，需要列表、详情、空态与错误态",
    });
    const plan = planWireframePackUpdate(
      pack,
      "详情页加上负责人字段",
      pack.screens.find((screen) => /详情|detail/i.test(screen.title))?.id,
    );
    expect(plan.kind).toBe("update");
    if (plan.kind !== "update") return;
    expect(plan.packId).toBe(pack.id);
    expect(plan.proposedPack.id).toBe(pack.id);
    const detail = plan.proposedPack.screens.find((screen) =>
      /详情|detail/i.test(screen.title),
    );
    expect(detail).toBeTruthy();
    expect(
      detail!.regions.some((region) => region.fields.includes("负责人")),
    ).toBe(true);
    expect(detail!.html).toContain("负责人");

    const written = updateWireframePackDraft(root, pack.id, {
      currentPackId: pack.id,
      currentScreenId: detail!.id,
      prompt: "详情页加上负责人字段",
      screens: plan.proposedPack.screens,
      flow: plan.proposedPack.flow,
    });
    expect(written.id).toBe(pack.id);
    expect(getWireframePack(root, pack.id)?.id).toBe(pack.id);
    expect(listWireframePacks(root)).toHaveLength(1);
  });

  it("adds settings and a no-permission empty state onto an existing pack", () => {
    root = mkdtempSync(join(tmpdir(), "wfp-merge-"));
    const pack = generateWireframePack(root, {
      prompt: "从 0 做团队协作看板，需要列表、详情、空态与错误态",
    });
    const plan = planWireframePackUpdate(
      pack,
      "给设置页加角色选择，并补一个无权限空态",
    );
    expect(plan.kind).toBe("update");
    if (plan.kind !== "update") return;
    expect(plan.proposedPack.id).toBe(pack.id);
    expect(
      plan.proposedPack.screens.some((screen) => screen.role === "settings"),
    ).toBe(true);
    expect(
      plan.proposedPack.screens.some(
        (screen) =>
          screen.role === "empty" && /无权限|permission/i.test(screen.title),
      ),
    ).toBe(true);
  });
});
