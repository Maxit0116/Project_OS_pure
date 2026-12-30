/**
 * Direct ModelGateway structure-graph scan (CodeSee-style) — no chat / agent sidebar.
 * Used on first open when the heuristic C4 graph is incomplete / bootstrap-tagged.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

import {
  ArchitectureLayerSchema,
  ArchitectureLevelSchema,
  ProjectGraphSchema,
  type FunctionalEdge,
  type FunctionalNode,
  type ProjectGraph,
  type StructureScanMode,
} from "../contracts/graph.js";
import type { StructureScanProgressEvent } from "../contracts/structure-scan-progress.js";
import type { ModelProfile } from "../contracts/settings.js";
import { ProjectOSError } from "../errors.js";
import { isTruncatedModelOutput } from "./model-json-output.js";
import {
  mergeArchitectureViews,
  synthesizeDefaultArchitectureViews,
} from "../shared/c4-architecture-views/index.js";
import {
  buildHeuristicSemanticTree,
  sanitizeLegacyProjectGraph,
} from "./workspace-bootstrap.js";
import { ModelGateway } from "./model-gateway/index.js";
import type { SemanticTree } from "../contracts/semantic-tree.js";
import {
  assessL2GraphQuality,
  assignFilesToComponents,
  buildFileIndexAndRelations,
  collectWorkspaceTechSignals,
  componentBudget,
  countSourceFiles,
  defaultArchitecture,
  detectReadmeLanguage,
  enrichNodesForC4Shapes,
  ensureEdgeFields,
  filesPerComponentCap,
  listRepoFiles,
  mergeStructureGraphs,
  pruneDanglingEdges,
  uniqueEdgeIds,
  rebuildHierarchy,
  sampleRepoFiles,
  summarizeRepoDirectories,
  type ScanLanguage,
} from "./structure-graph-l2.js";
import { stepEvent } from "./structure-scan-progress-tracker.js";
import { graphScanEvidence } from "./code-graph/adapter.js";

export const AI_SCAN_GRAPH_GENERATOR_TAG = "ai-scan";
export const BOOTSTRAP_GRAPH_TAGS = new Set(["heuristic", "bootstrap"]);

export interface GraphCompletenessResult {
  complete: boolean;
  reasons: string[];
  score: number;
}

/**
 * Quality / gate assessment: heuristic / incomplete graphs need AI scan.
 */
export function assessGraphCompleteness(
  graph: ProjectGraph | null | undefined,
): GraphCompletenessResult {
  const reasons: string[] = [];
  if (!graph || graph.nodes.length === 0) {
    return { complete: false, reasons: ["missing_or_empty_graph"], score: 0 };
  }

  if (graph.analysisStatus !== "complete") {
    reasons.push(`analysis_status:${graph.analysisStatus}`);
  }

  const taggedBootstrap = graph.nodes.filter((node) =>
    (node.tags ?? []).some((tag) => BOOTSTRAP_GRAPH_TAGS.has(tag)),
  );
  if (taggedBootstrap.length > 0) {
    reasons.push(`bootstrap_or_heuristic_tags:${taggedBootstrap.length}`);
  }

  const systems = graph.nodes.filter(
    (node) =>
      node.level === "context" || node.elementType === "software_system",
  );
  const containers = graph.nodes.filter(
    (node) =>
      node.level === "container" || node.elementType === "container",
  );
  const components = graph.nodes.filter(
    (node) =>
      node.level === "component" || node.elementType === "component",
  );
  if (systems.length < 1) reasons.push("missing_system");
  if (containers.length < 1) reasons.push("missing_container");
  if (components.length < 1) reasons.push("missing_component");

  const thinDescriptions = graph.nodes.filter((node) => {
    const text = `${node.description ?? ""} ${node.summary ?? ""}`.trim();
    return text.length < 24 || /^(Container|Primary component|Heuristic)/i.test(text);
  });
  if (thinDescriptions.length >= Math.ceil(graph.nodes.length * 0.7)) {
    reasons.push("descriptions_too_thin");
  }

  const importsEmpty = graph.fileIndex.every(
    (entry) => entry.imports.length === 0 && entry.exports.length === 0,
  );
  const onlyAdjacentDepends =
    graph.edges.length > 0 &&
    graph.edges.every((edge) => edge.relation === "depends_on") &&
    graph.edges.every((edge) =>
      /Heuristic adjacency|repository layout/i.test(
        `${edge.purpose ?? ""} ${edge.evidence ?? ""}`,
      ),
    );
  if (importsEmpty && onlyAdjacentDepends) {
    reasons.push("empty_deps_and_adjacent_depends_on");
  }

  const score = Math.max(0, 100 - reasons.length * 16);
  return {
    complete: reasons.length === 0,
    reasons,
    score,
  };
}

export function graphNeedsAiScan(
  graph: ProjectGraph | null | undefined,
): boolean {
  return !assessGraphCompleteness(graph).complete;
}

/** Project semantic tree from a structure graph (left-rail / map tree). */
export function projectSemanticTreeFromGraph(input: {
  projectId: string;
  projectName: string;
  graph: ProjectGraph;
}): SemanticTree {
  return buildHeuristicSemanticTree(input);
}

function readTextCapped(path: string, maxChars: number): string | null {
  try {
    if (!existsSync(path) || !statSync(path).isFile()) return null;
    const raw = readFileSync(path, "utf8");
    return raw.length > maxChars ? `${raw.slice(0, maxChars)}\n…[truncated]` : raw;
  } catch {
    return null;
  }
}

function pickSnippetPaths(filePaths: string[]): string[] {
  const preferred = [
    "README.md",
    "readme.md",
    "package.json",
    "pyproject.toml",
    "requirements.txt",
    "main.py",
    "app.py",
    "src/index.ts",
    "src/main.ts",
    "src/App.tsx",
    "app/page.tsx",
  ];
  const picked: string[] = [];
  for (const path of preferred) {
    if (filePaths.includes(path)) picked.push(path);
  }
  for (const path of filePaths) {
    if (picked.length >= 12) break;
    if (picked.includes(path)) continue;
    if (
      /(^|\/)(page|route|router|main|index|app)\.[a-z]+$/i.test(path) ||
      path.endsWith(".py") ||
      path.includes("/api/")
    ) {
      picked.push(path);
    }
  }
  return picked.slice(0, 12);
}

export function buildRepoScanContext(input: {
  workspaceRoot: string;
  displayName: string;
  graph: ProjectGraph;
}): string {
  const inventory = listRepoFiles(input.workspaceRoot);
  const fromGraph = input.graph.fileIndex.map((entry) => entry.path).slice(0, 100);
  const walked = sampleRepoFiles(inventory, 120);
  // The sample first: the heuristic graph's index is the first files in name order, which in a large
  // repository are not the ones that tell the model what the system is.
  const filePaths = Array.from(new Set([...walked, ...fromGraph])).slice(0, 140);
  const directories = summarizeRepoDirectories(inventory, 50);
  const snippets = pickSnippetPaths(filePaths)
    .map((relativePath) => {
      const body = readTextCapped(join(input.workspaceRoot, relativePath), 2500);
      if (!body) return null;
      return `### ${relativePath}\n\`\`\`\n${body}\n\`\`\``;
    })
    .filter((value): value is string => Boolean(value));

  const containers = input.graph.nodes
    .filter((node) => node.level === "container" || node.level === "component")
    .map((node) => `- ${node.id}: ${node.name} (${node.level ?? "node"})`)
    .slice(0, 40);

  return [
    `# Repository: ${input.displayName}`,
    "",
    `## Directory overview (${inventory.length} files in all)`,
    ...directories.map((entry) => `- ${entry}`),
    "",
    "## File paths (sample)",
    ...filePaths.slice(0, 100).map((path) => `- ${path}`),
    "",
    "## Architecture nodes (heuristic)",
    ...(containers.length > 0 ? containers : ["(none)"]),
    "",
    "## Key file snippets",
    ...snippets,
    ...codeGraphScanEvidenceLines(input.workspaceRoot, input.graph),
  ].join("\n");
}

function codeGraphScanEvidenceLines(workspaceRoot: string, graph: ProjectGraph): string[] {
  const evidence = graphScanEvidence({
    workspaceRoot,
    mappedPaths: graph.fileIndex.map((entry) => entry.path),
  });
  if (!evidence) return [];
  persistCodeGraphScanEvidence(workspaceRoot, evidence);
  return ["", evidence.markdown];
}

