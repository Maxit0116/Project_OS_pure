import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const DEFAULT_MAX_CHARS = 4_000;
const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  ".next",
  ".turbo",
  "dist",
  "out",
  "build",
  "coverage",
  ".projectos",
]);

type GraphNodeLike = {
  id?: unknown;
  name?: unknown;
  level?: unknown;
  elementType?: unknown;
  summary?: unknown;
  description?: unknown;
};

type GraphEdgeLike = {
  source?: unknown;
  target?: unknown;
  label?: unknown;
  relation?: unknown;
};

type SemanticTreeNodeLike = {
  label?: unknown;
  kind?: unknown;
  children?: unknown;
};

function readJsonSafe(filePath: string): unknown {
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function summarizeGraphJson(workspaceRoot: string): string {
  const raw = readJsonSafe(join(workspaceRoot, ".projectos", "graph.json")) as {
    projectName?: unknown;
    architecture?: { layers?: Array<{ id?: unknown; label?: unknown }> };
    nodes?: GraphNodeLike[];
    edges?: GraphEdgeLike[];
  } | null;
  if (!raw || typeof raw !== "object") return "";

  const lines: string[] = [];
  if (typeof raw.projectName === "string" && raw.projectName.trim()) {
    lines.push(`Architecture graph (${raw.projectName.trim()}):`);
  }
  const layers = raw.architecture?.layers;
  if (Array.isArray(layers) && layers.length > 0) {
    const labels = layers
      .map((l) => (typeof l?.label === "string" ? l.label.trim() : ""))
      .filter(Boolean);
    if (labels.length > 0) lines.push(`Layers: ${labels.join(" · ")}`);
  }

  const nodes = Array.isArray(raw.nodes) ? raw.nodes : [];
  const preferredNodes = nodes.filter((n) => {
    const level = typeof n?.level === "string" ? n.level : "";
    const el = typeof n?.elementType === "string" ? n.elementType : "";
    return level === "context" || level === "container" || level === "component" || el === "container" || el === "software_system";
  });
  const chosenNodes = (preferredNodes.length > 0 ? preferredNodes : nodes).slice(0, 24);
  if (chosenNodes.length > 0) {
    lines.push("Key nodes:");
    for (const node of chosenNodes) {
      const name = typeof node?.name === "string" ? node.name.trim() : "";
      if (!name) continue;
      const level = typeof node?.level === "string" ? node.level : "";
      const summary =
        typeof node?.summary === "string" && node.summary.trim()
          ? node.summary.trim().slice(0, 120)
          : "";
      const tag = level ? `[${level}] ` : "";
      lines.push(summary ? `- ${tag}${name}: ${summary}` : `- ${tag}${name}`);
    }
  }

  const nodeNameById = new Map<string, string>();
  for (const node of nodes) {
    if (typeof node?.id === "string" && typeof node?.name === "string") {
      nodeNameById.set(node.id, node.name.trim());
    }
  }
  const edges = Array.isArray(raw.edges) ? raw.edges.slice(0, 20) : [];
  const edgeLines: string[] = [];
  for (const edge of edges) {
    const src = typeof edge?.source === "string" ? nodeNameById.get(edge.source) ?? edge.source : "";
    const dst = typeof edge?.target === "string" ? nodeNameById.get(edge.target) ?? edge.target : "";
    if (!src || !dst || src === dst) continue;
    const label =
      typeof edge?.label === "string" && edge.label.trim()
        ? edge.label.trim()
        : typeof edge?.relation === "string" && edge.relation.trim()
          ? edge.relation.trim()
          : "";
    edgeLines.push(label ? `- ${src} -> ${dst} (${label})` : `- ${src} -> ${dst}`);
  }
  if (edgeLines.length > 0) {
    lines.push("Key edges:", ...edgeLines);
  }

  return lines.join("\n");
}

function summarizeSemanticTree(workspaceRoot: string): string {
  const raw = readJsonSafe(join(workspaceRoot, ".projectos", "semantic-tree.json")) as {
    roots?: SemanticTreeNodeLike[];
  } | null;
  if (!raw || !Array.isArray(raw.roots) || raw.roots.length === 0) return "";

  const lines: string[] = ["Semantic feature/module tree:"];
  for (const root of raw.roots.slice(0, 16)) {
    const label = typeof root?.label === "string" ? root.label.trim() : "";
    if (!label) continue;
    const children = Array.isArray(root?.children) ? (root.children as SemanticTreeNodeLike[]) : [];
    const childLabels = children
      .filter((c) => c?.kind !== "file")
      .map((c) => (typeof c?.label === "string" ? c.label.trim() : ""))
      .filter(Boolean)
      .slice(0, 6);
    lines.push(childLabels.length > 0 ? `- ${label}: ${childLabels.join(", ")}` : `- ${label}`);
  }
  return lines.length > 1 ? lines.join("\n") : "";
}

function summarizeTopLevelDirs(workspaceRoot: string): string {
  if (!existsSync(workspaceRoot)) return "";
  try {
    const entries = readdirSync(workspaceRoot, { withFileTypes: true })
      .filter((e) => !e.name.startsWith(".") && !IGNORED_DIRS.has(e.name))
      .slice(0, 20)
      .map((e) => (e.isDirectory() ? `${e.name}/` : e.name));
    if (entries.length === 0) return "";
    return `Top-level workspace entries: ${entries.join(", ")}`;
  } catch {
    return "";
  }
}

/**
 * Collect a compact, bounded structural summary of the workspace from
 * `.projectos/graph.json`, `.projectos/semantic-tree.json`, or top-level
 * directory entries so generated diagrams reflect real project structure.
 */
export function collectWorkspaceDiagramContext(
  workspaceRoot: string,
  maxChars = DEFAULT_MAX_CHARS,
): string {
  if (!workspaceRoot || workspaceRoot.startsWith("mock://")) return "";
  const sections: string[] = [];
  const graph = summarizeGraphJson(workspaceRoot);
  if (graph) sections.push(graph);
  const tree = summarizeSemanticTree(workspaceRoot);
  if (tree) sections.push(tree);
  if (sections.length === 0) {
    const dirs = summarizeTopLevelDirs(workspaceRoot);
    if (dirs) sections.push(dirs);
  }
  const combined = sections.join("\n\n").trim();
  if (!combined) return "";
  return combined.length > maxChars ? `${combined.slice(0, maxChars - 1)}…` : combined;
}
