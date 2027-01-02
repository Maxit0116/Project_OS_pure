/**
 * Organization v2 — localhost HTTP routes (Phase A4).
 *
 * Exposes `/api/organization-v2/*` alongside `/api/next-gen-bot/*` with zero
 * path conflicts. Prefer desktop LocalApi for production; HTTP is for
 * loopback / integration tests.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";

import {
  ArtifactContractSchema,
  BlackboardEntrySchema,
  BlueprintIdSchema,
  CharterRuleSchema,
  CloneIdSchema,
  ContractIdSchema,
  DecisionCardIdSchema,
  DecisionResolveActionSchema,
  DepartmentPodSchema,
  GateIdSchema,
  NextGenBotBlueprintSchema,
  OrganizationSchema,
  PodIdSchema,
  RuleIdSchema,
  VerificationGateSchema,
  WarRoomIdSchema,
  WorktreeBindingSchema,
} from "../../contracts/organization-v2.js";
import type { LocalApiRouteRegistrar } from "../project-os-local-api/harness-dispatch-routes.js";
import {
  createOrganizationV2ApiFacade,
  type OrganizationV2ApiFacade,
} from "./api-facade.js";
import type { OrganizationV2Store } from "./store.js";
import type { OrgV2EventBus } from "./ws-events.js";

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

export const ORG_V2_ORGANIZATION_PATH = "/api/organization-v2/organization";
export const ORG_V2_PODS_PATH = "/api/organization-v2/pods";
export const ORG_V2_BLUEPRINTS_PATH = "/api/organization-v2/blueprints";
export const ORG_V2_CLONES_PATH = "/api/organization-v2/clones";
export const ORG_V2_CLONES_CREATE_PATH = "/api/organization-v2/clones/create";
export const ORG_V2_CLONES_FORK_PATH = "/api/organization-v2/clones/fork";
export const ORG_V2_CHARTER_RESOLVE_PATH =
  "/api/organization-v2/charter/resolve";
export const ORG_V2_STEER_PATH = "/api/organization-v2/steer";
export const ORG_V2_DECISIONS_PATH = "/api/organization-v2/decisions";
export const ORG_V2_DECISIONS_RESOLVE_PATH =
  "/api/organization-v2/decisions/resolve";
export const ORG_V2_BLACKBOARD_PATH = "/api/organization-v2/blackboard";
export const ORG_V2_ARTIFACTS_DELIVER_PATH =
  "/api/organization-v2/artifacts/deliver";
export const ORG_V2_ARTIFACTS_UPSERT_PATH =
  "/api/organization-v2/artifacts/upsert";
export const ORG_V2_GATES_RUN_PATH = "/api/organization-v2/gates/run";
export const ORG_V2_GATES_UPSERT_PATH = "/api/organization-v2/gates/upsert";
export const ORG_V2_WAR_ROOMS_PATH = "/api/organization-v2/war-rooms";
export const ORG_V2_WAR_ROOMS_ARCHIVE_PATH =
  "/api/organization-v2/war-rooms/archive";
export const ORG_V2_BUDGET_USAGE_PATH = "/api/organization-v2/budget/usage";
export const ORG_V2_BRIEFING_PATH = "/api/organization-v2/briefing";
export const ORG_V2_EVENTS_RECENT_PATH = "/api/organization-v2/events/recent";

export const ORG_V2_CHARTER_PROMOTE_PATH =
  "/api/organization-v2/charter/promote";
export const ORG_V2_SNAPSHOT_PATH = "/api/organization-v2/snapshot";
export const ORG_V2_CLONES_PREVIEW_PATH =
  "/api/organization-v2/clones/preview";
export const ORG_V2_CLONES_LAUNCH_PATH =
  "/api/organization-v2/clones/launch";
export const ORG_V2_CLONES_COMPLETE_PATH =
  "/api/organization-v2/clones/complete";

export const ORGANIZATION_V2_ROUTE_PATHS = [
  ORG_V2_ORGANIZATION_PATH,
  ORG_V2_SNAPSHOT_PATH,
  ORG_V2_PODS_PATH,
  ORG_V2_BLUEPRINTS_PATH,
  ORG_V2_CLONES_PATH,
  ORG_V2_CLONES_CREATE_PATH,
  ORG_V2_CLONES_PREVIEW_PATH,
  ORG_V2_CLONES_LAUNCH_PATH,
  ORG_V2_CLONES_COMPLETE_PATH,
  ORG_V2_CLONES_FORK_PATH,
  ORG_V2_CHARTER_RESOLVE_PATH,
  ORG_V2_CHARTER_PROMOTE_PATH,
  ORG_V2_STEER_PATH,
  ORG_V2_DECISIONS_PATH,
  ORG_V2_DECISIONS_RESOLVE_PATH,
  ORG_V2_BLACKBOARD_PATH,
  ORG_V2_ARTIFACTS_DELIVER_PATH,
  ORG_V2_ARTIFACTS_UPSERT_PATH,
  ORG_V2_GATES_RUN_PATH,
  ORG_V2_GATES_UPSERT_PATH,
  ORG_V2_WAR_ROOMS_PATH,
  ORG_V2_WAR_ROOMS_ARCHIVE_PATH,
  ORG_V2_BUDGET_USAGE_PATH,
  ORG_V2_BRIEFING_PATH,
  ORG_V2_EVENTS_RECENT_PATH,
] as const;

const DEFAULT_MAX_BODY_BYTES = 1024 * 1024;

// ---------------------------------------------------------------------------
// Deps
// ---------------------------------------------------------------------------

export type OrganizationV2RouteDeps = {
  facade?: OrganizationV2ApiFacade;
  store?: OrganizationV2Store;
  events?: OrgV2EventBus;
  workspaceRoot?: string;
  now?: () => string;
  maxBodyBytes?: number;
};

export type OrganizationV2RouteState = {
  facade: OrganizationV2ApiFacade;
};

export function createOrganizationV2RouteState(
  deps: OrganizationV2RouteDeps = {},
): OrganizationV2RouteState {
  if (deps.facade) return { facade: deps.facade };
  if (!deps.workspaceRoot && !deps.store) {
    throw new Error(
      "organization-v2 routes require workspaceRoot or an injected facade/store",
    );
  }
  const facade = createOrganizationV2ApiFacade({
    workspaceRoot: deps.workspaceRoot ?? deps.store!.workspaceRoot,
    ...(deps.store ? { store: deps.store } : {}),
    ...(deps.events ? { events: deps.events } : {}),
    ...(deps.now ? { now: deps.now } : {}),
  });
  return { facade };
}

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
): void {
  if (res.headersSent || res.writableEnded) return;
  const text = `${JSON.stringify(body)}\n`;
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(text),
  });
  res.end(text);
}

function readJsonBody(
  req: IncomingMessage,
  maxBytes: number,
): Promise<
  | { ok: true; value: unknown }
  | {
      ok: false;
      status: 400 | 413;
      code: "invalid_json" | "payload_too_large" | "empty_body";
      error: string;
    }
> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    const finish = (
      result:
        | { ok: true; value: unknown }
        | {
            ok: false;
            status: 400 | 413;
            code: "invalid_json" | "payload_too_large" | "empty_body";
            error: string;
          },
    ) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    req.on("data", (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.byteLength;
      if (total > maxBytes) {
        req.destroy();
        finish({
          ok: false,
          status: 413,
          code: "payload_too_large",
          error: `Request body exceeds ${maxBytes} bytes`,
        });
      } else {
        chunks.push(buf);
      }
    });
    req.on("end", () => {
      if (settled) return;
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) {
        finish({
          ok: false,
          status: 400,
          code: "empty_body",
          error: "Request body is empty",
        });
        return;
      }
      try {
        finish({ ok: true, value: JSON.parse(raw) as unknown });
      } catch {
        finish({
          ok: false,
          status: 400,
          code: "invalid_json",
          error: "Request body is not valid JSON",
        });
      }
    });
    req.on("error", () => {
      finish({
        ok: false,
        status: 400,
        code: "invalid_json",
        error: "Failed to read request body",
      });
    });
  });
}

async function requireBody(
  req: IncomingMessage,
  res: ServerResponse,
  maxBytes: number,
): Promise<unknown | null> {
  const parsed = await readJsonBody(req, maxBytes);
  if (!parsed.ok) {
    sendJson(res, parsed.status, {
      error: parsed.error,
      code: parsed.code,
    });
    return null;
  }
  return parsed.value;
}

/** Drop explicit `undefined` keys for exactOptionalPropertyTypes call sites. */
function compactUndefined<T extends Record<string, unknown>>(value: T): T {
  const next: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (entry !== undefined) next[key] = entry;
  }
  return next as T;
}

