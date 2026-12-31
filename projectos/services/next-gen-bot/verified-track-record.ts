/**
 * Next-Gen Bot M1 Track 4 — VerifiedTrackRecord Service
 *
 * Phase 1 Marketplace 2.0 verifiable resume for Specialist Agents:
 * - Anchors ONLY to objective verification signals (never LLM self-claims)
 * - Tamper-evident local delivery receipts (canonical SHA-256 + HMAC-SHA256)
 * - Anti-gaming via independent-user/project logarithmic diminishing returns
 * - Privacy-audited Redacted Case Cards (no private repos/paths/source)
 * - Optional Phase 2 / monetization slots for forward-compatible listings
 *
 * Self-contained: does NOT import contracts.ts (parallel M1 tracks).
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import {
  auditExperiencePrivacy,
  redactForExperience,
} from "../harness/experience-distiller.js";

// ---------------------------------------------------------------------------
// Constants & schema version
// ---------------------------------------------------------------------------

export const DELIVERY_RECEIPT_SCHEMA_VERSION = 1 as const;
export const DELIVERY_RECEIPT_SIGNATURE_ALG = "HMAC-SHA256" as const;

/** Max case cards surfaced on an aggregated track record. */
export const MAX_CASE_CARDS = 24;

/**
 * Per-(user, project) anti-farming curve:
 * effective group weight = log2(1 + n). A single tenant looping 50 times
 * contributes ~5.7 weighted deliveries; 10 independent (user, project) pairs
 * contribute 10.
 */
export function perGroupWeight(receiptCountInGroup: number): number {
  if (receiptCountInGroup <= 0) return 0;
  return Math.log2(1 + receiptCountInGroup);
}

// ---------------------------------------------------------------------------
// Objective signals & core types
// ---------------------------------------------------------------------------

/** Hard objective verification signals — never self-reported LLM claims. */
export type ObjectiveVerdictSignals = {
  ciPassed: boolean;
  testsPassed: boolean;
  verifierPassed: boolean;
  userAccepted: boolean;
  zeroRollback: boolean;
};

/**
 * Unsigned delivery receipt input (pre-signature).
 * `userId` / `projectId` are opaque tenant keys used only for anti-gaming
 * aggregation — they never appear on Case Cards.
 */
export type DeliveryReceiptInput = {
  receiptId: string;
  agentId: string;
  /** ISO-8601 timestamp. */
  deliveredAt: string;
  /** Opaque independent-user key (do not put PII here). */
  userId: string;
  /** Opaque independent-project key (not a private repo path/name). */
  projectId: string;
  /** Sandbox / author self-tests are counted separately and never inflate resume metrics. */
  isSandboxSelfTest: boolean;
  domainTags: string[];
  /** Abstract problem category (e.g. "api-auth-regression") — no private names. */
  problemCategory: string;
  /** Abstract approach summary — no paths/source/secrets. */
  approachSummary: string;
  tokensUsed: number;
  objective: ObjectiveVerdictSignals;
  /**
   * True when the delivery passed objective gates on the first attempt
   * (no retry / no rescue). Used for objectivePassAt1Rate.
   */
  passAt1: boolean;
};

export type SignedDeliveryReceipt = DeliveryReceiptInput & {
  schemaVersion: typeof DELIVERY_RECEIPT_SCHEMA_VERSION;
  signatureAlg: typeof DELIVERY_RECEIPT_SIGNATURE_ALG;
  /** SHA-256 hex of canonical objective verdict payload. */
  payloadHash: string;
  /** HMAC-SHA256 hex over payloadHash using the local signing secret. */
  signature: string;
};

export type OfficialBenchmarkBadge = {
  suiteId: string;
  suiteVersion: string;
  passed: boolean;
  scoredAt: string;
  score?: number;
  label?: string;
};

export type MarketplacePricingTier = {
  id: string;
  label: string;
  priceCents?: number;
  currency?: string;
};

export type MarketplaceLicenseModel =
  | "free"
  | "paid"
  | "freemium"
  | "private_pack";

/**
 * Reserved Marketplace monetization / licensing metadata (Phase 1 stores,
 * Phase 2+ activates commercially).
 */
export type MarketplaceListingMetadata = {
  pricingTier?: MarketplacePricingTier[];
  licenseModel?: MarketplaceLicenseModel;
  /** Creator revenue share in basis points (0–10000). */
  revenueShareBps?: number;
};

