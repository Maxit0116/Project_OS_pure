import type {
  AlignmentContract,
  AlignmentItem,
  AlignmentQuestion,
} from "../../contracts/alignment-contract.js";
import type {
  DecisionRecord,
  DomainPlaybook,
  SpecialistLanguage,
  SpecialistProposal,
} from "../../contracts/domain-playbook.js";
import type { PromptRefinement } from "../../contracts/prompt-refinement.js";
import {
  ensureAlignmentOnRefinement,
  normalizeAlignmentContract,
} from "../alignment-contract.js";
import {
  defaultTextFor,
  detectSpecialistLanguage,
  getBundledPlaybook,
  loc,
  recommendedOption,
} from "./registry.js";
import {
  bumpIgnore,
  playbookStateOf,
  readSpecialistState,
  setDecision,
} from "./store.js";

export const ALIGNMENT_ITEM_PREFIX = "pb:";
export const ALIGNMENT_QUESTION_PREFIX = "pbq:";

const MAX_ITEMS = 12;
const MAX_QUESTIONS = 5;
const MAX_BLOCKING = 3;
const RECOMMENDED_SUFFIX: Record<SpecialistLanguage, string> = {
  en: " (Recommended)",
  zh: "（推荐）",
};

export function playbookItemId(playbookId: string, topicId: string): string {
  return `${ALIGNMENT_ITEM_PREFIX}${playbookId}:${topicId}`;
}

export function playbookQuestionId(playbookId: string, topicId: string): string {
  return `${ALIGNMENT_QUESTION_PREFIX}${playbookId}:${topicId}`;
}

