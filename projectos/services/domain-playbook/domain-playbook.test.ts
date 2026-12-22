import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  DomainPlaybookSchema,
  type DomainPlaybook,
  type SpecialistAutonomy,
} from "../../contracts/domain-playbook.js";
import type { PromptRefinement } from "../../contracts/prompt-refinement.js";
import {
  applyAlignmentConfirmation,
  ensureAlignmentOnRefinement,
} from "../alignment-contract.js";
import {
  ECOMMERCE_PLAYBOOK,
  GAME_DESIGN_PLAYBOOK,
  augmentRefinementForSpecialist,
  buildSpecialistRuntimeBrief,
  computeCoverage,
  getSpecialistStateView,
  listBundledPlaybooks,
  listPlaybookSummaries,
  updateSpecialistSettings,
  playbookStateOf,
  proposalForTopic,
  readSpecialistState,
  recordSpecialistDecisionsFromAlignment,
  resolveSpecialistProposal,
  scanWorkspaceEvidence,
  selectProposals,
  setDecision,
  specialistStatePath,
  updateSpecialistAutonomy,
  bumpIgnore,
} from "./index.js";

let root: string;
let workspace: string;

beforeEach(() => {
  const base = mkdtempSync(join(tmpdir(), "playbook-"));
  workspace = join(base, "ws");
  root = join(workspace, ".projectos");
  mkdirSync(root, { recursive: true });
});

afterEach(() => {
  rmSync(dirname(workspace), { recursive: true, force: true });
});

function refinement(prompt: string): PromptRefinement {
  return ensureAlignmentOnRefinement(
    {
      id: "ref_1",
      understood: prompt,
      ambiguities: [],
      suggestions: [],
      affectedNodeIds: [],
      affectedFiles: [],
      confidence: 0.9,
      mode: "deterministic_fixture",
    },
    prompt,
  );
}

function coverageOf(
  playbook: DomainPlaybook,
  autonomy: SpecialistAutonomy = "standard",
) {
  const file = readSpecialistState(root);
  const state = playbookStateOf(file, playbook.id);
  const coverage = computeCoverage(playbook, state, scanWorkspaceEvidence(workspace), "en");
  return { state, coverage, autonomy };
}

describe("second vertical: game design", () => {
  it("is a valid, bundled, bilingual playbook with routine, directional and risky topics", () => {
    expect(() => DomainPlaybookSchema.parse(GAME_DESIGN_PLAYBOOK)).not.toThrow();
    expect(listBundledPlaybooks().map((p) => p.id)).toEqual(["ecommerce", "game_design"]);
    const classes = new Set(GAME_DESIGN_PLAYBOOK.topics.map((t) => t.decisionClass));
    expect(classes).toEqual(new Set(["routine", "directional", "risky"]));
    const npc = GAME_DESIGN_PLAYBOOK.topics.find((t) => t.id === "npc_design")!;
    expect(npc.decisionClass).toBe("routine");
    expect(npc.defaultChoice?.zh).toContain("NPC");
  });

  it("proposes foundational design topics first for a fresh game project", () => {
    const { state, coverage } = coverageOf(GAME_DESIGN_PLAYBOOK);
    const proposals = selectProposals(GAME_DESIGN_PLAYBOOK, coverage.topics, state, {
      mode: "prompt",
      prompt: "I want to make an MMORPG with NPCs and quests",
      autonomy: "standard",
      language: "en",
    });
    expect(proposals.length).toBeGreaterThan(0);
    expect(proposals.length).toBeLessThanOrEqual(3);
    expect(proposals.some((p) => p.topicId === "game_scope" || p.topicId === "core_loop")).toBe(true);
  });
});

describe("human review flow", () => {
  it("marks a playbook reviewed per project, reflected in summaries and the state view, and can be undone", () => {
    const before = listPlaybookSummaries("en", root).playbooks.find((p) => p.id === "ecommerce")!;
    expect(before.reviewStatus).toBe("unreviewed");

    updateSpecialistSettings(root, { review: { playbookId: "ecommerce", reviewed: true } });
    const after = listPlaybookSummaries("en", root).playbooks.find((p) => p.id === "ecommerce")!;
    expect(after.reviewStatus).toBe("reviewed");
    expect(after.reviewedAt).toBeTruthy();
    // Other playbooks stay unreviewed.
    expect(
      listPlaybookSummaries("en", root).playbooks.find((p) => p.id === "game_design")!.reviewStatus,
    ).toBe("unreviewed");
    expect(
      getSpecialistStateView({ projectOSRoot: root, workspaceRoot: workspace, playbookId: "ecommerce" })
        .playbook.reviewStatus,
    ).toBe("reviewed");

    updateSpecialistSettings(root, { review: { playbookId: "ecommerce", reviewed: false } });
    expect(
      listPlaybookSummaries("en", root).playbooks.find((p) => p.id === "ecommerce")!.reviewStatus,
    ).toBe("unreviewed");
  });

  it("rejects reviewing an unknown playbook and keeps autonomy intact", () => {
    updateSpecialistAutonomy(root, "hands_off");
    expect(() =>
      updateSpecialistSettings(root, { review: { playbookId: "nope", reviewed: true } }),
    ).toThrow();
    expect(updateSpecialistSettings(root, { review: { playbookId: "ecommerce", reviewed: true } }).autonomy).toBe(
      "hands_off",
    );
  });
});

