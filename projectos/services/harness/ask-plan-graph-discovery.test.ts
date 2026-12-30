import { describe, expect, it } from "vitest";

import type { ProjectGraph } from "../../contracts/graph.js";
import type { NodeContextBundle } from "../../contracts/local-context.js";
import {
  askPlanDiscoveryMarkdown,
  runAskPlanGraphDiscovery,
} from "./ask-plan-graph-discovery.js";

function fanOutGraph(branches: number): ProjectGraph {
  const children = Array.from({ length: branches }, (_, index) => `branch_${index}`);
  const nodes: ProjectGraph["nodes"] = [
    {
      id: "root",
      name: "Root",
      summary: "root",
      responsibility: "root",
      level: "context",
      elementType: "software_system",
      children,
      linkedFiles: [],
    } as ProjectGraph["nodes"][number],
    ...children.map((id) => ({
      id,
      name: id,
      summary: id,
      responsibility: id,
      level: "component",
      elementType: "container",
      parentId: "root",
      children: [],
      linkedFiles: [{ path: `src/${id}.ts`, role: "implements" }],
    } as ProjectGraph["nodes"][number])),
  ];
  return {
    version: "0.1.0",
    projectId: "proj_ask_plan",
    nodes,
    edges: [],
  } as ProjectGraph;
}

function contextFor(graph: ProjectGraph, nodeId: string): NodeContextBundle {
  const node = graph.nodes.find((candidate) => candidate.id === nodeId)!;
  const children = graph.nodes.filter((candidate) => candidate.parentId === nodeId);
  return {
    version: "0.2.0",
    projectId: graph.projectId,
    scope: { kind: "node", nodeId },
    neighborhood: {
      selected: { id: node.id, name: node.name, summary: node.summary, level: node.level },
      children: children.map((child) => ({
        id: child.id,
        name: child.name,
        summary: child.summary,
        level: child.level,
      })),
      upstream: [],
      downstream: [],
    },
    fileManifest: (node.linkedFiles ?? []).map((file) => ({
      path: file.path,
      relationship: "owned" as const,
      disposition: "included" as const,
      content: `export const id = "${nodeId}";\n`,
      sha256: `sha256:${nodeId}`,
    })),
    allowedReadPaths: (node.linkedFiles ?? []).map((file) => file.path),
    allowedWritePaths: [],
    bundleHash: `hash_${nodeId}`,
    assembledAt: new Date().toISOString(),
  } as NodeContextBundle;
}

describe("Ask/Plan graph discovery reuse", () => {
  it("walks more than six branches with inspect/list/read before final", async () => {
    const graph = fanOutGraph(8);
    const result = await runAskPlanGraphDiscovery({
      graph,
      seedNodeIds: ["root"],
      question: "How is the root composed?",
      maxActions: 40,
      host: {
        inspectNode: async (nodeId) => contextFor(graph, nodeId),
      },
    });
    expect(result.knownNodeIds.length).toBeGreaterThan(6);
    expect(result.observations.some((observation) => observation.action === "list_children")).toBe(true);
    expect(result.observations.some((observation) => observation.action === "read_source")).toBe(true);
    expect(result.observations.some((observation) => observation.action === "consult_node")).toBe(true);
    expect(askPlanDiscoveryMarkdown(result)).toMatch(/Graph discovery/);
  });
});