export function parsePlaybookRef(
  id: string,
  prefix: string,
): { playbookId: string; topicId: string } | null {
  if (!id.startsWith(prefix)) return null;
  const rest = id.slice(prefix.length);
  const sep = rest.indexOf(":");
  if (sep <= 0 || sep === rest.length - 1) return null;
  return { playbookId: rest.slice(0, sep), topicId: rest.slice(sep + 1) };
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

function tag(playbook: DomainPlaybook, title: string, language: SpecialistLanguage): string {
  const name = loc(playbook.name, language);
  return language === "zh" ? `【${name} · ${title}】` : `[${name} · ${title}]`;
}

function itemForProposal(
  playbook: DomainPlaybook,
  proposal: SpecialistProposal,
  language: SpecialistLanguage,
): AlignmentItem {
  const prefix = tag(playbook, proposal.title, language);
  const rec = proposal.recommendation ? clip(proposal.recommendation, 220) : "";
  if (proposal.kind === "default_fill") {
    const text =
      language === "zh"
        ? `${prefix}按行业惯例先这样做：${rec}（取消勾选即不采用）`
        : `${prefix}Industry default, applied unless you untick it: ${rec}`;
    return {
      id: playbookItemId(proposal.playbookId, proposal.topicId),
      kind: "constraint",
      text: clip(text, 500),
      selected: true,
    };
  }
  if (proposal.kind === "risk") {
    const text =
      language === "zh"
        ? `${prefix}提醒：${clip(proposal.why, 200)}${rec ? `建议：${rec}` : ""}（勾选＝让我处理这一项）`
        : `${prefix}Heads-up: ${clip(proposal.why, 200)}${rec ? ` Suggested: ${rec}` : ""} (tick to have me handle it)`;
    return {
      id: playbookItemId(proposal.playbookId, proposal.topicId),
      kind: "guess",
      text: clip(text, 500),
      selected: false,
    };
  }
  const text =
    language === "zh"
      ? `${prefix}行业里通常需要这一块：${clip(proposal.why, 160)}${rec ? ` 建议：${rec}` : ""}（勾选＝纳入本次）`
      : `${prefix}Stores like this usually need this: ${clip(proposal.why, 160)}${rec ? ` Suggested: ${rec}` : ""} (tick to include)`;
  return {
    id: playbookItemId(proposal.playbookId, proposal.topicId),
    kind: "guess",
    text: clip(text, 500),
    selected: false,
  };
}

function questionForProposal(
  playbook: DomainPlaybook,
  proposal: SpecialistProposal,
  language: SpecialistLanguage,
  blocking: boolean,
): AlignmentQuestion | null {
  if (!proposal.options || proposal.options.length < 2) return null;
  const prefix = tag(playbook, proposal.title, language);
  return {
    id: playbookQuestionId(proposal.playbookId, proposal.topicId),
    question: clip(`${prefix}${proposal.question ?? proposal.title}`, 500),
    topic: "implementation",
    blocking,
    options: proposal.options.slice(0, 5).map((option) => ({
      id: option.id,
      label: clip(
        option.recommended
          ? `${option.label}${RECOMMENDED_SUFFIX[language]}`
          : option.label,
        200,
      ),
      ...(option.description ? { description: clip(option.description, 300) } : {}),
    })),
  };
}

/**
 * Merges playbook proposals into the refinement's Alignment contract.
 * The model's own items/questions keep priority: proposals only fill the
 * remaining slots (SP-D8). Idempotent for proposals already present.
 */
export function augmentRefinementWithProposals(
  refinement: PromptRefinement,
  proposals: readonly SpecialistProposal[],
  rawPrompt?: string,
): PromptRefinement {
  if (proposals.length === 0) return refinement;
  const withAlignment = ensureAlignmentOnRefinement(refinement, rawPrompt);
  const contract = withAlignment.alignment!;
  const language = detectSpecialistLanguage(rawPrompt ?? contract.rawPrompt);

  const items: AlignmentItem[] = [...contract.items];
  const questions: AlignmentQuestion[] = [...contract.questions];
  let blockingUsed = questions.filter((q) => q.blocking !== false).length;

  for (const proposal of proposals) {
    const playbook = getBundledPlaybook(proposal.playbookId);
    if (!playbook) continue;
    const itemId = playbookItemId(proposal.playbookId, proposal.topicId);
    const questionId = playbookQuestionId(proposal.playbookId, proposal.topicId);
    if (items.some((item) => item.id === itemId)) continue;
    if (questions.some((question) => question.id === questionId)) continue;

    if (proposal.kind === "fork") {
      if (questions.length >= MAX_QUESTIONS) continue;
      const blocking = proposal.blocking && blockingUsed < MAX_BLOCKING;
      const question = questionForProposal(playbook, proposal, language, blocking);
      if (!question) continue;
      if (blocking) blockingUsed += 1;
      questions.push(question);
    } else {
      if (items.length >= MAX_ITEMS) continue;
      items.push(itemForProposal(playbook, proposal, language));
    }
  }

  const alignment: AlignmentContract = normalizeAlignmentContract(
    { ...contract, items, questions },
    refinement.id,
    rawPrompt ?? contract.rawPrompt,
  );
  return { ...withAlignment, alignment };
}

export interface RecordDecisionsInput {
  projectOSRoot: string;
  contract: AlignmentContract;
  now?: () => string;
}

/**
 * After the user confirms an Alignment card, turn the `pb:` / `pbq:` answers
 * into ledger decisions (DevPlan §5.4).
 */
export function recordDecisionsFromConfirmedAlignment(
  input: RecordDecisionsInput,
): { recorded: string[] } {
  const now = input.now ?? (() => new Date().toISOString());
  const language = detectSpecialistLanguage(input.contract.rawPrompt);
  const recorded: string[] = [];
  const existing = readSpecialistState(input.projectOSRoot);

  for (const item of input.contract.items) {
    const ref = parsePlaybookRef(item.id, ALIGNMENT_ITEM_PREFIX);
    if (!ref) continue;
    const playbook = getBundledPlaybook(ref.playbookId);
    const topic = playbook?.topics.find((t) => t.id === ref.topicId);
    if (!playbook || !topic) continue;
    if (playbookStateOf(existing, ref.playbookId).decisions[ref.topicId]) continue;

    const comment = item.comment?.trim();
    if (item.selected) {
      const choice =
        comment || defaultTextFor(topic, language) || loc(topic.title, language);
      const record: DecisionRecord = {
        topicId: topic.id,
        kind: comment ? "customized" : "adopted",
        choice: clip(choice, 600),
        ...(!comment && recommendedOption(topic)
          ? { optionId: recommendedOption(topic)!.id }
          : {}),
        decidedBy: item.kind === "constraint" && !comment ? "agent_default" : "user",
        acknowledged: !(item.kind === "constraint" && !comment),
        reversible: topic.decisionClass !== "risky",
        createdAt: now(),
      };
      setDecision(input.projectOSRoot, playbook.id, record);
      recorded.push(topic.id);
    } else if (item.kind === "constraint") {
      // The user vetoed the Agent's default: park it, keep their note.
      setDecision(input.projectOSRoot, playbook.id, {
        topicId: topic.id,
        kind: "deferred",
        decidedBy: "user",
        acknowledged: true,
        reversible: true,
        ...(comment ? { note: clip(comment, 2000) } : {}),
        createdAt: now(),
      });
      recorded.push(topic.id);
    } else {
      bumpIgnore(input.projectOSRoot, playbook.id, topic.id);
    }
  }

  for (const question of input.contract.questions) {
    const ref = parsePlaybookRef(question.id, ALIGNMENT_QUESTION_PREFIX);
    if (!ref) continue;
    const playbook = getBundledPlaybook(ref.playbookId);
    const topic = playbook?.topics.find((t) => t.id === ref.topicId);
    if (!playbook || !topic) continue;
    const answer = question.answer?.trim();
    if (!answer) {
      bumpIgnore(input.projectOSRoot, playbook.id, topic.id);
      continue;
    }
    const optionId = question.selectedOptionId;
    const option = optionId
      ? topic.fork?.options.find((candidate) => candidate.id === optionId)
      : undefined;
    setDecision(input.projectOSRoot, playbook.id, {
      topicId: topic.id,
      kind: option ? "adopted" : "customized",
      choice: clip(option ? loc(option.label, language) : answer, 600),
      ...(option ? { optionId: option.id } : {}),
      decidedBy: "user",
      acknowledged: true,
      reversible: topic.decisionClass !== "risky",
      createdAt: now(),
    });
    recorded.push(topic.id);
  }

  return { recorded };
}
