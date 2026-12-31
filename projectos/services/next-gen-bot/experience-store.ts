/**
 * Next-Gen Bot M1 Track 2 — Layered ExperienceStore
 * (Blueprint / Team / Private Overlay) + Two-Stage Retrieval +
 * Default-Local Opt-In Privacy Export Gate.
 *
 * Builds on V28 Track D `experience-distiller` ExperienceUnit helpers.
 * Self-contained: do not import from `./contracts.ts` or re-export via
 * `./index.ts` (Tracks 1/3/4 own those files in parallel).
 *
 * Privacy default: 100% local-private (`allowCrossUserExport: false`).
 * Blueprint upgrades are non-destructive overlays — private units,
 * suppressions, and overrides are never overwritten by a Blueprint bump.
 */
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";

import {
  ExperienceUnitSchema,
  auditExperiencePrivacy,
  redactForExperience,
  type ExperienceUnit,
} from "../harness/experience-distiller.js";

// ---------------------------------------------------------------------------
// Layer + store types
// ---------------------------------------------------------------------------

export type ExperienceLayerName = "blueprint" | "team" | "private";

export type ExperienceBlueprintLayer = {
  /** Semver-ish curated pack version, e.g. "1.0" / "1.1". */
  version: string;
  units: ExperienceUnit[];
};

export type ExperienceTeamLayer = {
  /** Optional org / team identifier (informational). */
  orgId: string | null;
  units: ExperienceUnit[];
};

export type ExperiencePrivateLayer = {
  /** Local instance units; same-id entries override lower layers. */
  units: ExperienceUnit[];
  /**
   * Blueprint/team unit ids this instance hides (non-destructive local
   * suppression — survives Blueprint upgrades).
   */
  suppressedUnitIds: string[];
};

export type ExperienceStoreOptions = {
  blueprintLayer?: ExperienceBlueprintLayer;
  teamLayer?: ExperienceTeamLayer | null;
  privateLayer?: ExperiencePrivateLayer;
  /**
   * Default privacy: false = local-private. Cross-user / marketplace export
   * still requires an explicit per-call `optInConfirmed` on
   * `exportShareablePack`.
   */
  allowCrossUserExport?: boolean;
};

export type KickoffRecallQuery = {
  domainTags?: readonly string[];
  stackTags?: readonly string[];
  taskSummary?: string;
  maxResults?: number;
  minConfidence?: number;
};

export type ErrorRecallQuery = {
  errorSignature: string;
  failingTool?: string;
  domainTags?: readonly string[];
  maxResults?: number;
};

export type ExperienceRecallResult = {
  units: ExperienceUnit[];
  /** Prompt-ready injection block (`formatExperienceInjection`). */
  injection: string;
  /** Deterministic scores aligned with `units` order. */
  scores: number[];
};

export type ExportShareablePackOptions = {
  /** Hard gate: must be exactly `true` or export is refused. */
  optInConfirmed: boolean;
  /** When true (default), include private-layer units as export candidates. */
  includePrivateUnits?: boolean;
};

export type ExportRejectedUnit = {
  unit: ExperienceUnit;
  violations: string[];
  reason: string;
};

export type ExportShareablePackResult = {
  exported: ExperienceUnit[];
  rejected: ExportRejectedUnit[];
};

export type ExperienceStoreSnapshot = {
  schemaVersion: 1;
  allowCrossUserExport: boolean;
  blueprintLayer: ExperienceBlueprintLayer;
  teamLayer: ExperienceTeamLayer | null;
  privateLayer: ExperiencePrivateLayer;
};

export type ResolvedExperienceUnit = ExperienceUnit & {
  layer: ExperienceLayerName;
};

const DEFAULT_KICKOFF_MAX = 5;
const DEFAULT_KICKOFF_MIN_CONFIDENCE = 0.45;
const DEFAULT_ERROR_MAX = 2;

const TOKEN_RE = /[a-z0-9][a-z0-9_./:+-]{1,}/giu;

// ---------------------------------------------------------------------------
// Pure helpers (exported for tests / prompt wiring)
// ---------------------------------------------------------------------------

export function emptyBlueprintLayer(
  version = "0.0",
): ExperienceBlueprintLayer {
  return { version, units: [] };
}

export function emptyTeamLayer(orgId: string | null = null): ExperienceTeamLayer {
  return { orgId, units: [] };
}

export function emptyPrivateLayer(): ExperiencePrivateLayer {
  return { units: [], suppressedUnitIds: [] };
}