function persistCodeGraphScanEvidence(
  workspaceRoot: string,
  evidence: { used: string[]; routes: number; dependencies: number; unmappedWidelyCalled: number },
): void {
  try {
    const outDir = join(workspaceRoot, ".projectos", "structure-graph");
    mkdirSync(outDir, { recursive: true });
    writeFileSync(
      join(outDir, "code-graph-evidence.json"),
      `${JSON.stringify({
        used: evidence.used,
        routes: evidence.routes,
        dependencies: evidence.dependencies,
        unmappedWidelyCalled: evidence.unmappedWidelyCalled,
        recordedAt: new Date().toISOString(),
      }, null, 2)}\n`,
      "utf8",
    );
  } catch {
    /* scan evidence log is best-effort */
  }
}

function loadPromptBundle(workspaceRoot: string): string {
  const promptsRoot = join(workspaceRoot, ".projectos", "prompts");
  const read = (name: string): string => {
    const path = join(promptsRoot, name);
    return existsSync(path) ? readFileSync(path, "utf8") : "";
  };
  return [
    read("structure-scan.md") || "# Structure Scan\nProduce ProjectGraph JSON",
    "",
    "## Schema",
    read("_schema.md").slice(0, 6000),
    "",
    "## Rules",
    read("_rules.md").slice(0, 4000),
  ].join("\n");
}

/**
 * Close truncated model JSON when max tokens cut mid-object.
 * Also strips incomplete trailing keys/values that salvage would otherwise
 * leave as invalid JSON (e.g. `"foo` without `:`).
 */
function salvageTruncatedJsonObject(source: string): string | null {
  const start = source.indexOf("{");
  if (start < 0) return null;
  let fragment = source.slice(start).trim();
  let inString = false;
  let escaped = false;
  for (let index = 0; index < fragment.length; index += 1) {
    const character = fragment[index]!;
    if (!inString) {
      if (character === '"') inString = true;
      continue;
    }
    if (escaped) escaped = false;
    else if (character === "\\") escaped = true;
    else if (character === '"') inString = false;
  }
  if (inString) {
    fragment = `${fragment}"`;
  }

  // Drop incomplete trailing property: `"key` / `"key":` / `"key": value-cut`
  // until the tail is a valid structural end (`,` `{` `[` or a complete value).
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const before = fragment;
    fragment = fragment
      .replace(/,\s*"[^"]*"\s*:\s*("[^"]*")?\s*$/u, "")
      .replace(/,\s*"[^"]*"\s*:\s*-?\d+\.?\d*\s*$/u, "")
      .replace(/,\s*"[^"]*"\s*:\s*(true|false|null)\s*$/u, "")
      .replace(/,\s*"[^"]*"\s*:?\s*$/u, "")
      .replace(/,\s*$/u, "");
    if (fragment === before) break;
  }

  const stack: string[] = [];
  inString = false;
  escaped = false;
  for (let index = 0; index < fragment.length; index += 1) {
    const character = fragment[index]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') inString = true;
    else if (character === "{" || character === "[") stack.push(character);
    else if (character === "}" || character === "]") {
      const expected = character === "}" ? "{" : "[";
      if (stack[stack.length - 1] === expected) stack.pop();
    }
  }
  if (stack.length === 0) return null;
  fragment = fragment.replace(/,\s*$/u, "");
  while (stack.length > 0) {
    const open = stack.pop();
    fragment += open === "{" ? "}" : "]";
  }
  return fragment;
}

function extractJsonObjectCandidates(output: string): string[] {
  const sources = [
    ...Array.from(output.matchAll(/```(?:json)?\s*([\s\S]*?)```/giu)).map(
      (match) => match[1] ?? "",
    ),
    output,
  ];
  const candidates: string[] = [];
  const seen = new Set<string>();
  const push = (candidate: string): void => {
    const trimmed = candidate.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    candidates.push(trimmed);
  };
  for (const source of sources) {
    let start = -1;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let index = 0; index < source.length; index += 1) {
      const character = source[index]!;
      if (start < 0) {
        if (character === "{") {
          start = index;
          depth = 1;
          inString = false;
          escaped = false;
        }
        continue;
      }
      if (inString) {
        if (escaped) escaped = false;
        else if (character === "\\") escaped = true;
        else if (character === '"') inString = false;
        continue;
      }
      if (character === '"') inString = true;
      else if (character === "{") depth += 1;
      else if (character === "}") {
        depth -= 1;
        if (depth === 0 && start >= 0) {
          push(source.slice(start, index + 1));
          start = -1;
        }
      }
    }
    if (start >= 0) {
      const salvaged = salvageTruncatedJsonObject(source.slice(start));
      if (salvaged) push(salvaged);
    }
  }
  return candidates;
}

function softRepairStructureGraphJson(
  value: unknown,
  options: { projectId: string; projectName: string },
): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const root = { ...(value as Record<string, unknown>) };
  root.projectId = options.projectId;
  if (typeof root.projectName !== "string" || !root.projectName.trim()) {
    root.projectName = options.projectName;
  }
  if (
    root.version !== "0.5.0" &&
    root.version !== "0.4.0" &&
    root.version !== "0.3.0" &&
    root.version !== "0.2.0" &&
    root.version !== "0.1.0"
  ) {
    root.version = "0.5.0";
  }
  if (typeof root.analyzedAt !== "string") {
    root.analyzedAt = new Date().toISOString();
  }
  root.analysisStatus = "complete";
  root.analysisError = null;

  if (!root.architecture || typeof root.architecture !== "object") {
    root.architecture = {
      notation: "c4",
      defaultLevel: "component",
      layers: [
        {
          id: "experience",
          label: "Experience",
          order: 0,
          description: "User-facing clients and presentation",
        },
        {
          id: "application",
          label: "Application",
          order: 1,
          description: "Application services and product logic",
        },
        {
          id: "infrastructure",
          label: "Infrastructure",
          order: 2,
          description: "Platform, data, and operational concerns",
        },
      ],
    };
  }

  if (Array.isArray(root.nodes)) {
    root.nodes = root.nodes.map((node) => {
      if (!node || typeof node !== "object" || Array.isArray(node)) return node;
      const next = { ...(node as Record<string, unknown>) };
      const tags = Array.isArray(next.tags)
        ? next.tags.filter(
            (tag): tag is string =>
              typeof tag === "string" && !BOOTSTRAP_GRAPH_TAGS.has(tag),
          )
        : [];
      if (!tags.includes(AI_SCAN_GRAPH_GENERATOR_TAG)) {
        tags.push(AI_SCAN_GRAPH_GENERATOR_TAG);
      }
      next.tags = tags;
      if (!Array.isArray(next.linkedFiles)) next.linkedFiles = [];
      if (!Array.isArray(next.upstream)) next.upstream = [];
      if (!Array.isArray(next.downstream)) next.downstream = [];
      if (typeof next.confidence !== "number") next.confidence = 0.7;
      if (typeof next.type !== "string") next.type = "capability";
      if (typeof next.status !== "string") next.status = "active";
      if (typeof next.description !== "string") {
        next.description = String(next.summary ?? next.name ?? "Component");
      }
      if (typeof next.summary !== "string") {
        next.summary = String(next.description ?? next.name ?? "Component");
      }
      return next;
    });
  }

  if (Array.isArray(root.edges)) {
    root.edges = root.edges.map((edge, index) => {
      if (!edge || typeof edge !== "object" || Array.isArray(edge)) return edge;
      const next = { ...(edge as Record<string, unknown>) };
      if (typeof next.id !== "string") {
        next.id = `edge_${String(next.source ?? "a")}_${String(next.target ?? "b")}_${index}`;
      }
      if (typeof next.confidence !== "number") next.confidence = 0.6;
      if (typeof next.label !== "string" || !next.label.trim()) {
        next.label = `${String(next.source ?? "?")} → ${String(next.target ?? "?")}`;
      }
      if (typeof next.evidence !== "string" || !next.evidence.trim()) {
        next.evidence = "Inferred from repository structure and source layout";
      }
      return next;
    });
  }

  if (Array.isArray(root.fileIndex)) {
    root.fileIndex = root.fileIndex.map((entry) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) return entry;
      const next = { ...(entry as Record<string, unknown>) };
      if (!Array.isArray(next.nodeIds)) next.nodeIds = [];
      if (!Array.isArray(next.imports)) next.imports = [];
      if (!Array.isArray(next.exports)) next.exports = [];
      if (typeof next.type !== "string") next.type = "other";
      return next;
    });
  } else {
    root.fileIndex = [];
  }

  // Drop fileRelations when present — they have strict co-ownership rules and
  // models often invent invalid pairs. Structure map does not require them.
  delete root.fileRelations;

  // Rebuild children from parentId so hierarchy stays bidirectional.
  if (Array.isArray(root.nodes)) {
    const nodes = root.nodes as Array<Record<string, unknown>>;
    const childrenByParent = new Map<string, string[]>();
    for (const node of nodes) {
      if (typeof node.id !== "string") continue;
      const parentId = typeof node.parentId === "string" ? node.parentId : null;
      if (!parentId) continue;
      const list = childrenByParent.get(parentId) ?? [];
      list.push(node.id);
      childrenByParent.set(parentId, list);
    }
    root.nodes = nodes.map((node) => {
      if (typeof node.id !== "string") return node;
      const children = childrenByParent.get(node.id) ?? [];
      return { ...node, children };
    });
  }

  return root;
}

