/**
 * Organization v2 — ArtifactContract validator & handoff runner (Phase A3).
 *
 * Validates payload against requiredFields + acceptanceChecks before handoff.
 * Missing/invalid fields reject upstream without wasting downstream compute.
 */
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";

import {
  createBlackboardEntryId,
  type ArtifactContract,
  type BlackboardEntry,
  type ContractId,
  type IsoTimestamp,
} from "../../contracts/organization-v2.js";
import type { OrganizationV2Store } from "./store.js";
import type { OrgV2EventBus } from "./ws-events.js";
import type { SharedBlackboard } from "./blackboard.js";

export type ArtifactValidateResult = {
  ok: boolean;
  failedChecks: string[];
  contract: ArtifactContract;
  artifact?: Record<string, unknown>;
  blackboardEntry?: BlackboardEntry;
};

export type ArtifactContractRunnerOptions = {
  store: OrganizationV2Store;
  blackboard?: SharedBlackboard;
  events?: OrgV2EventBus;
  now?: () => IsoTimestamp;
  workspaceRoot?: string;
};

function resolveArtifactPath(
  artifactUri: string,
  workspaceRoot?: string,
): string {
  if (isAbsolute(artifactUri)) return artifactUri;
  if (workspaceRoot) return join(workspaceRoot, artifactUri);
  return artifactUri;
}

function loadArtifactPayload(
  artifactUri: string,
  workspaceRoot?: string,
):
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; reason: string } {
  const path = resolveArtifactPath(artifactUri, workspaceRoot);
  if (!existsSync(path)) {
    return { ok: false, reason: `artifact_missing:${artifactUri}` };
  }
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return { ok: false, reason: "artifact_not_object" };
    }
    return { ok: true, value: raw as Record<string, unknown> };
  } catch (error) {
    return {
      ok: false,
      reason: `artifact_parse_error:${
        error instanceof Error ? error.message : String(error)
      }`,
    };
  }
}

function runAcceptanceCheck(
  check: ArtifactContract["acceptanceChecks"][number],
  payload: Record<string, unknown>,
  contract: ArtifactContract,
): string | null {
  switch (check.type) {
    case "json_schema": {
      // Lightweight schema gate: required fields from contract + optional
      // comma-separated extras in spec ("fieldA,fieldB").
      const extras = check.spec
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && s !== contract.payloadSchemaId);
      const required = [...new Set([...contract.requiredFields, ...extras])];
      for (const field of required) {
        if (!(field in payload) || payload[field] === undefined || payload[field] === null) {
          return `json_schema:${check.id}:missing:${field}`;
        }
      }
      if (contract.payloadSchemaId && check.spec.includes("requireSchemaId")) {
        if (payload.schemaId !== contract.payloadSchemaId) {
          return `json_schema:${check.id}:schemaId_mismatch`;
        }
      }
      return null;
    }
    case "diff_verifier": {
      const expected = check.spec.trim();
      if (!expected) return `diff_verifier:${check.id}:empty_spec`;
      const actual =
        typeof payload.diffSummary === "string"
          ? payload.diffSummary
          : typeof payload.diff === "string"
            ? payload.diff
            : "";
      if (!actual) return `diff_verifier:${check.id}:missing_diff`;
      if (expected.startsWith("contains:")) {
        const needle = expected.slice("contains:".length);
        if (!actual.includes(needle)) {
          return `diff_verifier:${check.id}:missing_contains:${needle}`;
        }
      }
      return null;
    }
    case "human_checklist": {
      const items = check.spec
        .split("|")
        .map((s) => s.trim())
        .filter(Boolean);
      const checked = Array.isArray(payload.checklist)
        ? payload.checklist.filter((v): v is string => typeof v === "string")
        : [];
      for (const item of items) {
        if (!checked.includes(item)) {
          return `human_checklist:${check.id}:unchecked:${item}`;
        }
      }
      return null;
    }
    case "command": {
      // Org Wave 2 does not shell out — treat as declared success marker only.
      const marker =
        typeof payload.commandOk === "boolean"
          ? payload.commandOk
          : typeof payload[check.id] === "boolean"
            ? (payload[check.id] as boolean)
            : null;
      if (marker !== true) {
        return `command:${check.id}:not_ok`;
      }
      return null;
    }
    default:
      return `unknown_check_type:${String((check as { type: string }).type)}`;
  }
}

