import { describe, expect, it } from "vitest";

import type { ProjectGraph } from "../../contracts/graph.js";
import type { NodeContextBundle } from "../../contracts/local-context.js";
import {
  discoveryObservationsMarkdown,
  runBoundedGraphDiscovery,
  type GraphDiscoveryAction,
} from "./bounded-graph-discovery.js";

function graphWithDepth(depth: number, branches: number): ProjectGraph {
  const nodes: ProjectGraph["nodes"] = [
    {
      id: "root",
      name: "Root",
      summary: "root",
      responsibility: "root",
      level: "context",
      elementType: "software_system",
      children: [],
      linkedFiles: [],
    } as ProjectGraph["nodes"][number],
  ];
  let parentIds = ["root"];
  for (let level = 1; level <= depth; level += 1) {
    const nextParents: string[] = [];
    for (const parentId of parentIds) {
      const parent = nodes.find((node) => node.id === parentId)!;
      const childIds: string[] = [];
      for (let branch = 0; branch < branches; branch += 1) {
        const id = `n_${level}_${parentId}_${branch}`;
        childIds.push(id);
        nextParents.push(id);
        nodes.push({
          id,
          name: `Node ${id}`,
          summary: `summary ${id}`,
          responsibility: `resp ${id}`,
          level: level === depth ? "component" : "container",
          elementType: "container",
          parentId,
          children: [],
          linkedFiles: level === depth
            ? [{ path: `src/${id}.ts`, role: "implements" }]
            : [],
        } as ProjectGraph["nodes"][number]);
      }
      (parent as { children: string[] }).children = childIds;
    }
    parentIds = nextParents;
  }
  return {
    version: "0.1.0",
    projectId: "proj_discovery",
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
      content: `// ${file.path}\nexport const value = "${nodeId}";\n`,
      sha256: `sha256:${nodeId}`,
    })),
    allowedReadPaths: (node.linkedFiles ?? []).map((file) => file.path),
    allowedWritePaths: [],
    bundleHash: `hash_${nodeId}`,
    assembledAt: new Date().toISOString(),
  } as NodeContextBundle;
}

describe("bounded graph discovery", () => {
  it("walks a deep graph through inspect/list/read/consult before final", async () => {
    const graph = graphWithDepth(4, 2);
    const leaf = "n_4_n_3_n_2_n_1_root_0_0_0_0";
    const script: GraphDiscoveryAction[] = [
      { action: "inspect_node", nodeId: "root", reason: "start" },
      { action: "list_children", nodeId: "root", reason: "branch" },
      { action: "inspect_node", nodeId: "n_1_root_0", reason: "deeper" },
      { action: "list_children", nodeId: "n_1_root_0", reason: "deeper branch" },
      { action: "inspect_node", nodeId: "n_2_n_1_root_0_0", reason: "mid" },
      { action: "list_children", nodeId: "n_2_n_1_root_0_0", reason: "mid branch" },
      { action: "inspect_node", nodeId: "n_3_n_2_n_1_root_0_0_0", reason: "near leaf" },
      { action: "list_children", nodeId: "n_3_n_2_n_1_root_0_0_0", reason: "leaf parents" },
      { action: "inspect_node", nodeId: leaf, reason: "leaf" },
      {
        action: "read_source",
        nodeId: leaf,
        path: `src/${leaf}.ts`,
        question: "What does it export?",
      },
      {
        action: "consult_node",
        nodeId: leaf,
        question: "Summarize responsibility",
      },
      { action: "final" },
    ];
    let step = 0;
    const inspected: string[] = [];
    const result = await runBoundedGraphDiscovery({
      graph,
      seedNodeIds: ["root"],
      host: {
        inspectNode: async (nodeId) => {
          inspected.push(nodeId);
          return contextFor(graph, nodeId);
        },
      },
      chooseAction: async () => script[step++]!,
    });
    expect(result.actionsTaken).toBe(11);
    expect(inspected).toContain(leaf);
    expect(result.observations.some((observation) => observation.action === "read_source" && observation.source)).toBe(true);
    expect(result.observations.some((observation) => observation.action === "consult_node" && observation.answer)).toBe(true);
    expect(discoveryObservationsMarkdown(result)).toMatch(/Graph discovery/);
  });

  it("discovers more than six branches without inventing unknown nodes", async () => {
    const graph = graphWithDepth(1, 8);
    const childIds = graph.nodes
      .filter((node) => node.parentId === "root")
      .map((node) => node.id);
    expect(childIds.length).toBe(8);

    const script: GraphDiscoveryAction[] = [
      { action: "inspect_node", nodeId: "root", reason: "fan-out" },
      { action: "list_children", nodeId: "root", reason: "list all" },
      ...childIds.map((nodeId) => ({
        action: "inspect_node" as const,
        nodeId,
        reason: "branch",
      })),
      { action: "final" },
    ];
    let step = 0;
    const result = await runBoundedGraphDiscovery({
      graph,
      seedNodeIds: ["root"],
      maxActions: 24,
      host: {
        inspectNode: async (nodeId) => contextFor(graph, nodeId),
      },
      chooseAction: async () => script[step++]!,
    });
    expect(result.knownNodeIds).toEqual(expect.arrayContaining(childIds));
    expect(result.actionsTaken).toBe(1 + 1 + 8);
    const list = result.observations.find((observation) => observation.action === "list_children");
    expect(list?.result).toContain(childIds[7]!);
  });

  it("refuses actions on undiscovered nodes and skips repeats", async () => {
    const graph = graphWithDepth(1, 2);
    const deep = graph.nodes.find((node) => node.parentId === "root")!.id;
    let step = 0;
    const script: GraphDiscoveryAction[] = [
      { action: "inspect_node", nodeId: deep, reason: "too soon" },
      { action: "inspect_node", nodeId: "root", reason: "ok" },
      { action: "inspect_node", nodeId: "root", reason: "repeat" },
      { action: "final" },
    ];
    const result = await runBoundedGraphDiscovery({
      graph,
      seedNodeIds: ["root"],
      host: { inspectNode: async (nodeId) => contextFor(graph, nodeId) },
      chooseAction: async () => script[step++]!,
    });
    expect(result.observations[0]?.result).toMatch(/must be discovered/);
    expect(result.observations[2]?.result).toMatch(/Repeated action/);
  });
});