function assertStructureQualityGate(graph: ProjectGraph): void {
  const systems = graph.nodes.filter(
    (node) =>
      node.level === "context" || node.elementType === "software_system",
  );
  const containers = graph.nodes.filter(
    (node) =>
      node.level === "container" || node.elementType === "container",
  );
  const components = graph.nodes.filter(
    (node) =>
      node.level === "component" || node.elementType === "component",
  );
  if (systems.length < 1 || containers.length < 1 || components.length < 1) {
    throw new ProjectOSError(
      "agent_orchestration_failed",
      `Structure graph quality gate failed (system=${systems.length}, container=${containers.length}, component=${components.length})`,
    );
  }
}

export function parseProjectGraphFromModelOutput(
  output: string,
  options: {
    workspaceRoot: string;
    projectId: string;
    projectName: string;
  },
): ProjectGraph {
  const issues: string[] = [];
  const candidates = extractJsonObjectCandidates(output);
  for (const candidate of candidates) {
    try {
      const repaired = softRepairStructureGraphJson(JSON.parse(candidate), {
        projectId: options.projectId,
        projectName: options.projectName,
      });
      const sanitized = sanitizeLegacyProjectGraph(repaired, {
        workspaceRoot: options.workspaceRoot,
        projectId: options.projectId,
      });
      if (!sanitized) {
        issues.push("sanitize_failed");
        continue;
      }
      const stamped: ProjectGraph = {
        ...sanitized,
        projectId: options.projectId,
        projectName:
          sanitized.projectName.trim().length > 0
            ? sanitized.projectName
            : options.projectName,
        analyzedAt: new Date().toISOString(),
        analysisStatus: "complete",
        analysisError: null,
        version: "0.4.0",
        nodes: sanitized.nodes.map((node) => {
          const tags = (node.tags ?? []).filter(
            (tag) => !BOOTSTRAP_GRAPH_TAGS.has(tag),
          );
          if (!tags.includes(AI_SCAN_GRAPH_GENERATOR_TAG)) {
            tags.push(AI_SCAN_GRAPH_GENERATOR_TAG);
          }
          return { ...node, tags };
        }),
        topology: sanitized.topology ?? {
          rootIds: sanitized.nodes
            .filter((node) => !node.parentId)
            .map((node) => node.id)
            .slice(0, 8),
          maxDepth: 3,
          totalNodes: sanitized.nodes.length,
        },
      };
      const parsed = ProjectGraphSchema.safeParse(stamped);
      if (!parsed.success) {
        issues.push(
          parsed.error.issues
            .slice(0, 4)
            .map((issue) => `${issue.path.join(".")}:${issue.message}`)
            .join("; "),
        );
        continue;
      }
      assertStructureQualityGate(parsed.data);
      return parsed.data;
    } catch (error) {
      issues.push(error instanceof Error ? error.message : String(error));
    }
  }
  throw new ProjectOSError(
    "agent_orchestration_failed",
    `Model did not return a valid ProjectGraph JSON object${
      issues[0] ? ` (${issues[0]})` : ""
    }`,
  );
}

export type StructureScanProgressReporter = (
  event: StructureScanProgressEvent,
) => void;

export interface RunStructureGraphAiScanInput {
  workspaceRoot: string;
  projectId: string;
  displayName: string;
  graph: ProjectGraph;
  profile: ModelProfile;
  gateway: ModelGateway;
  /** When true, scan even if the graph is already complete / authored. */
  force?: boolean;
  /**
   * User-initiated analyzeWorkspace: allow regenerate on complete graphs,
   * but still honor authored unless force is set.
   */
  userInitiated?: boolean;
  scanMode?: StructureScanMode;
  /**
   * The language the map's text is written in: the person's interface language. Without it the
   * README's language is used, which left an English repository's map English for a person reading
   * the app in Chinese.
   */
  language?: ScanLanguage;
  nodeIds?: string[];
  /** Bias refine toward these changed paths (Arch4 changed-files). */
  changedFiles?: string[];
  /** Refined graph payload for acceptRefine agent-mode. */
  refinedGraph?: unknown;
  /** Optional progress fan-out (scan_planned is emitted by the tracker). */
  scanId?: string;
  onProgress?: StructureScanProgressReporter;
  /** Abort in-flight model rounds; caller must not persist a partial graph. */
  signal?: AbortSignal;
}

export interface StructureRefinePreparePayload {
  mode: "prepareRefine";
  projectId: string;
  projectName: string;
  prompts: {
    system: string;
    user: string;
  };
  graphSnapshot: {
    nodeCount: number;
    edgeCount: number;
    views: ProjectGraph["views"];
  };
}

function buildRefinePreparePayload(
  input: RunStructureGraphAiScanInput,
  bundle: string,
): StructureRefinePreparePayload {
  return {
    mode: "prepareRefine",
    projectId: input.projectId,
    projectName: input.displayName,
    prompts: {
      system: [
        bundle,
        "",
        "REFINE ONLY: improve names, descriptions, people actors, and responsibility text.",
        "Do NOT change topology (ids, parentId, children, edge endpoints) unless force is set.",
        "Return a ProjectGraph JSON object (version 0.5.0) with the same node/edge ids.",
      ].join("\n"),
      user: [
        `Project: ${input.displayName} (${input.projectId})`,
        `Changed files: ${(input.changedFiles ?? []).slice(0, 80).join(", ") || "(none)"}`,
        "",
        "Current graph JSON:",
        JSON.stringify(
          {
            version: input.graph.version,
            nodes: input.graph.nodes,
            edges: input.graph.edges,
            views: input.graph.views,
            architecture: input.graph.architecture,
          },
          null,
          2,
        ),
      ].join("\n"),
    },
    graphSnapshot: {
      nodeCount: input.graph.nodes.length,
      edgeCount: input.graph.edges.length,
      views: input.graph.views,
    },
  };
}

