import { existsSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";

import type {
  CodeImpactResult,
  CodeSymbolHit,
  CodeSymbolKind,
  CodeSymbolQueryOmission,
} from "../../contracts/code-intelligence.js";
import {
  CodeGraphCallSchema,
  CodeGraphFileFactsSchema,
  emptyCodeGraphStatus,
  type CodeGraphCall,
  type CodeGraphFileFacts,
  type CodeGraphStatus,
  type CodeGraphSymbolFact,
} from "../../contracts/code-graph.js";
import { containsHighConfidenceSecret } from "../high-confidence-secret-patterns.js";
import { hashGraphFileContent } from "./hash.js";
import { pathHasCodeGraphComponent } from "./ignore.js";
import {
  contentLooksLikeSymbol,
  mapGraphKind,
  mapProvenance,
  graphSymbolId,
  type GraphNodeRecord,
} from "./map.js";

interface CodeSymbolQueryResult {
  symbols: CodeSymbolHit[];
  omissions: CodeSymbolQueryOmission[];
}

const MAX_LOOKUP_HITS = 64;
const SENSITIVE_EXTENSIONS = new Set([".key", ".pem", ".p12", ".pfx", ".crt", ".cer"]);
const IGNORED_COMPONENTS = new Set([
  "node_modules",
  ".next",
  "dist",
  "build",
  "coverage",
  ".git",
  ".projectos",
  ".codegraph",
]);

export interface CodeGraphTestBackend {
  status(workspaceRoot: string): CodeGraphStatus;
  query(workspaceRoot: string, method: string, params: Record<string, unknown>): unknown | null;
}

let runtimeBackend: CodeGraphTestBackend | null = null;
let testBackend: CodeGraphTestBackend | null = null;

export function installCodeGraphRuntimeBackend(backend: CodeGraphTestBackend | null): void {
  runtimeBackend = backend;
}

export function installCodeGraphTestBackend(backend: CodeGraphTestBackend | null): void {
  testBackend = backend;
}

function activeBackend(): CodeGraphTestBackend | null {
  return testBackend ?? runtimeBackend;
}

export function graphLookupSymbols(input: {
  workspaceRoot: string;
  name: string;
  pathPrefix?: string;
  nodeIdsByPath?: ReadonlyMap<string, readonly string[]>;
  exportedOnly?: boolean;
}): CodeSymbolQueryResult | null {
  if (!graphReady(input.workspaceRoot)) return null;
  const raw = query(input.workspaceRoot, "lookup", { name: input.name });
  if (!Array.isArray(raw)) return null;
  const hits: CodeSymbolHit[] = [];
  const omissions: CodeSymbolQueryOmission[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (hits.length >= MAX_LOOKUP_HITS) break;
    const mapped = mapHit(input.workspaceRoot, item, input.nodeIdsByPath, omissions, seen);
    if (!mapped) continue;
    if (input.pathPrefix && mapped.path !== input.pathPrefix && !mapped.path.startsWith(`${input.pathPrefix}/`)) {
      continue;
    }
    if ((input.exportedOnly ?? true) && !mapped.exported) continue;
    hits.push(toLegacyHit(mapped));
  }
  return { symbols: hits, omissions };
}

export function graphSymbolsInFile(input: {
  workspaceRoot: string;
  path: string;
  nodeIdsByPath?: ReadonlyMap<string, readonly string[]>;
  exportedOnly?: boolean;
}): CodeSymbolQueryResult | null {
  if (!graphReady(input.workspaceRoot)) return null;
  const raw = query(input.workspaceRoot, "symbolsInFile", { path: input.path });
  if (!Array.isArray(raw)) return null;
  const hits: CodeSymbolHit[] = [];
  const omissions: CodeSymbolQueryOmission[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const mapped = mapHit(input.workspaceRoot, item, input.nodeIdsByPath, omissions, seen);
    if (!mapped) continue;
    if ((input.exportedOnly ?? true) && !mapped.exported) continue;
    hits.push(toLegacyHit(mapped));
  }
  return { symbols: hits, omissions };
}

export function graphImpactOverlay(input: {
  workspaceRoot: string;
  path: string;
  symbolName?: string;
  nodeIdsByPath?: ReadonlyMap<string, readonly string[]>;
}): Pick<CodeImpactResult, "callers" | "callees" | "impactFiles"> | null {
  if (!graphReady(input.workspaceRoot)) return null;
  const facts = graphFileFacts(input);
  if (!facts) return null;
  const callers = input.symbolName
    ? facts.callers.filter((call) => call.toName === input.symbolName)
    : facts.callers;
  const callees = input.symbolName
    ? facts.callees.filter((call) => call.fromName === input.symbolName)
    : facts.callees;
  const impactFiles = [...new Set([
    ...callers.map((call) => call.fromPath),
    ...callees.map((call) => call.toPath),
  ])].filter((path) => path !== input.path);
  return { callers, callees, impactFiles };
}

export function graphFileFacts(input: {
  workspaceRoot: string;
  path: string;
  nodeIdsByPath?: ReadonlyMap<string, readonly string[]>;
}): CodeGraphFileFacts | null {
  const status = currentStatus(input.workspaceRoot);
  if (!graphReady(input.workspaceRoot)) {
    return CodeGraphFileFactsSchema.parse({
      path: input.path,
      status,
      stale: false,
      symbols: [],
      callers: [],
      callees: [],
      omissions: status.failureReason
        ? [{ path: input.path, reason: "unavailable" }]
        : [],
    });
  }
  const raw = query(input.workspaceRoot, "fileFacts", { path: input.path }, 4_000);
  if (!raw || typeof raw !== "object") return null;
  const record = raw as {
    nodes?: unknown[];
    callers?: Array<{ node?: unknown; edge?: { kind?: string; provenance?: string; line?: number }; target?: GraphNodeRecord }>;
    callees?: Array<{ node?: unknown; edge?: { kind?: string; provenance?: string; line?: number }; target?: GraphNodeRecord }>;
    unresolved?: Array<{ path: string; reason: string }>;
    cycles?: unknown;
    pending?: boolean;
  };
  const omissions: CodeSymbolQueryOmission[] = [];
  const seen = new Set<string>();
  const symbols: CodeGraphSymbolFact[] = [];
  for (const node of record.nodes ?? []) {
    const mapped = mapHit(input.workspaceRoot, node, input.nodeIdsByPath, omissions, seen);
    if (mapped) symbols.push(mapped);
  }
  const callers = mapCalls(input.workspaceRoot, record.callers ?? [], "caller", input.nodeIdsByPath);
  const callees = mapCalls(input.workspaceRoot, record.callees ?? [], "callee", input.nodeIdsByPath);
  const fileOmissions = [
    ...(record.pending ? [{ path: input.path, reason: "pending_sync" }] : []),
    ...(record.unresolved ?? []).map((item) => ({ path: item.path, reason: item.reason })),
    ...omissions.map((item) => ({ path: item.path, reason: item.reason })),
  ];
  const stale = Boolean(record.pending) || fileOmissions.some((item) => item.reason === "stale");
  const mappedCycles = mappedCycleGroups(record.cycles);
  return CodeGraphFileFactsSchema.parse({
    path: input.path,
    status,
    stale,
    symbols,
    callers,
    callees,
    omissions: fileOmissions.slice(0, 2_000),
    ...(mappedCycles.length > 0 ? { cycles: mappedCycles } : {}),
  });
}

function mappedCycleGroups(value: unknown): string[][] {
  if (!Array.isArray(value)) return [];
  const groups: string[][] = [];
  for (const group of value) {
    if (!Array.isArray(group)) continue;
    const paths = group.filter((item): item is string => typeof item === "string" && item.length > 0).slice(0, 16);
    if (paths.length >= 2) groups.push(paths);
    if (groups.length >= 8) break;
  }
  return groups;
}

export function graphCallersForFile(input: {
  workspaceRoot: string;
  path: string;
  limit?: number;
}): string[] {
  const facts = graphFileFacts(input);
  if (!facts) return [];
  const paths: string[] = [];
  for (const call of facts.callers) {
    if (call.provenance === "heuristic") continue;
    if (!paths.includes(call.fromPath) && call.fromPath !== input.path) paths.push(call.fromPath);
    if (paths.length >= (input.limit ?? 12)) break;
  }
  return paths;
}

export function graphSuggestedTests(input: {
  workspaceRoot: string;
  plannedPaths: readonly string[];
}): string[] {
  if (!graphReady(input.workspaceRoot)) return [];
  const found: string[] = [];
  for (const path of input.plannedPaths) {
    const raw = query(input.workspaceRoot, "impact", { path });
    if (!raw || typeof raw !== "object") continue;
    const dependents = (raw as { dependents?: unknown }).dependents;
    if (!Array.isArray(dependents)) continue;
    for (const dependent of dependents) {
      if (typeof dependent !== "string") continue;
      if (!/\.(test|spec)\.[^.]+$/u.test(dependent)) continue;
      if (!existsSync(join(input.workspaceRoot, dependent))) continue;
      if (!found.includes(dependent)) found.push(dependent);
    }
  }
  return found;
}

export function graphContextMarkdown(input: {
  workspaceRoot: string;
  question: string;
  allowedReadPaths: readonly string[];
  maxChars?: number;
}): { markdown: string; suggestedPaths: string[]; truncated: boolean; lowConfidence: boolean } | null {
  if (!graphReady(input.workspaceRoot)) return null;
  const raw = query(input.workspaceRoot, "context", {
    query: input.question,
    maxNodes: 24,
  }, 4_000);
  if (!raw || typeof raw !== "object") return null;
  const record = raw as {
    nodes?: unknown[];
    truncated?: boolean;
    confidence?: string | null;
  };
  const allowed = new Set(input.allowedReadPaths);
  const excerpts: string[] = [];
  const suggestedPaths: string[] = [];
  let used = 0;
  const budget = input.maxChars ?? 6_000;
  for (const node of record.nodes ?? []) {
    if (!isGraphNode(node)) continue;
    const path = node.filePath;
    if (!path || pathHasCodeGraphComponent(path)) continue;
    if (allowed.size > 0 && !allowed.has(path)) {
      if (!suggestedPaths.includes(path)) suggestedPaths.push(path);
      continue;
    }
    const excerpt = readExcerpt(input.workspaceRoot, path, node.startLine, node.name);
    if (!excerpt) continue;
    if (used + excerpt.length > budget) {
      return {
        markdown: wrapContext(excerpts, true, record.confidence === "low", suggestedPaths),
        suggestedPaths,
        truncated: true,
        lowConfidence: record.confidence === "low",
      };
    }
    excerpts.push(excerpt);
    used += excerpt.length;
  }
  if (excerpts.length === 0 && suggestedPaths.length === 0) return null;
  return {
    markdown: wrapContext(excerpts, Boolean(record.truncated), record.confidence === "low", suggestedPaths),
    suggestedPaths,
    truncated: Boolean(record.truncated),
    lowConfidence: record.confidence === "low",
  };
}

export interface GraphScanEvidence {
  markdown: string;
  used: string[];
  routes: number;
  dependencies: number;
  unmappedWidelyCalled: number;
}

export function graphScanEvidence(input: {
  workspaceRoot: string;
  mappedPaths: readonly string[];
}): GraphScanEvidence | null {
  if (!graphReady(input.workspaceRoot)) return null;
  const raw = query(input.workspaceRoot, "scanEvidence", {}, 8_000);
  if (!raw || typeof raw !== "object") return null;
  const record = raw as {
    routes?: Array<{ url?: string; handler?: string; handlerFile?: string; handlerLine?: number; routeFile?: string }>;
    dependencies?: Array<{ from?: string; to?: string }>;
    widelyCalled?: Array<{ path?: string; dependents?: number }>;
    cycles?: unknown;
  };
  const mapped = new Set(input.mappedPaths);
  const routes = (record.routes ?? []).filter((entry) => typeof entry.handlerFile === "string").slice(0, 40);
  const dependencies = (record.dependencies ?? [])
    .filter((entry) => typeof entry.from === "string" && typeof entry.to === "string")
    .slice(0, 80);
  const unmapped = (record.widelyCalled ?? [])
    .filter((entry) => typeof entry.path === "string" && !mapped.has(entry.path) && (entry.dependents ?? 0) >= 2)
    .slice(0, 12);
  const cycles = mappedCycleGroups(record.cycles).slice(0, 6);
  const used: string[] = [];
  const lines = [
    "## Code graph evidence (read-only)",
    "These facts are evidence for the scan. Do not emit route or component nodes from them, and do not treat them as write grants.",
  ];
  if (routes.length > 0) {
    used.push("framework routes");
    lines.push("", "### Framework routes");
    for (const route of routes) {
      lines.push(`- ${route.url || "(route)"} → ${route.handlerFile}:${route.handlerLine ?? 1} ${route.handler ?? ""}`.trim());
    }
  }
  if (dependencies.length > 0) {
    used.push("file dependency pairs");
    lines.push("", "### File dependency pairs");
    for (const pair of dependencies) lines.push(`- ${pair.from} → ${pair.to}`);
  }
  if (unmapped.length > 0) {
    used.push("unmapped widely called files");
    lines.push("", "### Unmapped files called from multiple places");
    for (const file of unmapped) lines.push(`- ${file.path} · ${file.dependents} dependents`);
  }
  if (cycles.length > 0) {
    used.push("import cycles");
    lines.push("", "### Import cycles");
    for (const group of cycles) lines.push(`- ${group.join(" ↔ ")}`);
  }
  if (used.length === 0) return null;
  return {
    markdown: lines.join("\n"),
    used,
    routes: routes.length,
    dependencies: dependencies.length,
    unmappedWidelyCalled: unmapped.length,
  };
}

function graphReady(workspaceRoot: string): boolean {
  const status = currentStatus(workspaceRoot);
  return status.enabled && status.available && status.backend === "codegraph";
}

function currentStatus(workspaceRoot: string): CodeGraphStatus {
  const backend = activeBackend();
  if (backend) return backend.status(workspaceRoot);
  return emptyCodeGraphStatus(null);
}

function query(
  workspaceRoot: string,
  method: string,
  params: Record<string, unknown>,
  timeoutMs?: number,
): unknown | null {
  const backend = activeBackend();
  if (!backend) return null;
  return backend.query(workspaceRoot, method, { ...params, ...(timeoutMs ? { timeoutMs } : {}) });
}

function mapHit(
  workspaceRoot: string,
  raw: unknown,
  nodeIdsByPath: ReadonlyMap<string, readonly string[]> | undefined,
  omissions: CodeSymbolQueryOmission[],
  seen: Set<string>,
): CodeGraphSymbolFact | null {
  if (!isGraphNode(raw)) return null;
  const path = raw.filePath.replaceAll("\\", "/");
  if (!path || path.startsWith("../") || pathHasCodeGraphComponent(path)) return null;
  if (pathIsIgnored(path)) return null;
  if (SENSITIVE_EXTENSIONS.has(extname(path).toLowerCase())) {
    pushOmission(omissions, seen, path, "secret");
    return null;
  }
  const kind = mapGraphKind(raw.kind);
  if (!kind) return null;
  const absolute = join(workspaceRoot, path);
  if (!existsSync(absolute)) {
    pushOmission(omissions, seen, path, "not_indexed");
    return null;
  }
  let text: string;
  try {
    text = readFileSync(absolute, "utf8");
  } catch {
    pushOmission(omissions, seen, path, "not_indexed");
    return null;
  }
  if (containsHighConfidenceSecret(text)) {
    pushOmission(omissions, seen, path, "secret");
    return null;
  }
  const status = currentStatus(workspaceRoot);
  if (status.pendingPaths.includes(path)) {
    pushOmission(omissions, seen, path, "pending_sync");
    return null;
  }
  if (!contentLooksLikeSymbol(text, raw.name, raw.startLine)) {
    pushOmission(omissions, seen, path, "stale");
    return null;
  }
  const contentHash = hashGraphFileContent(text);
  return {
    id: graphSymbolId(path, kind, raw.name, raw.startLine),
    kind,
    name: raw.name,
    path,
    startLine: raw.startLine,
    ...(raw.endLine ? { endLine: raw.endLine } : {}),
    exported: raw.isExported === true,
    ...(raw.qualifiedName ? { qualifiedName: raw.qualifiedName } : {}),
    graphNodeId: raw.id.slice(0, 256),
    ...(raw.signature ? { signature: raw.signature.slice(0, 2_000) } : {}),
    contentHash,
    nodeIds: [...(nodeIdsByPath?.get(path) ?? [])].slice(0, 64),
  };
}

function mapCalls(
  workspaceRoot: string,
  rows: Array<{ node?: unknown; edge?: { kind?: string; provenance?: string; line?: number }; target?: GraphNodeRecord }>,
  direction: "caller" | "callee",
  nodeIdsByPath?: ReadonlyMap<string, readonly string[]>,
): CodeGraphCall[] {
  const calls: CodeGraphCall[] = [];
  for (const row of rows) {
    if (!isGraphNode(row.node) || !row.target) continue;
    const from = direction === "caller" ? row.node : row.target;
    const to = direction === "caller" ? row.target : row.node;
    const omissions: CodeSymbolQueryOmission[] = [];
    const seen = new Set<string>();
    const fromHit = mapHit(workspaceRoot, from, nodeIdsByPath, omissions, seen);
    const toHit = mapHit(workspaceRoot, to, nodeIdsByPath, omissions, seen);
    if (!fromHit || !toHit) continue;
    calls.push(CodeGraphCallSchema.parse({
      fromPath: fromHit.path,
      fromName: fromHit.name,
      fromLine: row.edge?.line && row.edge.line > 0 ? row.edge.line : fromHit.startLine,
      toPath: toHit.path,
      toName: toHit.name,
      toLine: toHit.startLine,
      edgeKind: row.edge?.kind ?? "calls",
      provenance: mapProvenance(row.edge?.provenance),
      nodeIds: [...new Set([...fromHit.nodeIds, ...toHit.nodeIds])].slice(0, 64),
    }));
  }
  return calls;
}

function toLegacyHit(fact: CodeGraphSymbolFact): CodeSymbolHit {
  return {
    id: fact.id,
    kind: fact.kind as CodeSymbolKind,
    name: fact.name,
    path: fact.path,
    startLine: fact.startLine,
    exported: fact.exported,
    contentHash: fact.contentHash,
    nodeIds: fact.nodeIds,
  };
}

function readExcerpt(
  workspaceRoot: string,
  path: string,
  startLine: number,
  name: string,
): string | null {
  const absolute = join(workspaceRoot, path);
  if (!existsSync(absolute)) return null;
  let text: string;
  try {
    text = readFileSync(absolute, "utf8");
  } catch {
    return null;
  }
  if (containsHighConfidenceSecret(text)) return null;
  if (!contentLooksLikeSymbol(text, name, startLine)) return null;
  const lines = text.split(/\r?\n/u);
  const from = Math.max(1, startLine - 2);
  const to = Math.min(lines.length, startLine + 8);
  const body = lines.slice(from - 1, to).map((line, index) => `${from + index}: ${line}`).join("\n");
  return `### ${path}:${startLine} ${name}\n${body}`;
}

function wrapContext(
  excerpts: string[],
  truncated: boolean,
  lowConfidence: boolean,
  suggestedPaths: string[],
): string {
  const lines = ["## Code graph context (read-only, hash-checked)"];
  if (lowConfidence) lines.push("Confidence is low; treat these hits as leads, not a complete answer.");
  if (truncated) lines.push("The graph context was truncated to the current budget.");
  lines.push(...excerpts);
  if (suggestedPaths.length > 0) {
    lines.push("Suggested paths outside the current read set:");
    for (const path of suggestedPaths.slice(0, 12)) lines.push(`- ${path}`);
  }
  return lines.join("\n");
}

function isGraphNode(value: unknown): value is GraphNodeRecord {
  if (!value || typeof value !== "object") return false;
  const node = value as GraphNodeRecord;
  return typeof node.id === "string"
    && typeof node.kind === "string"
    && typeof node.name === "string"
    && typeof node.filePath === "string"
    && typeof node.startLine === "number";
}

function pathIsIgnored(path: string): boolean {
  return path
    .replaceAll("\\", "/")
    .split("/")
    .some((component) => IGNORED_COMPONENTS.has(component) || component.startsWith(".codegraph-"));
}

function pushOmission(
  omissions: CodeSymbolQueryOmission[],
  seen: Set<string>,
  path: string,
  reason: CodeSymbolQueryOmission["reason"],
): void {
  const key = `${path}\0${reason}`;
  if (seen.has(key)) return;
  seen.add(key);
  omissions.push({ path, reason });
}
