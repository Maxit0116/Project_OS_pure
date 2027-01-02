import {
  DomainPlaybookSchema,
  PLAYBOOK_PHASES,
  type DomainPlaybook,
  type LocalizedText,
  type PlaybookSummary,
  type PlaybookTopic,
  type SpecialistLanguage,
} from "../../contracts/domain-playbook.js";
import { ECOMMERCE_PLAYBOOK } from "./bundled/ecommerce.js";
import { GAME_DESIGN_PLAYBOOK } from "./bundled/game-design.js";

const BUNDLED: readonly DomainPlaybook[] = [
  ECOMMERCE_PLAYBOOK,
  GAME_DESIGN_PLAYBOOK,
];

export function listBundledPlaybooks(): DomainPlaybook[] {
  return BUNDLED.map((playbook) => DomainPlaybookSchema.parse(playbook));
}

export function getBundledPlaybook(id: string): DomainPlaybook | undefined {
  return BUNDLED.find((playbook) => playbook.id === id);
}

export function loc(text: LocalizedText, language: SpecialistLanguage): string {
  return language === "zh" ? text.zh : text.en;
}

/** Han characters → zh; everything else → en. */
export function detectSpecialistLanguage(text: string | undefined): SpecialistLanguage {
  return text && /[\u4e00-\u9fff]/u.test(text) ? "zh" : "en";
}

export function summarizePlaybook(
  playbook: DomainPlaybook,
  language: SpecialistLanguage,
  reviewedAt?: string,
): PlaybookSummary {
  return {
    id: playbook.id,
    domain: playbook.domain,
    name: loc(playbook.name, language),
    description: loc(playbook.description, language),
    specialistName: loc(playbook.specialistName, language),
    specialistRoleLabel: playbook.specialistRoleLabel,
    topicCount: playbook.topics.length,
    source: playbook.source,
    reviewStatus: reviewedAt ? "reviewed" : playbook.reviewStatus,
    ...(reviewedAt ? { reviewedAt } : {}),
  };
}

export function phaseOrder(topic: PlaybookTopic): number {
  return PLAYBOOK_PHASES.indexOf(topic.phase);
}

/** Text the Agent would apply on its own for a topic (routine default, or the recommended option). */
export function defaultTextFor(
  topic: PlaybookTopic,
  language: SpecialistLanguage,
): string | undefined {
  if (topic.defaultChoice) return loc(topic.defaultChoice, language);
  const recommended = recommendedOption(topic);
  if (!recommended) return undefined;
  const label = loc(recommended.label, language);
  const detail = recommended.description ? loc(recommended.description, language) : "";
  return detail ? `${label} — ${detail}` : label;
}

export function recommendedOption(topic: PlaybookTopic) {
  return topic.fork?.options.find((option) => option.recommended);
}

const ASCII_KEYWORD = /^[\x20-\x7e]+$/u;

/** ASCII keywords match on word boundaries; CJK keywords match as substrings. */
export function matchesKeyword(haystackLower: string, keyword: string): boolean {
  const needle = keyword.trim().toLowerCase();
  if (!needle) return false;
  if (!ASCII_KEYWORD.test(needle)) return haystackLower.includes(needle);
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, "u").test(haystackLower);
}

export function keywordHits(text: string, keywords: readonly string[]): number {
  const lower = text.toLowerCase();
  let hits = 0;
  for (const keyword of keywords) {
    if (matchesKeyword(lower, keyword)) hits += 1;
  }
  return hits;
}