export class ArtifactContractRunner {
  private readonly store: OrganizationV2Store;
  private readonly blackboard: SharedBlackboard | undefined;
  private readonly events: OrgV2EventBus | undefined;
  private readonly now: () => IsoTimestamp;
  private readonly workspaceRoot: string | undefined;

  constructor(options: ArtifactContractRunnerOptions) {
    this.store = options.store;
    this.blackboard = options.blackboard;
    this.events = options.events;
    this.now = options.now ?? (() => new Date().toISOString());
    this.workspaceRoot = options.workspaceRoot;
  }

  /**
   * Validate payload and, on success, mark delivered + publish blackboard
   * artifact_ref for consumers. Failures reject upstream (status=rejected)
   * without notifying consumers as delivered.
   */
  async validateAndDeliver(
    contractId: ContractId,
    artifactUri: string,
  ): Promise<ArtifactValidateResult> {
    const existing = this.store.readArtifactContract(contractId);
    if (!existing) {
      throw new Error(`Unknown artifact contract: ${contractId}`);
    }

    const failedChecks: string[] = [];
    const loaded = loadArtifactPayload(artifactUri, this.workspaceRoot);
    if (!loaded.ok) {
      failedChecks.push(loaded.reason);
      const rejected = this.store.writeArtifactContract({
        ...existing,
        status: "rejected",
        artifactUri,
        updatedAt: this.now(),
      });
      return { ok: false, failedChecks, contract: rejected };
    }

    for (const field of existing.requiredFields) {
      if (
        !(field in loaded.value) ||
        loaded.value[field] === undefined ||
        loaded.value[field] === null ||
        loaded.value[field] === ""
      ) {
        failedChecks.push(`required_field:${field}`);
      }
    }

    for (const check of existing.acceptanceChecks) {
      const fail = runAcceptanceCheck(check, loaded.value, existing);
      if (fail) failedChecks.push(fail);
    }

    if (failedChecks.length > 0) {
      const rejected = this.store.writeArtifactContract({
        ...existing,
        status: "rejected",
        artifactUri,
        updatedAt: this.now(),
      });
      return {
        ok: false,
        failedChecks,
        contract: rejected,
        artifact: loaded.value,
      };
    }

    const delivered = this.store.writeArtifactContract({
      ...existing,
      status: "delivered",
      artifactUri,
      updatedAt: this.now(),
    });

    let blackboardEntry: BlackboardEntry | undefined;
    const entryInput = {
      schemaVersion: 1 as const,
      id: createBlackboardEntryId(),
      orgId: delivered.orgId,
      key: `contract.${delivered.id}.artifact_ref`,
      value: {
        contractId: delivered.id,
        artifactUri,
        consumerCloneIds: delivered.consumerCloneIds,
        payloadSchemaId: delivered.payloadSchemaId,
      },
      contentType: "artifact_ref" as const,
      authorCloneId: delivered.producerCloneId,
      createdAt: this.now(),
      updatedAt: this.now(),
    };

    if (this.blackboard) {
      blackboardEntry = await this.blackboard.publish(entryInput);
    } else {
      blackboardEntry = this.store.writeBlackboardEntry(entryInput);
      this.events?.publishWithAlias(
        {
          type: "blackboard.upsert",
          entry: blackboardEntry,
          ts: this.now(),
        },
        "blackboard.update",
      );
    }

    return {
      ok: true,
      failedChecks: [],
      contract: delivered,
      artifact: loaded.value,
      blackboardEntry,
    };
  }
}

export function createArtifactContractRunner(
  options: ArtifactContractRunnerOptions,
): ArtifactContractRunner {
  return new ArtifactContractRunner(options);
}
