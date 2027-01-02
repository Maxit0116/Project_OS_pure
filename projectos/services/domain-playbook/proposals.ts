import type {
  DomainPlaybook,
  PlaybookTopic,
  SpecialistAutonomy,
  SpecialistLanguage,
  SpecialistPlaybookState,
  SpecialistProposal,
  TopicCoverage,
} from "../../contracts/domain-playbook.js";
import {
  defaultTextFor,
  keywordHits,
  loc,
  phaseOrder,
  recommendedOption,
} from "./registry.js";

export const MAX_PROPOSALS = 3;
export const MAX_BLOCKING_PROPOSALS = 2;

export type ProposalMode = "prompt" | "next_up";

export interface ProposalContext {
  mode: ProposalMode;
  autonomy: SpecialistAutonomy;
  language: SpecialistLanguage;
  /** Required for `prompt` mode. */
  prompt?: string;
  max?: number;
}

/** True when this is a fresh project and the prompt is shaping a project of this domain. */
export function isIntakePrompt(
  playbook: DomainPlaybook,
  state: SpecialistPlaybookState,
  prompt: string,
): boolean {
  if (Object.keys(state.decisions).length > 0) return false;
  return keywordHits(prompt, playbook.domainKeywords) > 0;
}

export function topicRelevance(topic: PlaybookTopic, prompt: string): number {
  return keywordHits(prompt, topic.keywords);
}

/** Maps a topic to a proposal kind according to the autonomy matrix (DevPlan §6.2). */
export function proposalForTopic(
  playbook: DomainPlaybook,
  topic: PlaybookTopic,
  autonomy: SpecialistAutonomy,
  language: SpecialistLanguage,
): SpecialistProposal {
  const fork = topic.fork;
  const recommendation = defaultTextFor(topic, language);
  const base = {
    id: `${playbook.id}:${topic.id}`,
    playbookId: playbook.id,
    topicId: topic.id,
    decisionClass: topic.decisionClass,
    title: loc(topic.title, language),
    why: loc(topic.whyItMatters, language),
    ...(topic.commonPitfalls.length
      ? { pitfalls: topic.commonPitfalls.slice(0, 2).map((p) => loc(p, language)) }
      : {}),
  };
  const options = fork
    ? fork.options.map((option) => ({
        id: option.id,
        label: loc(option.label, language),
        ...(option.description ? { description: loc(option.description, language) } : {}),
        ...(option.recommended ? { recommended: true } : {}),
      }))
    : undefined;
  const question = fork ? loc(fork.question, language) : undefined;

  const asFork = (blocking: boolean): SpecialistProposal => ({
    ...base,
    kind: "fork",
    ...(question ? { question } : {}),
    ...(options ? { options } : {}),
    ...(recommendation ? { recommendation } : {}),
    blocking,
    reversible: topic.decisionClass !== "risky",
  });
  const asGap = (): SpecialistProposal => ({
    ...base,
    kind: "gap",
    ...(recommendation ? { recommendation } : {}),
    blocking: false,
    reversible: true,
  });
  const asDefaultFill = (): SpecialistProposal => ({
    ...base,
    kind: "default_fill",
    ...(recommendation ? { recommendation } : {}),
    ...(options ? { options } : {}),
    blocking: false,
    reversible: true,
  });

  switch (topic.decisionClass) {
    case "routine":
      return autonomy === "suggest_only" ? asGap() : asDefaultFill();
    case "directional":
      if (autonomy === "hands_off") {
        return recommendedOption(topic) || topic.defaultChoice
          ? asDefaultFill()
          : fork
            ? asFork(false)
            : asGap();
      }
      if (!fork) return asGap();
      return asFork(autonomy === "standard");
    case "risky":
      return fork
        ? asFork(true)
        : {
            ...base,
            kind: "risk",
            ...(recommendation ? { recommendation } : {}),
            blocking: false,
            reversible: false,
          };
  }
}

/**
 * Picks up to MAX_PROPOSALS proposals (≤ MAX_BLOCKING_PROPOSALS blocking).
 * `prompt` mode only surfaces topics relevant to the prompt (or intake);
 * `next_up` mode is the proactive, prompt-free list.
 */
export function selectProposals(
  playbook: DomainPlaybook,
  coverage: readonly TopicCoverage[],
  state: SpecialistPlaybookState,
  ctx: ProposalContext,
): SpecialistProposal[] {
  const statusById = new Map(coverage.map((entry) => [entry.topicId, entry.status]));
  const prompt = ctx.prompt ?? "";
  const intake =
    ctx.mode === "prompt" && isIntakePrompt(playbook, state, prompt);

  const scored: Array<{
    topic: PlaybookTopic;
    relevance: number;
    index: number;
  }> = [];
  playbook.topics.forEach((topic, index) => {
    const status = statusById.get(topic.id);
    if (ctx.mode === "next_up") {
      if (status !== "gap") return;
      scored.push({ topic, relevance: 0, index });
      return;
    }
    const relevance = topicRelevance(topic, prompt);
    if (intake) {
      if (status !== "gap") return;
      scored.push({ topic, relevance, index });
      return;
    }
    // Prompt-relevant topics may be proposed even when their prerequisites are open.
    if ((status === "gap" || status === "blocked") && relevance > 0) {
      scored.push({ topic, relevance, index });
    }
  });

  scored.sort(
    (a, b) =>
      b.relevance - a.relevance ||
      phaseOrder(a.topic) - phaseOrder(b.topic) ||
      b.topic.priority - a.topic.priority ||
      a.index - b.index,
  );

  const max = ctx.max ?? MAX_PROPOSALS;
  const out: SpecialistProposal[] = [];
  let blocking = 0;
  for (const { topic } of scored) {
    if (out.length >= max) break;
    const proposal = proposalForTopic(playbook, topic, ctx.autonomy, ctx.language);
    if (proposal.blocking) {
      if (blocking >= MAX_BLOCKING_PROPOSALS) continue;
      blocking += 1;
    }
    out.push(proposal);
  }
  return out;
}
