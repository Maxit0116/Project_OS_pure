import type {
  DomainPlaybook,
  SpecialistPlaybookState,
} from "../../contracts/domain-playbook.js";
import { phaseOrder } from "./registry.js";

const MAX_BRIEF_CHARS = 7_000;
const PRACTICE_CLIP = 150;
const PITFALL_CLIP = 70;
const CHOICE_CLIP = 100;

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/**
 * Runtime v2: the specialist's working stance, a one-line-per-topic digest of
 * the playbook, and the decisions already on record. English on purpose — it
 * is context for the model, not copy for the user.
 *
 * Budget rule: the stance and the decisions on record always fit; the topic
 * digest is trimmed (lowest priority last) to whatever room is left.
 */
export function buildPlaybookRuntimeBrief(
  playbook: DomainPlaybook,
  state: SpecialistPlaybookState,
): string {
  const head = [
    `## Domain playbook: ${playbook.name.en} (${playbook.source}, ${playbook.reviewStatus})`,
    "How to use it:",
    "- Treat the topics below as what a seasoned practitioner already knows about this domain; the owner may not.",
    "- Routine topics: proceed with the stated default and say what you assumed. Directional topics: offer 2-3 options with a recommendation, never decide silently. Risky topics: raise first and explain the consequence.",
    "- Decisions on record are binding. Topics marked not_needed or deferred must not be built unless the owner reopens them.",
    "- The playbook is guidance drafted from general industry practice, not legal or financial advice; flag uncertainty.",
  ].join("\n");

  const decisionLines = ["### Decisions on record"];
  const decisions = Object.values(state.decisions);
  if (decisions.length === 0) {
    decisionLines.push("- none yet");
  } else {
    for (const decision of decisions) {
      const who = decision.decidedBy === "agent_default" ? "agent default" : "owner";
      const choice = decision.choice ? `: ${clip(decision.choice, CHOICE_CLIP)}` : "";
      decisionLines.push(`- ${decision.topicId} → ${decision.kind} (${who})${choice}`);
    }
  }
  const decisionBlock = decisionLines.join("\n");

  const topics = [...playbook.topics].sort(
    (a, b) => phaseOrder(a) - phaseOrder(b) || b.priority - a.priority,
  );
  const topicLines: string[] = [];
  let used = head.length + decisionBlock.length + 40;
  let omitted = 0;
  for (const topic of topics) {
    const pitfall = topic.commonPitfalls[0]?.en;
    const line = `- ${topic.id} [${topic.decisionClass}] ${topic.title.en}: ${clip(topic.standardPractice, PRACTICE_CLIP)}${pitfall ? ` Pitfall: ${clip(pitfall, PITFALL_CLIP)}` : ""}`;
    if (used + line.length + 1 > MAX_BRIEF_CHARS) {
      omitted += 1;
      continue;
    }
    topicLines.push(line);
    used += line.length + 1;
  }
  if (omitted > 0) topicLines.push(`- (+${omitted} lower-priority topics omitted)`);

  const text = [head, "", "### Topics", ...topicLines, "", decisionBlock].join("\n");
  return text.length <= MAX_BRIEF_CHARS ? text : `${text.slice(0, MAX_BRIEF_CHARS - 1)}…`;
}