describe("playbook contract", () => {
  it("accepts the bundled e-commerce playbook", () => {
    expect(() => DomainPlaybookSchema.parse(ECOMMERCE_PLAYBOOK)).not.toThrow();
    expect(ECOMMERCE_PLAYBOOK.source).toBe("llm_draft");
    expect(ECOMMERCE_PLAYBOOK.topics.length).toBeGreaterThanOrEqual(18);
  });

  it("rejects duplicates, unknown deps, cycles, missing defaults and double recommendations", () => {
    const topic = ECOMMERCE_PLAYBOOK.topics.find((t) => t.id === "user_accounts")!;
    const clone = (patch: Partial<DomainPlaybook>) =>
      DomainPlaybookSchema.safeParse({ ...ECOMMERCE_PLAYBOOK, ...patch });

    expect(clone({ topics: [topic, topic] }).success).toBe(false);
    expect(clone({ topics: [{ ...topic, dependsOn: ["nope"] }] }).success).toBe(false);
    const a = { ...topic, id: "aa", dependsOn: ["bb"] };
    const b = { ...topic, id: "bb", dependsOn: ["aa"] };
    expect(clone({ topics: [a, b] }).success).toBe(false);
    const { defaultChoice: _drop, ...noDefault } = topic;
    expect(clone({ topics: [noDefault] }).success).toBe(false);
    const forkTopic = ECOMMERCE_PLAYBOOK.topics.find((t) => t.id === "business_model")!;
    const doubled = {
      ...forkTopic,
      fork: {
        ...forkTopic.fork!,
        options: forkTopic.fork!.options.map((o) => ({ ...o, recommended: true })),
      },
    };
    expect(clone({ topics: [doubled] }).success).toBe(false);
  });

  it("lists summaries in both languages", () => {
    expect(listPlaybookSummaries("zh").playbooks[0]!.name).toBe("电商");
    expect(listPlaybookSummaries("en").playbooks[0]!.name).toBe("E-commerce");
  });
});

describe("state store", () => {
  it("reads defaults when missing and when corrupt", () => {
    expect(readSpecialistState(root).settings.autonomy).toBe("standard");
    mkdirSync(join(root, "specialist"), { recursive: true });
    writeFileSync(specialistStatePath(root), "{not json");
    expect(readSpecialistState(root).playbooks).toEqual({});
  });

  it("persists autonomy and decisions", () => {
    updateSpecialistAutonomy(root, "hands_off");
    setDecision(root, "ecommerce", {
      topicId: "business_model",
      kind: "adopted",
      choice: "Single seller",
      decidedBy: "user",
      acknowledged: true,
      reversible: true,
      createdAt: "2026-12-22T00:00:00.000Z",
    });
    const file = readSpecialistState(root);
    expect(file.settings.autonomy).toBe("hands_off");
    expect(file.playbooks.ecommerce!.decisions.business_model!.choice).toBe("Single seller");
  });
});

