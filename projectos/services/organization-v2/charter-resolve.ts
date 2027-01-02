/**
 * Organization v2 — deterministic 4-tier charter resolution.
 *
 * Precedence: Org → Pod → Blueprint → ClonePatch.
 * Spec: docs/organization-v2/01-domain-model-and-charter.md §5.
 */
import { createHash } from "node:crypto";

import type {
  CharterDiffPatch,
  CharterRule,
  CharterTier,
  ResolvedCharter,
  RuleId,
} from "../../contracts/organization-v2.js";

const TIER_ORDER: readonly CharterTier[] = [
  "org",
  "pod",
  "blueprint",
  "clone_patch",
] as const;

export type ResolveCharterInput = {
  orgRules: CharterRule[];
  podRules: CharterRule[];
  blueprintRules: CharterRule[];
  clonePatchRules: CharterRule[];
};

/**
 * Fingerprint used as the "rule key" for inheritance/override matching.
 * Implementation-defined: kind + normalized statement.
 */
export function charterRuleFingerprint(rule: Pick<CharterRule, "kind" | "statement">): string {
  const normalized = rule.statement
    .trim()
    .toLowerCase()
    .replace(/\s+/gu, " ");
  return createHash("sha256")
    .update(`${rule.kind}|${normalized}`)
    .digest("hex")
    .slice(0, 24);
}

function normativeForceScore(statement: string): number {
  const s = statement.toLowerCase();
  let score = 1;
  if (/\bmust not\b|\bforbid\b|\bnever\b|\b禁止\b|\b不得\b/u.test(s)) score += 3;
  if (/\bmust\b|\brequired\b|\bshall\b|\b必须\b|\b要求\b/u.test(s)) score += 2;
  if (/\bshould\b|\brecommended\b|\b建议\b/u.test(s)) score += 1;
  if (/\bmay\b|\boptional\b|\b允许\b/u.test(s)) score -= 1;
  return score;
}

function statementTokens(statement: string): Set<string> {
  return new Set(
    statement
      .trim()
      .toLowerCase()
      .split(/[^a-z0-9\u4e00-\u9fff]+/u)
      .filter((token) => token.length >= 2),
  );
}

/** Subject overlap used to decide refine-vs-append for same-kind rules. */
export function rulesSubjectOverlap(
  parent: CharterRule,
  child: CharterRule,
): number {
  if (parent.kind !== child.kind) return 0;
  const parentTokens = statementTokens(parent.statement);
  const childTokens = statementTokens(child.statement);
  if (parentTokens.size === 0 || childTokens.size === 0) return 0;
  let shared = 0;
  for (const token of childTokens) {
    if (parentTokens.has(token)) shared += 1;
  }
  return shared / Math.max(1, Math.min(parentTokens.size, childTokens.size));
}

/**
 * True when child statement conflicts with parent (different normative direction
 * or clear contradiction), not merely a compatible refinement.
 */
export function rulesConflict(parent: CharterRule, child: CharterRule): boolean {
  if (parent.kind !== child.kind) return false;
  const parentFp = charterRuleFingerprint(parent);
  const childFp = charterRuleFingerprint(child);
  if (parentFp === childFp) return false;

  const parentNorm = parent.statement.trim().toLowerCase();
  const childNorm = child.statement.trim().toLowerCase();
  if (parentNorm === childNorm) return false;

  const parentNeg =
    /\b(must\s+not|forbid|never|禁止|不得)\b/u.test(parentNorm);
  const childNeg =
    /\b(must\s+not|forbid|never|禁止|不得)\b/u.test(childNorm);
  // Strip negative phrases before testing positive polarity so
  // "must not …" does not also count as positive "must".
  const parentPosHay = parentNorm.replace(/\bmust\s+not\b/gu, " ");
  const childPosHay = childNorm.replace(/\bmust\s+not\b/gu, " ");
  const parentPos =
    /\b(must|required|shall|必须|要求|allow|允许)\b/u.test(parentPosHay);
  const childPos =
    /\b(must|required|shall|必须|要求|allow|允许)\b/u.test(childPosHay);

  // Opposite polarity with normative language is a real conflict.
  // Require both sides to carry normative force; unrelated statements
  // (no pos/neg markers) must not soft-match as conflicts.
  if (
    parentNeg !== childNeg &&
    (parentNeg || parentPos) &&
    (childNeg || childPos)
  ) {
    return true;
  }

  // Same polarity + overlapping subject is a compatible refine candidate, not a conflict.
  // Distinct subjects (low overlap) are orthogonal appends, also not conflicts.
  return false;
}