function acceptRefinedGraph(
  base: ProjectGraph,
  refinedUnknown: unknown,
  force: boolean,
): ProjectGraph {
  const repaired = softRepairStructureGraphJson(refinedUnknown, {
    projectId: base.projectId,
    projectName: base.projectName,
  });
  const parsed = ProjectGraphSchema.safeParse(repaired);
  if (!parsed.success) {
    throw new ProjectOSError(
      "agent_orchestration_failed",
      `acceptRefine payload failed validation (${parsed.error.issues
        .slice(0, 4)
        .map((issue) => `${issue.path.join(".")}:${issue.message}`)
        .join("; ")})`,
    );
  }
  const incoming = parsed.data;
  if (force) {
    return {
      ...incoming,
      version: "0.5.0",
      projectId: base.projectId,
      views: mergeArchitectureViews({
        ...(base.views !== undefined ? { existing: base.views } : {}),
        generated:
          incoming.views ??
          synthesizeDefaultArchitectureViews(incoming.nodes, {
            sourceKind: "ai",
            fileIndex: incoming.fileIndex,
          }),
        mode: "regenerate",
      }),
    };
  }
  // Refine semantics: preserve topology ids; take semantic fields from incoming.
  const baseById = new Map(base.nodes.map((node) => [node.id, node]));
  const nodes = incoming.nodes.map((node) => {
    const prior = baseById.get(node.id);
    if (!prior) return { ...node, sourceKind: node.sourceKind ?? "ai" as const };
    return {
      ...prior,
      name: node.name || prior.name,
      description: node.description || prior.description,
      summary: node.summary || prior.summary,
      responsibility: node.responsibility || prior.responsibility,
      technology: node.technology ?? prior.technology,
      owners: node.owners ?? prior.owners,
      notes: node.notes ?? prior.notes,
      openQuestions: node.openQuestions ?? prior.openQuestions,
      sourceKind: prior.sourceKind === "authored" ? "authored" : (node.sourceKind ?? "ai"),
    };
  });
  return {
    ...base,
    version: "0.5.0",
    analyzedAt: new Date().toISOString(),
    nodes,
    edges: base.edges.map((edge) => {
      const match = incoming.edges.find((item) => item.id === edge.id);
      if (!match) return edge;
      return {
        ...edge,
        label: match.label ?? edge.label,
        purpose: match.purpose ?? edge.purpose,
        technology: match.technology ?? edge.technology,
      };
    }),
    views: mergeArchitectureViews({
      ...(base.views !== undefined ? { existing: base.views } : {}),
      generated:
        incoming.views ??
        synthesizeDefaultArchitectureViews(nodes, {
          sourceKind: "ai",
          fileIndex: base.fileIndex,
        }),
      mode: "refine",
    }),
  };
}

function computeRepoScanContentHash(workspaceRoot: string, files: string[]): string {
  const hash = createHash("sha256");
  const manifests = [
    "package.json",
    "go.mod",
    "pyproject.toml",
    "requirements.txt",
    "docker-compose.yml",
    "docker-compose.yaml",
    "Dockerfile",
    "prisma/schema.prisma",
    "README.md",
    "readme.md",
  ];
  for (const relativePath of manifests) {
    const absolute = join(workspaceRoot, relativePath);
    try {
      if (!existsSync(absolute) || !statSync(absolute).isFile()) continue;
      hash.update(relativePath);
      hash.update("\0");
      hash.update(readFileSync(absolute));
      hash.update("\0");
    } catch {
      /* ignore */
    }
  }
  hash.update(files.slice(0, 400).join("\n"));
  return hash.digest("hex");
}

function readScanCacheHash(workspaceRoot: string): string | null {
  const path = join(workspaceRoot, ".projectos", "scan-cache.json");
  try {
    if (!existsSync(path)) return null;
    const parsed = JSON.parse(readFileSync(path, "utf8")) as { contentHash?: string };
    return typeof parsed.contentHash === "string" ? parsed.contentHash : null;
  } catch {
    return null;
  }
}

function writeScanCacheHash(workspaceRoot: string, contentHash: string): void {
  const dir = join(workspaceRoot, ".projectos");
  const path = join(dir, "scan-cache.json");
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      path,
      `${JSON.stringify({ contentHash, updatedAt: new Date().toISOString() }, null, 2)}\n`,
      "utf8",
    );
  } catch {
    /* best-effort */
  }
}

export function isAuthoredGraph(graph: ProjectGraph): boolean {
  if (graph.authored === true) return true;
  return graph.nodes.some((node) => node.tags.includes("product-authored"));
}

const STRUCTURE_SCAN_MAX_OUTPUT_TOKENS = 8_192;
/** A reasoning model can spend most of the first budget thinking and leave the JSON cut mid-string. */
const STRUCTURE_SCAN_RETRY_MAX_OUTPUT_TOKENS = 16_384;

function parseModelJsonObject(output: string): Record<string, unknown> {
  const issues: string[] = [];
  for (const candidate of extractJsonObjectCandidates(output)) {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
      issues.push("not_object");
    } catch (error) {
      issues.push(error instanceof Error ? error.message : String(error));
    }
  }
  throw new ProjectOSError(
    "agent_orchestration_failed",
    `Model did not return a valid JSON object${issues[0] ? ` (${issues[0]})` : ""}`,
  );
}

function asRecordArray(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is Record<string, unknown> =>
      !!item && typeof item === "object" && !Array.isArray(item),
  );
}

function normalizeNode(
  raw: Record<string, unknown>,
  _language: ScanLanguage,
): FunctionalNode {
  const id = String(raw.id ?? "node_unknown");
  const name = String(raw.name ?? id);
  const description = String(raw.description ?? raw.summary ?? name);
  const summary = String(raw.summary ?? description);
  const tags = Array.isArray(raw.tags)
    ? raw.tags.filter((tag): tag is string => typeof tag === "string")
    : [];
  if (!tags.includes(AI_SCAN_GRAPH_GENERATOR_TAG)) tags.push(AI_SCAN_GRAPH_GENERATOR_TAG);
  // The model sometimes names the element type `type` or `kind`, or only in the id ("person_developer",
  // "container_tests"). Without it every node of a more-itertools map had no level, was counted as a
  // component without code, and the map was refused (missing_container, components_without_code:7).
  const declaredType = raw.elementType ?? raw.type ?? raw.kind ?? elementTypeFromId(id);
  const level =
    raw.level === "context" ||
    raw.level === "container" ||
    raw.level === "component" ||
    raw.level === "code"
      ? raw.level
      : declaredType === "person" ||
          declaredType === "software_system" ||
          declaredType === "external_system"
        ? "context"
        : declaredType === "container" || declaredType === "data_store"
          ? "container"
          : declaredType === "component"
            ? "component"
            : undefined;
  let elementType: FunctionalNode["elementType"] =
    declaredType === "person" ||
    declaredType === "software_system" ||
    declaredType === "external_system" ||
    declaredType === "container" ||
    declaredType === "component" ||
    declaredType === "data_store"
      ? declaredType
      : undefined;
  if (!elementType && level === "context") elementType = "software_system";
  if (!elementType && level === "container") elementType = "container";
  if (!elementType && level === "component") elementType = "component";
  const technology =
    typeof raw.technology === "string" && raw.technology.trim().length > 0
      ? raw.technology.trim()
      : undefined;
  const owners = Array.isArray(raw.owners)
    ? raw.owners.filter((owner): owner is string => typeof owner === "string" && owner.trim().length > 0)
    : undefined;
  const notes =
    typeof raw.notes === "string" && raw.notes.trim().length > 0
      ? raw.notes.trim()
      : undefined;
  const openQuestions = Array.isArray(raw.openQuestions)
    ? raw.openQuestions.filter(
        (question): question is string =>
          typeof question === "string" && question.trim().length > 0,
      )
    : undefined;
  const confidence = typeof raw.confidence === "number" ? raw.confidence : 0.75;
  const inferredQuestions =
    openQuestions && openQuestions.length > 0
      ? openQuestions
      : confidence < 0.6
        ? [`Confirm role and boundaries for ${name}.`]
        : undefined;
  return {
    id,
    type: raw.type === "suggested" ? "suggested" : "capability",
    name,
    status: "active",
    description,
    summary,
    responsibility: String(raw.responsibility ?? description),
    elementType,
    level,
    layer: typeof raw.layer === "string" ? raw.layer : "application",
    ...(technology ? { technology } : {}),
    linkedFiles: [],
    upstream: Array.isArray(raw.upstream)
      ? raw.upstream.filter((id): id is string => typeof id === "string")
      : [],
    downstream: Array.isArray(raw.downstream)
      ? raw.downstream.filter((id): id is string => typeof id === "string")
      : [],
    confidence,
    tags: tags.filter((tag) => !BOOTSTRAP_GRAPH_TAGS.has(tag)),
    parentId: typeof raw.parentId === "string" ? raw.parentId : undefined,
    children: Array.isArray(raw.children)
      ? raw.children.filter((id): id is string => typeof id === "string")
      : [],
    ...(owners && owners.length > 0 ? { owners } : {}),
    ...(notes ? { notes } : {}),
    ...(inferredQuestions && inferredQuestions.length > 0
      ? { openQuestions: inferredQuestions }
      : {}),
    sourceKind: "ai",
  };
}

