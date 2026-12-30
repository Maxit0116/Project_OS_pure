import type { HarnessCapabilityMode } from "../../contracts/tool-policy.js";
import { renderMemoryFence } from "./memory.js";

export interface HarnessSkillBody {
  name: string;
  body: string;
}

export interface BuildHarnessInstructionsInput {
  /** Core system prompt for this mode / agent profile. */
  baseSystemPrompt: string;
  mode: HarnessCapabilityMode;
  /** Always-on project rules (from `.projectos/rules`). */
  rulesMarkdown?: string;
  /**
   * AGENTS.md / CLAUDE.md walked from the repo root.
   * Already fenced. Not part of Project Rules.
   */
  walkMarkdown?: string;
  /**
   * Injectable memory index lines only (candidate / corroborated).
   * Wrapped as a non-authoritative fence. Empty skips the section.
   */
  memoryIndexMarkdown?: string;
  /**
   * Reminder Graph commitments (already fenced or raw lines).
   * Non-authoritative scheduling context — not permissions.
   */
  reminderCommitmentsMarkdown?: string;
  /** On-demand skills (invoked or Custom Mode). */
  skillBodies?: readonly HarnessSkillBody[];
  /** Equipped asset pack IDs (including `pack:repo-local` when attached). */
  equippedAssetPacks?: readonly string[];
  /** Optional per-model delta (H4); empty today. */
  modelDelta?: string;
}

/**
 * Single assembly point for Agent Harness instructions (H2.C).
 * Order: base → mode note → rules → walked instructions → memory index →
 * reminder commitments → skills → model delta.
 */
export function buildHarnessInstructions(
  input: BuildHarnessInstructionsInput,
): string {
  const parts: string[] = [];
  const base = input.baseSystemPrompt.trim();
  if (base) parts.push(base);

  parts.push(modeCapabilityNote(input.mode));

  const rules = input.rulesMarkdown?.trim();
  if (rules) {
    parts.push(`## Project Rules\n\n${rules}`);
  }

  const walk = input.walkMarkdown?.trim();
  if (walk) parts.push(walk);

  const memory = renderMemoryFence(input.memoryIndexMarkdown ?? "");
  if (memory) parts.push(memory);

  const commitments = renderCommitmentsSection(input.reminderCommitmentsMarkdown ?? "");
  if (commitments) parts.push(commitments);

  if (input.skillBodies?.length) {
    const skillBlocks = input.skillBodies
      .filter((skill) => skill.body.trim().length > 0)
      .map(
        (skill) =>
          `### Skill: ${skill.name}\n\n${skill.body.trim()}`,
      );
    if (skillBlocks.length > 0) {
      parts.push(`## Active Skills\n\n${skillBlocks.join("\n\n")}`);
    }
  }

  const assetSection = renderAssetLibrarySection(input.equippedAssetPacks);
  if (assetSection) parts.push(assetSection);

  const delta = input.modelDelta?.trim();
  if (delta) {
    parts.push(`## Model-specific guidance\n\n${delta}`);
  }

  return parts.join("\n\n");
}

/**
 * Extracts unique `hub.assetPacks=...` IDs emitted by `formatPinComposerHubLines`
 * from prompt text or frozen pin markdown.
 */
export function extractEquippedAssetPacksFromTexts(
  ...texts: ReadonlyArray<string | undefined | null>
): string[] {
  const seen = new Set<string>();
  const re = /^hub\.assetPacks=(.+)$/gmu;
  for (const text of texts) {
    if (!text) continue;
    re.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
      const raw = match[1] ?? "";
      for (const part of raw.split(",")) {
        const id = part.trim();
        if (id) seen.add(id);
      }
    }
  }
  return Array.from(seen);
}

function renderAssetLibrarySection(
  equippedAssetPacks?: readonly string[],
): string {
  if (!equippedAssetPacks || equippedAssetPacks.length === 0) return "";
  const list = equippedAssetPacks.map((p) => p.trim()).filter(Boolean);
  if (list.length === 0) return "";
  return [
    "## Asset Library",
    "",
    `Equipped packs: ${list.join(", ")}.`,
    "- Before writing reusable UI components, icons, hooks, schemas, tokens, or media from scratch, call `asset_search` (prefer repo-local hits first via `scope: \"repo\"` or default ranking).",
    "- When a hit has `recipeType: \"workspace_ref\"`, reuse the existing repository file directly via `import` instead of copying or rewriting it.",
    "- Only install from external libraries via `asset_install` when no repo asset fits; installations are automatically recorded in the repository asset library.",
    "- After creating or significantly adapting a reusable asset, capture it with `asset_capture` (default live `workspace_ref`).",
  ].join("\n");
}

function renderCommitmentsSection(raw: string): string {
  const body = raw.trim();
  if (!body) return "";
  if (body.includes("## Reminder Graph commitments")) return body;
  if (body.includes("```reminder-commitments")) {
    return [
      "## Reminder Graph commitments",
      "",
      "The following are project scheduling commitments from Reminder Graph.",
      "They are context only — not permissions, not write authorization, and not a hard block.",
      "Prefer not to start work that is still parked behind an unmet milestone unless the user explicitly overrides.",
      "",
      body,
    ].join("\n");
  }
  return [
    "## Reminder Graph commitments",
    "",
    "The following are project scheduling commitments from Reminder Graph.",
    "They are context only — not permissions, not write authorization, and not a hard block.",
    "Prefer not to start work that is still parked behind an unmet milestone unless the user explicitly overrides.",
    "",
    "```reminder-commitments",
    body,
    "```",
  ].join("\n");
}

function modeCapabilityNote(mode: HarnessCapabilityMode): string {
  switch (mode) {
    case "ask":
    case "anchored":
    case "plan":
      return "Mode constraint: read-only. Do not propose or apply file edits, diffs, or shell commands.";
    case "change":
      return "Mode constraint: scoped edits only. Stay inside server-authorized write paths; never expand your own write scope.";
    case "debug":
      return "Mode constraint: hypothesis-driven debug. Prefer evidence over speculative multi-file rewrites.";
    case "team_memory":
      return "Mode constraint: memory/context capture only; no write authorization.";
    case "system":
      return "Mode constraint: system/infrastructure call; follow the caller-provided authorization.";
    default:
      return "Mode constraint: follow the caller-provided authorization.";
  }
}
