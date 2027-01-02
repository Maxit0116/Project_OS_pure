/**
 * Organization v2 — Blueprint → MissionClone provisioner.
 *
 * Handles spawn, Rule Diff Patch application, upward promotion proposals,
 * and isolated worktree metadata (does not mutate shared checkout).
 */
import {
  createCloneId,
  createDecisionCardId,
  createRuleId,
  type BlueprintId,
  type CharterRule,
  type CloneId,
  type DecisionCard,
  type MissionClone,
  type NextGenBotBlueprint,
  type PodId,
  type WorktreeBinding,
} from "../../contracts/organization-v2.js";
import {
  buildPromotionCandidate,
  diffCharterPatch,
  resolveCharter,
} from "./charter-resolve.js";
import type { OrganizationNextGenBridge } from "./next-gen-bridge.js";
import type { OrganizationV2Store } from "./store.js";

export type CloneProvisionerOptions = {
  store: OrganizationV2Store;
  bridge?: OrganizationNextGenBridge | undefined;
  now?: () => string;
  createCloneId?: () => CloneId;
  createRuleId?: () => ReturnType<typeof createRuleId>;
  createDecisionId?: () => ReturnType<typeof createDecisionCardId>;
};

export type ProvisionCloneInput = {
  blueprintId: BlueprintId;
  podId: PodId;
  missionPrompt: string;
  title?: string;
  worktree?:
    | (Partial<WorktreeBinding> &
        Pick<WorktreeBinding, "branchName" | "baseRef" | "repoRoot">)
    | undefined;
  ruleDiff?: CharterRule[];
  parentCloneId?: CloneId;
  budgetPolicy?: MissionClone["budgetPolicy"];
  deadlineAt?: string;
  /** When true, also bind / create Next-Gen SpecialistInstance via bridge. */
  bindNextGenInstance?: boolean;
  status?: MissionClone["status"];
};

export type ProvisionCloneResult = {
  clone: MissionClone;
  blueprint: NextGenBotBlueprint;
  appliedPatchRules: CharterRule[];
  rejectedPatchRules: CharterRule[];
  conflictDecisionCard?: DecisionCard | undefined;
};

export type ForkCloneInput = {
  parentCloneId: CloneId;
  missionPrompt: string;
  title?: string;
  ruleDiff?: CharterRule[];
  worktree?: ProvisionCloneInput["worktree"];
};

export type PromoteRuleInput = {
  ruleId: CharterRule["id"];
  /** Source clone that owns the patch rule (for audit). */
  cloneId: CloneId;
  targetTier: "org" | "pod" | "blueprint";
};

export class CloneProvisioner {
  private readonly store: OrganizationV2Store;
  private readonly bridge: OrganizationNextGenBridge | undefined;
  private readonly now: () => string;
  private readonly newCloneId: () => CloneId;
  private readonly newRuleId: () => ReturnType<typeof createRuleId>;
  private readonly newDecisionId: () => ReturnType<typeof createDecisionCardId>;

  constructor(options: CloneProvisionerOptions) {
    this.store = options.store;
    this.bridge = options.bridge;
    this.now = options.now ?? (() => new Date().toISOString());
    this.newCloneId = options.createCloneId ?? (() => createCloneId());
    this.newRuleId = options.createRuleId ?? (() => createRuleId());
    this.newDecisionId =
      options.createDecisionId ?? (() => createDecisionCardId());
  }

