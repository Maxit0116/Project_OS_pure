import type {
  DomainPlaybook,
  ListDomainPlaybooksResult,
  ResolveSpecialistProposalRequest,
  SpecialistAutonomy,
  SpecialistLanguage,
  SpecialistState,
  SpecialistResolution,
  DecisionRecord,
  UpdateSpecialistSettingsRequest,
} from "../../contracts/domain-playbook.js";
import type { PromptRefinement } from "../../contracts/prompt-refinement.js";
import { ProjectOSError } from "../../errors.js";
import {
  augmentRefinementWithProposals,
  recordDecisionsFromConfirmedAlignment,
} from "./alignment-bridge.js";
import { computeCoverage, scanWorkspaceEvidence } from "./coverage.js";
import { selectProposals } from "./proposals.js";
import {
  defaultTextFor,
  detectSpecialistLanguage,
  getBundledPlaybook,
  listBundledPlaybooks,
  loc,
  recommendedOption,
  summarizePlaybook,
} from "./registry.js";
import { buildPlaybookRuntimeBrief } from "./runtime-brief.js";
import {
  clearDecision,
  playbookStateOf,
  readSpecialistState,
  setAutonomy,
  setDecision,
  setPlaybookReviewed,
} from "./store.js";

export { ECOMMERCE_PLAYBOOK } from "./bundled/ecommerce.js";
export { GAME_DESIGN_PLAYBOOK } from "./bundled/game-design.js";
export * from "./alignment-bridge.js";
export * from "./coverage.js";
export * from "./proposals.js";
export * from "./registry.js";
export * from "./runtime-brief.js";
export * from "./store.js";

function requirePlaybook(playbookId: string): DomainPlaybook {
  const playbook = getBundledPlaybook(playbookId);
  if (!playbook) {
    throw new ProjectOSError(
      "invalid_request",
      `Unknown domain playbook '${playbookId}'`,
    );
  }
  return playbook;
}

export function listPlaybookSummaries(
  language: SpecialistLanguage = "en",
  projectOSRoot?: string,
): ListDomainPlaybooksResult {
  const file = projectOSRoot ? readSpecialistState(projectOSRoot) : undefined;
  return {
    playbooks: listBundledPlaybooks().map((playbook) =>
      summarizePlaybook(
        playbook,
        language,
        file?.playbooks[playbook.id]?.review?.reviewedAt,
      ),
    ),
  };
}

export function getSpecialistStateView(input: {
  projectOSRoot: string;
  workspaceRoot: string;
  playbookId: string;
  language?: SpecialistLanguage;
}): SpecialistState {
  const playbook = requirePlaybook(input.playbookId);
  const language = input.language ?? "en";
  const file = readSpecialistState(input.projectOSRoot);
  const pbState = playbookStateOf(file, playbook.id);
  const coverage = computeCoverage(
    playbook,
    pbState,
    scanWorkspaceEvidence(input.workspaceRoot),
    language,
  );
  const nextUp = selectProposals(playbook, coverage.topics, pbState, {
    mode: "next_up",
    autonomy: file.settings.autonomy,
    language,
  });
  return {
    playbook: summarizePlaybook(playbook, language, pbState.review?.reviewedAt),
    autonomy: file.settings.autonomy,
    topics: coverage.topics,
    counts: coverage.counts,
    nextUp,
    agentDefaults: coverage.topics.filter((topic) => topic.status === "defaulted"),
    specialistDraft: {
      displayName: loc(playbook.specialistName, language),
      roleLabel: playbook.specialistRoleLabel,
      instructions: playbook.specialistInstructions,
      playbookIds: [playbook.id],
    },
  };
}

