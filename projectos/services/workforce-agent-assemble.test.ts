import { describe, expect, it } from "vitest";

import {
  assembleWorkforceAgentFromPrompt,
  draftFromAssemblyBindings,
} from "./workforce-agent-assemble.js";

describe("assembleWorkforceAgentFromPrompt", () => {
  it("matches local skills and mcp from prompt", () => {
    const result = assembleWorkforceAgentFromPrompt({
      prompt: "Create a review agent that uses the graphify skill and github mcp",
      scope: "local",
      skills: [
        {
          id: "graphify",
          name: "Graphify",
          description: "Build architecture graphs",
          rootPath: ".projectos/skills/graphify",
          skillFilePath: ".projectos/skills/graphify/SKILL.md",
        },
        {
          id: "unrelated",
          name: "Unrelated",
          description: "Something else",
          rootPath: ".projectos/skills/unrelated",
          skillFilePath: ".projectos/skills/unrelated/SKILL.md",
        },
      ],
      mcpServers: [
        {
          id: "srv_github",
          name: "GitHub",
          trustTier: "curated",
          listingId: "curated.github",
        },
        {
          id: "srv_community",
          name: "Random Tools",
          trustTier: "community",
          listingId: "community.random",
        },
      ],
    });

    expect(result.scope).toBe("local");
    const skill = result.bindings.find((b) => b.id === "graphify");
    expect(skill?.selected).toBe(true);
    expect(skill?.installed).toBe(true);
    expect(skill?.matchReason).toBe("name_hit");
    expect(skill?.rationale).toMatch(/name hit/i);
    expect(result.draft.skillIds).toContain("graphify");

    const github = result.bindings.find((b) => b.id === "srv_github");
    expect(github?.selected).toBe(true);
    expect(github?.matchReason).toBe("name_hit");
    expect(github?.rationale).toMatch(/name hit/i);

    expect(result.bindings.find((b) => b.id === "unrelated")).toBeUndefined();
    expect(result.bindings.find((b) => b.id === "srv_community")).toBeUndefined();
  });

  it("keeps a matched community MCP visible but unselected", () => {
    const result = assembleWorkforceAgentFromPrompt({
      prompt: "Use the GitHub Community mcp for reviews",
      scope: "local",
      skills: [],
      mcpServers: [
        {
          id: "srv_community",
          name: "GitHub Community",
          trustTier: "community",
          listingId: "community.github",
        },
      ],
    });
    const community = result.bindings.find((b) => b.id === "srv_community");
    expect(community?.selected).toBe(false);
    expect(community?.risk).toBe("community_mcp");
    expect(community?.rationale).toMatch(/community MCP/i);
  });

  it("adds catalog install_then_bind candidates when scope expands", () => {
    const result = assembleWorkforceAgentFromPrompt({
      prompt: "Need a documentation specialist with archify skill",
      scope: "local_and_catalog",
      skills: [],
      mcpServers: [],
      skillCatalog: [
        {
          id: "curated.archify",
          name: "Archify",
          description: "Architecture diagrams documentation",
          trustTier: "curated",
          version: "1.0.0",
          skillMarkdown: "---\nname: Archify\n---\n# Archify\n",
        },
        {
          id: "community.noise",
          name: "Noise",
          description: "Unrelated noise pack",
          trustTier: "community",
          version: "1.0.0",
          skillMarkdown: "---\nname: Noise\n---\n# Noise\n",
        },
      ],
    });

    const archify = result.bindings.find((b) => b.id === "curated.archify");
    expect(archify).toBeTruthy();
    expect(archify?.installed).toBe(false);
    expect(archify?.action).toBe("install_then_bind");
    expect(archify?.selected).toBe(true);
    expect(archify?.matchReason).toBe("catalog_suggestion");
    expect(archify?.rationale).toMatch(/catalog suggestion/i);
    expect(result.draft.skillIds).not.toContain("curated.archify");
    expect(result.bindings.find((b) => b.id === "community.noise")).toBeUndefined();
  });

  it("lists match reasons for a payment reconciliation prompt", () => {
    const result = assembleWorkforceAgentFromPrompt({
      prompt: "装配一个会做支付对账的专职 Agent",
      scope: "local",
      skills: [
        {
          id: "payment-reconciliation",
          name: "Payment Reconciliation",
          description: "支付对账：核对支付流水与账本",
          rootPath: ".projectos/skills/payment-reconciliation",
          skillFilePath: ".projectos/skills/payment-reconciliation/SKILL.md",
        },
        {
          id: "graphify",
          name: "Graphify",
          description: "Build architecture graphs",
          rootPath: ".projectos/skills/graphify",
          skillFilePath: ".projectos/skills/graphify/SKILL.md",
        },
      ],
      mcpServers: [
        {
          id: "srv_ledger",
          name: "支付对账",
          trustTier: "curated",
          listingId: "curated.ledger",
        },
        {
          id: "srv_github",
          name: "GitHub",
          trustTier: "curated",
          listingId: "curated.github",
        },
      ],
    });

    const skill = result.bindings.find((b) => b.id === "payment-reconciliation");
    expect(skill?.selected).toBe(true);
    expect(skill?.matchReason).toBe("name_hit");
    expect(skill?.rationale).toMatch(/name hit/i);
    expect(skill?.rationale).toMatch(/支付对账/);

    const mcp = result.bindings.find((b) => b.id === "srv_ledger");
    expect(mcp?.selected).toBe(true);
    expect(mcp?.matchReason).toBe("name_hit");
    expect(mcp?.rationale).toMatch(/name hit/i);

    expect(result.bindings.find((b) => b.id === "graphify")).toBeUndefined();
    expect(result.bindings.find((b) => b.id === "srv_github")).toBeUndefined();
    expect(result.rationale).toMatch(/match reasons/i);
    expect(result.draft.skillIds).toContain("payment-reconciliation");
    expect(result.draft.mcpServerIds).toContain("srv_ledger");
  });

  it("empty inventory yields no-match gaps and does not invent capabilities", () => {
    const result = assembleWorkforceAgentFromPrompt({
      prompt: "装配一个会做支付对账的专职 Agent",
      scope: "local",
      skills: [],
      mcpServers: [],
    });

    expect(result.bindings).toEqual([]);
    expect(result.draft.skillIds).toEqual([]);
    expect(result.draft.mcpServerIds).toEqual([]);
    expect(result.gaps?.some((gap) => /no matching installed capabilities/i.test(gap))).toBe(
      true,
    );
    expect(result.rationale).toMatch(/no matching capabilities were selected/i);
  });

  it("draftFromAssemblyBindings only keeps installed selected bind targets", () => {
    const draft = draftFromAssemblyBindings({
      draft: {
        displayName: "Demo",
        instructions: "hi",
        skillIds: [],
        mcpServerIds: [],
      },
      bindings: [
        {
          kind: "skill",
          id: "a",
          name: "A",
          source: "installed",
          installed: true,
          selected: true,
          action: "bind",
        },
        {
          kind: "skill",
          id: "b",
          name: "B",
          source: "catalog",
          installed: false,
          selected: true,
          action: "install_then_bind",
          listingId: "b",
        },
        {
          kind: "mcp",
          id: "m1",
          name: "M1",
          source: "installed",
          installed: true,
          selected: false,
          action: "bind",
        },
      ],
    });
    expect(draft.skillIds).toEqual(["a"]);
    expect(draft.mcpServerIds).toEqual([]);
  });
});