// ---------------------------------------------------------------------------
// Request schemas
// ---------------------------------------------------------------------------

const CreateCloneBodySchema = z
  .object({
    blueprintId: BlueprintIdSchema,
    missionPrompt: z.string().trim().min(1).max(12_000),
    podId: PodIdSchema,
    worktree: WorktreeBindingSchema.partial()
      .extend({
        branchName: z.string().min(1),
        baseRef: z.string().min(1),
        repoRoot: z.string().min(1),
      })
      .optional(),
    ruleDiff: z.array(CharterRuleSchema).optional(),
  })
  .strict();

const ForkCloneBodySchema = z
  .object({
    parentCloneId: CloneIdSchema,
    missionPrompt: z.string().trim().min(1).max(12_000),
    ruleDiff: z.array(CharterRuleSchema).optional(),
  })
  .strict();

const ResolveCharterBodySchema = z
  .object({
    cloneId: CloneIdSchema,
  })
  .strict();

const SteerBodySchema = z
  .object({
    cloneId: CloneIdSchema,
    text: z.string().trim().min(1).max(12_000),
    eventId: z.string().min(1).max(120).optional(),
  })
  .strict();

const ResolveDecisionBodySchema = z
  .object({
    id: DecisionCardIdSchema,
    action: DecisionResolveActionSchema,
    note: z.string().max(4_000).optional(),
  })
  .strict();

