/**
 * Organization v2 ↔ Next-Gen Bot bridge.
 *
 * Composes existing M1+M2 modules (do NOT rewrite experience / credential /
 * advisory engines). Enforces privacy default: 100% local private;
 * cross-user export requires explicit opt-in.
 */
import {
  createNextGenSpecialistRuntime,
  DEFAULT_PRIVACY_CONTRIBUTION_POLICY,
  NextGenSpecialistRuntime,
  parseSpecialistBlueprint,
  type CreateInstanceOptions,
  type MarketplacePackageOptions,
  type MarketplacePackageResult,
  type SpecialistBlueprint,
  type SpecialistInstance,
} from "../next-gen-bot/index.js";
import type {
  NextGenBotBlueprint,
  Organization,
  PrivacyBoundary,
} from "../../contracts/organization-v2.js";
import type { OrganizationV2Store } from "./store.js";

export type NextGenBridgeOptions = {
  runtime?: NextGenSpecialistRuntime;
  store?: OrganizationV2Store;
  now?: () => string;
};

export type BindBlueprintInstanceResult = {
  blueprint: NextGenBotBlueprint;
  instance: SpecialistInstance;
};

export type ExportExperienceGuardResult =
  | { ok: true; packaged: MarketplacePackageResult }
  | { ok: false; reason: string };

/**
 * Map Org privacy boundary onto Next-Gen PrivacyContributionPolicy fields,
 * always forcing allowCrossUserExport=false at create time.
 */
export function toCreateInstancePrivacy(
  orgPrivacy?: PrivacyBoundary | null,
  override?: CreateInstanceOptions["privacyPolicy"],
): NonNullable<CreateInstanceOptions["privacyPolicy"]> {
  return {
    ...DEFAULT_PRIVACY_CONTRIBUTION_POLICY,
    requireExplicitOptIn: orgPrivacy?.requireExplicitOptIn ?? true,
    requireAutomatedRedaction: orgPrivacy?.requireAutomatedRedaction ?? true,
    requirePrivacyAuditGate: orgPrivacy?.requirePrivacyAuditGate ?? true,
    ...override,
    // Hard Org/NG-D4 default — never silently open cross-user export.
    allowCrossUserExport: false,
  };
}

/**
 * Build a minimal SpecialistBlueprint seed from an Org NextGenBotBlueprint
 * when callers have not supplied a full specialist document.
 */
function mapOrgEvolutionChannel(
  channel: NextGenBotBlueprint["evolutionChannel"],
): SpecialistBlueprint["evolutionChannel"] {
  if (channel === "official_curated") return "official_curated";
  return "personal_nurtured";
}

const ALLOWED_VERIFIERS = new Set([
  "compile",
  "unit_test",
  "diff_verifier",
  "ci_passed",
  "user_accepted",
  "zero_rollback",
  "checklist_coverage",
  "human_review",
  "metric_gate",
  "playtest_metric",
  "experiment_result",
]);

export function specialistBlueprintFromOrg(
  blueprint: NextGenBotBlueprint,
  now?: string,
): SpecialistBlueprint {
  const timestamp = now ?? new Date().toISOString();
  const rawId =
    blueprint.specialistBlueprintId ??
    blueprint.id.replace(/^nbp_/u, "specialist_");
  const id = rawId
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/gu, "_")
    .replace(/^[^a-z]+/u, "s");
  const version = blueprint.specialistBlueprintVersion ?? "1.0.0";
  const verifiers = blueprint.zones.capabilities.objectiveVerifierKinds.filter(
    (kind) => ALLOWED_VERIFIERS.has(kind),
  );
  return parseSpecialistBlueprint({
    id: id.length >= 2 ? id.slice(0, 80) : "specialist_org_bot",
    version,
    domainKind: blueprint.zones.identity.domainKind,
    name: blueprint.zones.identity.displayName,
    description: {
      en:
        blueprint.oneSentencePrompt.slice(0, 600) ||
        blueprint.zones.identity.roleLabel.en,
      zh:
        blueprint.oneSentencePrompt.slice(0, 600) ||
        blueprint.zones.identity.roleLabel.zh,
    },
    evolutionChannel: mapOrgEvolutionChannel(blueprint.evolutionChannel),
    playbookIds: [...blueprint.zones.capabilities.playbookIds].slice(0, 8),
    objectiveVerifierKinds:
      verifiers.length > 0 ? verifiers : ["human_review"],
    curatedExperiencePackIds: [],
    privacyPolicy: {
      ...DEFAULT_PRIVACY_CONTRIBUTION_POLICY,
      allowCrossUserExport: false,
    },
    createdAt: blueprint.createdAt || timestamp,
    updatedAt: timestamp,
  });
}

export class OrganizationNextGenBridge {
  readonly runtime: NextGenSpecialistRuntime;
  private readonly store: OrganizationV2Store | undefined;
  private readonly now: () => string;

  constructor(options: NextGenBridgeOptions = {}) {
    this.runtime = options.runtime ?? createNextGenSpecialistRuntime();
    this.store = options.store;
    this.now = options.now ?? (() => new Date().toISOString());
  }

  getOrganizationPrivacy(): PrivacyBoundary | null {
    return this.store?.readOrganization()?.privacy ?? null;
  }