describe("coverage", () => {
  it("blocks topics behind unresolved dependencies and unblocks after a decision", () => {
    const first = coverageOf(ECOMMERCE_PLAYBOOK).coverage.topics;
    expect(first.find((t) => t.topicId === "business_model")!.status).toBe("gap");
    expect(first.find((t) => t.topicId === "target_market")!.status).toBe("blocked");

    resolveSpecialistProposal({
      projectOSRoot: root,
      workspaceRoot: workspace,
      playbookId: "ecommerce",
      topicId: "business_model",
      resolution: { kind: "adopt" },
    });
    const after = coverageOf(ECOMMERCE_PLAYBOOK).coverage.topics;
    expect(after.find((t) => t.topicId === "business_model")!.status).toBe("decided");
    expect(after.find((t) => t.topicId === "target_market")!.status).toBe("gap");
  });

  it("uses workspace path evidence as covered, but decisions win", () => {
    mkdirSync(join(workspace, "src", "cart"), { recursive: true });
    writeFileSync(join(workspace, "src", "cart", "CartPage.tsx"), "export {}");
    mkdirSync(join(workspace, "node_modules", "payments"), { recursive: true });
    writeFileSync(join(workspace, "node_modules", "payments", "x.js"), "");
    const topics = coverageOf(ECOMMERCE_PLAYBOOK).coverage.topics;
    const cart = topics.find((t) => t.topicId === "cart_checkout")!;
    expect(cart.status).toBe("covered");
    expect(cart.evidencePaths[0]).toContain("src/cart/cartpage.tsx");
    expect(topics.find((t) => t.topicId === "payments")!.status).not.toBe("covered");

    resolveSpecialistProposal({
      projectOSRoot: root,
      workspaceRoot: workspace,
      playbookId: "ecommerce",
      topicId: "cart_checkout",
      resolution: { kind: "not_needed" },
    });
    expect(
      coverageOf(ECOMMERCE_PLAYBOOK).coverage.topics.find((t) => t.topicId === "cart_checkout")!
        .status,
    ).toBe("not_needed");
  });

  it("snoozes topics ignored twice and reopen clears it", () => {
    bumpIgnore(root, "ecommerce", "business_model", 2);
    expect(
      coverageOf(ECOMMERCE_PLAYBOOK).coverage.topics.find((t) => t.topicId === "business_model")!
        .status,
    ).toBe("snoozed");
    resolveSpecialistProposal({
      projectOSRoot: root,
      workspaceRoot: workspace,
      playbookId: "ecommerce",
      topicId: "business_model",
      resolution: { kind: "reopen" },
    });
    expect(
      coverageOf(ECOMMERCE_PLAYBOOK).coverage.topics.find((t) => t.topicId === "business_model")!
        .status,
    ).toBe("gap");
  });
});

describe("proposals", () => {
  const propose = (prompt: string, autonomy: SpecialistAutonomy = "standard") => {
    const { state, coverage } = coverageOf(ECOMMERCE_PLAYBOOK);
    return selectProposals(ECOMMERCE_PLAYBOOK, coverage.topics, state, {
      mode: "prompt",
      prompt,
      autonomy,
      language: "en",
    });
  };

  it("is silent for prompts unrelated to the domain", () => {
    expect(propose("change the header button color to blue")).toEqual([]);
  });

  it("runs intake for a fresh project and caps proposals", () => {
    const out = propose("build me an online store to sell candles");
    expect(out.length).toBeGreaterThan(0);
    expect(out.length).toBeLessThanOrEqual(3);
    expect(out.filter((p) => p.blocking).length).toBeLessThanOrEqual(2);
    expect(out[0]!.topicId).toBe("business_model");
  });

  it("only proposes relevant topics outside intake", () => {
    resolveSpecialistProposal({
      projectOSRoot: root,
      workspaceRoot: workspace,
      playbookId: "ecommerce",
      topicId: "business_model",
      resolution: { kind: "adopt" },
    });
    const out = propose("add coupon codes at checkout");
    const ids = out.map((p) => p.topicId);
    expect(ids).toContain("pricing_promotions");
    expect(ids).not.toContain("tax_compliance");
  });

  it("follows the autonomy matrix", () => {
    const kinds = (autonomy: SpecialistAutonomy) => {
      const by = (id: string) =>
        proposalForTopic(
          ECOMMERCE_PLAYBOOK,
          ECOMMERCE_PLAYBOOK.topics.find((t) => t.id === id)!,
          autonomy,
          "en",
        );
      return {
        routine: by("orders_state_machine").kind,
        directional: by("catalog_model").kind,
        risky: by("payments").kind,
        directionalBlocking: by("catalog_model").blocking,
        riskyBlocking: by("payments").blocking,
      };
    };
    expect(kinds("suggest_only")).toMatchObject({
      routine: "gap",
      directional: "fork",
      risky: "fork",
      directionalBlocking: false,
      riskyBlocking: true,
    });
    expect(kinds("standard")).toMatchObject({
      routine: "default_fill",
      directional: "fork",
      directionalBlocking: true,
      riskyBlocking: true,
    });
    expect(kinds("hands_off")).toMatchObject({
      routine: "default_fill",
      directional: "default_fill",
      risky: "fork",
      riskyBlocking: true,
    });
  });

  it("localizes copy", () => {
    const { state, coverage } = coverageOf(ECOMMERCE_PLAYBOOK);
    const [first] = selectProposals(ECOMMERCE_PLAYBOOK, coverage.topics, state, {
      mode: "next_up",
      autonomy: "standard",
      language: "zh",
    });
    expect(first!.title).toBe("商业模式");
  });
});