const PublishBlackboardBodySchema = BlackboardEntrySchema.omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  schemaVersion: true,
})
  .extend({
    id: z.string().optional(),
    schemaVersion: z.literal(1).optional(),
  })
  .strict();

const DeliverArtifactBodySchema = z
  .object({
    contractId: ContractIdSchema,
    artifactUri: z.string().trim().min(1).max(2_000),
  })
  .strict();

const RunGateBodySchema = z
  .object({
    gateId: GateIdSchema,
    forcePass: z.boolean().optional(),
    architecturalScopeBreach: z.boolean().optional(),
    deliverableUri: z.string().optional(),
    diffOrOutput: z.string().optional(),
    verifiers: z.record(z.string(), z.boolean()).optional(),
  })
  .strict();

const CreateWarRoomBodySchema = z
  .object({
    podId: PodIdSchema,
    title: z.string().trim().min(1).max(240),
    participantCloneIds: z.array(CloneIdSchema).optional(),
    autoArchiveAt: z.string().optional(),
  })
  .strict();

const ArchiveWarRoomBodySchema = z
  .object({
    warRoomId: WarRoomIdSchema,
    summary: z.string().trim().min(1).max(8_000).optional(),
  })
  .strict();

const BudgetUsageBodySchema = z
  .object({
    cloneId: CloneIdSchema,
    input: z.number().int().nonnegative().optional(),
    output: z.number().int().nonnegative().optional(),
    total: z.number().int().nonnegative().optional(),
    costUsdEstimate: z.number().nonnegative().optional(),
  })
  .strict();

const PromoteRuleBodySchema = z
  .object({
    ruleId: RuleIdSchema,
    cloneId: CloneIdSchema,
    targetTier: z.enum(["org", "pod", "blueprint"]),
  })
  .strict();

const PreviewCloneBodySchema = z
  .object({
    blueprintId: BlueprintIdSchema,
    podId: PodIdSchema,
    missionPrompt: z.string().trim().min(1).max(12_000),
    ruleDiff: z.array(CharterRuleSchema).optional(),
  })
  .strict();

const LaunchCloneBodySchema = CreateCloneBodySchema.extend({
  allowConflicts: z.boolean().optional(),
}).strict();

const CompleteCloneBodySchema = z
  .object({
    cloneId: CloneIdSchema,
    approachSummary: z.string().trim().min(1).max(2_000),
    passAt1: z.boolean().optional(),
    objectiveSignals: z.record(z.string(), z.boolean()).optional(),
  })
  .strict();

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

async function handleGetOrganization(
  _req: IncomingMessage,
  res: ServerResponse,
  facade: OrganizationV2ApiFacade,
): Promise<void> {
  sendJson(res, 200, { organization: await facade.getOrganization() });
}

async function handleGetSnapshot(
  _req: IncomingMessage,
  res: ServerResponse,
  facade: OrganizationV2ApiFacade,
): Promise<void> {
  sendJson(res, 200, { snapshot: await facade.getSnapshot() });
}