function normalizeEdge(raw: Record<string, unknown>, index: number): FunctionalEdge {
  const technology =
    typeof raw.technology === "string" && raw.technology.trim().length > 0
      ? raw.technology.trim()
      : undefined;
  return ensureEdgeFields(
    {
      id: String(raw.id ?? `edge_${index}`),
      source: String(raw.source ?? ""),
      target: String(raw.target ?? ""),
      relation:
        raw.relation === "calls" ||
        raw.relation === "data_flows_to" ||
        raw.relation === "uses" ||
        raw.relation === "imports" ||
        raw.relation === "reads_from" ||
        raw.relation === "writes_to" ||
        raw.relation === "publishes_to" ||
        raw.relation === "subscribes_to"
          ? raw.relation
          : "depends_on",
      label: typeof raw.label === "string" ? raw.label : undefined,
      purpose: typeof raw.purpose === "string" ? raw.purpose : undefined,
      sourceKind: "ai",
      ...(technology ? { technology } : {}),
      confidence: typeof raw.confidence === "number" ? raw.confidence : 0.7,
      evidence: typeof raw.evidence === "string" ? raw.evidence : undefined,
    },
    index,
  );
}

function throwIfScanAborted(signal: AbortSignal | undefined): void {
  if (!signal?.aborted) return;
  throw new ProjectOSError(
    "operation_cancelled",
    "Structure map generation was cancelled",
  );
}

function asScanCancellationError(error: unknown): ProjectOSError | null {
  if (error instanceof ProjectOSError && error.code === "operation_cancelled") {
    return error;
  }
  if (error instanceof Error) {
    const name = error.name;
    const message = error.message;
    if (
      name === "AbortError" ||
      message === "Model request cancelled" ||
      /structure map generation was cancelled/i.test(message)
    ) {
      return new ProjectOSError(
        "operation_cancelled",
        "Structure map generation was cancelled",
        { cause: error },
      );
    }
  }
  return null;
}

const ELEMENT_TYPE_ID_PREFIXES: Array<[RegExp, string]> = [
  [/^(?:person|actor|user)_/u, "person"],
  [/^(?:software_system|system)_/u, "software_system"],
  [/^(?:external|ext)_/u, "external_system"],
  [/^(?:data_store|datastore|db|database)_/u, "data_store"],
  [/^container_/u, "container"],
  [/^component_/u, "component"],
];

/** The element type an id spells out ("person_developer" → person), if any. */
export function elementTypeFromId(id: string): string | undefined {
  return ELEMENT_TYPE_ID_PREFIXES.find(([pattern]) => pattern.test(id))?.[1];
}

const TRANSLATE_BATCH_SIZE = 20;
const TRANSLATED_TEXT_MAX = 2_000;

type TextItem = { key: string; fields: Record<string, string> };

/** The text of a map that a person reads: names, summaries, descriptions and connection labels. */
export function mapTextItems(graph: ProjectGraph): TextItem[] {
  const items: TextItem[] = [];
  for (const node of graph.nodes) {
    const fields: Record<string, string> = {};
    for (const field of ["name", "summary", "description", "responsibility"] as const) {
      const value = node[field];
      if (typeof value === "string" && value.trim()) fields[field] = value;
    }
    if (Object.keys(fields).length > 0) items.push({ key: `n:${node.id}`, fields });
  }
  for (const edge of graph.edges ?? []) {
    if (typeof edge.label === "string" && edge.label.trim()) items.push({ key: `e:${edge.id}`, fields: { label: edge.label } });
  }
  return items;
}

/** The graph with the translated text in place; ids, links, files and layout are untouched. */
export function applyMapText(graph: ProjectGraph, translated: ReadonlyMap<string, Record<string, string>>): ProjectGraph {
  const pick = (current: string | undefined, next: string | undefined): string | undefined =>
    typeof next === "string" && next.trim() ? next.trim().slice(0, TRANSLATED_TEXT_MAX) : current;
  return {
    ...graph,
    nodes: graph.nodes.map((node) => {
      const text = translated.get(`n:${node.id}`);
      if (!text) return node;
      return {
        ...node,
        name: pick(node.name, text.name) ?? node.name,
        ...(pick(node.summary, text.summary) !== undefined ? { summary: pick(node.summary, text.summary)! } : {}),
        ...(pick(node.description, text.description) !== undefined ? { description: pick(node.description, text.description)! } : {}),
        ...(pick(node.responsibility, text.responsibility) !== undefined ? { responsibility: pick(node.responsibility, text.responsibility)! } : {}),
      };
    }),
    ...(graph.edges
      ? {
          edges: graph.edges.map((edge) => {
            const label = translated.get(`e:${edge.id}`)?.label;
            const next = pick(edge.label, label);
            return next !== undefined && next !== edge.label ? { ...edge, label: next } : edge;
          }),
        }
      : {}),
  };
}

/**
 * Rewrites the map's text in the interface language in a few batches, keeping every id: a person who
 * switches the app from Chinese to English should not have to read an old map in Chinese, and a new scan
 * would give new ids to what their conversations point at.
 */
async function translateGraphText(input: RunStructureGraphAiScanInput): Promise<ProjectGraph> {
  const language = input.language ?? "en";
  const target = language === "zh-CN" ? "Chinese (Simplified)" : "English";
  const items = mapTextItems(input.graph);
  const translated = new Map<string, Record<string, string>>();
  for (let start = 0; start < items.length; start += TRANSLATE_BATCH_SIZE) {
    const batch = items.slice(start, start + TRANSLATE_BATCH_SIZE);
    const answer = await completeJsonRound(
      input,
      [
        `Translate the texts of a software map into ${target}.`,
        "Return one JSON object: { items: { \"<key>\": { \"<field>\": \"<translated text>\" } } } with every key and field you were given.",
        "Keep file names, code identifiers and product names as they are. Write for a reader who does not code: plain, short sentences, no framework or protocol jargon that was not in the original.",
        "Do not add, merge or drop anything.",
      ].join("\n"),
      "structure_graph_translate",
      { items: Object.fromEntries(batch.map((item) => [item.key, item.fields])) },
    );
    const returned = (answer.items ?? answer) as Record<string, unknown>;
    for (const item of batch) {
      const value = returned[item.key];
      if (value && typeof value === "object") {
        const fields: Record<string, string> = {};
        for (const [field, text] of Object.entries(value as Record<string, unknown>)) {
          if (typeof text === "string") fields[field] = text;
        }
        translated.set(item.key, fields);
      }
    }
  }
  return applyMapText(input.graph, translated);
}

const CONNECTION_BATCH_SIZE = 20;

/**
 * Rewrites only the connection labels, each as the function one part uses the other for ("Look up a user",
 * "查询用户"), in the interface language. The model is shown both ends and the label it replaces, since a
 * good label needs to know what is connected; ids, structure and every other text stay as they are.
 */
async function rewriteConnectionLabels(input: RunStructureGraphAiScanInput): Promise<ProjectGraph> {
  const language = input.language ?? "en";
  const target = language === "zh-CN" ? "Chinese (Simplified)" : "English";
  const byId = new Map(input.graph.nodes.map((node) => [node.id, node]));
  const end = (id: string) => {
    const node = byId.get(id);
    return { name: node?.name ?? id, ...(node?.summary ? { summary: node.summary } : {}) };
  };
  const items = (input.graph.edges ?? []).flatMap((edge) =>
    byId.has(edge.source) && byId.has(edge.target)
      ? [{
          key: `e:${edge.id}`,
          fields: {
            from: end(edge.source),
            to: end(edge.target),
            ...(edge.label ? { now: edge.label } : {}),
            ...(edge.technology ? { technology: edge.technology } : {}),
          },
        }]
      : [],
  );
  const rewritten = new Map<string, Record<string, string>>();
  for (let start = 0; start < items.length; start += CONNECTION_BATCH_SIZE) {
    const batch = items.slice(start, start + CONNECTION_BATCH_SIZE);
    const answer = await completeJsonRound(
      input,
      [
        `Write the label of each connection between two parts of a software map, in ${target}.`,
        "Each item shows the part it starts from (from), the part it goes to (to), the label it has now (now) and the technology it uses.",
        "The label names the function the first part uses the second for, as a short verb phrase of at most six words (\"Look up a user\", \"Send the reset email\", \"Save the order\"); in Chinese at most fourteen characters (\"查询用户\", \"发送重置邮件\").",
        "Write for a reader who does not code: no protocol, library or framework names, and not \"API call\", \"query\" or \"request\" on their own. If the current label already says the function, keep it.",
        "Return one JSON object: { items: { \"<key>\": { \"label\": \"<label>\" } } } with every key you were given.",
      ].join("\n"),
      "structure_graph_connections",
      { items: Object.fromEntries(batch.map((item) => [item.key, item.fields])) },
    );
    const returned = (answer.items ?? answer) as Record<string, unknown>;
    for (const item of batch) {
      const value = returned[item.key] as { label?: unknown } | undefined;
      if (value && typeof value.label === "string") rewritten.set(item.key, { label: value.label });
    }
  }
  return applyMapText(input.graph, rewritten);
}