describe("alignment bridge", () => {
  const prompt = "build me an online store to sell candles";

  it("adds playbook items/questions and keeps native alignment content first", () => {
    const base = refinement(prompt);
    const out = augmentRefinementForSpecialist({
      projectOSRoot: root,
      workspaceRoot: workspace,
      playbookIds: ["ecommerce"],
      refinement: base,
      rawPrompt: prompt,
    });
    const alignment = out.alignment!;
    expect(alignment.items.some((i) => i.id === "pb:ecommerce:user_accounts")).toBe(true);
    const question = alignment.questions.find((q) => q.id === "pbq:ecommerce:business_model")!;
    expect(question.blocking).toBe(true);
    expect(question.options!.some((o) => o.label.includes("(Recommended)"))).toBe(true);
    expect(alignment.items[0]!.kind).toBe("stated");
    const constraint = alignment.items.find((i) => i.id === "pb:ecommerce:user_accounts")!;
    expect(constraint.kind).toBe("constraint");
    expect(constraint.selected).toBe(true);
  });

  it("is idempotent and respects slot limits", () => {
    const once = augmentRefinementForSpecialist({
      projectOSRoot: root,
      workspaceRoot: workspace,
      playbookIds: ["ecommerce"],
      refinement: refinement(prompt),
      rawPrompt: prompt,
    });
    const twice = augmentRefinementForSpecialist({
      projectOSRoot: root,
      workspaceRoot: workspace,
      playbookIds: ["ecommerce"],
      refinement: once,
      rawPrompt: prompt,
    });
    expect(twice.alignment!.items).toHaveLength(once.alignment!.items.length);
    expect(twice.alignment!.questions).toHaveLength(once.alignment!.questions.length);
    expect(twice.alignment!.questions.length).toBeLessThanOrEqual(5);
  });

  it("leaves unrelated prompts untouched", () => {
    const base = refinement("rename the helper function");
    const out = augmentRefinementForSpecialist({
      projectOSRoot: root,
      workspaceRoot: workspace,
      playbookIds: ["ecommerce"],
      refinement: base,
      rawPrompt: "rename the helper function",
    });
    expect(out).toBe(base);
  });

  it("records decisions from a confirmed card and stops re-asking", () => {
    const augmented = augmentRefinementForSpecialist({
      projectOSRoot: root,
      workspaceRoot: workspace,
      playbookIds: ["ecommerce"],
      refinement: refinement(prompt),
      rawPrompt: prompt,
    });
    const alignment = augmented.alignment!;
    const question = alignment.questions.find((q) => q.id === "pbq:ecommerce:business_model")!;
    const recommended = question.options!.find((o) => o.label.includes("(Recommended)"))!;
    const confirmed = applyAlignmentConfirmation(augmented, {
      contractId: alignment.id,
      refinementId: augmented.id,
      items: alignment.items.map((item) => ({ id: item.id, selected: item.selected })),
      answers: alignment.questions
        .filter((q) => q.blocking !== false)
        .map((q) => {
          const option = q.options![0]!;
          return q.id === question.id
            ? { questionId: q.id, selectedOptionId: recommended.id, answer: recommended.label }
            : { questionId: q.id, selectedOptionId: option.id, answer: option.label };
        }),
    });

    const { recorded } = recordSpecialistDecisionsFromAlignment({
      projectOSRoot: root,
      refinement: confirmed,
    });
    expect(recorded).toContain("business_model");

    const pb = playbookStateOf(readSpecialistState(root), "ecommerce");
    expect(pb.decisions.business_model).toMatchObject({
      kind: "adopted",
      optionId: recommended.id,
      decidedBy: "user",
    });
    expect(pb.decisions.user_accounts).toMatchObject({
      kind: "adopted",
      decidedBy: "agent_default",
      acknowledged: false,
    });

    const again = augmentRefinementForSpecialist({
      projectOSRoot: root,
      workspaceRoot: workspace,
      playbookIds: ["ecommerce"],
      refinement: refinement(prompt),
      rawPrompt: prompt,
    });
    expect(
      again.alignment!.questions.some((q) => q.id === "pbq:ecommerce:business_model"),
    ).toBe(false);
    expect(
      again.alignment!.items.some((i) => i.id === "pb:ecommerce:user_accounts"),
    ).toBe(false);
  });

  it("counts unticked guesses as ignored and vetoed defaults as deferred", () => {
    const augmented = augmentRefinementForSpecialist({
      projectOSRoot: root,
      workspaceRoot: workspace,
      playbookIds: ["ecommerce"],
      refinement: refinement(prompt),
      rawPrompt: prompt,
    });
    const alignment = augmented.alignment!;
    const confirmed = applyAlignmentConfirmation(augmented, {
      contractId: alignment.id,
      refinementId: augmented.id,
      items: alignment.items.map((item) => ({
        id: item.id,
        selected: item.id === "pb:ecommerce:user_accounts" ? false : item.selected,
        ...(item.id === "pb:ecommerce:user_accounts" ? { comment: "no accounts at all" } : {}),
      })),
      answers: alignment.questions
        .filter((q) => q.blocking !== false)
        .map((q) => ({
          questionId: q.id,
          selectedOptionId: q.options![0]!.id,
          answer: q.options![0]!.label,
        })),
    });
    recordSpecialistDecisionsFromAlignment({ projectOSRoot: root, refinement: confirmed });
    const pb = playbookStateOf(readSpecialistState(root), "ecommerce");
    expect(pb.decisions.user_accounts).toMatchObject({
      kind: "deferred",
      note: "no accounts at all",
    });
  });
});