async function handlePatchOrganization(
  req: IncomingMessage,
  res: ServerResponse,
  facade: OrganizationV2ApiFacade,
  maxBody: number,
): Promise<void> {
  const body = await requireBody(req, res, maxBody);
  if (body === null) return;
  const parsed = OrganizationSchema.partial().safeParse(body);
  if (!parsed.success) {
    sendJson(res, 400, {
      error: "Invalid organization patch",
      code: "invalid_body",
      issues: parsed.error.issues,
    });
    return;
  }
  sendJson(res, 200, {
    organization: await facade.updateOrganization(
      compactUndefined(parsed.data as Record<string, unknown>) as never,
    ),
  });
}

async function handleListPods(
  _req: IncomingMessage,
  res: ServerResponse,
  facade: OrganizationV2ApiFacade,
): Promise<void> {
  const pods = await facade.listPods();
  sendJson(res, 200, { count: pods.length, pods });
}

async function handleUpsertPod(
  req: IncomingMessage,
  res: ServerResponse,
  facade: OrganizationV2ApiFacade,
  maxBody: number,
): Promise<void> {
  const body = await requireBody(req, res, maxBody);
  if (body === null) return;
  const parsed = DepartmentPodSchema.safeParse(body);
  if (!parsed.success) {
    sendJson(res, 400, {
      error: "Invalid pod",
      code: "invalid_body",
      issues: parsed.error.issues,
    });
    return;
  }
  sendJson(res, 200, { pod: await facade.upsertPod(parsed.data) });
}

async function handleListBlueprints(
  _req: IncomingMessage,
  res: ServerResponse,
  facade: OrganizationV2ApiFacade,
): Promise<void> {
  const blueprints = await facade.listBlueprints();
  sendJson(res, 200, { count: blueprints.length, blueprints });
}

async function handleUpsertBlueprint(
  req: IncomingMessage,
  res: ServerResponse,
  facade: OrganizationV2ApiFacade,
  maxBody: number,
): Promise<void> {
  const body = await requireBody(req, res, maxBody);
  if (body === null) return;
  const parsed = NextGenBotBlueprintSchema.safeParse(body);
  if (!parsed.success) {
    sendJson(res, 400, {
      error: "Invalid blueprint",
      code: "invalid_body",
      issues: parsed.error.issues,
    });
    return;
  }
  sendJson(res, 200, {
    blueprint: await facade.upsertBlueprint(parsed.data),
  });
}

async function handleListClones(
  _req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  facade: OrganizationV2ApiFacade,
): Promise<void> {
  const podId = url.searchParams.get("podId") ?? undefined;
  const status = url.searchParams.get("status") ?? undefined;
  const clones = await facade.listClones({
    ...(podId ? { podId: podId as never } : {}),
    ...(status ? { status: status as never } : {}),
  });
  sendJson(res, 200, { count: clones.length, clones });
}

async function handleCreateClone(
  req: IncomingMessage,
  res: ServerResponse,
  facade: OrganizationV2ApiFacade,
  maxBody: number,
): Promise<void> {
  const body = await requireBody(req, res, maxBody);
  if (body === null) return;
  const parsed = CreateCloneBodySchema.safeParse(body);
  if (!parsed.success) {
    sendJson(res, 400, {
      error: "Invalid create clone body",
      code: "invalid_body",
      issues: parsed.error.issues,
    });
    return;
  }
  try {
    const result = await facade.createCloneFromPrompt(
      compactUndefined(parsed.data as Record<string, unknown>) as never,
    );
    sendJson(res, 201, result);
  } catch (error) {
    sendJson(res, 400, {
      error: error instanceof Error ? error.message : String(error),
      code: "create_clone_failed",
    });
  }
}

async function handleForkClone(
  req: IncomingMessage,
  res: ServerResponse,
  facade: OrganizationV2ApiFacade,
  maxBody: number,
): Promise<void> {
  const body = await requireBody(req, res, maxBody);
  if (body === null) return;
  const parsed = ForkCloneBodySchema.safeParse(body);
  if (!parsed.success) {
    sendJson(res, 400, {
      error: "Invalid fork clone body",
      code: "invalid_body",
      issues: parsed.error.issues,
    });
    return;
  }
  try {
    const clone = await facade.forkClone(
      compactUndefined(parsed.data as Record<string, unknown>) as never,
    );
    sendJson(res, 201, { clone });
  } catch (error) {
    sendJson(res, 400, {
      error: error instanceof Error ? error.message : String(error),
      code: "fork_clone_failed",
    });
  }
}