/**
 * Who reads the map: often someone who builds with AI and does not code. Names say what a part is for,
 * summaries what it does for the user, connections what is asked for or sent; technology goes in its
 * own field, where the technical view shows it.
 */
const PLAIN_LANGUAGE_NOTE =
  "Write for a reader who does not code. A name says what the part is FOR in everyday words (\"Sign in and sign up\", \"Order history\"), not the technology (not \"AuthService\" or \"React router module\"). The summary is one plain sentence about what it does for the user. Do not put framework, library or protocol names in names, summaries or edge labels; put them only in the technology field. An edge label names the function the first part uses the second for, as a short verb phrase (\"Look up a user\", \"Send the reset email\", \"Save the order\"), never just a protocol and not a library, an \"API call\" or a \"query\".";

/** Gate failures a second round B can fix: components without code, too few files, directory shells. */
export function isRetryableGateFailure(reasons: readonly string[]): boolean {
  return reasons.some((reason) =>
    reason.startsWith("components_without_code") ||
    reason.startsWith("thin_file_mounts") ||
    reason.startsWith("dir_shell_names"),
  );
}

/** What the retry is told: why the components were refused, and which ones owned no files. */
export function gateRetryNote(reasons: readonly string[], graph: ProjectGraph): string {
  const empty = graph.nodes
    .filter((node) => node.level === "component" && node.linkedFiles.length === 0 &&
      !graph.fileIndex.some((file) => file.nodeIds.includes(node.id)))
    .map((node) => node.name)
    .slice(0, 12);
  const thin = reasons.some((reason) => reason.startsWith("thin_file_mounts"));
  return [
    `PREVIOUS ATTEMPT REFUSED by the quality gate (${reasons.join(", ")}).`,
    empty.length > 0 ? `These components owned no source files: ${empty.join(", ")}.` : "",
    thin ? "There were too many components for this repository's source files: use fewer, each owning at least two source files." : "",
    "Do not emit components for CI, documentation or project metadata; every component must own source files through pathHints that match files in the list.",
  ].filter(Boolean).join(" ");
}

async function completeJsonRound(
  input: RunStructureGraphAiScanInput,
  systemPrompt: string,
  task: string,
  extra: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  throwIfScanAborted(input.signal);
  try {
    const complete = (maxOutputTokens: number) => input.gateway.complete(
      input.profile,
      {
        projectId: input.projectId,
        requestKind: "structure_graph_scan",
        modelPreference: input.profile.id,
        systemPrompt,
        input: {
          task,
          repo: basename(input.workspaceRoot),
          ...extra,
        },
        redactionPolicy: "secrets_and_paths",
        maxOutputTokens,
        // The scan turns files into JSON; it does not need hidden reasoning. With it on, the model
        // spent most of the output budget thinking (a 8,192-token reply was cut off, the retry with
        // a larger budget was slower still) and one request took 34 s, 273 s or never finished.
        // Off, the same request returns in about 10 s.
        thinkingDepth: "off",
      },
      input.signal ? { signal: input.signal } : undefined,
    );
    let response = await complete(STRUCTURE_SCAN_MAX_OUTPUT_TOKENS);
    throwIfScanAborted(input.signal);
    // A reply cut off at the token limit used to be patched shut and carried on as if complete, so a
    // component could lose its name and parent while the scan reported success. Ask once with a
    // larger budget; if it is still cut off, fail and keep the current graph.
    if (isTruncatedModelOutput(response, STRUCTURE_SCAN_MAX_OUTPUT_TOKENS)) {
      response = await complete(STRUCTURE_SCAN_RETRY_MAX_OUTPUT_TOKENS);
      throwIfScanAborted(input.signal);
      if (isTruncatedModelOutput(response, STRUCTURE_SCAN_RETRY_MAX_OUTPUT_TOKENS)) {
        throw new ProjectOSError(
          "model_output_invalid",
          "The model's structure answer was cut off at its output limit, even after a retry with a larger one",
        );
      }
    }
    return parseModelJsonObject(response.output);
  } catch (error) {
    throw asScanCancellationError(error) ?? error;
  }
}

function attachFilesToNodes(
  nodes: FunctionalNode[],
  assignments: Map<string, string[]>,
): FunctionalNode[] {
  return nodes.map((node) => {
    const paths = assignments.get(node.id);
    if (!paths || node.level !== "component") return node;
    return {
      ...node,
      linkedFiles: paths.map((path, index) => ({
        path,
        role: index === 0 ? ("primary" as const) : ("supporting" as const),
      })),
    };
  });
}

/**
 * The architecture block is boilerplate (notation, default level, layers). A model sometimes fills it
 * with project metadata instead (`{projectId, repo, name, round, …}`), and taking it verbatim made the
 * whole assembled graph fail validation and the scan throw away every node it had just produced.
 * Keep what is usable (valid layers, a valid default level) and take the rest from the defaults.
 */
export function resolveArchitecture(
  raw: unknown,
  language: ScanLanguage,
): NonNullable<ProjectGraph["architecture"]> {
  const fallback = defaultArchitecture(language);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return fallback;
  const candidate = raw as Record<string, unknown>;
  const level = ArchitectureLevelSchema.safeParse(candidate["defaultLevel"]);
  const layers = Array.isArray(candidate["layers"])
    ? candidate["layers"]
        .map((layer) => ArchitectureLayerSchema.safeParse(layer))
        .filter((result) => result.success)
        .map((result) => result.data)
    : [];
  return {
    notation: "c4",
    defaultLevel: level.success ? level.data : fallback.defaultLevel,
    layers: layers.length > 0 ? layers : fallback.layers,
  };
}

const PARENT_TOKEN = /[a-z0-9]+/gu;

function idTokens(value: string): Set<string> {
  const generic = new Set(["container", "component", "system", "software", "node", "the", "and"]);
  return new Set((value.toLowerCase().match(PARENT_TOKEN) ?? []).filter((token) => token.length > 2 && !generic.has(token)));
}

/**
 * A node whose parent does not exist is attached somewhere sensible instead of failing the map. On the
 * FastAPI template the second round named a component's parent container_packages_react_email, which
 * the first round never created, and "Assembled graph failed validation" threw away the whole map. A
 * component goes to the container whose id or name shares the most words with the missing parent, else
 * the first container; a container goes to the system; anything else loses the dangling parent.
 */
export function repairUnknownParents(
  nodes: FunctionalNode[],
  systemId: string | undefined,
  firstContainerId: string | undefined,
): FunctionalNode[] {
  const ids = new Set(nodes.map((node) => node.id));
  const containers = nodes.filter((node) => node.level === "container");
  return nodes.map((node) => {
    if (!node.parentId || ids.has(node.parentId)) return node;
    if (node.level === "component") {
      const wanted = idTokens(node.parentId);
      let best: { id: string; score: number } | undefined;
      for (const container of containers) {
        const have = new Set([...idTokens(container.id), ...idTokens(container.name)]);
        const score = [...wanted].filter((token) => have.has(token)).length;
        if (score > 0 && (!best || score > best.score)) best = { id: container.id, score };
      }
      const parentId = best?.id ?? firstContainerId;
      if (parentId) return { ...node, parentId };
    }
    if (node.level === "container" && systemId) return { ...node, parentId: systemId };
    const { parentId: _dangling, ...rest } = node;
    return rest as FunctionalNode;
  });
}