/** Privacy-safe public case card — never includes repo names, paths, or source. */
export type RedactedCaseCard = {
  problemCategory: string;
  domainTags: string[];
  approachSummary: string;
  objectiveVerdict: ObjectiveVerdictSignals;
  passAt1: boolean;
  deliveredAt: string;
};

export type TrackRecordTrustTier =
  | "sandbox_only"
  | "single_tenant"
  | "emerging"
  | "established"
  | "high_confidence";

export type DomainBreakdownEntry = {
  domain: string;
  weightedDeliveries: number;
  receiptCount: number;
};

export type AggregatedTrackRecord = {
  agentId: string;
  schemaVersion: typeof DELIVERY_RECEIPT_SCHEMA_VERSION;
  generatedAt: string;
  /** Structurally/cryptographically rejected receipts. */
  rejectedReceipts: number;
  acceptedReceipts: number;
  sandboxSelfTestCount: number;
  /** Real (non-sandbox) accepted receipts before weighting. */
  realDeliveryCount: number;
  /** Anti-gaming weighted delivery mass (sum of per-receipt weights). */
  verifiedDeliveries: number;
  independentUserCount: number;
  independentProjectCount: number;
  objectivePassAt1Rate: number;
  userAcceptRate: number;
  cleanZeroRollbackRate: number;
  avgTokensPerDelivery: number;
  domainBreakdown: DomainBreakdownEntry[];
  trustTier: TrackRecordTrustTier;
  caseCards: RedactedCaseCard[];
  rejectedCaseCards: number;
  officialBenchmarkBadges: OfficialBenchmarkBadge[];
  listingMetadata: MarketplaceListingMetadata | null;
};

export type AggregateTrackRecordOptions = {
  signingSecret?: string;
  officialBadges?: OfficialBenchmarkBadge[];
  listingMetadata?: MarketplaceListingMetadata;
  /** Clock override for tests. */
  now?: string;
  /** Cap on emitted case cards (default MAX_CASE_CARDS). */
  maxCaseCards?: number;
};

export type VerifyDeliveryReceiptResult =
  | { ok: true; payloadHash: string }
  | {
      ok: false;
      reason:
        | "malformed"
        | "agent_mismatch"
        | "hash_mismatch"
        | "signature_invalid"
        | "schema_unsupported";
    };

// ---------------------------------------------------------------------------
// Canonical JSON / crypto helpers
// ---------------------------------------------------------------------------

type JsonPrimitive = string | number | boolean | null;
type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

/** Recursively sort object keys for deterministic hashing. */
export function canonicalize(value: unknown): JsonValue {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error("canonicalize: non-finite number");
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((entry) => canonicalize(entry));
  }
  if (isPlainObject(value)) {
    const out: { [key: string]: JsonValue } = {};
    for (const key of Object.keys(value).sort()) {
      out[key] = canonicalize(value[key]);
    }
    return out;
  }
  throw new Error(`canonicalize: unsupported type ${typeof value}`);
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function hmacSha256Hex(secret: string, text: string): string {
  return createHmac("sha256", secret).update(text, "utf8").digest("hex");
}

function safeEqualHex(a: string, b: string): boolean {
  try {
    const ba = Buffer.from(a, "hex");
    const bb = Buffer.from(b, "hex");
    if (ba.length !== bb.length || ba.length === 0) return false;
    return timingSafeEqual(ba, bb);
  } catch {
    return false;
  }
}

function roundMetric(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 10_000) / 10_000;
}

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function asNonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;
}