async function handleResolveCharter(
  req: IncomingMessage,
  res: ServerResponse,
  facade: OrganizationV2ApiFacade,
  maxBody: number,
): Promise<void> {
  const body = await requireBody(req, res, maxBody);
  if (body === null) return;
  const parsed = ResolveCharterBodySchema.safeParse(body);
  if (!parsed.success) {
    sendJson(res, 400, {
      error: "Invalid resolve charter body",
      code: "invalid_body",
      issues: parsed.error.issues,
    });
    return;
  }
  try {
    sendJson(res, 200, {
      resolved: await facade.resolveCharter(parsed.data.cloneId),
    });
  } catch (error) {
    sendJson(res, 404, {
      error: error instanceof Error ? error.message : String(error),
      code: "clone_not_found",
    });
  }
}

async function handleSteer(
  req: IncomingMessage,
  res: ServerResponse,
  facade: OrganizationV2ApiFacade,
  maxBody: number,
): Promise<void> {
  const body = await requireBody(req, res, maxBody);
  if (body === null) return;
  const parsed = SteerBodySchema.safeParse(body);
  if (!parsed.success) {
    sendJson(res, 400, {
      error: "Invalid steer body",
      code: "invalid_body",
      issues: parsed.error.issues,
    });
    return;
  }
  try {
    const result = await facade.steerClone(parsed.data);
    sendJson(res, 200, result);
  } catch (error) {
    sendJson(res, 400, {
      error: error instanceof Error ? error.message : String(error),
      code: "steer_failed",
    });
  }
}

async function handleListDecisions(
  _req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  facade: OrganizationV2ApiFacade,
): Promise<void> {
  const status = url.searchParams.get("status") ?? undefined;
  const cards = await facade.listDecisionCards(
    status ? { status: status as never } : undefined,
  );
  sendJson(res, 200, { count: cards.length, decisions: cards });
}

async function handleResolveDecision(
  req: IncomingMessage,
  res: ServerResponse,
  facade: OrganizationV2ApiFacade,
  maxBody: number,
): Promise<void> {
  const body = await requireBody(req, res, maxBody);
  if (body === null) return;
  const parsed = ResolveDecisionBodySchema.safeParse(body);
  if (!parsed.success) {
    sendJson(res, 400, {
      error: "Invalid resolve decision body",
      code: "invalid_body",
      issues: parsed.error.issues,
    });
    return;
  }
  try {
    sendJson(res, 200, {
      decision: await facade.resolveDecisionCard(
        compactUndefined(parsed.data as Record<string, unknown>) as never,
      ),
    });
  } catch (error) {
    sendJson(res, 404, {
      error: error instanceof Error ? error.message : String(error),
      code: "decision_not_found",
    });
  }
}

async function handlePublishBlackboard(
  req: IncomingMessage,
  res: ServerResponse,
  facade: OrganizationV2ApiFacade,
  maxBody: number,
): Promise<void> {
  const body = await requireBody(req, res, maxBody);
  if (body === null) return;
  const parsed = PublishBlackboardBodySchema.safeParse(body);
  if (!parsed.success) {
    sendJson(res, 400, {
      error: "Invalid blackboard entry",
      code: "invalid_body",
      issues: parsed.error.issues,
    });
    return;
  }
  sendJson(res, 201, {
    entry: await facade.publishBlackboard(parsed.data as never),
  });
}

async function handleDeliverArtifact(
  req: IncomingMessage,
  res: ServerResponse,
  facade: OrganizationV2ApiFacade,
  maxBody: number,
): Promise<void> {
  const body = await requireBody(req, res, maxBody);
  if (body === null) return;
  const parsed = DeliverArtifactBodySchema.safeParse(body);
  if (!parsed.success) {
    sendJson(res, 400, {
      error: "Invalid deliver artifact body",
      code: "invalid_body",
      issues: parsed.error.issues,
    });
    return;
  }
  try {
    const result = await facade.deliverArtifact(
      parsed.data.contractId,
      parsed.data.artifactUri,
    );
    sendJson(res, result.ok ? 200 : 422, result);
  } catch (error) {
    sendJson(res, 404, {
      error: error instanceof Error ? error.message : String(error),
      code: "contract_not_found",
    });
  }
}