function assembleFromRounds(input: {
  projectId: string;
  projectName: string;
  workspaceRoot: string;
  language: ScanLanguage;
  projectType: ProjectGraph["projectType"];
  roundA: Record<string, unknown>;
  roundB: Record<string, unknown>;
}): ProjectGraph {
  const architecture = resolveArchitecture(input.roundA.architecture, input.language);
  const layers = architecture.layers;
  const layerIds = new Set(layers.map((layer) => layer.id));

  const skeleton = asRecordArray(input.roundA.nodes).map((raw) =>
    normalizeNode(raw, input.language),
  );
  const componentsRaw = asRecordArray(
    input.roundB.components ?? input.roundB.nodes,
  );
  const components = componentsRaw.map((raw) => {
    const node = normalizeNode(
      { ...raw, level: raw.level ?? "component", elementType: raw.elementType ?? "component" },
      input.language,
    );
    return node;
  });

  let nodes: FunctionalNode[] = [...skeleton, ...components].map((node) => ({
    ...node,
    layer: node.layer && layerIds.has(node.layer) ? node.layer : layers[1]?.id ?? layers[0]!.id,
  }));
  const systemId = nodes.find((node) => node.elementType === "software_system")?.id;
  const firstContainerId = nodes.find((node) => node.level === "container")?.id;
  nodes = nodes.map((node) => {
    if (node.level === "container" && !node.parentId && systemId) {
      return { ...node, parentId: systemId };
    }
    if (node.level === "component" && !node.parentId && firstContainerId) {
      return { ...node, parentId: firstContainerId };
    }
    return node;
  });
  nodes = repairUnknownParents(nodes, systemId, firstContainerId);
  nodes = rebuildHierarchy(nodes);

  const hints = componentsRaw.map((raw) => ({
    id: String(raw.id ?? ""),
    pathHints: Array.isArray(raw.pathHints)
      ? raw.pathHints.filter((hint): hint is string => typeof hint === "string")
      : typeof raw.pathHint === "string"
        ? [raw.pathHint]
        : [],
  })).filter((hint) => hint.id.length > 0);

  // Every file, not a sample: a file the model never saw still belongs to a component whose path
  // hint covers it, and a large repository's code used to be mostly left out of the map.
  const files = listRepoFiles(input.workspaceRoot);
  const assignments = assignFilesToComponents({
    files,
    components: hints,
    maxFilesPerComponent: filesPerComponentCap(countSourceFiles(files), hints.length),
  });
  nodes = attachFilesToNodes(nodes, assignments);
  const techSignals = collectWorkspaceTechSignals(input.workspaceRoot, files);
  nodes = enrichNodesForC4Shapes({
    nodes,
    workspaceRoot: input.workspaceRoot,
    files,
    signals: techSignals,
  });
  const { fileIndex, fileRelations } = buildFileIndexAndRelations({
    workspaceRoot: input.workspaceRoot,
    assignments,
  });

  const nodeIds = new Set(nodes.map((node) => node.id));
  const edges = uniqueEdgeIds(pruneDanglingEdges(
    [
      ...asRecordArray(input.roundA.edges),
      ...asRecordArray(input.roundB.edges),
    ].map((raw, index) => normalizeEdge(raw, index)),
    nodeIds,
  ));

  const graph: ProjectGraph = {
    version: "0.5.0",
    projectId: input.projectId,
    projectName: input.projectName,
    projectType: input.projectType,
    analyzedAt: new Date().toISOString(),
    analysisStatus: "complete",
    authored: false,
    architecture: architecture ?? defaultArchitecture(input.language),
    nodes,
    edges,
    views: synthesizeDefaultArchitectureViews(nodes, { sourceKind: "ai", fileIndex }),
    fileIndex,
    fileRelations,
    topology: {
      rootIds: nodes.filter((node) => !node.parentId).map((node) => node.id),
      maxDepth: 3,
      totalNodes: nodes.length,
    },
    analysisError: null,
  };

  const sanitized = sanitizeLegacyProjectGraph(graph, {
    workspaceRoot: input.workspaceRoot,
    projectId: input.projectId,
  });
  const parsed = ProjectGraphSchema.safeParse(sanitized ?? graph);
  if (!parsed.success) {
    throw new ProjectOSError(
      "agent_orchestration_failed",
      `Assembled graph failed validation (${parsed.error.issues
        .slice(0, 4)
        .map((issue) => `${issue.path.join(".")}:${issue.message}`)
        .join("; ")})`,
    );
  }
  return parsed.data;
}