  provision(input: ProvisionCloneInput): ProvisionCloneResult {
    const timestamp = this.now();
    const org = this.store.requireOrganization();
    const blueprint = this.store.readBlueprint(input.blueprintId);
    if (!blueprint) {
      throw new Error(`Unknown blueprint: ${input.blueprintId}`);
    }
    const pod = this.store.readPod(input.podId);
    if (!pod) {
      throw new Error(`Unknown pod: ${input.podId}`);
    }

    const cloneId = this.newCloneId();
    const orgRules = this.store.readOrgRules();
    const podRules = this.store.readPodRules(pod.id);
    const blueprintRules = this.store.readBlueprintRules(blueprint.id);
    const baseResolved = resolveCharter({
      orgRules,
      podRules,
      blueprintRules,
      clonePatchRules: [],
    });

    const patchRules = (input.ruleDiff ?? []).map((rule) =>
      this.store.writeClonePatchRule({
        ...rule,
        id: rule.id?.startsWith("rule_") ? rule.id : this.newRuleId(),
        tier: "clone_patch",
        scopeId: cloneId,
        createdAt: rule.createdAt ?? timestamp,
        updatedAt: timestamp,
        schemaVersion: 1,
        enabled: rule.enabled ?? true,
      }),
    );

    const diff = diffCharterPatch({
      base: baseResolved,
      patchRules,
    });
    const applied = [
      ...diff.added,
      ...diff.replaced.map((entry) => entry.next),
    ];
    const rejected = diff.rejected.map((entry) => entry.rule);

    let conflictDecisionCard: DecisionCard | undefined;
    if (diff.conflicts.some((c) => c.requiresDecisionCard)) {
      conflictDecisionCard = this.store.writeDecision({
        schemaVersion: 1,
        id: this.newDecisionId(),
        orgId: org.id,
        podId: pod.id,
        cloneId,
        variant: "conflict",
        severity: "recommended",
        title: {
          en: "Rule Diff conflict",
          zh: "规则差分冲突",
        },
        body: {
          en: diff.conflicts.map((c) => c.reason).join("; "),
          zh: diff.conflicts.map((c) => c.reason).join("；"),
        },
        spotlight: {
          podId: pod.id,
          blueprintId: blueprint.id,
          cloneId,
        },
        actions: [
          { id: "accept", label: { en: "Accept", zh: "采纳" } },
          { id: "reject", label: { en: "Reject", zh: "驳回" } },
          { id: "ask_more", label: { en: "Ask more", zh: "追问" } },
        ],
        sourceRefs: diff.conflicts.map((c) => c.ruleId),
        status: "open",
        createdAt: timestamp,
      });
    }

    let boundBlueprint = blueprint;
    if (input.bindNextGenInstance && this.bridge) {
      const bound = this.bridge.createOrReuseInstance({
        orgBlueprint: blueprint,
        organization: org,
      });
      boundBlueprint = bound.blueprint;
    }

    const worktree = input.worktree
      ? {
          worktreeId:
            input.worktree.worktreeId ??
            `wt_${cloneId.replace(/^clone_/u, "")}`,
          branchName: input.worktree.branchName,
          baseRef: input.worktree.baseRef,
          repoRoot: input.worktree.repoRoot,
        }
      : undefined;

    const clone = this.store.writeClone({
      schemaVersion: 1,
      id: cloneId,
      orgId: org.id,
      podId: pod.id,
      blueprintId: boundBlueprint.id,
      title:
        input.title?.trim() ||
        input.missionPrompt.trim().slice(0, 80) ||
        `${boundBlueprint.zones.identity.displayName.en} clone`,
      missionPrompt: input.missionPrompt,
      status: input.status ?? (worktree ? "provisioning" : "draft"),
      ...(worktree ? { worktree } : {}),
      budgetPolicy: input.budgetPolicy ?? pod.budgetPolicy,
      ...(input.deadlineAt ? { deadlineAt: input.deadlineAt } : {}),
      clonePatchRuleIds: applied.map((r) => r.id),
      ...(input.parentCloneId ? { parentCloneId: input.parentCloneId } : {}),
      createdAt: timestamp,
      updatedAt: timestamp,
    });

    return {
      clone,
      blueprint: boundBlueprint,
      appliedPatchRules: applied,
      rejectedPatchRules: rejected,
      ...(conflictDecisionCard ? { conflictDecisionCard } : {}),
    };
  }

  fork(input: ForkCloneInput): ProvisionCloneResult {
    const parent = this.store.readClone(input.parentCloneId);
    if (!parent) {
      throw new Error(`Unknown parent clone: ${input.parentCloneId}`);
    }
    const parentPatches = this.store.readClonePatchRules(
      parent.clonePatchRuleIds,
    );
    const worktree =
      input.worktree ??
      (parent.worktree
        ? {
            ...parent.worktree,
            worktreeId: `wt_fork_${createCloneId().replace(/^clone_/u, "")}`,
            branchName: parent.worktree.branchName,
          }
        : undefined);

    return this.provision({
      blueprintId: parent.blueprintId,
      podId: parent.podId,
      missionPrompt: input.missionPrompt,
      title: input.title ?? `Fork of ${parent.title}`,
      ...(worktree ? { worktree } : {}),
      ruleDiff: input.ruleDiff ?? parentPatches,
      parentCloneId: parent.id,
      budgetPolicy: parent.budgetPolicy,
      bindNextGenInstance: Boolean(this.bridge),
      status: "provisioning",
    });
  }

