/**
 * Organization v2 — project durable backend state into the graph-track
 * OrganizationSnapshot shape expected by organizationV2Client.
 *
 * Backend remains the authority; this is a read-model adapter only.
 */
import { charterRuleFingerprint } from "./charter-resolve.js";
import type { OrganizationV2Store } from "./store.js";
import type { ExecutiveBriefing } from "./decision-bridge.js";
import type {
  CharterRule,
  DecisionCard,
  MissionClone,
  NextGenBotBlueprint,
  Organization,
} from "../../contracts/organization-v2.js";

export type OrgV2FrontendCharterRule = {
  id: CharterRule["id"];
  tier: CharterRule["tier"];
  kind: CharterRule["kind"];
  statement: string;
  overridePolicy: CharterRule["overridePolicy"];
  enabled: boolean;
  fingerprint: string;
};

export type OrganizationV2FrontendSnapshot = {
  id: Organization["id"];
  name: Organization["name"];
  defaultView: Organization["defaultView"];
  pods: Array<{
    id: string;
    name: { en: string; zh: string };
    description?: { en: string; zh: string };
    leadBotId: string;
    memberBlueprintIds: string[];
    activeCloneIds: string[];
    budget: {
      softTokenLimit: number;
      hardTokenLimit: number;
      usedTokens: number;
    };
    advisoryCount: number;
    colorToken?: string;
  }>;
  blueprints: Array<{
    id: string;
    podId: string;
    displayName: { en: string; zh: string };
    roleLabel: { en: string; zh: string };
    domainKind: string;
    trustTier: string;
    verifiedCredentialLabel: string;
    verifiedRuns: number;
    charterRuleCount: number;
    recentExperienceDelta: number;
    pendingAdvisorAlerts: number;
    skillIds: string[];
    privacyOptIn: boolean;
    passRate: number;
    experienceCount: number;
    oneSentencePrompt: { en: string; zh: string };
    versionLabel: string;
    charterRules: OrgV2FrontendCharterRule[];
    playbookLoops: Array<{
      id: string;
      name: { en: string; zh: string };
      stepCount: number;
    }>;
    experienceLedger: Array<{
      id: string;
      label: { en: string; zh: string };
      delta: number;
      atLabel: string;
    }>;
    historicalClones: Array<{
      id: string;
      title: string;
      outcome: "succeeded" | "failed" | "cancelled" | "archived";
      closedAtLabel: string;
    }>;
  }>;
  clones: Array<{
    id: string;
    podId: string;
    blueprintId: string;
    title: string;
    status: MissionClone["status"];
    loopBadge?: string;
    budget: {
      softTokenLimit: number;
      hardTokenLimit: number;
      usedTokens: number;
    };
    deadlineLabel?: string;
    workerStep: string;
    elapsedLabel: string;
    toolLog: Array<{ id: string; tsLabel: string; tool: string; summary: string }>;
    messages: Array<{
      id: string;
      role: "human" | "coordinator" | "system";
      text: string;
      createdAtLabel: string;
    }>;
    overrideRules: OrgV2FrontendCharterRule[];
    parentCloneId?: string;
  }>;
  decisions: Array<{
    id: DecisionCard["id"];
    variant: DecisionCard["variant"];
    severity: DecisionCard["severity"];
    title: DecisionCard["title"];
    body: DecisionCard["body"];
    recommendedOption: { en: string; zh: string };
    rationale: { en: string; zh: string };
    status: DecisionCard["status"];
    spotlight: DecisionCard["spotlight"];
    actions: Array<{ id: string; label: { en: string; zh: string } }>;
  }>;
  executiveBriefing: {
    summary: { en: string; zh: string };
    leadBotName: { en: string; zh: string };
  };
  orgRules: OrgV2FrontendCharterRule[];
  podRules: Record<string, OrgV2FrontendCharterRule[]>;
};

function projectRule(rule: CharterRule): OrgV2FrontendCharterRule {
  return {
    id: rule.id,
    tier: rule.tier,
    kind: rule.kind,
    statement: rule.statement,
    overridePolicy: rule.overridePolicy,
    enabled: rule.enabled,
    fingerprint: charterRuleFingerprint(rule),
  };
}