/**
 * True when child weakens parent's normative force (inherit policy).
 * Requires subject overlap so orthogonal same-kind rules are not treated
 * as weakenings of unrelated parents.
 */
export function weakensParent(parent: CharterRule, child: CharterRule): boolean {
  if (parent.kind !== child.kind) return false;
  if (!rulesConflict(parent, child) && charterRuleFingerprint(parent) === charterRuleFingerprint(child)) {
    return false;
  }
  if (rulesSubjectOverlap(parent, child) < 0.35 && !rulesConflict(parent, child)) {
    return false;
  }
  const parentScore = normativeForceScore(parent.statement);
  const childScore = normativeForceScore(child.statement);
  if (childScore < parentScore) return true;

  const parentNeg = /\b(must not|forbid|never|禁止|不得)\b/iu.test(parent.statement);
  const childAllows = /\b(may|allow|optional|允许)\b/iu.test(child.statement);
  return parentNeg && childAllows;
}

function isCompatibleRefine(parent: CharterRule, child: CharterRule): boolean {
  if (charterRuleFingerprint(parent) === charterRuleFingerprint(child)) {
    return true;
  }
  if (rulesConflict(parent, child)) return false;
  if (weakensParent(parent, child)) return false;
  // Stronger or equal force with overlapping subject → refine.
  if (rulesSubjectOverlap(parent, child) < 0.35) return false;
  return (
    normativeForceScore(child.statement) >= normativeForceScore(parent.statement)
  );
}

/**
 * Resolve charter for a MissionClone.
 * Precedence walk: org → pod → blueprint → clone_patch.
 */
export function resolveCharter(input: ResolveCharterInput): ResolvedCharter {
  const layers: Array<{ tier: CharterTier; rules: CharterRule[] }> = [
    { tier: "org", rules: input.orgRules },
    { tier: "pod", rules: input.podRules },
    { tier: "blueprint", rules: input.blueprintRules },
    { tier: "clone_patch", rules: input.clonePatchRules },
  ];

  const byKey = new Map<
    string,
    { rule: CharterRule; tier: CharterTier }
  >();
  const winners: Record<RuleId, CharterTier> = {};
  const conflicts: ResolvedCharter["conflicts"] = [];

  for (const layer of layers) {
    for (const rule of layer.rules) {
      if (!rule.enabled) continue;
      const key = charterRuleFingerprint(rule);
      const existing = byKey.get(key);

      if (!existing) {
        // Soft-key: same-kind overlapping subject may conflict, weaken, or refine.
        let blocked = false;
        for (const [otherKey, other] of byKey) {
          if (other.rule.kind !== rule.kind) continue;
          if (otherKey === key) continue;
          const overlaps = rulesSubjectOverlap(other.rule, rule) >= 0.35;
          const conflictsWith = rulesConflict(other.rule, rule);
          const weakens = weakensParent(other.rule, rule);
          const refines = isCompatibleRefine(other.rule, rule);
          if (!overlaps && !conflictsWith && !weakens && !refines) {
            continue;
          }
          if (
            other.rule.overridePolicy === "forbid_override" &&
            (conflictsWith || weakens)
          ) {
            conflicts.push({
              ruleId: rule.id,
              reason: `forbid_override: child ${rule.id} conflicts with protected parent ${other.rule.id} (${other.tier})`,
              requiresDecisionCard: true,
            });
            blocked = true;
            break;
          }
          if (
            other.rule.overridePolicy === "inherit" &&
            weakens
          ) {
            conflicts.push({
              ruleId: rule.id,
              reason: `inherit: child ${rule.id} weakens parent ${other.rule.id} (${other.tier})`,
              requiresDecisionCard: true,
            });
            blocked = true;
            break;
          }
          if (
            other.rule.overridePolicy === "allow_override" ||
            refines
          ) {
            byKey.delete(otherKey);
            delete winners[other.rule.id];
          }
        }
        if (blocked) continue;
        byKey.set(key, { rule, tier: layer.tier });
        winners[rule.id] = layer.tier;
        continue;
      }

      const parent = existing.rule;
      // Exact same fingerprint under forbid_override → keep parent, no conflict.
      if (
        parent.overridePolicy === "forbid_override" &&
        charterRuleFingerprint(parent) === charterRuleFingerprint(rule)
      ) {
        continue;
      }

      if (
        parent.overridePolicy === "forbid_override" &&
        (rulesConflict(parent, rule) || weakensParent(parent, rule))
      ) {
        conflicts.push({
          ruleId: rule.id,
          reason: `forbid_override: child ${rule.id} conflicts with protected parent ${parent.id} (${existing.tier})`,
          requiresDecisionCard: true,
        });
        continue;
      }

      if (
        parent.overridePolicy === "inherit" &&
        weakensParent(parent, rule)
      ) {
        conflicts.push({
          ruleId: rule.id,
          reason: `inherit: child ${rule.id} weakens parent ${parent.id} (${existing.tier})`,
          requiresDecisionCard: true,
        });
        continue;
      }

      // Compatible refine may win even under forbid_override (same polarity tighten).
      if (
        parent.overridePolicy === "allow_override" ||
        isCompatibleRefine(parent, rule)
      ) {
        delete winners[parent.id];
        byKey.set(key, { rule, tier: layer.tier });
        winners[rule.id] = layer.tier;
      }
    }
  }

  const rules = [...byKey.values()].map((entry) => entry.rule);
  // Stable order by tier then id
  rules.sort((a, b) => {
    const ta = TIER_ORDER.indexOf(a.tier);
    const tb = TIER_ORDER.indexOf(b.tier);
    if (ta !== tb) return ta - tb;
    return a.id.localeCompare(b.id);
  });

  return { rules, winners, conflicts };
}