describe("specialist state view and resolutions", () => {
  it("exposes coverage, next-up and agent defaults; supports acknowledge and reopen", () => {
    const initial = getSpecialistStateView({
      projectOSRoot: root,
      workspaceRoot: workspace,
      playbookId: "ecommerce",
      language: "en",
    });
    expect(initial.counts.total).toBe(ECOMMERCE_PLAYBOOK.topics.length);
    expect(initial.nextUp.length).toBeGreaterThan(0);
    expect(initial.nextUp.length).toBeLessThanOrEqual(3);
    expect(initial.specialistDraft.playbookIds).toEqual(["ecommerce"]);

    setDecision(root, "ecommerce", {
      topicId: "user_accounts",
      kind: "adopted",
      choice: "default",
      decidedBy: "agent_default",
      acknowledged: false,
      reversible: true,
      createdAt: "2026-12-22T00:00:00.000Z",
    });
    const withDefault = getSpecialistStateView({
      projectOSRoot: root,
      workspaceRoot: workspace,
      playbookId: "ecommerce",
    });
    expect(withDefault.agentDefaults.map((t) => t.topicId)).toEqual(["user_accounts"]);

    const acknowledged = resolveSpecialistProposal({
      projectOSRoot: root,
      workspaceRoot: workspace,
      playbookId: "ecommerce",
      topicId: "user_accounts",
      resolution: { kind: "acknowledge" },
    });
    expect(acknowledged.agentDefaults).toEqual([]);
    expect(
      acknowledged.topics.find((t) => t.topicId === "user_accounts")!.status,
    ).toBe("decided");

    const reopened = resolveSpecialistProposal({
      projectOSRoot: root,
      workspaceRoot: workspace,
      playbookId: "ecommerce",
      topicId: "user_accounts",
      resolution: { kind: "reopen" },
    });
    expect(reopened.topics.find((t) => t.topicId === "user_accounts")!.status).toBe("gap");
  });

  it("rejects unknown playbooks, topics, options and acknowledging nothing", () => {
    const call = (patch: Record<string, unknown>) =>
      resolveSpecialistProposal({
        projectOSRoot: root,
        workspaceRoot: workspace,
        playbookId: "ecommerce",
        topicId: "business_model",
        resolution: { kind: "adopt" },
        ...patch,
      } as Parameters<typeof resolveSpecialistProposal>[0]);
    expect(() => call({ playbookId: "nope" })).toThrow(/Unknown domain playbook/);
    expect(() => call({ topicId: "nope" })).toThrow(/Unknown topic/);
    expect(() => call({ resolution: { kind: "adopt", optionId: "zzz" } })).toThrow(
      /Unknown option/,
    );
    expect(() => call({ resolution: { kind: "acknowledge" } })).toThrow(/no recorded decision/);
  });
});

describe("runtime brief", () => {
  it("includes digest and decisions, and is bounded", () => {
    setDecision(root, "ecommerce", {
      topicId: "payments",
      kind: "adopted",
      choice: "Hosted provider",
      decidedBy: "user",
      acknowledged: true,
      reversible: false,
      createdAt: "2026-12-22T00:00:00.000Z",
    });
    const brief = buildSpecialistRuntimeBrief(root, ["ecommerce", "unknown"]);
    expect(brief).toContain("Domain playbook: E-commerce");
    expect(brief).toContain("payments → adopted (owner): Hosted provider");
    expect(brief.length).toBeLessThanOrEqual(7_000);
    expect(buildSpecialistRuntimeBrief(root, [])).toBe("");
  });
});
