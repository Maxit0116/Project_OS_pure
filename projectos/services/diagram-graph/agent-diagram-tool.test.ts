import { describe, expect, it } from "vitest";

import {
  CREATE_DIAGRAM_TOOL_NAME,
  DiagramProposalSchema,
  DiagramRefSchema,
  GenerateDiagramInputSchema,
  MAX_AGENT_DIAGRAMS_PER_TURN,
  diagramRefIsOpenable,
} from "../../contracts/diagram-graph.js";
import {
  CREATE_DIAGRAM_TOOL_DEFINITION,
  CREATE_DIAGRAM_TOOL_PROMPT,
  DiagramProposalCollector,
} from "./agent-diagram-tool.js";
import { generateDiagramArtifact } from "./generate-diagram.js";

const valid = {
  title: "Auth request flow",
  prompt: "Browser → API gateway → Auth service → Token store; refresh path loops back.",
  reason: "Four actors and a refresh loop are clearer as a sequence.",
};

describe("create_diagram tool", () => {
  it("is a function tool named create_diagram with required brief fields", () => {
    expect(CREATE_DIAGRAM_TOOL_DEFINITION.function.name).toBe(CREATE_DIAGRAM_TOOL_NAME);
    expect(CREATE_DIAGRAM_TOOL_DEFINITION.function.parameters).toMatchObject({
      required: ["title", "prompt", "reason"],
    });
    expect(CREATE_DIAGRAM_TOOL_PROMPT).toContain(`at most ${MAX_AGENT_DIAGRAMS_PER_TURN}`);
  });

  it("queues a valid proposal and applies defaults", () => {
    const collector = new DiagramProposalCollector();
    const result = collector.handle({ arguments: JSON.stringify(valid) });
    expect(result.isError).toBeUndefined();
    expect(collector.queued).toEqual([
      expect.objectContaining({ ...valid, visualType: "auto", kind: "explain" }),
    ]);
  });

  it("rejects malformed JSON and invalid fields without queueing", () => {
    const collector = new DiagramProposalCollector();
    expect(collector.handle({ arguments: "{nope" }).isError).toBe(true);
    expect(collector.handle({ arguments: JSON.stringify({ title: "x" }) }).isError).toBe(true);
    expect(
      collector.handle({ arguments: JSON.stringify({ ...valid, visualType: "ui-wireframe" }) })
        .isError,
    ).toBe(true);
    expect(collector.queued).toHaveLength(0);
  });

  it("enforces the per-turn cap and one diagram per topic", () => {
    const collector = new DiagramProposalCollector();
    expect(collector.handle({ arguments: JSON.stringify(valid) }).isError).toBeUndefined();
    const dup = collector.handle({
      arguments: JSON.stringify({ ...valid, title: "  auth REQUEST flow " }),
    });
    expect(dup.isError).toBe(true);
    expect(
      collector.handle({ arguments: JSON.stringify({ ...valid, title: "Token store" }) }).isError,
    ).toBeUndefined();
    const over = collector.handle({
      arguments: JSON.stringify({ ...valid, title: "Third one" }),
    });
    expect(over.isError).toBe(true);
    expect(collector.queued).toHaveLength(MAX_AGENT_DIAGRAMS_PER_TURN);
  });

  it("only handles its own tool name", () => {
    expect(DiagramProposalCollector.handles("create_diagram")).toBe(true);
    expect(DiagramProposalCollector.handles("mcp:docs:search")).toBe(false);
  });
});

describe("DiagramRef contract", () => {
  const base = {
    refId: "ref_1",
    status: "generating",
    kind: "explain",
    title: "Auth flow",
    visualType: "sequence",
    reason: "why",
    prompt: "brief",
    createdAt: "2026-12-22T00:00:00.000Z",
  } as const;

  it("accepts every status and only opens ready refs with an id", () => {
    for (const status of ["suggested", "generating", "ready", "failed"] as const) {
      expect(DiagramRefSchema.safeParse({ ...base, status }).success).toBe(true);
    }
    expect(diagramRefIsOpenable({ status: "ready", diagramId: "diag_1" })).toBe(true);
    expect(diagramRefIsOpenable({ status: "ready" })).toBe(false);
    expect(diagramRefIsOpenable({ status: "generating", diagramId: "diag_1" })).toBe(false);
  });

  it("is strict about unknown fields", () => {
    expect(DiagramRefSchema.safeParse({ ...base, extra: 1 }).success).toBe(false);
    expect(DiagramProposalSchema.safeParse({ ...valid, extra: 1 }).success).toBe(false);
  });

  it("carries agent provenance through GenerateDiagramInput", () => {
    const parsed = GenerateDiagramInputSchema.parse({
      prompt: "p",
      origin: { trigger: "agent", messageId: "m1", refId: "ref_1", reason: "r" },
    });
    expect(parsed.origin?.trigger).toBe("agent");
  });
});

describe("agent-initiated generation is strict", () => {
  it("refuses to fall back to the sample diagram", async () => {
    await expect(
      generateDiagramArtifact({
        workspaceRoot: "/nonexistent-agent-diagram-root",
        input: { prompt: "draw it", origin: { trigger: "agent" } },
        useSample: true,
      }),
    ).rejects.toThrow(/configured model profile/);
    await expect(
      generateDiagramArtifact({
        workspaceRoot: "/nonexistent-agent-diagram-root",
        input: { prompt: "draw it", origin: { trigger: "agent" } },
      }),
    ).rejects.toThrow(/configured model profile/);
  });
});