function asBoolean(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function asFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function parseObjective(raw: unknown): ObjectiveVerdictSignals | null {
  if (!isPlainObject(raw)) return null;
  const ciPassed = asBoolean(raw.ciPassed);
  const testsPassed = asBoolean(raw.testsPassed);
  const verifierPassed = asBoolean(raw.verifierPassed);
  const userAccepted = asBoolean(raw.userAccepted);
  const zeroRollback = asBoolean(raw.zeroRollback);
  if (
    ciPassed === null ||
    testsPassed === null ||
    verifierPassed === null ||
    userAccepted === null ||
    zeroRollback === null
  ) {
    return null;
  }
  return {
    ciPassed,
    testsPassed,
    verifierPassed,
    userAccepted,
    zeroRollback,
  };
}

/**
 * Canonical objective verdict payload used for integrity hashing.
 * Excludes signature fields themselves; includes all objective + identity
 * fields that must not be tampered with after signing.
 */
export function buildIntegrityPayload(
  input: DeliveryReceiptInput,
): Record<string, JsonValue> {
  return {
    agentId: input.agentId,
    approachSummary: input.approachSummary,
    deliveredAt: input.deliveredAt,
    domainTags: [...input.domainTags],
    isSandboxSelfTest: input.isSandboxSelfTest,
    objective: { ...input.objective },
    passAt1: input.passAt1,
    problemCategory: input.problemCategory,
    projectId: input.projectId,
    receiptId: input.receiptId,
    tokensUsed: input.tokensUsed,
    userId: input.userId,
  };
}

function assertValidInput(input: DeliveryReceiptInput): void {
  if (!asNonEmptyString(input.receiptId)) {
    throw new Error("createSignedDeliveryReceipt: receiptId required");
  }
  if (!asNonEmptyString(input.agentId)) {
    throw new Error("createSignedDeliveryReceipt: agentId required");
  }
  if (!asNonEmptyString(input.deliveredAt)) {
    throw new Error("createSignedDeliveryReceipt: deliveredAt required");
  }
  if (!asNonEmptyString(input.userId)) {
    throw new Error("createSignedDeliveryReceipt: userId required");
  }
  if (!asNonEmptyString(input.projectId)) {
    throw new Error("createSignedDeliveryReceipt: projectId required");
  }
  if (!asNonEmptyString(input.problemCategory)) {
    throw new Error("createSignedDeliveryReceipt: problemCategory required");
  }
  if (typeof input.approachSummary !== "string") {
    throw new Error("createSignedDeliveryReceipt: approachSummary required");
  }
  if (!Array.isArray(input.domainTags)) {
    throw new Error("createSignedDeliveryReceipt: domainTags must be an array");
  }
  if (!Number.isFinite(input.tokensUsed) || input.tokensUsed < 0) {
    throw new Error("createSignedDeliveryReceipt: tokensUsed must be >= 0");
  }
  if (typeof input.isSandboxSelfTest !== "boolean") {
    throw new Error("createSignedDeliveryReceipt: isSandboxSelfTest required");
  }
  if (typeof input.passAt1 !== "boolean") {
    throw new Error("createSignedDeliveryReceipt: passAt1 required");
  }
  if (!input.objective || typeof input.objective !== "object") {
    throw new Error("createSignedDeliveryReceipt: objective required");
  }
}

// ---------------------------------------------------------------------------
// Signing / verification
// ---------------------------------------------------------------------------

export function createSignedDeliveryReceipt(
  input: DeliveryReceiptInput,
  signingSecret: string,
): SignedDeliveryReceipt {
  if (!asNonEmptyString(signingSecret)) {
    throw new Error("createSignedDeliveryReceipt: signingSecret required");
  }
  assertValidInput(input);

  const integrity = buildIntegrityPayload({
    ...input,
    domainTags: [...input.domainTags],
    objective: { ...input.objective },
  });
  const payloadHash = sha256Hex(canonicalJson(integrity));
  const signature = hmacSha256Hex(signingSecret, payloadHash);

  return {
    ...input,
    domainTags: [...input.domainTags],
    objective: { ...input.objective },
    schemaVersion: DELIVERY_RECEIPT_SCHEMA_VERSION,
    signatureAlg: DELIVERY_RECEIPT_SIGNATURE_ALG,
    payloadHash,
    signature,
  };
}

function coerceReceipt(raw: unknown): SignedDeliveryReceipt | null {
  if (!isPlainObject(raw)) return null;
  const receiptId = asNonEmptyString(raw.receiptId);
  const agentId = asNonEmptyString(raw.agentId);
  const deliveredAt = asNonEmptyString(raw.deliveredAt);
  const userId = asNonEmptyString(raw.userId);
  const projectId = asNonEmptyString(raw.projectId);
  const problemCategory = asNonEmptyString(raw.problemCategory);
  const approachSummary =
    typeof raw.approachSummary === "string" ? raw.approachSummary : null;
  const tokensUsed = asFiniteNumber(raw.tokensUsed);
  const isSandboxSelfTest = asBoolean(raw.isSandboxSelfTest);
  const passAt1 = asBoolean(raw.passAt1);
  const objective = parseObjective(raw.objective);
  const schemaVersion = asFiniteNumber(raw.schemaVersion);
  const signatureAlg = asNonEmptyString(raw.signatureAlg);
  const payloadHash = asNonEmptyString(raw.payloadHash);
  const signature = asNonEmptyString(raw.signature);
  const domainTags = Array.isArray(raw.domainTags)
    ? raw.domainTags.filter((t): t is string => typeof t === "string")
    : null;

  if (
    !receiptId ||
    !agentId ||
    !deliveredAt ||
    !userId ||
    !projectId ||
    !problemCategory ||
    approachSummary === null ||
    tokensUsed === null ||
    tokensUsed < 0 ||
    isSandboxSelfTest === null ||
    passAt1 === null ||
    !objective ||
    schemaVersion === null ||
    !signatureAlg ||
    !payloadHash ||
    !signature ||
    domainTags === null
  ) {
    return null;
  }

  return {
    receiptId,
    agentId,
    deliveredAt,
    userId,
    projectId,
    isSandboxSelfTest,
    domainTags,
    problemCategory,
    approachSummary,
    tokensUsed,
    objective,
    passAt1,
    schemaVersion: schemaVersion as typeof DELIVERY_RECEIPT_SCHEMA_VERSION,
    signatureAlg: signatureAlg as typeof DELIVERY_RECEIPT_SIGNATURE_ALG,
    payloadHash,
    signature,
  };
}

export function verifyDeliveryReceipt(
  receipt: SignedDeliveryReceipt | unknown,
  signingSecret: string,
): VerifyDeliveryReceiptResult {
  if (!asNonEmptyString(signingSecret)) {
    return { ok: false, reason: "malformed" };
  }
  const parsed = coerceReceipt(receipt);
  if (!parsed) return { ok: false, reason: "malformed" };
  if (parsed.schemaVersion !== DELIVERY_RECEIPT_SCHEMA_VERSION) {
    return { ok: false, reason: "schema_unsupported" };
  }
  if (parsed.signatureAlg !== DELIVERY_RECEIPT_SIGNATURE_ALG) {
    return { ok: false, reason: "schema_unsupported" };
  }

  const integrity = buildIntegrityPayload(parsed);
  const expectedHash = sha256Hex(canonicalJson(integrity));
  if (!safeEqualHex(expectedHash, parsed.payloadHash)) {
    return { ok: false, reason: "hash_mismatch" };
  }

  const expectedSig = hmacSha256Hex(signingSecret, expectedHash);
  if (!safeEqualHex(expectedSig, parsed.signature)) {
    return { ok: false, reason: "signature_invalid" };
  }

  return { ok: true, payloadHash: expectedHash };
}

// ---------------------------------------------------------------------------
// Case cards (privacy)
// ---------------------------------------------------------------------------

export function buildRedactedCaseCard(
  receipt: SignedDeliveryReceipt,
): { ok: true; card: RedactedCaseCard } | { ok: false; violations: string[] } {
  const card: RedactedCaseCard = {
    problemCategory: redactForExperience(receipt.problemCategory),
    domainTags: receipt.domainTags.map((t) => redactForExperience(t)),
    approachSummary: redactForExperience(receipt.approachSummary),
    objectiveVerdict: { ...receipt.objective },
    passAt1: receipt.passAt1,
    deliveredAt: receipt.deliveredAt,
  };

  const audit = auditExperiencePrivacy(card);
  if (!audit.ok) {
    return { ok: false, violations: audit.violations };
  }
  return { ok: true, card };
}

// ---------------------------------------------------------------------------
// Trust tier
// ---------------------------------------------------------------------------

/**
 * Ordinal trust from anti-gaming weighted evidence.
 * Farmers with many same-tenant loops stay at single_tenant even with
 * high raw receipt counts; diverse independent tenants climb the ladder.
 */
export function deriveTrustTier(input: {
  sandboxSelfTestCount: number;
  realDeliveryCount: number;
  verifiedDeliveries: number;
  independentUserCount: number;
  independentProjectCount: number;
}): TrackRecordTrustTier {
  const {
    sandboxSelfTestCount,
    realDeliveryCount,
    verifiedDeliveries,
    independentUserCount,
    independentProjectCount,
  } = input;

  if (realDeliveryCount <= 0) {
    return sandboxSelfTestCount > 0 ? "sandbox_only" : "sandbox_only";
  }

  if (independentUserCount <= 1 && independentProjectCount <= 1) {
    return "single_tenant";
  }

  if (
    independentUserCount >= 8 &&
    independentProjectCount >= 8 &&
    verifiedDeliveries >= 8
  ) {
    return "high_confidence";
  }

  if (
    independentUserCount >= 4 &&
    independentProjectCount >= 3 &&
    verifiedDeliveries >= 4
  ) {
    return "established";
  }

  return "emerging";
}

const TRUST_TIER_RANK: Record<TrackRecordTrustTier, number> = {
  sandbox_only: 0,
  single_tenant: 1,
  emerging: 2,
  established: 3,
  high_confidence: 4,
};

export function compareTrustTier(
  a: TrackRecordTrustTier,
  b: TrackRecordTrustTier,
): number {
  return TRUST_TIER_RANK[a] - TRUST_TIER_RANK[b];
}

// ---------------------------------------------------------------------------
// Aggregation
// ---------------------------------------------------------------------------

type WeightedReceipt = {
  receipt: SignedDeliveryReceipt;
  weight: number;
};

function groupKey(userId: string, projectId: string): string {
  return `${userId}\u0000${projectId}`;
}

export function aggregateTrackRecord(
  agentId: string,
  receipts: readonly (SignedDeliveryReceipt | unknown)[],
  options: AggregateTrackRecordOptions = {},
): AggregatedTrackRecord {
  const agent = asNonEmptyString(agentId);
  if (!agent) {
    throw new Error("aggregateTrackRecord: agentId required");
  }

  const now = options.now ?? new Date().toISOString();
  const maxCards = options.maxCaseCards ?? MAX_CASE_CARDS;
  const signingSecret = options.signingSecret;

  let rejectedReceipts = 0;
  const accepted: SignedDeliveryReceipt[] = [];

  for (const raw of receipts) {
    const parsed = coerceReceipt(raw);
    if (!parsed) {
      rejectedReceipts += 1;
      continue;
    }
    if (parsed.agentId !== agent) {
      rejectedReceipts += 1;
      continue;
    }
    if (signingSecret) {
      const verified = verifyDeliveryReceipt(parsed, signingSecret);
      if (!verified.ok) {
        rejectedReceipts += 1;
        continue;
      }
    } else {
      // Structural integrity only: recompute hash without HMAC when no secret.
      const integrity = buildIntegrityPayload(parsed);
      const expectedHash = sha256Hex(canonicalJson(integrity));
      if (
        parsed.schemaVersion !== DELIVERY_RECEIPT_SCHEMA_VERSION ||
        !safeEqualHex(expectedHash, parsed.payloadHash)
      ) {
        rejectedReceipts += 1;
        continue;
      }
    }
    accepted.push(parsed);
  }

  const sandbox = accepted.filter((r) => r.isSandboxSelfTest);
  const real = accepted.filter((r) => !r.isSandboxSelfTest);

  // Anti-gaming weights on real deliveries only.
  const groups = new Map<string, SignedDeliveryReceipt[]>();
  for (const receipt of real) {
    const key = groupKey(receipt.userId, receipt.projectId);
    const bucket = groups.get(key);
    if (bucket) bucket.push(receipt);
    else groups.set(key, [receipt]);
  }

  const weighted: WeightedReceipt[] = [];
  for (const bucket of groups.values()) {
    const n = bucket.length;
    const total = perGroupWeight(n);
    const each = n > 0 ? total / n : 0;
    for (const receipt of bucket) {
      weighted.push({ receipt, weight: each });
    }
  }

  const verifiedDeliveries = weighted.reduce((sum, w) => sum + w.weight, 0);

  const independentUsers = new Set(real.map((r) => r.userId));
  const independentProjects = new Set(real.map((r) => r.projectId));

  let passAt1Mass = 0;
  let acceptMass = 0;
  let zeroRollbackMass = 0;
  let tokenMass = 0;
  let weightSum = 0;

  const domainWeights = new Map<string, { weight: number; count: number }>();

  for (const { receipt, weight } of weighted) {
    weightSum += weight;
    if (receipt.passAt1) passAt1Mass += weight;
    if (receipt.objective.userAccepted) acceptMass += weight;
    if (receipt.objective.zeroRollback) zeroRollbackMass += weight;
    tokenMass += receipt.tokensUsed * weight;

    for (const tag of receipt.domainTags) {
      const domain = tag.trim();
      if (!domain) continue;
      const prev = domainWeights.get(domain) ?? { weight: 0, count: 0 };
      domainWeights.set(domain, {
        weight: prev.weight + weight,
        count: prev.count + 1,
      });
    }
  }

  const objectivePassAt1Rate =
    weightSum > 0 ? clamp01(passAt1Mass / weightSum) : 0;
  const userAcceptRate = weightSum > 0 ? clamp01(acceptMass / weightSum) : 0;
  const cleanZeroRollbackRate =
    weightSum > 0 ? clamp01(zeroRollbackMass / weightSum) : 0;
  const avgTokensPerDelivery = weightSum > 0 ? tokenMass / weightSum : 0;

  const domainBreakdown: DomainBreakdownEntry[] = [...domainWeights.entries()]
    .map(([domain, stats]) => ({
      domain,
      weightedDeliveries: roundMetric(stats.weight),
      receiptCount: stats.count,
    }))
    .sort((a, b) => {
      if (b.weightedDeliveries !== a.weightedDeliveries) {
        return b.weightedDeliveries - a.weightedDeliveries;
      }
      return a.domain.localeCompare(b.domain);
    });

  // Case cards: prefer real deliveries, newest first; drop privacy failures.
  const caseSource = [...real].sort((a, b) =>
    a.deliveredAt < b.deliveredAt ? 1 : a.deliveredAt > b.deliveredAt ? -1 : 0,
  );
  const caseCards: RedactedCaseCard[] = [];
  let rejectedCaseCards = 0;
  for (const receipt of caseSource) {
    if (caseCards.length >= maxCards) break;
    const built = buildRedactedCaseCard(receipt);
    if (!built.ok) {
      rejectedCaseCards += 1;
      continue;
    }
    caseCards.push(built.card);
  }

  const trustTier = deriveTrustTier({
    sandboxSelfTestCount: sandbox.length,
    realDeliveryCount: real.length,
    verifiedDeliveries,
    independentUserCount: independentUsers.size,
    independentProjectCount: independentProjects.size,
  });

  const listingMetadata = options.listingMetadata
    ? { ...options.listingMetadata }
    : null;
  if (listingMetadata?.pricingTier) {
    listingMetadata.pricingTier = listingMetadata.pricingTier.map((tier) => ({
      ...tier,
    }));
  }

  const officialBenchmarkBadges = (options.officialBadges ?? []).map(
    (badge) => ({ ...badge }),
  );

  return {
    agentId: agent,
    schemaVersion: DELIVERY_RECEIPT_SCHEMA_VERSION,
    generatedAt: now,
    rejectedReceipts,
    acceptedReceipts: accepted.length,
    sandboxSelfTestCount: sandbox.length,
    realDeliveryCount: real.length,
    verifiedDeliveries: roundMetric(verifiedDeliveries),
    independentUserCount: independentUsers.size,
    independentProjectCount: independentProjects.size,
    objectivePassAt1Rate: roundMetric(objectivePassAt1Rate),
    userAcceptRate: roundMetric(userAcceptRate),
    cleanZeroRollbackRate: roundMetric(cleanZeroRollbackRate),
    avgTokensPerDelivery: roundMetric(avgTokensPerDelivery),
    domainBreakdown,
    trustTier,
    caseCards,
    rejectedCaseCards,
    officialBenchmarkBadges,
    listingMetadata,
  };
}

// ---------------------------------------------------------------------------
// Service facade
// ---------------------------------------------------------------------------

export class VerifiedTrackRecordService {
  createSignedDeliveryReceipt(
    input: DeliveryReceiptInput,
    signingSecret: string,
  ): SignedDeliveryReceipt {
    return createSignedDeliveryReceipt(input, signingSecret);
  }

  verifyDeliveryReceipt(
    receipt: SignedDeliveryReceipt | unknown,
    signingSecret: string,
  ): VerifyDeliveryReceiptResult {
    return verifyDeliveryReceipt(receipt, signingSecret);
  }

  aggregateTrackRecord(
    agentId: string,
    receipts: readonly (SignedDeliveryReceipt | unknown)[],
    options?: AggregateTrackRecordOptions,
  ): AggregatedTrackRecord {
    return aggregateTrackRecord(agentId, receipts, options);
  }

  buildRedactedCaseCard(
    receipt: SignedDeliveryReceipt,
  ): ReturnType<typeof buildRedactedCaseCard> {
    return buildRedactedCaseCard(receipt);
  }
}

export function createVerifiedTrackRecordService(): VerifiedTrackRecordService {
  return new VerifiedTrackRecordService();
}