function cloneUnit(unit: ExperienceUnit): ExperienceUnit {
  return ExperienceUnitSchema.parse(structuredClone(unit));
}

function cloneUnits(units: readonly ExperienceUnit[]): ExperienceUnit[] {
  return units.map(cloneUnit);
}

function normalizeIdList(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function redactUnit(unit: ExperienceUnit): ExperienceUnit {
  return ExperienceUnitSchema.parse({
    ...unit,
    problemSignature: redactForExperience(unit.problemSignature),
    domainTags: unit.domainTags.map(redactForExperience),
    approachSummary: redactForExperience(unit.approachSummary),
    pitfallsAvoided: unit.pitfallsAvoided.map(redactForExperience),
    verificationSignals: unit.verificationSignals.map(redactForExperience),
  });
}

function tokenize(text: string): string[] {
  if (!text) return [];
  const matches = text.toLowerCase().match(TOKEN_RE);
  return matches ?? [];
}

function termFrequency(tokens: readonly string[]): Map<string, number> {
  const tf = new Map<string, number>();
  for (const token of tokens) {
    tf.set(token, (tf.get(token) ?? 0) + 1);
  }
  return tf;
}

function uniqueTokens(tokens: readonly string[]): string[] {
  return [...new Set(tokens)];
}

function tagOverlap(
  queryTags: readonly string[],
  unitTags: readonly string[],
): number {
  if (queryTags.length === 0 || unitTags.length === 0) return 0;
  const unitSet = new Set(unitTags.map((t) => t.toLowerCase()));
  let hits = 0;
  for (const tag of queryTags) {
    const lower = tag.toLowerCase();
    if (unitSet.has(lower)) {
      hits += 1;
      continue;
    }
    // Soft match: stack tag appears inside a domain tag or vice versa.
    for (const unitTag of unitSet) {
      if (unitTag.includes(lower) || lower.includes(unitTag)) {
        hits += 0.5;
        break;
      }
    }
  }
  return hits;
}

function unitDocument(unit: ExperienceUnit): string {
  return [
    unit.problemSignature,
    unit.approachSummary,
    unit.domainTags.join(" "),
    unit.pitfallsAvoided.join(" "),
    unit.verificationSignals.join(" "),
  ].join("\n");
}

/**
 * Deterministic BM25-style score over a small corpus of experience units.
 * Corpus IDF is computed only over the candidate set passed in.
 */
function bm25Scores(
  queryTokens: readonly string[],
  docs: readonly { id: string; tokens: readonly string[] }[],
  options: { k1?: number; b?: number } = {},
): Map<string, number> {
  const k1 = options.k1 ?? 1.2;
  const b = options.b ?? 0.75;
  const scores = new Map<string, number>();
  if (queryTokens.length === 0 || docs.length === 0) {
    for (const doc of docs) scores.set(doc.id, 0);
    return scores;
  }

  const N = docs.length;
  const avgDl =
    docs.reduce((sum, doc) => sum + doc.tokens.length, 0) / Math.max(1, N);
  const df = new Map<string, number>();
  const tfs: Map<string, number>[] = [];
  for (const doc of docs) {
    const tf = termFrequency(doc.tokens);
    tfs.push(tf);
    for (const term of tf.keys()) {
      df.set(term, (df.get(term) ?? 0) + 1);
    }
  }

  const qtf = termFrequency(queryTokens);
  for (let i = 0; i < docs.length; i += 1) {
    const doc = docs[i]!;
    const tf = tfs[i]!;
    const dl = doc.tokens.length;
    let score = 0;
    for (const [term, qf] of qtf) {
      const f = tf.get(term) ?? 0;
      if (f === 0) continue;
      const n = df.get(term) ?? 0;
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
      const denom = f + k1 * (1 - b + (b * dl) / Math.max(1, avgDl));
      score += idf * ((f * (k1 + 1)) / denom) * (1 + Math.log(1 + qf));
    }
    scores.set(doc.id, score);
  }
  return scores;
}

function signatureOverlap(a: string, b: string): number {
  const aTokens = new Set(uniqueTokens(tokenize(a)));
  if (aTokens.size === 0) return 0;
  const bTokens = uniqueTokens(tokenize(b));
  let hits = 0;
  for (const token of bTokens) {
    if (aTokens.has(token)) hits += 1;
  }
  return hits / Math.max(aTokens.size, 1);
}

/**
 * Format recalled units for prompt injection (kickoff / error recovery).
 */
export function formatExperienceInjection(
  units: readonly ExperienceUnit[],
): string {
  if (units.length === 0) {
    return "";
  }
  const blocks = units.map((unit, index) => {
    const pitfalls =
      unit.pitfallsAvoided.length > 0
        ? unit.pitfallsAvoided.map((p) => `- ${p}`).join("\n")
        : "- (none recorded)";
    const tags =
      unit.domainTags.length > 0 ? unit.domainTags.join(", ") : "(none)";
    return [
      `### Experience ${index + 1}: \`${unit.id}\``,
      `- status: ${unit.status}`,
      `- confidence: ${unit.confidenceScore.toFixed(3)}`,
      `- verifiedRuns: ${unit.verifiedRunCount} pass / ${unit.failedRunCount} fail`,
      `- domainTags: ${tags}`,
      `- problemSignature: ${unit.problemSignature}`,
      `- approachSummary: ${unit.approachSummary}`,
      `- pitfallsAvoided:`,
      pitfalls,
    ].join("\n");
  });
  return ["## Recalled Experience Units", ...blocks].join("\n\n");
}

// ---------------------------------------------------------------------------
// ExperienceStore
// ---------------------------------------------------------------------------

export class ExperienceStore {
  private blueprintLayer: ExperienceBlueprintLayer;
  private teamLayer: ExperienceTeamLayer | null;
  private privateLayer: ExperiencePrivateLayer;
  /** Privacy default — always starts false unless explicitly enabled. */
  private allowCrossUserExport: boolean;

  constructor(options: ExperienceStoreOptions = {}) {
    this.blueprintLayer = {
      version: options.blueprintLayer?.version ?? "0.0",
      units: cloneUnits(options.blueprintLayer?.units ?? []),
    };
    this.teamLayer =
      options.teamLayer === undefined
        ? null
        : options.teamLayer === null
          ? null
          : {
              orgId: options.teamLayer.orgId,
              units: cloneUnits(options.teamLayer.units),
            };
    this.privateLayer = {
      units: cloneUnits(options.privateLayer?.units ?? []),
      suppressedUnitIds: normalizeIdList(
        options.privateLayer?.suppressedUnitIds ?? [],
      ),
    };
    this.allowCrossUserExport = options.allowCrossUserExport === true;
  }

  /** Snapshot privacy flag (default false). */
  getAllowCrossUserExport(): boolean {
    return this.allowCrossUserExport;
  }

  /**
   * Flip the store-level export policy. Does NOT by itself export anything —
   * `exportShareablePack` still requires `optInConfirmed: true`.
   */
  setAllowCrossUserExport(allow: boolean): void {
    this.allowCrossUserExport = allow === true;
  }

  getBlueprintLayer(): ExperienceBlueprintLayer {
    return {
      version: this.blueprintLayer.version,
      units: cloneUnits(this.blueprintLayer.units),
    };
  }

  getTeamLayer(): ExperienceTeamLayer | null {
    if (!this.teamLayer) return null;
    return {
      orgId: this.teamLayer.orgId,
      units: cloneUnits(this.teamLayer.units),
    };
  }

  getPrivateLayer(): ExperiencePrivateLayer {
    return {
      units: cloneUnits(this.privateLayer.units),
      suppressedUnitIds: [...this.privateLayer.suppressedUnitIds],
    };
  }

  /**
   * Replace the curated Blueprint pack. Private units, suppressions, and
   * team layer are preserved verbatim (Overlay invariance).
   */
  upgradeBlueprintLayer(next: ExperienceBlueprintLayer): void {
    this.blueprintLayer = {
      version: next.version,
      units: cloneUnits(next.units),
    };
  }

  /** Alias used by callers that set an initial Blueprint rather than upgrade. */
  setBlueprintLayer(next: ExperienceBlueprintLayer): void {
    this.upgradeBlueprintLayer(next);
  }

  setTeamLayer(next: ExperienceTeamLayer | null): void {
    this.teamLayer =
      next === null
        ? null
        : { orgId: next.orgId, units: cloneUnits(next.units) };
  }

  upsertPrivateUnit(unit: ExperienceUnit): void {
    const parsed = cloneUnit(unit);
    const idx = this.privateLayer.units.findIndex((u) => u.id === parsed.id);
    if (idx >= 0) {
      this.privateLayer.units[idx] = parsed;
    } else {
      this.privateLayer.units.push(parsed);
    }
  }

  removePrivateUnit(unitId: string): boolean {
    const before = this.privateLayer.units.length;
    this.privateLayer.units = this.privateLayer.units.filter(
      (u) => u.id !== unitId,
    );
    return this.privateLayer.units.length < before;
  }

  suppressUnit(unitId: string): void {
    if (!unitId) return;
    if (!this.privateLayer.suppressedUnitIds.includes(unitId)) {
      this.privateLayer.suppressedUnitIds.push(unitId);
    }
  }

  unsuppressUnit(unitId: string): void {
    this.privateLayer.suppressedUnitIds =
      this.privateLayer.suppressedUnitIds.filter((id) => id !== unitId);
  }

  /**
   * 3-layer overlay resolution:
   * blueprint ← team ← private (same-id private wins), then drop suppressed
   * and optionally deprecated.
   */
  resolveActiveUnits(options: {
    includeDeprecated?: boolean;
  } = {}): ResolvedExperienceUnit[] {
    const includeDeprecated = options.includeDeprecated === true;
    const byId = new Map<string, ResolvedExperienceUnit>();

    for (const unit of this.blueprintLayer.units) {
      byId.set(unit.id, { ...cloneUnit(unit), layer: "blueprint" });
    }
    if (this.teamLayer) {
      for (const unit of this.teamLayer.units) {
        byId.set(unit.id, { ...cloneUnit(unit), layer: "team" });
      }
    }
    for (const unit of this.privateLayer.units) {
      byId.set(unit.id, { ...cloneUnit(unit), layer: "private" });
    }

    const suppressed = new Set(this.privateLayer.suppressedUnitIds);
    const resolved: ResolvedExperienceUnit[] = [];
    for (const unit of byId.values()) {
      if (suppressed.has(unit.id)) continue;
      if (!includeDeprecated && unit.status === "deprecated") continue;
      resolved.push(unit);
    }
    // Stable order: layer precedence already applied; sort by id for determinism.
    resolved.sort((a, b) => a.id.localeCompare(b.id));
    return resolved;
  }

  /**
   * Stage-1 kickoff recall: BM25 + domain/stack tag overlap, confidence-weighted.
   * Returns Top `maxResults` (default 5) active units above `minConfidence`.
   */
  recallForKickoff(query: KickoffRecallQuery = {}): ExperienceRecallResult {
    const maxResults = query.maxResults ?? DEFAULT_KICKOFF_MAX;
    const minConfidence = query.minConfidence ?? DEFAULT_KICKOFF_MIN_CONFIDENCE;
    const domainTags = query.domainTags ?? [];
    const stackTags = query.stackTags ?? [];
    const taskSummary = query.taskSummary ?? "";

    const candidates = this.resolveActiveUnits().filter(
      (unit) => unit.confidenceScore >= minConfidence,
    );

    const queryTokens = uniqueTokens([
      ...tokenize(taskSummary),
      ...domainTags.flatMap((t) => tokenize(t)),
      ...stackTags.flatMap((t) => tokenize(t)),
    ]);

    const docs = candidates.map((unit) => ({
      id: unit.id,
      tokens: tokenize(unitDocument(unit)),
    }));
    const bm25 = bm25Scores(queryTokens, docs);

    const ranked = candidates
      .map((unit) => {
        const domainHits = tagOverlap(domainTags, unit.domainTags);
        const stackHits = tagOverlap(stackTags, unit.domainTags);
        const stackDocHits = tagOverlap(
          stackTags,
          tokenize(unitDocument(unit)),
        );
        const textScore = bm25.get(unit.id) ?? 0;
        const raw =
          textScore * 1.0 +
          domainHits * 2.5 +
          stackHits * 2.0 +
          stackDocHits * 1.0 +
          signatureOverlap(taskSummary, unit.problemSignature) * 1.5;
        const score = raw * (0.35 + 0.65 * unit.confidenceScore);
        return { unit, score };
      })
      .filter((row) => row.score > 0)
      .sort(
        (a, b) =>
          b.score - a.score ||
          b.unit.confidenceScore - a.unit.confidenceScore ||
          a.unit.id.localeCompare(b.unit.id),
      )
      .slice(0, Math.max(0, maxResults));

    const units = ranked.map((row) => {
      const { layer: _layer, ...rest } = row.unit;
      void _layer;
      return rest as ExperienceUnit;
    });
    const scores = ranked.map((row) => roundScore(row.score));
    return {
      units,
      scores,
      injection: formatExperienceInjection(units),
    };
  }

  /**
   * Stage-2 stuck/rollback recall: match `errorSignature` / failing tool
   * against `problemSignature` + `pitfallsAvoided`.
   */
  recallForError(query: ErrorRecallQuery): ExperienceRecallResult {
    const maxResults = query.maxResults ?? DEFAULT_ERROR_MAX;
    const domainTags = query.domainTags ?? [];
    const errorSignature = query.errorSignature;
    const failingTool = query.failingTool ?? "";

    const candidates = this.resolveActiveUnits();
    const ranked = candidates
      .map((unit) => {
        const sigHit = signatureOverlap(errorSignature, unit.problemSignature);
        const pitfallBlob = unit.pitfallsAvoided.join("\n");
        const pitfallHit = signatureOverlap(errorSignature, pitfallBlob);
        let toolHit = 0;
        if (failingTool) {
          const toolLower = failingTool.toLowerCase();
          if (unit.problemSignature.toLowerCase().includes(toolLower)) {
            toolHit += 1;
          }
          for (const pitfall of unit.pitfallsAvoided) {
            if (pitfall.toLowerCase().includes(toolLower)) {
              toolHit += 1.5;
            }
          }
        }
        const domainHits = tagOverlap(domainTags, unit.domainTags);
        const raw =
          sigHit * 3.0 + pitfallHit * 2.5 + toolHit * 2.0 + domainHits * 1.0;
        const score = raw * (0.35 + 0.65 * unit.confidenceScore);
        return { unit, score };
      })
      .filter((row) => row.score > 0)
      .sort(
        (a, b) =>
          b.score - a.score ||
          b.unit.confidenceScore - a.unit.confidenceScore ||
          a.unit.id.localeCompare(b.unit.id),
      )
      .slice(0, Math.max(0, maxResults));

    const units = ranked.map((row) => {
      const { layer: _layer, ...rest } = row.unit;
      void _layer;
      return rest as ExperienceUnit;
    });
    const scores = ranked.map((row) => roundScore(row.score));
    return {
      units,
      scores,
      injection: formatExperienceInjection(units),
    };
  }

  /**
   * Opt-in privacy export gate for marketplace / public contribution packs.
   * Hard-blocks unless `optInConfirmed === true`. Every candidate is redacted
   * then audited; leaky units land in `rejected`.
   */
  exportShareablePack(
    options: ExportShareablePackOptions,
  ): ExportShareablePackResult {
    if (options.optInConfirmed !== true) {
      throw new Error(
        "exportShareablePack refused: optInConfirmed must be true (default-local privacy; cross-user export requires explicit opt-in)",
      );
    }

    const includePrivateUnits = options.includePrivateUnits !== false;
    const candidates: ExperienceUnit[] = [];
    const seen = new Set<string>();

    const pushAll = (units: readonly ExperienceUnit[]) => {
      for (const unit of units) {
        if (seen.has(unit.id)) continue;
        seen.add(unit.id);
        candidates.push(cloneUnit(unit));
      }
    };

    // Prefer private overrides when included, else lower layers.
    if (includePrivateUnits) {
      pushAll(this.privateLayer.units);
    }
    if (this.teamLayer) pushAll(this.teamLayer.units);
    pushAll(this.blueprintLayer.units);

    // Drop suppressed unless a private override reintroduced the same id
    // (already handled by push order when includePrivateUnits).
    const suppressed = new Set(this.privateLayer.suppressedUnitIds);
    const filtered = candidates.filter((unit) => {
      if (!suppressed.has(unit.id)) return true;
      // Suppressed blueprint/team units stay out; a private copy may still export
      // when includePrivateUnits and the private layer holds that id.
      return (
        includePrivateUnits &&
        this.privateLayer.units.some((p) => p.id === unit.id)
      );
    });

    const exported: ExperienceUnit[] = [];
    const rejected: ExportRejectedUnit[] = [];

    for (const unit of filtered) {
      if (unit.status === "deprecated") {
        rejected.push({
          unit: cloneUnit(unit),
          violations: [],
          reason: "deprecated_unit",
        });
        continue;
      }
      const scrubbed = redactUnit(unit);
      const audit = auditExperiencePrivacy(scrubbed);
      if (!audit.ok) {
        rejected.push({
          unit: scrubbed,
          violations: [...audit.violations],
          reason: "privacy_audit_failed",
        });
        continue;
      }
      exported.push(scrubbed);
    }

    return { exported, rejected };
  }

  toSnapshot(): ExperienceStoreSnapshot {
    return {
      schemaVersion: 1,
      allowCrossUserExport: this.allowCrossUserExport,
      blueprintLayer: this.getBlueprintLayer(),
      teamLayer: this.getTeamLayer(),
      privateLayer: this.getPrivateLayer(),
    };
  }

  static fromSnapshot(snapshot: ExperienceStoreSnapshot): ExperienceStore {
    return new ExperienceStore({
      blueprintLayer: snapshot.blueprintLayer,
      teamLayer: snapshot.teamLayer,
      privateLayer: snapshot.privateLayer,
      allowCrossUserExport: snapshot.allowCrossUserExport,
    });
  }

  /**
   * Persist the full store as JSONL (meta line + one unit line per layer entry)
   * using an atomic temp-file rename.
   */
  saveToJsonl(filePath: string): void {
    const lines: string[] = [];
    lines.push(
      JSON.stringify({
        type: "meta",
        schemaVersion: 1,
        allowCrossUserExport: this.allowCrossUserExport,
        blueprintVersion: this.blueprintLayer.version,
        teamOrgId: this.teamLayer?.orgId ?? null,
        suppressedUnitIds: [...this.privateLayer.suppressedUnitIds],
      }),
    );

    for (const unit of this.blueprintLayer.units) {
      lines.push(
        JSON.stringify({ type: "unit", layer: "blueprint", unit }),
      );
    }
    if (this.teamLayer) {
      for (const unit of this.teamLayer.units) {
        lines.push(JSON.stringify({ type: "unit", layer: "team", unit }));
      }
    }
    for (const unit of this.privateLayer.units) {
      lines.push(JSON.stringify({ type: "unit", layer: "private", unit }));
    }

    const payload = `${lines.join("\n")}\n`;
    atomicWriteText(filePath, payload);
  }

  /**
   * Load a store previously written by `saveToJsonl`. Missing file → empty store.
   */
  static loadFromJsonl(filePath: string): ExperienceStore {
    if (!existsSync(filePath)) {
      return new ExperienceStore();
    }
    const raw = readFileSync(filePath, "utf8");
    const lines = raw.split(/\r?\n/u).filter((line) => line.trim().length > 0);

    let allowCrossUserExport = false;
    let blueprintVersion = "0.0";
    let teamOrgId: string | null = null;
    let suppressedUnitIds: string[] = [];
    const blueprintUnits: ExperienceUnit[] = [];
    const teamUnits: ExperienceUnit[] = [];
    const privateUnits: ExperienceUnit[] = [];
    let sawTeam = false;

    for (const line of lines) {
      const parsed = JSON.parse(line) as Record<string, unknown>;
      if (parsed.type === "meta") {
        allowCrossUserExport = parsed.allowCrossUserExport === true;
        blueprintVersion =
          typeof parsed.blueprintVersion === "string"
            ? parsed.blueprintVersion
            : "0.0";
        teamOrgId =
          typeof parsed.teamOrgId === "string" || parsed.teamOrgId === null
            ? (parsed.teamOrgId as string | null)
            : null;
        suppressedUnitIds = Array.isArray(parsed.suppressedUnitIds)
          ? normalizeIdList(
              parsed.suppressedUnitIds.filter(
                (id): id is string => typeof id === "string",
              ),
            )
          : [];
        continue;
      }
      if (parsed.type === "unit") {
        const layer = parsed.layer;
        const unit = ExperienceUnitSchema.parse(parsed.unit);
        if (layer === "blueprint") blueprintUnits.push(unit);
        else if (layer === "team") {
          sawTeam = true;
          teamUnits.push(unit);
        } else if (layer === "private") privateUnits.push(unit);
      }
    }

    return new ExperienceStore({
      allowCrossUserExport,
      blueprintLayer: { version: blueprintVersion, units: blueprintUnits },
      teamLayer: sawTeam || teamOrgId !== null
        ? { orgId: teamOrgId, units: teamUnits }
        : null,
      privateLayer: { units: privateUnits, suppressedUnitIds },
    });
  }
}

function roundScore(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function atomicWriteText(filePath: string, contents: string): void {
  const directory = dirname(filePath);
  mkdirSync(directory, { recursive: true });
  const tempPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tempPath, contents, "utf8");
  renameSync(tempPath, filePath);
}