export async function runStructureGraphAiScan(
  input: RunStructureGraphAiScanInput,
): Promise<ProjectGraph> {
  const scanMode: StructureScanMode = input.scanMode ?? "regenerate";
  const scanId = input.scanId ?? "anonymous";
  const projectId = input.projectId;
  const report = input.onProgress;
  const emitStep = (
    type: "step_started" | "step_completed" | "step_skipped",
    stepId: Parameters<typeof stepEvent>[1]["stepId"],
    detail?: string,
  ): void => {
    report?.(stepEvent(type, {
      scanId,
      projectId,
      stepId,
      ...(detail !== undefined ? { detail } : {}),
    }));
  };

  if (
    !input.force &&
    scanMode === "regenerate" &&
    isAuthoredGraph(input.graph)
  ) {
    return input.graph;
  }
  if (
    !input.force &&
    !input.userInitiated &&
    scanMode === "regenerate" &&
    !graphNeedsAiScan(input.graph)
  ) {
    return input.graph;
  }
  if (scanMode === "deepen" && (!input.nodeIds || input.nodeIds.length === 0)) {
    throw new ProjectOSError(
      "agent_orchestration_failed",
      "deepen requires nodeIds",
    );
  }

  if (scanMode === "prepareRefine") {
    emitStep("step_started", "index_repo");
    const bundle = loadPromptBundle(input.workspaceRoot);
    const payload = buildRefinePreparePayload(input, bundle);
    // Persist prompts beside the workspace for agent consumption.
    const outDir = join(input.workspaceRoot, ".projectos", "structure-graph");
    mkdirSync(outDir, { recursive: true });
    writeFileSync(
      join(outDir, "refine-prepare.json"),
      `${JSON.stringify(payload, null, 2)}\n`,
      "utf8",
    );
    emitStep("step_completed", "index_repo", "refine prompts ready");
    for (const stepId of [
      "map_context",
      "map_components",
      "link_code",
      "validate_save",
    ] as const) {
      emitStep("step_skipped", stepId);
    }
    return input.graph;
  }

  if (scanMode === "translate") {
    emitStep("step_started", "map_components");
    const translated = await translateGraphText(input);
    emitStep("step_completed", "map_components", `${translated.nodes.length} nodes`);
    for (const stepId of ["map_context", "link_code", "validate_save"] as const) {
      emitStep("step_skipped", stepId);
    }
    return translated;
  }

  if (scanMode === "connections") {
    emitStep("step_started", "map_components");
    const rewritten = await rewriteConnectionLabels(input);
    emitStep("step_completed", "map_components", `${rewritten.edges?.length ?? 0} connections`);
    for (const stepId of ["map_context", "link_code", "validate_save"] as const) {
      emitStep("step_skipped", stepId);
    }
    return rewritten;
  }

  if (scanMode === "acceptRefine") {
    if (input.refinedGraph === undefined || input.refinedGraph === null) {
      throw new ProjectOSError(
        "agent_orchestration_failed",
        "acceptRefine requires refinedGraph",
      );
    }
    emitStep("step_started", "validate_save");
    const accepted = acceptRefinedGraph(
      input.graph,
      input.refinedGraph,
      input.force === true,
    );
    emitStep("step_completed", "validate_save");
    return accepted;
  }

  let activeStep: Parameters<typeof stepEvent>[1]["stepId"] = "index_repo";
  try {
    emitStep("step_started", "index_repo");
    const language = input.language ?? detectReadmeLanguage(input.workspaceRoot);
    const inventory = listRepoFiles(input.workspaceRoot);
    const sourceFileCount = countSourceFiles(inventory);
    const files = sampleRepoFiles(inventory, 400);
    const contentHash = computeRepoScanContentHash(input.workspaceRoot, files);
    const cachedHash = readScanCacheHash(input.workspaceRoot);
    const hashUnchanged = cachedHash !== null && cachedHash === contentHash;
    const evidencePreview = graphScanEvidence({
      workspaceRoot: input.workspaceRoot,
      mappedPaths: input.graph.fileIndex.map((entry) => entry.path),
    });
    emitStep(
      "step_completed",
      "index_repo",
      evidencePreview
        ? `${inventory.length} files · ${language === "zh-CN" ? "zh-CN" : "en"} · code graph evidence: ${evidencePreview.used.join(", ")}`
        : `${inventory.length} files · ${language === "zh-CN" ? "zh-CN" : "en"}`,
    );

    if (
      !input.force &&
      scanMode === "refine" &&
      hashUnchanged &&
      !graphNeedsAiScan(input.graph) &&
      (!input.changedFiles || input.changedFiles.length === 0)
    ) {
      for (const stepId of [
        "map_context",
        "map_components",
        "link_code",
        "validate_save",
      ] as const) {
        emitStep("step_skipped", stepId, "cache unchanged");
      }
      return input.graph;
    }

    const bundle = loadPromptBundle(input.workspaceRoot);
    const repoContext = buildRepoScanContext({
      workspaceRoot: input.workspaceRoot,
      displayName: input.displayName,
      graph: input.graph,
    });
    const fileList = sampleRepoFiles(inventory, 240).map((path) => `- ${path}`).join("\n");
    const directoryOverview = summarizeRepoDirectories(inventory, 60);
    const budget = componentBudget(sourceFileCount);
    const changedNote =
      input.changedFiles && input.changedFiles.length > 0
        ? `Changed files to prioritize (keep unrelated node ids/names stable): ${input.changedFiles
            .slice(0, 80)
            .join(", ")}`
        : "";

    const skipRoundA =
      ((scanMode === "refine" || scanMode === "deepen") &&
        input.graph.nodes.some((node) => node.level === "container") &&
        (hashUnchanged || (input.changedFiles?.length ?? 0) > 0)) ||
      (scanMode === "refine" && hashUnchanged && !input.force);

    let roundA: Record<string, unknown>;
    if (skipRoundA) {
      emitStep("step_skipped", "map_context", "reuse existing containers");
      roundA = {
        architecture: input.graph.architecture,
        nodes: input.graph.nodes.filter(
          (node) => node.level === "context" || node.level === "container",
        ),
        edges: input.graph.edges,
      };
    } else {
      activeStep = "map_context";
      emitStep("step_started", "map_context");
      roundA = await completeJsonRound(
        input,
        [
          bundle,
          "",
          "ROUND A: emit ONLY context + container nodes (no components, no fileIndex, no fileRelations).",
          `Language for names: ${language === "zh-CN" ? "Chinese" : "English"}${input.language ? " (the language the person reads the app in)" : " (follow README)"}.`,
          PLAIN_LANGUAGE_NOTE,
          "Include 0–4 person actors, 1 software_system, 0–4 external_system (SaaS/cloud/third-party), 2–6 containers.",
          "Use elementType data_store (level=container) for databases/caches; short technology strings for C4 shapes:",
          "Next.js, React, Vue, React Native, Flutter, Node.js / Express, NestJS, PostgreSQL, MySQL, MongoDB, SQLite, Redis, Kafka, RabbitMQ, SQS.",
          "Every relationship MUST include short technology/protocol (HTTP, HTTPS, gRPC, Kafka, SQL, WebSocket, …).",
          "Optional enrichment: notes, openQuestions (for low confidence), owners.",
          "Nesting: containers/data_stores parentId = software_system id. Never emit layout coordinates.",
          "Product names only — never 'android module' / 'src module'.",
          "Return one JSON object: { architecture, nodes, edges }.",
          changedNote,
          `projectId: ${input.projectId}`,
          `Repo: ${input.displayName}`,
        ].join("\n"),
        "structure_graph_round_a",
        { context: repoContext, language },
      );
      const roundANodes = Array.isArray(roundA.nodes) ? roundA.nodes.length : 0;
      emitStep(
        "step_completed",
        "map_context",
        roundANodes > 0 ? `${roundANodes} context/container nodes` : undefined,
      );
    }

    const deepenNote =
      scanMode === "deepen"
        ? `Only deepen these node ids and their children: ${(input.nodeIds ?? []).join(", ")}`
        : scanMode === "refine"
          ? "Keep existing node ids when possible; add missing components."
          : "Create a full component set.";

    // One more round B when the quality gate refuses the components (seen live: a 39-file library got
    // CI, docs and metadata "components" that own no code, and the whole map fell back to a placeholder).
    let gateFeedback: string | undefined;
    let result!: ProjectGraph;
    let quality!: ReturnType<typeof assessL2GraphQuality>;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      activeStep = "map_components";
      emitStep("step_started", "map_components");
      const roundB = await completeJsonRound(
        input,
        [
          bundle,
          "",
          "ROUND B: emit ONLY components with pathHints. No fileIndex, no fileRelations.",
          `Language for names: ${language === "zh-CN" ? "Chinese" : "English"}.`,
          PLAIN_LANGUAGE_NOTE,
          `Each container needs 2–6 components; ${budget.min}–${budget.max} in total for this repository (${sourceFileCount} source files). Never more components than half the number of source files, and every component must own at least one real file through its pathHints. Product capability names, not directory shells.`,
          "Each component: { id, name, parentId, description, summary, responsibility, layer, pathHints: string[], technology?, notes?, openQuestions?, owners? }.",
          "pathHints must be real path prefixes from the file list or the directory overview (e.g. android/app/src, src/auth). The file list is only a sample; the directory overview shows where all the files are.",
          "Edges between components MUST include technology/protocol when known.",
          deepenNote,
          changedNote,
          "Return one JSON object: { components, edges }.",
          ...(gateFeedback ? [gateFeedback] : []),
          `projectId: ${input.projectId}`,
        ].join("\n"),
        "structure_graph_round_b",
        {
          language,
          files: fileList,
          directories: directoryOverview,
          roundA,
          changedFiles: input.changedFiles?.slice(0, 80) ?? [],
          existingComponents: input.graph.nodes
            .filter((node) => node.level === "component")
            .map((node) => ({ id: node.id, name: node.name, parentId: node.parentId })),
        },
      );
      const componentCount = Array.isArray(roundB.components)
        ? roundB.components.length
        : Array.isArray(roundB.nodes)
          ? roundB.nodes.length
          : 0;
      emitStep(
        "step_completed",
        "map_components",
        componentCount > 0 ? `${componentCount} components` : undefined,
      );

      activeStep = "link_code";
      emitStep("step_started", "link_code");
      const assembled = assembleFromRounds({
        projectId: input.projectId,
        projectName: input.displayName,
        workspaceRoot: input.workspaceRoot,
        language,
        projectType: input.graph.projectType,
        roundA,
        roundB,
      });

      const merged = mergeStructureGraphs({
        base: input.graph,
        incoming: assembled,
        mode: scanMode,
        ...(input.nodeIds !== undefined ? { deepenIds: input.nodeIds } : {}),
      });

      const enrichedNodes = enrichNodesForC4Shapes({
        nodes: merged.nodes,
        workspaceRoot: input.workspaceRoot,
        files,
      });
      const generatedViews = synthesizeDefaultArchitectureViews(enrichedNodes, {
        sourceKind: "ai",
        fileIndex: merged.fileIndex,
      });
      const existingViews =
        scanMode === "regenerate" ? merged.views : (input.graph.views ?? merged.views);
      const views = mergeArchitectureViews({
        ...(existingViews !== undefined ? { existing: existingViews } : {}),
        generated: generatedViews,
        mode: scanMode === "regenerate" ? "regenerate" : "refine",
      });

      result = {
        ...merged,
        version: "0.5.0",
        authored: input.force ? false : merged.authored === true ? true : false,
        nodes: enrichedNodes,
        views,
      };
      emitStep(
        "step_completed",
        "link_code",
        `${result.fileIndex.length} files · ${result.fileRelations?.length ?? 0} relations`,
      );

      activeStep = "validate_save";
      emitStep("step_started", "validate_save");
      quality = assessL2GraphQuality(result, {
        sourceFileCount,
        language,
      });
      if (quality.complete || !isRetryableGateFailure(quality.reasons)) break;
      gateFeedback = gateRetryNote(quality.reasons, result);
    }
    if (!quality.complete) {
      throw new ProjectOSError(
        "agent_orchestration_failed",
        `L2 quality gate failed: ${quality.reasons.join(",")}`,
      );
    }
    writeScanCacheHash(input.workspaceRoot, contentHash);
    emitStep("step_completed", "validate_save", "quality OK");
    return result;
  } catch (error) {
    const cancelled = asScanCancellationError(error);
    if (cancelled) {
      throw cancelled;
    }
    const message =
      error instanceof Error ? error.message : String(error);
    report?.({
      type: "step_failed",
      scanId,
      projectId,
      timestamp: new Date().toISOString(),
      stepId: activeStep,
      message,
    });
    throw error;
  }
}