  /**
   * Propose upward promotion of a successful clone-patch rule to Blueprint
   * (or pod/org). Returns an org_expansion DecisionCard — does NOT silently
   * write the upper charter.
   */
  proposeRulePromotion(input: PromoteRuleInput): DecisionCard {
    const clone = this.store.readClone(input.cloneId);
    if (!clone) {
      throw new Error(`Unknown clone: ${input.cloneId}`);
    }
    const rules = this.store.readClonePatchRules(clone.clonePatchRuleIds);
    const rule = rules.find((r) => r.id === input.ruleId);
    if (!rule) {
      throw new Error(`Rule ${input.ruleId} not found on clone ${input.cloneId}`);
    }

    const org = this.store.requireOrganization();
    const timestamp = this.now();
    let targetScopeId: CharterRule["scopeId"] = org.id;
    if (input.targetTier === "pod") targetScopeId = clone.podId;
    if (input.targetTier === "blueprint") targetScopeId = clone.blueprintId;

    const candidate = buildPromotionCandidate({
      rule,
      targetTier: input.targetTier,
      targetScopeId,
      now: timestamp,
    });

    return this.store.writeDecision({
      schemaVersion: 1,
      id: this.newDecisionId(),
      orgId: org.id,
      podId: clone.podId,
      cloneId: clone.id,
      variant: "org_expansion",
      severity: "recommended",
      title: {
        en: `Promote rule to ${input.targetTier}`,
        zh: `晋升规则到 ${input.targetTier}`,
      },
      body: {
        en: `Promote "${rule.statement}" → ${input.targetTier} as ${candidate.id}`,
        zh: `将「${rule.statement}」晋升到 ${input.targetTier}（${candidate.id}）`,
      },
      spotlight: {
        podId: clone.podId,
        blueprintId: clone.blueprintId,
        cloneId: clone.id,
      },
      actions: [
        { id: "accept", label: { en: "Promote", zh: "晋升" } },
        { id: "reject", label: { en: "Keep clone-local", zh: "保持分身局部" } },
        { id: "ask_more", label: { en: "Ask more", zh: "追问" } },
      ],
      sourceRefs: [rule.id, candidate.id, `tier:${input.targetTier}`],
      status: "open",
      createdAt: timestamp,
    });
  }

  /**
   * Apply an accepted promotion DecisionCard by writing the candidate rule
   * into the target charter tier.
   */
  applyAcceptedPromotion(card: DecisionCard): CharterRule | null {
    if (card.variant !== "org_expansion" || card.status !== "accepted") {
      return null;
    }
    const tierRef = card.sourceRefs?.find((r) => r.startsWith("tier:"));
    const candidateId = card.sourceRefs?.find((r) => r.startsWith("rule_promo_"));
    const sourceId = card.sourceRefs?.find(
      (r) => r.startsWith("rule_") && r !== candidateId,
    );
    if (!tierRef || !sourceId || !card.cloneId) return null;

    const tier = tierRef.replace(/^tier:/u, "") as "org" | "pod" | "blueprint";
    const clone = this.store.readClone(card.cloneId);
    if (!clone) return null;
    const source = this.store
      .readClonePatchRules(clone.clonePatchRuleIds)
      .find((r) => r.id === sourceId);
    if (!source) return null;

    const timestamp = this.now();
    const promoted = buildPromotionCandidate({
      rule: source,
      targetTier: tier,
      targetScopeId:
        tier === "org"
          ? clone.orgId
          : tier === "pod"
            ? clone.podId
            : clone.blueprintId,
      now: timestamp,
    });

    if (tier === "org") {
      const existing = this.store.readOrgRules();
      this.store.writeOrgRules([...existing, promoted]);
    } else if (tier === "pod") {
      const existing = this.store.readPodRules(clone.podId);
      this.store.writePodRules(clone.podId, [...existing, promoted]);
    } else {
      const existing = this.store.readBlueprintRules(clone.blueprintId);
      this.store.writeBlueprintRules(clone.blueprintId, [
        ...existing,
        promoted,
      ]);
    }
    return promoted;
  }
}

export function createCloneProvisioner(
  options: CloneProvisionerOptions,
): CloneProvisioner {
  return new CloneProvisioner(options);
}