function elapsedLabel(clone: MissionClone, nowIso: string): string {
  const start = Date.parse(clone.createdAt);
  const end = Date.parse(nowIso);
  if (Number.isNaN(start) || Number.isNaN(end)) return "0m";
  const minutes = Math.max(0, Math.round((end - start) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  return `${Math.floor(minutes / 60)}h${minutes % 60}m`;
}

function projectDecision(card: DecisionCard) {
  const accept = card.actions.find((a) => a.id === "accept");
  return {
    id: card.id,
    variant: card.variant,
    severity: card.severity,
    title: card.title,
    body: card.body,
    recommendedOption: accept?.label ?? {
      en: "Review recommended option",
      zh: "审阅建议选项",
    },
    rationale: {
      en: card.body.en.slice(0, 280),
      zh: card.body.zh.slice(0, 280),
    },
    status: card.status,
    spotlight: card.spotlight,
    actions: card.actions.map((action) => ({
      id: action.id,
      label: action.label,
    })),
  };
}

function findPodIdForBlueprint(
  store: OrganizationV2Store,
  blueprint: NextGenBotBlueprint,
): string {
  const pods = store.listPods();
  const owning = pods.find(
    (pod) =>
      pod.leadBotId === blueprint.id ||
      pod.memberBlueprintIds.includes(blueprint.id),
  );
  return owning?.id ?? pods[0]?.id ?? "pod_engineering";
}

export function projectOrganizationSnapshot(input: {
  store: OrganizationV2Store;
  briefing?: ExecutiveBriefing;
  now?: () => string;
}): OrganizationV2FrontendSnapshot {
  const now = input.now?.() ?? new Date().toISOString();
  const org = input.store.requireOrganization();
  const pods = input.store.listPods();
  const blueprints = input.store.listBlueprints();
  const clones = input.store.listClones();
  const decisions = input.store.listDecisions();
  const orgRules = input.store.readOrgRules().map(projectRule);

  const podRules: Record<string, OrgV2FrontendCharterRule[]> = {};
  for (const pod of pods) {
    podRules[pod.id] = input.store.readPodRules(pod.id).map(projectRule);
  }

  const projectedPods = pods.map((pod) => {
    const memberClones = clones.filter((c) => c.podId === pod.id);
    const usedTokens = memberClones.reduce(
      (sum, clone) => sum + (clone.tokenUsage?.total ?? 0),
      0,
    );
    return {
      id: pod.id,
      name: pod.name,
      ...(pod.description ? { description: pod.description } : {}),
      leadBotId: pod.leadBotId,
      memberBlueprintIds: pod.memberBlueprintIds,
      activeCloneIds: pod.activeCloneIds.length
        ? pod.activeCloneIds
        : memberClones
            .filter(
              (c) =>
                !["succeeded", "failed", "cancelled", "archived"].includes(
                  c.status,
                ),
            )
            .map((c) => c.id),
      budget: {
        softTokenLimit: pod.budgetPolicy.softTokenLimit,
        hardTokenLimit: pod.budgetPolicy.hardTokenLimit,
        usedTokens,
      },
      advisoryCount: decisions.filter(
        (d) => d.status === "open" && d.podId === pod.id,
      ).length,
      ...(pod.layout?.colorToken
        ? { colorToken: pod.layout.colorToken }
        : {}),
    };
  });

  const projectedBlueprints = blueprints.map((bp) => {
    const rules = input.store.readBlueprintRules(bp.id).map(projectRule);
    const historical = clones
      .filter(
        (c) =>
          c.blueprintId === bp.id &&
          ["succeeded", "failed", "cancelled", "archived"].includes(c.status),
      )
      .map((c) => ({
        id: c.id,
        title: c.title,
        outcome: c.status as
          | "succeeded"
          | "failed"
          | "cancelled"
          | "archived",
        closedAtLabel: (c.closedAt ?? c.updatedAt).slice(0, 16),
      }));
    const podId = findPodIdForBlueprint(input.store, bp);
    return {
      id: bp.id,
      podId,
      displayName: bp.zones.identity.displayName,
      roleLabel: bp.zones.identity.roleLabel,
      domainKind: bp.zones.identity.domainKind,
      trustTier: bp.zones.credentials.trustTier ?? "sandbox_only",
      verifiedCredentialLabel: bp.zones.credentials.trackRecordAgentId
        ? "Pass@1"
        : "Unverified",
      verifiedRuns: historical.filter((h) => h.outcome === "succeeded").length,
      charterRuleCount: rules.length,
      recentExperienceDelta: 0,
      pendingAdvisorAlerts: decisions.filter(
        (d) =>
          d.status === "open" &&
          d.variant === "advisory" &&
          d.spotlight.blueprintId === bp.id,
      ).length,
      skillIds: bp.zones.capabilities.skillIds,
      privacyOptIn: false,
      passRate:
        historical.length === 0
          ? 0
          : historical.filter((h) => h.outcome === "succeeded").length /
            historical.length,
      experienceCount: 0,
      oneSentencePrompt: {
        en: bp.oneSentencePrompt,
        zh: bp.oneSentencePrompt,
      },
      versionLabel: bp.specialistBlueprintVersion ?? "1.0.0",
      charterRules: rules,
      playbookLoops: input.store
        .listPlaybookLoops()
        .filter((loop) => bp.zones.capabilities.playbookIds.includes(loop.id))
        .map((loop) => ({
          id: loop.id,
          name: loop.name,
          stepCount: loop.steps.length,
        })),
      experienceLedger: [],
      historicalClones: historical,
    };
  });

  const projectedClones = clones.map((clone) => {
    const overrideRules = input.store
      .readClonePatchRules(clone.clonePatchRuleIds)
      .map(projectRule);
    const loopBadge =
      clone.status === "running"
        ? "Loop"
        : clone.status === "awaiting_human"
          ? "Gate"
          : undefined;
    return {
      id: clone.id,
      podId: clone.podId,
      blueprintId: clone.blueprintId,
      title: clone.title,
      status: clone.status,
      ...(loopBadge ? { loopBadge } : {}),
      budget: {
        softTokenLimit: clone.budgetPolicy.softTokenLimit,
        hardTokenLimit: clone.budgetPolicy.hardTokenLimit,
        usedTokens: clone.tokenUsage?.total ?? 0,
      },
      ...(clone.deadlineAt
        ? { deadlineLabel: clone.deadlineAt.slice(0, 16) }
        : {}),
      workerStep:
        clone.status === "paused"
          ? "Paused on budget/deadline"
          : clone.status === "awaiting_human"
            ? "Awaiting human decision"
            : clone.status === "provisioning"
              ? "Provisioning clone workspace"
              : "Executing mission",
      elapsedLabel: elapsedLabel(clone, now),
      toolLog: [] as Array<{
        id: string;
        tsLabel: string;
        tool: string;
        summary: string;
      }>,
      messages: [
        {
          id: `msg_${clone.id}_mission`,
          role: "coordinator" as const,
          text: clone.missionPrompt,
          createdAtLabel: clone.createdAt.slice(11, 16) || "now",
        },
      ],
      overrideRules,
      ...(clone.parentCloneId ? { parentCloneId: clone.parentCloneId } : {}),
    };
  });

  const briefing = input.briefing;
  const leadBot = blueprints.find(
    (bp) => bp.id === pods[0]?.leadBotId,
  );

  return {
    id: org.id,
    name: org.name,
    defaultView: org.defaultView,
    pods: projectedPods,
    blueprints: projectedBlueprints,
    clones: projectedClones,
    decisions: decisions.map(projectDecision),
    executiveBriefing: {
      summary: briefing?.summary ?? {
        en: "Organization ready",
        zh: "组织就绪",
      },
      leadBotName: leadBot?.zones.identity.displayName ?? {
        en: "Lead Bot",
        zh: "主理 Bot",
      },
    },
    orgRules,
    podRules,
  };
}

export function projectSteerAckForFrontend(input: {
  class: string;
  eventId: string;
  forkedClone?: MissionClone;
  decisionCard?: DecisionCard;
  badge?: string;
}): {
  class: string;
  eventId: string;
  forkedClone?: ReturnType<typeof projectOrganizationSnapshot>["clones"][number];
  decisionCard?: ReturnType<typeof projectOrganizationSnapshot>["decisions"][number];
  ackLabel: "hot_injected" | "queued_next" | "forked_parallel" | "conflict";
} {
  const ackLabel =
    input.class === "conflict_gate"
      ? "conflict"
      : input.class === "auto_fork"
        ? "forked_parallel"
        : input.class === "live_steer"
          ? "hot_injected"
          : "queued_next";
  return {
    class: input.class,
    eventId: input.eventId,
    ackLabel,
    ...(input.decisionCard
      ? { decisionCard: projectDecision(input.decisionCard) }
      : {}),
  };
}
