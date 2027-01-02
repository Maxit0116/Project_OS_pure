/**
 * Organization v2 disk store — authoritative state under
 * `.projectos/organization-v2/`.
 *
 * Clean-slate: does not write Org v2 authority into legacy workforce /
 * specialist / loop-graph paths. Legacy agent-definitions may be imported
 * one-shot (read-only) without failing empty-org init.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  appendFileSync,
  unlinkSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";

import {
  createDurableFilePersistencePrimitives,
  writeDurableTextReplacing,
} from "../../persistence/durable-file.js";
import {
  BlackboardEntrySchema,
  CharterRuleSchema,
  DecisionCardSchema,
  DepartmentPodSchema,
  EphemeralWarRoomSchema,
  MissionCloneSchema,
  NextGenBotBlueprintSchema,
  OrganizationSchema,
  OrganizationV2IndexSchema,
  PlaybookLoopSchema,
  ArtifactContractSchema,
  VerificationGateSchema,
  SteeringEventSchema,
  DEFAULT_ORG_BUDGET_POLICY,
  DEFAULT_POD_BUDGET_POLICY,
  DEFAULT_PRIVACY_BOUNDARY,
  type BlackboardEntry,
  type CharterRule,
  type DecisionCard,
  type DepartmentPod,
  type EphemeralWarRoom,
  type MissionClone,
  type NextGenBotBlueprint,
  type Organization,
  type OrganizationV2Index,
  type PlaybookLoop,
  type ArtifactContract,
  type VerificationGate,
  type SteeringEvent,
  type OrgId,
  type PodId,
  type BlueprintId,
  type CloneId,
  type RuleId,
  type DecisionCardId,
  type WarRoomId,
  type ContractId,
  type GateId,
  type PlaybookLoopId,
  type BlackboardEntryId,
  type IsoTimestamp,
} from "../../contracts/organization-v2.js";

const persistence = createDurableFilePersistencePrimitives();

export const ORG_V2_ROOT_REL = join(".projectos", "organization-v2");

export type OrgV2StoreOptions = {
  workspaceRoot: string;
  projectId?: string;
  orgName?: { en: string; zh: string };
  now?: () => IsoTimestamp;
  /** When false, skip one-shot legacy importer (default true). */
  importLegacyWorkforce?: boolean;
};

export type LegacyWorkforceImportResult = {
  attempted: number;
  imported: number;
  skipped: number;
  errors: Array<{ path: string; reason: string }>;
  blueprints: NextGenBotBlueprint[];
};

function nowIso(now?: () => IsoTimestamp): IsoTimestamp {
  return now?.() ?? new Date().toISOString();
}

function writeJsonAtomic(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeDurableTextReplacing(
    path,
    `${JSON.stringify(value, null, 2)}\n`,
    persistence,
  );
}

function readJsonFile<T>(
  path: string,
  parse: (raw: unknown) => T,
): T | null {
  if (!existsSync(path)) return null;
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
    return parse(raw);
  } catch {
    return null;
  }
}

function listJsonFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  try {
    return readdirSync(dir)
      .filter((name) => name.endsWith(".json"))
      .map((name) => join(dir, name));
  } catch {
    return [];
  }
}

function slugify(input: string, fallback: string): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/gu, "_")
    .replace(/^_+|_+$/gu, "")
    .slice(0, 48);
  return cleaned || fallback;
}

export function orgV2Root(workspaceRoot: string): string {
  return join(workspaceRoot, ORG_V2_ROOT_REL);
}

export function ensureOrgV2Layout(workspaceRoot: string): string {
  const root = orgV2Root(workspaceRoot);
  const dirs = [
    root,
    join(root, "pods"),
    join(root, "blueprints"),
    join(root, "clones"),
    join(root, "charters"),
    join(root, "charters", "pods"),
    join(root, "charters", "blueprints"),
    join(root, "playbooks"),
    join(root, "blackboard"),
    join(root, "contracts"),
    join(root, "gates"),
    join(root, "decisions"),
    join(root, "war-rooms"),
    join(root, "steering"),
  ];
  for (const dir of dirs) {
    mkdirSync(dir, { recursive: true });
  }
  return root;
}