  /**
   * Create (or reuse) a SpecialistInstance for an Org blueprint.
   * Always forces allowCrossUserExport: false.
   */
  createOrReuseInstance(input: {
    orgBlueprint: NextGenBotBlueprint;
    specialistBlueprint?: SpecialistBlueprint | unknown;
    options?: CreateInstanceOptions;
    organization?: Organization | null;
  }): BindBlueprintInstanceResult {
    const existingId =
      input.options?.instanceId ??
      input.orgBlueprint.specialistInstanceId ??
      input.orgBlueprint.zones.credentials.instanceId;

    if (existingId) {
      const existing = this.runtime.getInstance(existingId);
      if (existing) {
        return { blueprint: input.orgBlueprint, instance: existing };
      }
    }

    const orgPrivacy =
      input.organization?.privacy ?? this.getOrganizationPrivacy();
    const specialist =
      input.specialistBlueprint ??
      specialistBlueprintFromOrg(input.orgBlueprint, this.now());

    const workforceDefinitionId =
      input.options?.workforceDefinitionId ??
      input.orgBlueprint.legacyWorkforceDefinitionId;

    const createOptions: CreateInstanceOptions = {
      displayName:
        input.options?.displayName ??
        input.orgBlueprint.zones.identity.displayName,
      privacyPolicy: toCreateInstancePrivacy(
        orgPrivacy,
        input.options?.privacyPolicy,
      ),
      evolutionChannel:
        input.options?.evolutionChannel ??
        mapOrgEvolutionChannel(input.orgBlueprint.evolutionChannel),
      now: input.options?.now ?? this.now,
      ...(existingId ? { instanceId: existingId } : {}),
      ...(workforceDefinitionId ? { workforceDefinitionId } : {}),
      ...(input.options?.rigor ? { rigor: input.options.rigor } : {}),
      ...(input.options?.blueprintExperienceUnits
        ? { blueprintExperienceUnits: input.options.blueprintExperienceUnits }
        : {}),
      ...(input.options?.teamExperienceUnits
        ? { teamExperienceUnits: input.options.teamExperienceUnits }
        : {}),
      ...(input.options?.teamOrgId !== undefined
        ? { teamOrgId: input.options.teamOrgId }
        : {}),
      ...(input.options?.privateExperienceUnits
        ? { privateExperienceUnits: input.options.privateExperienceUnits }
        : {}),
      ...(input.options?.suppressedUnitIds
        ? { suppressedUnitIds: input.options.suppressedUnitIds }
        : {}),
      ...(input.options?.domainMentalModel
        ? { domainMentalModel: input.options.domainMentalModel }
        : {}),
      ...(input.options?.signingSecret
        ? { signingSecret: input.options.signingSecret }
        : {}),
      ...(input.options?.maxCardsPerInflection !== undefined
        ? { maxCardsPerInflection: input.options.maxCardsPerInflection }
        : {}),
    };

    const instance = this.runtime.createInstance(specialist, createOptions);

    if (instance.privacyPolicy.allowCrossUserExport !== false) {
      throw new Error(
        "next-gen-bridge invariant violated: allowCrossUserExport must be false",
      );
    }

    let updatedBlueprint = input.orgBlueprint;
    if (this.store) {
      updatedBlueprint = this.store.writeBlueprint({
        ...input.orgBlueprint,
        specialistBlueprintId:
          input.orgBlueprint.specialistBlueprintId ?? instance.blueprintId ?? undefined,
        specialistBlueprintVersion:
          input.orgBlueprint.specialistBlueprintVersion ??
          instance.blueprintVersionPinned ??
          undefined,
        specialistInstanceId: instance.id,
        zones: {
          ...input.orgBlueprint.zones,
          credentials: {
            ...input.orgBlueprint.zones.credentials,
            instanceId: instance.id,
            trackRecordAgentId:
              instance.trackRecordAgentId ?? instance.id,
          },
        },
        updatedAt: this.now(),
      });
    }

    return { blueprint: updatedBlueprint, instance };
  }

  /**
   * Privacy guard for experience / marketplace export.
   * Refuses unless optInConfirmed === true (and org policy allows when present).
   */
  exportShareableExperience(input: {
    instanceId: string;
    optInConfirmed: boolean;
    organization?: Organization | null;
    packageOptions?: Omit<MarketplacePackageOptions, "optInConfirmed">;
  }): ExportExperienceGuardResult {
    const orgPrivacy =
      input.organization?.privacy ?? this.getOrganizationPrivacy();

    if (input.optInConfirmed !== true) {
      return {
        ok: false,
        reason:
          "cross-user export refused: optInConfirmed must be true (default-local privacy)",
      };
    }

    if (orgPrivacy && orgPrivacy.allowCrossUserExport !== true) {
      return {
        ok: false,
        reason:
          "cross-user export refused: organization.privacy.allowCrossUserExport is false",
      };
    }

    if (orgPrivacy?.requireExplicitOptIn && input.optInConfirmed !== true) {
      return {
        ok: false,
        reason: "cross-user export refused: explicit opt-in required by org privacy",
      };
    }

    try {
      const packaged = this.runtime.packageForMarketplace(input.instanceId, {
        ...input.packageOptions,
        optInConfirmed: true,
      });
      return { ok: true, packaged };
    } catch (error) {
      return {
        ok: false,
        reason: error instanceof Error ? error.message : String(error),
      };
    }
  }
}

export function createOrganizationNextGenBridge(
  options: NextGenBridgeOptions = {},
): OrganizationNextGenBridge {
  return new OrganizationNextGenBridge(options);
}