export function resolveSpecialistProposal(
  input: Pick<
    ResolveSpecialistProposalRequest,
    "playbookId" | "topicId" | "resolution"
  > & {
    projectOSRoot: string;
    workspaceRoot: string;
    language?: SpecialistLanguage;
    now?: () => string;
  },
): SpecialistState {
  const playbook = requirePlaybook(input.playbookId);
  const topic = playbook.topics.find((candidate) => candidate.id === input.topicId);
  if (!topic) {
    throw new ProjectOSError(
      "invalid_request",
      `Unknown topic '${input.topicId}' in playbook '${playbook.id}'`,
    );
  }
  const language = input.language ?? "en";
  const createdAt = (input.now ?? (() => new Date().toISOString()))();
  const resolution: SpecialistResolution = input.resolution;
  const reversible = topic.decisionClass !== "risky";
  const base = {
    topicId: topic.id,
    decidedBy: "user" as const,
    acknowledged: true,
    reversible,
    createdAt,
  };

  let record: DecisionRecord | null = null;
  switch (resolution.kind) {
    case "adopt": {
      const option = resolution.optionId
        ? topic.fork?.options.find((candidate) => candidate.id === resolution.optionId)
        : recommendedOption(topic);
      if (resolution.optionId && !option) {
        throw new ProjectOSError(
          "invalid_request",
          `Unknown option '${resolution.optionId}' for topic '${topic.id}'`,
        );
      }
      const choice = option
        ? loc(option.label, language)
        : defaultTextFor(topic, language);
      if (!choice) {
        throw new ProjectOSError(
          "invalid_request",
          `Topic '${topic.id}' has no default; pass an optionId or a custom answer`,
        );
      }
      record = {
        ...base,
        kind: "adopted",
        choice,
        ...(option ? { optionId: option.id } : {}),
      };
      break;
    }
    case "custom":
      record = { ...base, kind: "customized", choice: resolution.text };
      break;
    case "defer":
      record = { ...base, kind: "deferred" };
      break;
    case "not_needed":
      record = { ...base, kind: "not_needed" };
      break;
    case "acknowledge": {
      const file = readSpecialistState(input.projectOSRoot);
      const existing = playbookStateOf(file, playbook.id).decisions[topic.id];
      if (!existing) {
        throw new ProjectOSError(
          "invalid_request",
          `Topic '${topic.id}' has no recorded decision to acknowledge`,
        );
      }
      record = { ...existing, acknowledged: true };
      break;
    }
    case "reopen":
      clearDecision(input.projectOSRoot, playbook.id, topic.id);
      break;
  }
  if (record) setDecision(input.projectOSRoot, playbook.id, record);

  return getSpecialistStateView({
    projectOSRoot: input.projectOSRoot,
    workspaceRoot: input.workspaceRoot,
    playbookId: playbook.id,
    language,
  });
}

export function updateSpecialistAutonomy(
  projectOSRoot: string,
  autonomy: SpecialistAutonomy,
): { autonomy: SpecialistAutonomy } {
  setAutonomy(projectOSRoot, autonomy);
  return { autonomy };
}

/** Apply a settings update (autonomy and/or the human review sign-off). */
export function updateSpecialistSettings(
  projectOSRoot: string,
  request: Pick<UpdateSpecialistSettingsRequest, "autonomy" | "review">,
): { autonomy: SpecialistAutonomy } {
  if (request.review) {
    requirePlaybook(request.review.playbookId);
    setPlaybookReviewed(
      projectOSRoot,
      request.review.playbookId,
      request.review.reviewed,
    );
  }
  if (request.autonomy) setAutonomy(projectOSRoot, request.autonomy);
  return { autonomy: readSpecialistState(projectOSRoot).settings.autonomy };
}

/**
 * Called after a refinement is produced for a turn bound to a playbook-carrying
 * specialist. Returns the refinement untouched when nothing is relevant.
 */
export function augmentRefinementForSpecialist(input: {
  projectOSRoot: string;
  workspaceRoot: string;
  playbookIds: readonly string[];
  refinement: PromptRefinement;
  rawPrompt: string;
}): PromptRefinement {
  let refinement = input.refinement;
  const file = readSpecialistState(input.projectOSRoot);
  const language = detectSpecialistLanguage(input.rawPrompt);
  let evidence: string[] | undefined;
  for (const playbookId of input.playbookIds) {
    const playbook = getBundledPlaybook(playbookId);
    if (!playbook) continue;
    evidence ??= scanWorkspaceEvidence(input.workspaceRoot);
    const pbState = playbookStateOf(file, playbook.id);
    const coverage = computeCoverage(playbook, pbState, evidence, language);
    const proposals = selectProposals(playbook, coverage.topics, pbState, {
      mode: "prompt",
      prompt: input.rawPrompt,
      autonomy: file.settings.autonomy,
      language,
    });
    refinement = augmentRefinementWithProposals(refinement, proposals, input.rawPrompt);
  }
  return refinement;
}

export function recordSpecialistDecisionsFromAlignment(input: {
  projectOSRoot: string;
  refinement: PromptRefinement;
}): { recorded: string[] } {
  const contract = input.refinement.alignment;
  if (!contract) return { recorded: [] };
  return recordDecisionsFromConfirmedAlignment({
    projectOSRoot: input.projectOSRoot,
    contract,
  });
}

/** Runtime v2 brief for a specialist's playbooks, appended to its instructions. */
export function buildSpecialistRuntimeBrief(
  projectOSRoot: string,
  playbookIds: readonly string[],
): string {
  const file = readSpecialistState(projectOSRoot);
  const parts: string[] = [];
  for (const playbookId of playbookIds) {
    const playbook = getBundledPlaybook(playbookId);
    if (!playbook) continue;
    parts.push(buildPlaybookRuntimeBrief(playbook, playbookStateOf(file, playbook.id)));
  }
  return parts.join("\n\n");
}
