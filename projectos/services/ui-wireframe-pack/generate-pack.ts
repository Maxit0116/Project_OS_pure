import { createHash } from "node:crypto";
import type {
  GenerateWireframePackInput,
  WireframePack,
  WireframeScreen,
} from "../../contracts/ui-wireframe-pack.js";
import {
  GenerateWireframePackInputSchema,
  WIREFRAME_PACK_VISUAL_FAMILY,
} from "../../contracts/ui-wireframe-pack.js";
import {
  interpretWireframePrompt,
  slugWireframeId,
} from "./prompt-intent.js";
import {
  buildFlowFromScreens,
  screenFromPlan,
} from "./prompt-mutate.js";

export class WireframePromptClarifyError extends Error {
  readonly generationKind = "clarify" as const;
  readonly clarifyQuestion: string;
  readonly missing: string[];

  constructor(question: string, missing: string[] = ["screens"]) {
    super(question);
    this.name = "WireframePromptClarifyError";
    this.clarifyQuestion = question;
    this.missing = missing;
  }
}

export function isWireframePromptClarifyError(
  error: unknown,
): error is WireframePromptClarifyError {
  return (
    error instanceof WireframePromptClarifyError ||
    (typeof error === "object" &&
      error !== null &&
      (error as { name?: string }).name === "WireframePromptClarifyError")
  );
}

export function inferTitle(prompt: string, explicit?: string): string {
  if (explicit?.trim()) return explicit.trim().slice(0, 240);
  const cleaned = prompt.replace(/\s+/g, " ").trim();
  if (cleaned.length <= 72) return cleaned || "UI Wireframe Pack";
  return `${cleaned.slice(0, 69)}…`;
}

export function buildDraftPackFromInput(
  raw: GenerateWireframePackInput,
): WireframePack {
  const input = GenerateWireframePackInputSchema.parse(raw);
  const intent = interpretWireframePrompt({
    prompt: input.prompt,
    screenHints: input.screenHints,
  });
  if (intent.type === "clarify") {
    throw new WireframePromptClarifyError(intent.question, intent.missing);
  }
  if (intent.type !== "create") {
    throw new WireframePromptClarifyError(
      "Which screens should this pack include? For example list, detail, settings, empty, or error.",
      ["screens"],
    );
  }

  const now = new Date().toISOString();
  const packId = slugWireframeId("wfp");
  const fidelity = input.fidelity ?? "l1";
  const annotated = fidelity === "l1_annotated" || fidelity === "l2";
  const title = inferTitle(input.prompt, input.title);

  const screens: WireframeScreen[] = intent.screens.map((plan) =>
    screenFromPlan(plan, packId, annotated, input.featureId),
  );

  return {
    id: packId,
    title,
    prompt: input.prompt,
    featureId: input.featureId ?? null,
    fidelity,
    status: "draft",
    version: 0,
    scope: input.scope ?? "ui_only",
    nonGoals: input.nonGoals ?? [
      "High-fidelity visual polish",
      "Pixel-perfect spacing",
    ],
    flow: buildFlowFromScreens(screens),
    screens,
    createdAt: now,
    updatedAt: now,
    sourceSessionId: input.sourceSessionId ?? null,
    visualFamily: WIREFRAME_PACK_VISUAL_FAMILY,
  };
}

export function checksumPack(pack: WireframePack): string {
  const payload = JSON.stringify({
    id: pack.id,
    title: pack.title,
    fidelity: pack.fidelity,
    scope: pack.scope,
    nonGoals: pack.nonGoals,
    flow: pack.flow,
    screens: pack.screens.map((screen) => ({
      id: screen.id,
      title: screen.title,
      role: screen.role,
      regions: screen.regions,
      notes: screen.notes,
      htmlRelPath: screen.htmlRelPath,
    })),
  });
  return createHash("sha256").update(payload).digest("hex").slice(0, 32);
}