async function handleUpsertArtifact(
  req: IncomingMessage,
  res: ServerResponse,
  facade: OrganizationV2ApiFacade,
  maxBody: number,
): Promise<void> {
  const body = await requireBody(req, res, maxBody);
  if (body === null) return;
  const parsed = ArtifactContractSchema.safeParse(body);
  if (!parsed.success) {
    sendJson(res, 400, {
      error: "Invalid artifact contract",
      code: "invalid_body",
      issues: parsed.error.issues,
    });
    return;
  }
  sendJson(res, 200, {
    contract: await facade.upsertArtifactContract(parsed.data),
  });
}

async function handleRunGate(
  req: IncomingMessage,
  res: ServerResponse,
  facade: OrganizationV2ApiFacade,
  maxBody: number,
): Promise<void> {
  const body = await requireBody(req, res, maxBody);
  if (body === null) return;
  const parsed = RunGateBodySchema.safeParse(body);
  if (!parsed.success) {
    sendJson(res, 400, {
      error: "Invalid run gate body",
      code: "invalid_body",
      issues: parsed.error.issues,
    });
    return;
  }
  try {
    const { gateId, ...signals } = parsed.data;
    const result = await facade.runVerificationGate(
      gateId,
      compactUndefined(signals as Record<string, unknown>) as never,
    );
    sendJson(res, 200, result);
  } catch (error) {
    sendJson(res, 404, {
      error: error instanceof Error ? error.message : String(error),
      code: "gate_not_found",
    });
  }
}

async function handleUpsertGate(
  req: IncomingMessage,
  res: ServerResponse,
  facade: OrganizationV2ApiFacade,
  maxBody: number,
): Promise<void> {
  const body = await requireBody(req, res, maxBody);
  if (body === null) return;
  const parsed = VerificationGateSchema.safeParse(body);
  if (!parsed.success) {
    sendJson(res, 400, {
      error: "Invalid verification gate",
      code: "invalid_body",
      issues: parsed.error.issues,
    });
    return;
  }
  sendJson(res, 200, {
    gate: await facade.upsertVerificationGate(parsed.data),
  });
}

async function handleCreateWarRoom(
  req: IncomingMessage,
  res: ServerResponse,
  facade: OrganizationV2ApiFacade,
  maxBody: number,
): Promise<void> {
  const body = await requireBody(req, res, maxBody);
  if (body === null) return;
  const parsed = CreateWarRoomBodySchema.safeParse(body);
  if (!parsed.success) {
    sendJson(res, 400, {
      error: "Invalid war room body",
      code: "invalid_body",
      issues: parsed.error.issues,
    });
    return;
  }
  try {
    sendJson(res, 201, {
      room: await facade.createWarRoom(
        compactUndefined(parsed.data as Record<string, unknown>) as never,
      ),
    });
  } catch (error) {
    sendJson(res, 400, {
      error: error instanceof Error ? error.message : String(error),
      code: "war_room_create_failed",
    });
  }
}

async function handleArchiveWarRoom(
  req: IncomingMessage,
  res: ServerResponse,
  facade: OrganizationV2ApiFacade,
  maxBody: number,
): Promise<void> {
  const body = await requireBody(req, res, maxBody);
  if (body === null) return;
  const parsed = ArchiveWarRoomBodySchema.safeParse(body);
  if (!parsed.success) {
    sendJson(res, 400, {
      error: "Invalid archive war room body",
      code: "invalid_body",
      issues: parsed.error.issues,
    });
    return;
  }
  try {
    sendJson(res, 200, {
      room: await facade.archiveWarRoom(
        parsed.data.warRoomId,
        parsed.data.summary ?? "Archived via API",
      ),
    });
  } catch (error) {
    sendJson(res, 404, {
      error: error instanceof Error ? error.message : String(error),
      code: "war_room_not_found",
    });
  }
}

async function handleBudgetUsage(
  req: IncomingMessage,
  res: ServerResponse,
  facade: OrganizationV2ApiFacade,
  maxBody: number,
): Promise<void> {
  const body = await requireBody(req, res, maxBody);
  if (body === null) return;
  const parsed = BudgetUsageBodySchema.safeParse(body);
  if (!parsed.success) {
    sendJson(res, 400, {
      error: "Invalid budget usage body",
      code: "invalid_body",
      issues: parsed.error.issues,
    });
    return;
  }
  try {
    const { cloneId, ...delta } = parsed.data;
    sendJson(res, 200, {
      observation: await facade.recordCloneUsage(
        cloneId,
        compactUndefined(delta as Record<string, unknown>) as never,
      ),
    });
  } catch (error) {
    sendJson(res, 404, {
      error: error instanceof Error ? error.message : String(error),
      code: "clone_not_found",
    });
  }
}

