import { looksLikeVisionPrompt } from "../../contracts/first-principles.js";

const PLAN_HINT =
  /(?:\b(?:implement|architecture|design|refactor|migrate|multi[- ]?file|plan)\b|方案|架构|实现|重构|迁移)/iu;

const ANSWER_HINT =
  /(?:\b(?:what is|what's|how does|where is|why does|explain)\b|什么是|怎么回事|为什么|在哪|如何理解|这个函数|这个文件|做什么)/iu;

const IMPLEMENT_HINT =
  /(?:\b(?:fix|add|change|update|rename|delete|wire|hook up)\b|修好|改一下|加上|删掉|替换)/iu;

const DEBUG_HINT =
  /(?:\b(?:bug|crash|error|stack|repro|reproduce|still broken)\b|验收|复现|报错|挂了|无法通过)/iu;

const QUESTION_MARK = /[?？]\s*$/u;

export function scorePlanLikelihood(text: string): number {
  const trimmed = text.trim();
  if (trimmed.length < 40) return 0;
  let score = 0;
  if (PLAN_HINT.test(trimmed)) score += 3;
  const sentenceCount = trimmed
    .split(/[.!?。！？\n]/u)
    .filter((part) => part.trim().length > 12).length;
  if (sentenceCount >= 3) score += 2;
  if (trimmed.length >= 180) score += 2;
  if (trimmed.length >= 80) score += 1;
  return score;
}

export function scoreAnswerLikelihood(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  let score = 0;
  if (ANSWER_HINT.test(trimmed)) score += 3;
  if (QUESTION_MARK.test(trimmed) && trimmed.length < 160) score += 2;
  if (trimmed.length < 60 && !PLAN_HINT.test(trimmed)) score += 1;
  if (/[/\\][\w.-]+\.\w{1,8}\b/u.test(trimmed) && QUESTION_MARK.test(trimmed)) {
    score += 2;
  }
  return score;
}

export function scoreImplementLikelihood(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  let score = 0;
  if (IMPLEMENT_HINT.test(trimmed)) score += 2;
  if (PLAN_HINT.test(trimmed) && trimmed.length < 120) score += 1;
  // Short imperative without question mark leans implement.
  // Keep the bonus when a change verb is present, even if the sentence is short
  // enough to look like a vision prompt.
  if (
    trimmed.length < 100 &&
    !QUESTION_MARK.test(trimmed) &&
    (!looksLikeVisionPrompt(trimmed) || IMPLEMENT_HINT.test(trimmed))
  ) {
    score += 1;
  }
  return score;
}

export function scoreDebugLikelihood(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  let score = 0;
  if (DEBUG_HINT.test(trimmed)) score += 3;
  return score;
}

export function isVisionLike(text: string): boolean {
  return looksLikeVisionPrompt(text);
}

/** Legacy helper parity with workbench suggestPlanMode. */
export function shouldSuggestPlanFromText(text: string): boolean {
  return scorePlanLikelihood(text) >= 3;
}