function defaultEngineeringBlueprint(
  orgId: OrgId,
  timestamp: IsoTimestamp,
): NextGenBotBlueprint {
  return NextGenBotBlueprintSchema.parse({
    schemaVersion: 1,
    id: "nbp_project_os_engineer",
    orgId,
    specialistBlueprintId: "coding_senior_specialist",
    specialistBlueprintVersion: "1.0.0",
    zones: {
      identity: {
        displayName: {
          en: "Project OS Engineer",
          zh: "Project OS 工程师",
        },
        domainKind: "software_engineering",
        roleLabel: {
          en: "Full-stack systems engineer",
          zh: "全栈系统工程师",
        },
      },
      capabilities: {
        skillIds: ["repo-navigation", "diff-verifier"],
        mcpServerIds: [],
        objectiveVerifierKinds: ["compile", "unit_test", "diff_verifier"],
        playbookIds: ["pb_coding_core"],
      },
      credentials: {
        trustTier: "emerging",
      },
      charter: {
        defaultRuleIds: [],
        rigorDefault: "mvp",
      },
    },
    oneSentencePrompt:
      "You are Project OS Engineer: ship verified, reviewable changes across agent and graph tracks without poisoning shared context.",
    evolutionChannel: "official_curated",
    createdAt: timestamp,
    updatedAt: timestamp,
  });
}

function defaultEngineeringPod(
  orgId: OrgId,
  leadBotId: BlueprintId,
  timestamp: IsoTimestamp,
): DepartmentPod {
  return DepartmentPodSchema.parse({
    schemaVersion: 1,
    id: "pod_engineering",
    orgId,
    name: { en: "Engineering", zh: "工程舱" },
    description: {
      en: "Default Engineering Pod for Next-Gen Bot clones.",
      zh: "默认工程舱，承载 Next-Gen Bot 任务分身。",
    },
    leadBotId,
    protocolTemplate: "verify_then_merge",
    budgetPolicy: DEFAULT_POD_BUDGET_POLICY,
    memberBlueprintIds: [leadBotId],
    activeCloneIds: [],
    playbookLoopIds: [],
    layout: { x: 0, y: 0, colorToken: "engineering" },
    createdAt: timestamp,
    updatedAt: timestamp,
  });
}

function defaultOrganization(
  projectId: string,
  orgName: { en: string; zh: string },
  timestamp: IsoTimestamp,
): Organization {
  const orgId = `org_${slugify(projectId, "project_os")}` as OrgId;
  return OrganizationSchema.parse({
    schemaVersion: 1,
    id: orgId,
    projectId,
    name: orgName,
    defaultView: "command_map",
    budgetPolicy: DEFAULT_ORG_BUDGET_POLICY,
    privacy: DEFAULT_PRIVACY_BOUNDARY,
    podIds: ["pod_engineering"],
    experienceTeamOrgId: orgId,
    createdAt: timestamp,
    updatedAt: timestamp,
  });
}

/**
 * Read-only one-shot importer for legacy `.projectos/agent-definitions/*.json`.
 * Never throws for missing/corrupt files — returns a structured result.
 */