async function handleBriefing(
  _req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  facade: OrganizationV2ApiFacade,
): Promise<void> {
  const podId = url.searchParams.get("podId") ?? undefined;
  sendJson(res, 200, {
    briefing: await facade.getExecutiveBriefing(
      podId ? (podId as never) : undefined,
    ),
  });
}

async function handleRecentEvents(
  _req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  facade: OrganizationV2ApiFacade,
): Promise<void> {
  const limit = Number(url.searchParams.get("limit") ?? "20");
  sendJson(res, 200, {
    events: facade.events.recent(Number.isFinite(limit) ? limit : 20),
  });
}

async function handlePromoteRule(
  req: IncomingMessage,
  res: ServerResponse,
  facade: OrganizationV2ApiFacade,
  maxBody: number,
): Promise<void> {
  const body = await requireBody(req, res, maxBody);
  if (body === null) return;
  const parsed = PromoteRuleBodySchema.safeParse(body);
  if (!parsed.success) {
    sendJson(res, 400, {
      error: "Invalid promote rule body",
      code: "invalid_body",
      issues: parsed.error.issues,
    });
    return;
  }
  try {
    sendJson(res, 201, {
      decision: await facade.proposeRulePromotion(
        parsed.data.ruleId,
        parsed.data.targetTier,
        parsed.data.cloneId,
      ),
    });
  } catch (error) {
    sendJson(res, 400, {
      error: error instanceof Error ? error.message : String(error),
      code: "promote_failed",
    });
  }
}

async function handlePreviewClone(
  req: IncomingMessage,
  res: ServerResponse,
  facade: OrganizationV2ApiFacade,
  maxBody: number,
): Promise<void> {
  const body = await requireBody(req, res, maxBody);
  if (body === null) return;
  const parsed = PreviewCloneBodySchema.safeParse(body);
  if (!parsed.success) {
    sendJson(res, 400, {
      error: "Invalid preview clone body",
      code: "invalid_body",
      issues: parsed.error.issues,
    });
    return;
  }
  try {
    sendJson(res, 200, {
      preview: await facade.previewCloneFromPrompt(
        compactUndefined(parsed.data as Record<string, unknown>) as never,
      ),
    });
  } catch (error) {
    sendJson(res, 400, {
      error: error instanceof Error ? error.message : String(error),
      code: "preview_failed",
    });
  }
}

async function handleLaunchClone(
  req: IncomingMessage,
  res: ServerResponse,
  facade: OrganizationV2ApiFacade,
  maxBody: number,
): Promise<void> {
  const body = await requireBody(req, res, maxBody);
  if (body === null) return;
  const parsed = LaunchCloneBodySchema.safeParse(body);
  if (!parsed.success) {
    sendJson(res, 400, {
      error: "Invalid launch clone body",
      code: "invalid_body",
      issues: parsed.error.issues,
    });
    return;
  }
  try {
    const result = await facade.launchCloneFromPreview(
      compactUndefined(parsed.data as Record<string, unknown>) as never,
    );
    sendJson(res, 201, result);
  } catch (error) {
    sendJson(res, 400, {
      error: error instanceof Error ? error.message : String(error),
      code: "launch_failed",
    });
  }
}

async function handleCompleteClone(
  req: IncomingMessage,
  res: ServerResponse,
  facade: OrganizationV2ApiFacade,
  maxBody: number,
): Promise<void> {
  const body = await requireBody(req, res, maxBody);
  if (body === null) return;
  const parsed = CompleteCloneBodySchema.safeParse(body);
  if (!parsed.success) {
    sendJson(res, 400, {
      error: "Invalid complete clone body",
      code: "invalid_body",
      issues: parsed.error.issues,
    });
    return;
  }
  try {
    sendJson(res, 200, {
      result: await facade.completeCloneVerified(
        compactUndefined(parsed.data as Record<string, unknown>) as never,
      ),
    });
  } catch (error) {
    sendJson(res, 400, {
      error: error instanceof Error ? error.message : String(error),
      code: "complete_failed",
    });
  }
}

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

/**
 * Register Organization v2 localhost HTTP routes.
 * Additive — does not replace Next-Gen Bot or harness routes.
 */