/**
 * Produce a traceable diff when applying clone/blueprint patches onto a base
 * resolved charter (pre-patch winners).
 */
export function diffCharterPatch(input: {
  base: ResolvedCharter;
  patchRules: CharterRule[];
}): CharterDiffPatch {
  const baseByFp = new Map(
    input.base.rules.map((rule) => [charterRuleFingerprint(rule), rule]),
  );
  const added: CharterRule[] = [];
  const replaced: CharterDiffPatch["replaced"] = [];
  const rejected: CharterDiffPatch["rejected"] = [];
  const conflicts: CharterDiffPatch["conflicts"] = [];

  for (const rule of input.patchRules) {
    if (!rule.enabled) continue;
    const key = charterRuleFingerprint(rule);
    const parent = baseByFp.get(key);

    // Soft-match overlapping / conflicting parents of same kind
    let softParent: CharterRule | undefined;
    if (!parent) {
      for (const candidate of input.base.rules) {
        if (candidate.kind !== rule.kind) continue;
        if (
          rulesConflict(candidate, rule) ||
          weakensParent(candidate, rule) ||
          isCompatibleRefine(candidate, rule)
        ) {
          softParent = candidate;
          break;
        }
      }
    }

    const effectiveParent = parent ?? softParent;
    if (!effectiveParent) {
      added.push(rule);
      continue;
    }

    if (charterRuleFingerprint(effectiveParent) === key) {
      // Identical statement — no-op under any policy.
      continue;
    }

    if (
      effectiveParent.overridePolicy === "forbid_override" &&
      (rulesConflict(effectiveParent, rule) || weakensParent(effectiveParent, rule))
    ) {
      const reason = `forbid_override blocks patch ${rule.id} against ${effectiveParent.id}`;
      rejected.push({ rule, reason });
      conflicts.push({
        ruleId: rule.id,
        reason,
        requiresDecisionCard: true,
      });
      continue;
    }

    if (
      effectiveParent.overridePolicy === "inherit" &&
      weakensParent(effectiveParent, rule)
    ) {
      const reason = `inherit blocks weakening patch ${rule.id} against ${effectiveParent.id}`;
      rejected.push({ rule, reason });
      conflicts.push({
        ruleId: rule.id,
        reason,
        requiresDecisionCard: true,
      });
      continue;
    }

    if (
      effectiveParent.overridePolicy === "allow_override" ||
      isCompatibleRefine(effectiveParent, rule)
    ) {
      replaced.push({ previous: effectiveParent, next: rule });
    } else {
      rejected.push({
        rule,
        reason: `patch ${rule.id} incompatible with ${effectiveParent.id}`,
      });
    }
  }

  return { added, replaced, rejected, conflicts };
}

/**
 * Build a promotion proposal payload: clone/pod rule marked for upward write.
 * Actual persistence is Coordinator/DecisionCard accept path (Phase A2/A3).
 */
export function buildPromotionCandidate(input: {
  rule: CharterRule;
  targetTier: Exclude<CharterTier, "clone_patch">;
  targetScopeId: CharterRule["scopeId"];
  now?: string;
}): CharterRule {
  const timestamp = input.now ?? new Date().toISOString();
  return {
    ...input.rule,
    id: `rule_promo_${input.rule.id.replace(/^rule_/u, "")}` as RuleId,
    tier: input.targetTier,
    scopeId: input.targetScopeId,
    promotedFromRuleId: input.rule.id,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}