export function importLegacyWorkforceDefinitions(input: {
  workspaceRoot: string;
  orgId: OrgId;
  now?: () => IsoTimestamp;
}): LegacyWorkforceImportResult {
  const dir = join(input.workspaceRoot, ".projectos", "agent-definitions");
  const result: LegacyWorkforceImportResult = {
    attempted: 0,
    imported: 0,
    skipped: 0,
    errors: [],
    blueprints: [],
  };
  if (!existsSync(dir)) {
    return result;
  }

  const timestamp = nowIso(input.now);
  let files: string[] = [];
  try {
    files = readdirSync(dir).filter((name) => name.endsWith(".json"));
  } catch (error) {
    result.errors.push({
      path: dir,
      reason: error instanceof Error ? error.message : String(error),
    });
    return result;
  }

  for (const file of files) {
    const path = join(dir, file);
    result.attempted += 1;
    try {
      const raw = JSON.parse(readFileSync(path, "utf8")) as Record<
        string,
        unknown
      >;
      const definitionId =
        typeof raw.definitionId === "string"
          ? raw.definitionId
          : basename(file, ".json");
      const config =
        raw.config && typeof raw.config === "object"
          ? (raw.config as Record<string, unknown>)
          : {};
      const displayName =
        typeof config.displayName === "string" && config.displayName.trim()
          ? config.displayName.trim()
          : definitionId;
      const role =
        typeof config.role === "string" && config.role.trim()
          ? config.role.trim()
          : "Specialist";
      const instructions =
        typeof config.instructions === "string" ? config.instructions : "";
      const skillIds = Array.isArray(config.skillIds)
        ? config.skillIds.filter((v): v is string => typeof v === "string")
        : [];
      const mcpServerIds = Array.isArray(config.mcpServerIds)
        ? config.mcpServerIds.filter((v): v is string => typeof v === "string")
        : [];
      const playbookIds = Array.isArray(config.playbookIds)
        ? config.playbookIds.filter((v): v is string => typeof v === "string")
        : [];

      const kind =
        typeof config.kind === "string" ? config.kind : "pool_lane";
      if (kind !== "workforce" && kind !== "specialist") {
        result.skipped += 1;
        continue;
      }

      const blueprintId =
        `nbp_legacy_${slugify(definitionId, "agent")}` as BlueprintId;
      const blueprint = NextGenBotBlueprintSchema.parse({
        schemaVersion: 1,
        id: blueprintId,
        orgId: input.orgId,
        legacyWorkforceDefinitionId: definitionId,
        zones: {
          identity: {
            displayName: { en: displayName, zh: displayName },
            domainKind: "general_domain",
            roleLabel: { en: role, zh: role },
          },
          capabilities: {
            skillIds,
            mcpServerIds,
            objectiveVerifierKinds: ["human_review"],
            playbookIds,
          },
          credentials: {},
          charter: {
            defaultRuleIds: [],
            rigorDefault: "mvp",
          },
        },
        oneSentencePrompt:
          instructions.trim().slice(0, 4_000) ||
          `Legacy workforce import of ${displayName}.`,
        evolutionChannel: "private_nurtured",
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      result.blueprints.push(blueprint);
      result.imported += 1;
    } catch (error) {
      result.skipped += 1;
      result.errors.push({
        path,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return result;
}

export class OrganizationV2Store {
  readonly workspaceRoot: string;
  readonly root: string;
  private readonly now: () => IsoTimestamp;

  constructor(options: OrgV2StoreOptions) {
    this.workspaceRoot = options.workspaceRoot;
    this.root = ensureOrgV2Layout(options.workspaceRoot);
    this.now = options.now ?? (() => new Date().toISOString());

    const existing = this.readOrganization();
    if (!existing) {
      this.initializeEmptyOrg(options);
    } else if (options.importLegacyWorkforce !== false) {
      // No-op when already initialized — importer is one-shot at empty init.
    }
  }

  private initializeEmptyOrg(options: OrgV2StoreOptions): void {
    const timestamp = this.now();
    const projectId = options.projectId ?? basename(this.workspaceRoot);
    const orgName = options.orgName ?? {
      en: projectId,
      zh: projectId,
    };
    const org = defaultOrganization(projectId, orgName, timestamp);
    const blueprint = defaultEngineeringBlueprint(org.id, timestamp);
    const pod = defaultEngineeringPod(org.id, blueprint.id, timestamp);

    this.writeOrganization(org);
    this.writeBlueprint(blueprint);
    this.writePod(pod);
    writeJsonAtomic(join(this.root, "charters", "org-rules.json"), []);
    this.rebuildIndex();

    if (options.importLegacyWorkforce !== false) {
      const imported = importLegacyWorkforceDefinitions({
        workspaceRoot: this.workspaceRoot,
        orgId: org.id,
        now: this.now,
      });
      for (const bp of imported.blueprints) {
        this.writeBlueprint(bp);
        const currentPod = this.readPod(pod.id);
        if (currentPod && !currentPod.memberBlueprintIds.includes(bp.id)) {
          this.writePod({
            ...currentPod,
            memberBlueprintIds: [...currentPod.memberBlueprintIds, bp.id],
            updatedAt: this.now(),
          });
        }
      }
      this.rebuildIndex();
    }
  }

  // ---- Organization ------------------------------------------------------------

  organizationPath(): string {
    return join(this.root, "org.json");
  }

  readOrganization(): Organization | null {
    return readJsonFile(this.organizationPath(), (raw) =>
      OrganizationSchema.parse(raw),
    );
  }

  requireOrganization(): Organization {
    const org = this.readOrganization();
    if (!org) {
      throw new Error("Organization v2 org.json missing after initialization");
    }
    return org;
  }

  writeOrganization(org: Organization): Organization {
    const normalized = OrganizationSchema.parse({
      ...org,
      updatedAt: this.now(),
    });
    writeJsonAtomic(this.organizationPath(), normalized);
    this.rebuildIndex();
    return normalized;
  }

  // ---- Pods -------------------------------------------------------------------

  podPath(podId: PodId): string {
    return join(this.root, "pods", `${podId}.json`);
  }

  readPod(podId: PodId): DepartmentPod | null {
    return readJsonFile(this.podPath(podId), (raw) =>
      DepartmentPodSchema.parse(raw),
    );
  }

  listPods(): DepartmentPod[] {
    return listJsonFiles(join(this.root, "pods"))
      .map((path) =>
        readJsonFile(path, (raw) => DepartmentPodSchema.parse(raw)),
      )
      .filter((v): v is DepartmentPod => v !== null);
  }

  writePod(pod: DepartmentPod): DepartmentPod {
    const normalized = DepartmentPodSchema.parse({
      ...pod,
      updatedAt: this.now(),
    });
    writeJsonAtomic(this.podPath(normalized.id), normalized);
    const org = this.requireOrganization();
    if (!org.podIds.includes(normalized.id)) {
      this.writeOrganization({
        ...org,
        podIds: [...org.podIds, normalized.id],
      });
    } else {
      this.rebuildIndex();
    }
    return normalized;
  }

  // ---- Blueprints -------------------------------------------------------------

  blueprintPath(blueprintId: BlueprintId): string {
    return join(this.root, "blueprints", `${blueprintId}.json`);
  }

  readBlueprint(blueprintId: BlueprintId): NextGenBotBlueprint | null {
    return readJsonFile(this.blueprintPath(blueprintId), (raw) =>
      NextGenBotBlueprintSchema.parse(raw),
    );
  }

  listBlueprints(): NextGenBotBlueprint[] {
    return listJsonFiles(join(this.root, "blueprints"))
      .map((path) =>
        readJsonFile(path, (raw) => NextGenBotBlueprintSchema.parse(raw)),
      )
      .filter((v): v is NextGenBotBlueprint => v !== null);
  }

  writeBlueprint(blueprint: NextGenBotBlueprint): NextGenBotBlueprint {
    const normalized = NextGenBotBlueprintSchema.parse({
      ...blueprint,
      updatedAt: this.now(),
    });
    writeJsonAtomic(this.blueprintPath(normalized.id), normalized);
    this.rebuildIndex();
    return normalized;
  }

  // ---- Clones -----------------------------------------------------------------

  clonePath(cloneId: CloneId): string {
    return join(this.root, "clones", `${cloneId}.json`);
  }

  readClone(cloneId: CloneId): MissionClone | null {
    return readJsonFile(this.clonePath(cloneId), (raw) =>
      MissionCloneSchema.parse(raw),
    );
  }

  listClones(filter?: {
    podId?: PodId;
    status?: MissionClone["status"] | MissionClone["status"][];
  }): MissionClone[] {
    const statuses = filter?.status
      ? Array.isArray(filter.status)
        ? new Set(filter.status)
        : new Set([filter.status])
      : null;
    return listJsonFiles(join(this.root, "clones"))
      .map((path) =>
        readJsonFile(path, (raw) => MissionCloneSchema.parse(raw)),
      )
      .filter((v): v is MissionClone => v !== null)
      .filter((clone) => {
        if (filter?.podId && clone.podId !== filter.podId) return false;
        if (statuses && !statuses.has(clone.status)) return false;
        return true;
      });
  }

  writeClone(clone: MissionClone): MissionClone {
    const normalized = MissionCloneSchema.parse({
      ...clone,
      updatedAt: this.now(),
    });
    writeJsonAtomic(this.clonePath(normalized.id), normalized);

    const pod = this.readPod(normalized.podId);
    if (pod) {
      const active = new Set(pod.activeCloneIds);
      const isActive = ![
        "succeeded",
        "failed",
        "cancelled",
        "archived",
      ].includes(normalized.status);
      if (isActive) active.add(normalized.id);
      else active.delete(normalized.id);
      if (
        active.size !== pod.activeCloneIds.length ||
        [...active].some((id) => !pod.activeCloneIds.includes(id))
      ) {
        this.writePod({
          ...pod,
          activeCloneIds: [...active],
        });
      } else {
        this.rebuildIndex();
      }
    } else {
      this.rebuildIndex();
    }
    return normalized;
  }

  // ---- Charter rules ----------------------------------------------------------

  orgRulesPath(): string {
    return join(this.root, "charters", "org-rules.json");
  }

  podRulesPath(podId: PodId): string {
    return join(this.root, "charters", "pods", `${podId}.json`);
  }

  blueprintRulesPath(blueprintId: BlueprintId): string {
    return join(this.root, "charters", "blueprints", `${blueprintId}.json`);
  }

  private readRuleArray(path: string): CharterRule[] {
    if (!existsSync(path)) return [];
    try {
      const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
      if (!Array.isArray(raw)) return [];
      return raw
        .map((item) => {
          try {
            return CharterRuleSchema.parse(item);
          } catch {
            return null;
          }
        })
        .filter((v): v is CharterRule => v !== null);
    } catch {
      return [];
    }
  }

  readOrgRules(): CharterRule[] {
    return this.readRuleArray(this.orgRulesPath());
  }

  writeOrgRules(rules: CharterRule[]): CharterRule[] {
    const normalized = rules.map((r) => CharterRuleSchema.parse(r));
    writeJsonAtomic(this.orgRulesPath(), normalized);
    return normalized;
  }

  readPodRules(podId: PodId): CharterRule[] {
    return this.readRuleArray(this.podRulesPath(podId));
  }

  writePodRules(podId: PodId, rules: CharterRule[]): CharterRule[] {
    const normalized = rules.map((r) => CharterRuleSchema.parse(r));
    writeJsonAtomic(this.podRulesPath(podId), normalized);
    return normalized;
  }

  readBlueprintRules(blueprintId: BlueprintId): CharterRule[] {
    return this.readRuleArray(this.blueprintRulesPath(blueprintId));
  }

  writeBlueprintRules(
    blueprintId: BlueprintId,
    rules: CharterRule[],
  ): CharterRule[] {
    const normalized = rules.map((r) => CharterRuleSchema.parse(r));
    writeJsonAtomic(this.blueprintRulesPath(blueprintId), normalized);
    return normalized;
  }

  /**
   * Clone-patch rules are embedded via MissionClone.clonePatchRuleIds and
   * stored as individual rule files under charters/clones/ for auditability.
   */
  cloneRulePath(ruleId: RuleId): string {
    return join(this.root, "charters", "clones", `${ruleId}.json`);
  }

  readClonePatchRules(ruleIds: readonly RuleId[]): CharterRule[] {
    mkdirSync(join(this.root, "charters", "clones"), { recursive: true });
    return ruleIds
      .map((id) =>
        readJsonFile(this.cloneRulePath(id), (raw) =>
          CharterRuleSchema.parse(raw),
        ),
      )
      .filter((v): v is CharterRule => v !== null);
  }

  writeClonePatchRule(rule: CharterRule): CharterRule {
    mkdirSync(join(this.root, "charters", "clones"), { recursive: true });
    const normalized = CharterRuleSchema.parse({
      ...rule,
      updatedAt: this.now(),
    });
    writeJsonAtomic(this.cloneRulePath(normalized.id), normalized);
    return normalized;
  }

  // ---- Decisions / Steering / misc -------------------------------------------

  decisionPath(id: DecisionCardId): string {
    return join(this.root, "decisions", `${id}.json`);
  }

  readDecision(id: DecisionCardId): DecisionCard | null {
    return readJsonFile(this.decisionPath(id), (raw) =>
      DecisionCardSchema.parse(raw),
    );
  }

  listDecisions(filter?: { status?: DecisionCard["status"] }): DecisionCard[] {
    return listJsonFiles(join(this.root, "decisions"))
      .map((path) =>
        readJsonFile(path, (raw) => DecisionCardSchema.parse(raw)),
      )
      .filter((v): v is DecisionCard => v !== null)
      .filter((card) =>
        filter?.status ? card.status === filter.status : true,
      );
  }

  writeDecision(card: DecisionCard): DecisionCard {
    const normalized = DecisionCardSchema.parse(card);
    writeJsonAtomic(this.decisionPath(normalized.id), normalized);
    this.rebuildIndex();
    return normalized;
  }

  steeringLogPath(cloneId: CloneId): string {
    return join(this.root, "steering", `${cloneId}.jsonl`);
  }

  appendSteeringEvent(event: SteeringEvent): SteeringEvent {
    const normalized = SteeringEventSchema.parse(event);
    mkdirSync(dirname(this.steeringLogPath(normalized.cloneId)), {
      recursive: true,
    });
    appendFileSync(
      this.steeringLogPath(normalized.cloneId),
      `${JSON.stringify(normalized)}\n`,
      "utf8",
    );
    return normalized;
  }

  listSteeringEvents(cloneId: CloneId): SteeringEvent[] {
    const path = this.steeringLogPath(cloneId);
    if (!existsSync(path)) return [];
    try {
      return readFileSync(path, "utf8")
        .split("\n")
        .filter((line) => line.trim().length > 0)
        .map((line) => {
          try {
            return SteeringEventSchema.parse(JSON.parse(line));
          } catch {
            return null;
          }
        })
        .filter((v): v is SteeringEvent => v !== null);
    } catch {
      return [];
    }
  }

  writePlaybook(loop: PlaybookLoop): PlaybookLoop {
    const normalized = PlaybookLoopSchema.parse({
      ...loop,
      updatedAt: this.now(),
    });
    writeJsonAtomic(
      join(this.root, "playbooks", `${normalized.id}.json`),
      normalized,
    );
    return normalized;
  }

  listPlaybookLoops(filter?: { podId?: PodId }): PlaybookLoop[] {
    return listJsonFiles(join(this.root, "playbooks"))
      .map((path) =>
        readJsonFile(path, (raw) => PlaybookLoopSchema.parse(raw)),
      )
      .filter((v): v is PlaybookLoop => v !== null)
      .filter((loop) =>
        filter?.podId ? loop.podId === filter.podId : true,
      );
  }

  /**
   * Persist a clean decision-thread message for a clone (no shared worker chat).
   */
  appendDecisionThreadMessage(
    cloneId: CloneId,
    message: {
      id?: string;
      role: "human" | "coordinator" | "system";
      text: string;
      steeringClass?: string;
      decisionCardId?: DecisionCardId;
    },
  ): {
    id: string;
    role: "human" | "coordinator" | "system";
    text: string;
    createdAt: IsoTimestamp;
    steeringClass?: string;
    decisionCardId?: DecisionCardId;
  } {
    const dir = join(this.root, "decision-threads");
    mkdirSync(dir, { recursive: true });
    const path = join(dir, `${cloneId}.jsonl`);
    const entry = {
      id: message.id ?? `msg_${Date.now().toString(36)}`,
      role: message.role,
      text: message.text,
      createdAt: this.now(),
      ...(message.steeringClass
        ? { steeringClass: message.steeringClass }
        : {}),
      ...(message.decisionCardId
        ? { decisionCardId: message.decisionCardId }
        : {}),
    };
    appendFileSync(path, `${JSON.stringify(entry)}\n`, "utf8");
    return entry;
  }

  listDecisionThreadMessages(cloneId: CloneId): Array<{
    id: string;
    role: "human" | "coordinator" | "system";
    text: string;
    createdAt: IsoTimestamp;
    steeringClass?: string;
    decisionCardId?: DecisionCardId;
  }> {
    const path = join(this.root, "decision-threads", `${cloneId}.jsonl`);
    if (!existsSync(path)) return [];
    try {
      return readFileSync(path, "utf8")
        .split("\n")
        .filter((line) => line.trim().length > 0)
        .map((line) => {
          try {
            return JSON.parse(line) as {
              id: string;
              role: "human" | "coordinator" | "system";
              text: string;
              createdAt: IsoTimestamp;
              steeringClass?: string;
              decisionCardId?: DecisionCardId;
            };
          } catch {
            return null;
          }
        })
        .filter(
          (
            v,
          ): v is {
            id: string;
            role: "human" | "coordinator" | "system";
            text: string;
            createdAt: IsoTimestamp;
            steeringClass?: string;
            decisionCardId?: DecisionCardId;
          } => v !== null,
        );
    } catch {
      return [];
    }
  }

  blackboardPath(id: BlackboardEntryId): string {
    return join(this.root, "blackboard", `${id}.json`);
  }

  readBlackboardEntry(id: BlackboardEntryId): BlackboardEntry | null {
    return readJsonFile(this.blackboardPath(id), (raw) =>
      BlackboardEntrySchema.parse(raw),
    );
  }

  listBlackboardEntries(filter?: {
    orgId?: OrgId;
    podId?: PodId;
    keyPrefix?: string;
  }): BlackboardEntry[] {
    return listJsonFiles(join(this.root, "blackboard"))
      .map((path) =>
        readJsonFile(path, (raw) => BlackboardEntrySchema.parse(raw)),
      )
      .filter((v): v is BlackboardEntry => v !== null)
      .filter((entry) => {
        if (filter?.orgId && entry.orgId !== filter.orgId) return false;
        if (filter?.podId && entry.podId !== filter.podId) return false;
        if (
          filter?.keyPrefix &&
          !entry.key.startsWith(filter.keyPrefix)
        ) {
          return false;
        }
        return true;
      });
  }

  writeBlackboardEntry(entry: BlackboardEntry): BlackboardEntry {
    const normalized = BlackboardEntrySchema.parse({
      ...entry,
      updatedAt: this.now(),
    });
    writeJsonAtomic(this.blackboardPath(normalized.id), normalized);
    return normalized;
  }

  deleteBlackboardEntry(id: BlackboardEntryId): boolean {
    const path = this.blackboardPath(id);
    if (!existsSync(path)) return false;
    try {
      unlinkSync(path);
      return true;
    } catch {
      return false;
    }
  }

  contractPath(id: ContractId): string {
    return join(this.root, "contracts", `${id}.json`);
  }

  readArtifactContract(id: ContractId): ArtifactContract | null {
    return readJsonFile(this.contractPath(id), (raw) =>
      ArtifactContractSchema.parse(raw),
    );
  }

  listArtifactContracts(filter?: {
    orgId?: OrgId;
    status?: ArtifactContract["status"];
  }): ArtifactContract[] {
    return listJsonFiles(join(this.root, "contracts"))
      .map((path) =>
        readJsonFile(path, (raw) => ArtifactContractSchema.parse(raw)),
      )
      .filter((v): v is ArtifactContract => v !== null)
      .filter((contract) => {
        if (filter?.orgId && contract.orgId !== filter.orgId) return false;
        if (filter?.status && contract.status !== filter.status) return false;
        return true;
      });
  }

  writeArtifactContract(contract: ArtifactContract): ArtifactContract {
    const normalized = ArtifactContractSchema.parse({
      ...contract,
      updatedAt: this.now(),
    });
    writeJsonAtomic(this.contractPath(normalized.id), normalized);
    return normalized;
  }

  gatePath(id: GateId): string {
    return join(this.root, "gates", `${id}.json`);
  }

  readGate(id: GateId): VerificationGate | null {
    return readJsonFile(this.gatePath(id), (raw) =>
      VerificationGateSchema.parse(raw),
    );
  }

  listGates(filter?: {
    orgId?: OrgId;
    cloneId?: CloneId;
    status?: VerificationGate["status"];
  }): VerificationGate[] {
    return listJsonFiles(join(this.root, "gates"))
      .map((path) =>
        readJsonFile(path, (raw) => VerificationGateSchema.parse(raw)),
      )
      .filter((v): v is VerificationGate => v !== null)
      .filter((gate) => {
        if (filter?.orgId && gate.orgId !== filter.orgId) return false;
        if (filter?.cloneId && gate.cloneId !== filter.cloneId) return false;
        if (filter?.status && gate.status !== filter.status) return false;
        return true;
      });
  }

  writeGate(gate: VerificationGate): VerificationGate {
    const normalized = VerificationGateSchema.parse({
      ...gate,
      updatedAt: this.now(),
    });
    writeJsonAtomic(this.gatePath(normalized.id), normalized);
    return normalized;
  }

  warRoomPath(id: WarRoomId): string {
    return join(this.root, "war-rooms", `${id}.json`);
  }

  readWarRoom(id: WarRoomId): EphemeralWarRoom | null {
    return readJsonFile(this.warRoomPath(id), (raw) =>
      EphemeralWarRoomSchema.parse(raw),
    );
  }

  listWarRooms(filter?: {
    orgId?: OrgId;
    podId?: PodId;
    status?: EphemeralWarRoom["status"];
  }): EphemeralWarRoom[] {
    return listJsonFiles(join(this.root, "war-rooms"))
      .map((path) =>
        readJsonFile(path, (raw) => EphemeralWarRoomSchema.parse(raw)),
      )
      .filter((v): v is EphemeralWarRoom => v !== null)
      .filter((room) => {
        if (filter?.orgId && room.orgId !== filter.orgId) return false;
        if (filter?.podId && room.podId !== filter.podId) return false;
        if (filter?.status && room.status !== filter.status) return false;
        return true;
      });
  }

  writeWarRoom(room: EphemeralWarRoom): EphemeralWarRoom {
    const normalized = EphemeralWarRoomSchema.parse(room);
    writeJsonAtomic(this.warRoomPath(normalized.id), normalized);
    return normalized;
  }

  // ---- Index ------------------------------------------------------------------

  indexPath(): string {
    return join(this.root, "index.json");
  }

  rebuildIndex(): OrganizationV2Index {
    const org = this.readOrganization();
    if (!org) {
      throw new Error("Cannot rebuild Org v2 index without org.json");
    }
    const pods = this.listPods();
    const blueprints = this.listBlueprints();
    const clones = this.listClones();
    const openCards = this.listDecisions({ status: "open" });
    const index = OrganizationV2IndexSchema.parse({
      schemaVersion: 1,
      orgId: org.id,
      podIds: pods.map((p) => p.id),
      blueprintIds: blueprints.map((b) => b.id),
      activeCloneIds: clones
        .filter(
          (c) =>
            !["succeeded", "failed", "cancelled", "archived"].includes(
              c.status,
            ),
        )
        .map((c) => c.id),
      openDecisionCardCount: openCards.length,
      rebuiltAt: this.now(),
    });
    writeJsonAtomic(this.indexPath(), index);
    return index;
  }

  readIndex(): OrganizationV2Index | null {
    return readJsonFile(this.indexPath(), (raw) =>
      OrganizationV2IndexSchema.parse(raw),
    );
  }
}

export function createOrganizationV2Store(
  options: OrgV2StoreOptions,
): OrganizationV2Store {
  return new OrganizationV2Store(options);
}

// Re-export id types used by callers for convenience
export type {
  OrgId,
  PodId,
  BlueprintId,
  CloneId,
  RuleId,
  DecisionCardId,
  WarRoomId,
  ContractId,
  GateId,
  PlaybookLoopId,
  BlackboardEntryId,
};