export function registerOrganizationV2Routes(
  router: LocalApiRouteRegistrar,
  deps: OrganizationV2RouteDeps = {},
): OrganizationV2RouteState {
  const state = createOrganizationV2RouteState(deps);
  const facade = state.facade;
  const maxBody = deps.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;

  router.register("GET", ORG_V2_ORGANIZATION_PATH, (req, res) =>
    handleGetOrganization(req, res, facade),
  );
  router.register("POST", ORG_V2_ORGANIZATION_PATH, (req, res) =>
    handlePatchOrganization(req, res, facade, maxBody),
  );
  router.register("GET", ORG_V2_SNAPSHOT_PATH, (req, res) =>
    handleGetSnapshot(req, res, facade),
  );
  router.register("GET", ORG_V2_PODS_PATH, (req, res) =>
    handleListPods(req, res, facade),
  );
  router.register("POST", ORG_V2_PODS_PATH, (req, res) =>
    handleUpsertPod(req, res, facade, maxBody),
  );
  router.register("GET", ORG_V2_BLUEPRINTS_PATH, (req, res) =>
    handleListBlueprints(req, res, facade),
  );
  router.register("POST", ORG_V2_BLUEPRINTS_PATH, (req, res) =>
    handleUpsertBlueprint(req, res, facade, maxBody),
  );
  router.register("GET", ORG_V2_CLONES_PATH, (req, res, url) =>
    handleListClones(req, res, url, facade),
  );
  router.register("POST", ORG_V2_CLONES_CREATE_PATH, (req, res) =>
    handleCreateClone(req, res, facade, maxBody),
  );
  router.register("POST", ORG_V2_CLONES_PREVIEW_PATH, (req, res) =>
    handlePreviewClone(req, res, facade, maxBody),
  );
  router.register("POST", ORG_V2_CLONES_LAUNCH_PATH, (req, res) =>
    handleLaunchClone(req, res, facade, maxBody),
  );
  router.register("POST", ORG_V2_CLONES_COMPLETE_PATH, (req, res) =>
    handleCompleteClone(req, res, facade, maxBody),
  );
  router.register("POST", ORG_V2_CLONES_FORK_PATH, (req, res) =>
    handleForkClone(req, res, facade, maxBody),
  );
  router.register("POST", ORG_V2_CHARTER_RESOLVE_PATH, (req, res) =>
    handleResolveCharter(req, res, facade, maxBody),
  );
  router.register("POST", ORG_V2_CHARTER_PROMOTE_PATH, (req, res) =>
    handlePromoteRule(req, res, facade, maxBody),
  );
  router.register("POST", ORG_V2_STEER_PATH, (req, res) =>
    handleSteer(req, res, facade, maxBody),
  );
  router.register("GET", ORG_V2_DECISIONS_PATH, (req, res, url) =>
    handleListDecisions(req, res, url, facade),
  );
  router.register("POST", ORG_V2_DECISIONS_RESOLVE_PATH, (req, res) =>
    handleResolveDecision(req, res, facade, maxBody),
  );
  router.register("POST", ORG_V2_BLACKBOARD_PATH, (req, res) =>
    handlePublishBlackboard(req, res, facade, maxBody),
  );
  router.register("POST", ORG_V2_ARTIFACTS_DELIVER_PATH, (req, res) =>
    handleDeliverArtifact(req, res, facade, maxBody),
  );
  router.register("POST", ORG_V2_ARTIFACTS_UPSERT_PATH, (req, res) =>
    handleUpsertArtifact(req, res, facade, maxBody),
  );
  router.register("POST", ORG_V2_GATES_RUN_PATH, (req, res) =>
    handleRunGate(req, res, facade, maxBody),
  );
  router.register("POST", ORG_V2_GATES_UPSERT_PATH, (req, res) =>
    handleUpsertGate(req, res, facade, maxBody),
  );
  router.register("POST", ORG_V2_WAR_ROOMS_PATH, (req, res) =>
    handleCreateWarRoom(req, res, facade, maxBody),
  );
  router.register("POST", ORG_V2_WAR_ROOMS_ARCHIVE_PATH, (req, res) =>
    handleArchiveWarRoom(req, res, facade, maxBody),
  );
  router.register("POST", ORG_V2_BUDGET_USAGE_PATH, (req, res) =>
    handleBudgetUsage(req, res, facade, maxBody),
  );
  router.register("GET", ORG_V2_BRIEFING_PATH, (req, res, url) =>
    handleBriefing(req, res, url, facade),
  );
  router.register("GET", ORG_V2_EVENTS_RECENT_PATH, (req, res, url) =>
    handleRecentEvents(req, res, url, facade),
  );

  return state;
}
