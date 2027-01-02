import type {
  AssembleWorkforceAgentResult,
  AssemblyBinding,
  AssemblyMatchReason,
  AssemblySearchScope,
} from "../contracts/agent-assembly.js";
import { AssembleWorkforceAgentResultSchema } from "../contracts/agent-assembly.js";
import type { AgentCatalogListing } from "../contracts/agent-marketplace.js";
import type { SkillCatalogListing } from "../contracts/skill-marketplace.js";
import type { McpCatalogListing } from "../contracts/mcp-catalog.js";
import type { RulesCatalogListing } from "../contracts/rules-marketplace.js";
import type { WorkflowCatalogListing } from "../contracts/workflow-marketplace.js";
import type { StencilCatalogListing } from "../contracts/stencil-marketplace.js";
import type { SkillDescriptor } from "../contracts/skills.js";
import { draftWorkforceAgentFromPrompt } from "./workforce-agent-draft.js";
import { suggestAgentTemplatesFromPrompt } from "./suggest-agent-templates.js";

const MAX_SELECTED_SKILLS = 5;
const MAX_SELECTED_MCP = 3;
const MAX_CATALOG_SKILL_SUGGEST = 4;
const MAX_CATALOG_MCP_SUGGEST = 3;
const MAX_SUGGEST_INSTALL = 4;
const MATCH_SCORE_MIN = 6;

const MATCH_STOPWORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "from",
  "your",
  "you",
  "are",
  "was",
  "agent",
  "skill",
  "skills",
  "mcp",
  "tool",
  "tools",
  "create",
  "uses",
  "using",
  "use",
  "need",
  "specialist",
  "specialized",
  "make",
  "does",
  "will",
  "have",
  "has",
]);

type McpInstalled = {
  id: string;
  name: string;
  trustTier?: "curated" | "community";
  listingId?: string;
};

type MatchHitKind = "id" | "name" | "description" | "token" | "cjk";

type MatchInspection = {
  score: number;
  hitKind: MatchHitKind | null;
  evidence: string;
};

function cjkChars(text: string): string[] {
  return [...text].filter((ch) => /[\u4e00-\u9fff]/u.test(ch));
}

function cjkGrams(text: string, minLen: number, maxLen: number): string[] {
  const chars = cjkChars(text);
  const grams: string[] = [];
  for (let n = minLen; n <= maxLen; n += 1) {
    for (let i = 0; i + n <= chars.length; i += 1) {
      grams.push(chars.slice(i, i + n).join(""));
    }
  }
  return grams;
}

function inspectField(
  promptLower: string,
  field: string | undefined,
  hitKind: MatchHitKind,
  cjkMin: number,
): MatchInspection {
  if (!field) return { score: 0, hitKind: null, evidence: "" };
  const lower = field.toLowerCase();
  if (!lower) return { score: 0, hitKind: null, evidence: "" };

  if (promptLower.includes(lower)) {
    const cjk = cjkChars(lower).length > 0;
    const score = cjk
      ? Math.max(8, Math.min(12, lower.length * 2))
      : Math.max(8, Math.min(12, lower.length));
    return { score, hitKind, evidence: field };
  }

  let score = 0;
  let evidence = "";
  let bestKind: MatchHitKind | null = null;
  const tokens = lower
    .split(/[\s/_.:-]+/)
    .filter((t) => t.length >= 3 && !MATCH_STOPWORDS.has(t));
  for (const token of tokens) {
    if (!promptLower.includes(token)) continue;
    const add = Math.min(6, token.length);
    score += add;
    if (!evidence || token.length > evidence.length) {
      evidence = token;
      bestKind = hitKind === "description" ? "description" : "token";
    }
  }

  for (const gram of cjkGrams(lower, cjkMin, 4)) {
    if (!promptLower.includes(gram)) continue;
    const add = gram.length >= 4 ? 8 : gram.length >= 3 ? 6 : 4;
    score += add;
    if (!evidence || gram.length > evidence.length) {
      evidence = gram;
      bestKind = "cjk";
    }
  }

  return { score, hitKind: bestKind, evidence };
}

function inspectTextMatch(
  promptLower: string,
  fields: {
    id?: string | undefined;
    name?: string | undefined;
    description?: string | undefined;
    listingId?: string | undefined;
  },
): MatchInspection {
  const parts = [
    inspectField(promptLower, fields.id, "id", 2),
    inspectField(promptLower, fields.name, "name", 2),
    inspectField(promptLower, fields.listingId, "id", 2),
    inspectField(promptLower, fields.description, "description", 3),
  ];
  let score = 0;
  let best: MatchInspection = { score: 0, hitKind: null, evidence: "" };
  for (const part of parts) {
    score += part.score;
    if (part.score > best.score) best = part;
  }
  return { score, hitKind: best.hitKind, evidence: best.evidence };
}

function uniqueById<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

function nameHitRationale(kind: "skill" | "mcp", evidence: string, selected: boolean): string {
  const target = kind === "skill" ? "installed skill" : "installed MCP";
  const prefix = selected
    ? `Name hit: prompt matched ${target}`
    : `Name hit: related ${target} (not selected by default)`;
  return evidence ? `${prefix} “${evidence}”` : prefix;
}

function catalogRationale(
  kind: string,
  evidence: string,
  selected: boolean,
  extra?: string,
): string {
  const base = selected
    ? `Catalog suggestion: listing matched “${evidence || kind}”`
    : `Catalog suggestion: candidate “${evidence || kind}” (not selected by default)`;
  return extra ? `${base}. ${extra}` : base;
}

/**
 * Build an assembly proposal from local inventory ± catalog listings.
 * Does not write to disk or enable MCP / permissions.
 */
export function assembleWorkforceAgentFromPrompt(input: {
  prompt: string;
  scope: AssemblySearchScope;
  skills: SkillDescriptor[];
  mcpServers: McpInstalled[];
  seedSkillIds?: string[];
  seedMcpServerIds?: string[];
  skillCatalog?: SkillCatalogListing[];
  mcpCatalog?: McpCatalogListing[];
  rulesCatalog?: RulesCatalogListing[];
  workflowCatalog?: WorkflowCatalogListing[];
  stencilCatalog?: StencilCatalogListing[];
  agentCatalog?: AgentCatalogListing[];
  installedSkillIds?: Set<string>;
  installedMcpListingIds?: Set<string>;
  installedRulesPackIds?: Set<string>;
  installedWorkflowListingIds?: Set<string>;
  installedStencilListingIds?: Set<string>;
}): AssembleWorkforceAgentResult {
  const prompt = input.prompt.trim();
  const promptLower = prompt.toLowerCase();
  const base = draftWorkforceAgentFromPrompt({
    prompt,
    skills: input.skills,
    mcpServers: input.mcpServers.map((s) => ({ id: s.id, name: s.name })),
  });

  const seedSkills = new Set(input.seedSkillIds ?? []);
  const seedMcps = new Set(input.seedMcpServerIds ?? []);
  const installedSkillIds =
    input.installedSkillIds ?? new Set(input.skills.map((s) => s.id));
  const installedMcpListingIds = input.installedMcpListingIds ?? new Set(
    input.mcpServers
      .map((s) => s.listingId)
      .filter((id): id is string => Boolean(id)),
  );

  const skillScores = input.skills
    .map((skill) => {
      const match = inspectTextMatch(promptLower, {
        id: skill.id,
        name: skill.name,
        description: skill.description,
      });
      return {
        skill,
        match,
        score:
          match.score +
          (seedSkills.has(skill.id) ? 100 : 0) +
          (base.draft.skillIds.includes(skill.id) ? 20 : 0),
      };
    })
    .sort((a, b) => b.score - a.score || a.skill.id.localeCompare(b.skill.id));

  const mcpScores = input.mcpServers
    .map((server) => {
      const community = server.trustTier === "community";
      const match = inspectTextMatch(promptLower, {
        id: server.id,
        name: server.name,
        listingId: server.listingId,
      });
      return {
        server,
        community,
        match,
        score:
          match.score +
          (seedMcps.has(server.id) ? 100 : 0) +
          (base.draft.mcpServerIds.includes(server.id) ? 20 : 0),
      };
    })
    .sort((a, b) => b.score - a.score || a.server.id.localeCompare(b.server.id));

  const bindings: AssemblyBinding[] = [];

  let selectedSkills = 0;
  for (const row of skillScores) {
    const seeded = seedSkills.has(row.skill.id);
    const matched = row.match.score >= MATCH_SCORE_MIN || seeded || row.score >= MATCH_SCORE_MIN;
    if (!matched) continue;
    const selected =
      seeded || (selectedSkills < MAX_SELECTED_SKILLS && row.score >= MATCH_SCORE_MIN);
    if (selected) selectedSkills += 1;
    const matchReason: AssemblyMatchReason = seeded && row.match.score < MATCH_SCORE_MIN
      ? "seed"
      : "name_hit";
    bindings.push({
      kind: "skill",
      id: row.skill.id,
      name: row.skill.name,
      source: "installed",
      installed: true,
      selected,
      action: "bind",
      matchReason,
      rationale: seeded && row.match.score < MATCH_SCORE_MIN
        ? "Seeded from your selection"
        : nameHitRationale("skill", row.match.evidence || row.skill.name, selected),
    });
  }

  let selectedMcp = 0;
  for (const row of mcpScores) {
    const seeded = seedMcps.has(row.server.id);
    const matched = row.match.score >= MATCH_SCORE_MIN || seeded || row.score >= MATCH_SCORE_MIN;
    if (!matched) continue;
    const selected =
      seeded ||
      (!row.community &&
        selectedMcp < MAX_SELECTED_MCP &&
        row.score >= MATCH_SCORE_MIN);
    if (selected) selectedMcp += 1;
    const matchReason: AssemblyMatchReason = seeded && row.match.score < MATCH_SCORE_MIN
      ? "seed"
      : "name_hit";
    bindings.push({
      kind: "mcp",
      id: row.server.id,
      name: row.server.name,
      ...(row.server.trustTier ? { trustTier: row.server.trustTier } : {}),
      source: "installed",
      installed: true,
      selected,
      action: "bind",
      matchReason,
      ...(row.server.listingId ? { listingId: row.server.listingId } : {}),
      ...(row.community ? { risk: "community_mcp" as const } : {}),
      rationale: row.community
        ? `Name hit: community MCP “${row.match.evidence || row.server.name}” — review before enabling; not selected by default`
        : seeded && row.match.score < MATCH_SCORE_MIN
          ? "Seeded from your selection"
          : nameHitRationale("mcp", row.match.evidence || row.server.name, selected),
    });
  }

  const gaps: string[] = [];
  const matchedInstalledSkills = bindings.filter(
    (b) => b.kind === "skill" && b.source === "installed",
  );
  const matchedInstalledMcps = bindings.filter(
    (b) => b.kind === "mcp" && b.source === "installed",
  );

  if (input.skills.length === 0 && input.mcpServers.length === 0) {
    gaps.push("No matching installed capabilities");
  } else {
    if (matchedInstalledSkills.length === 0) {
      gaps.push(
        input.skills.length === 0
          ? "No matching installed capabilities: no skills installed"
          : "No installed skills matched this prompt",
      );
    }
    if (matchedInstalledMcps.length === 0 && (/\bmcp\b|工具|tool/i.test(prompt) || input.mcpServers.length === 0)) {
      gaps.push(
        input.mcpServers.length === 0
          ? "No matching installed capabilities: no MCP servers installed"
          : "No installed MCP servers matched this prompt",
      );
    }
  }

  if (input.scope === "local_and_catalog") {
    const catalogSkills = (input.skillCatalog ?? [])
      .map((listing) => {
        const match = inspectTextMatch(promptLower, {
          id: listing.id,
          name: listing.name,
          description: listing.description,
        });
        return {
          listing,
          match,
          score: match.score,
          installed:
            installedSkillIds.has(listing.id) ||
            input.skills.some((s) => s.id === listing.id),
        };
      })
      .filter((row) => row.score >= MATCH_SCORE_MIN && !row.installed)
      .sort((a, b) => b.score - a.score);

    let catalogSkillSelected = 0;
    for (const row of catalogSkills.slice(0, MAX_CATALOG_SKILL_SUGGEST + 4)) {
      const curated = row.listing.trustTier === "curated";
      const selected =
        curated && catalogSkillSelected < MAX_CATALOG_SKILL_SUGGEST && row.score >= 8;
      if (selected) catalogSkillSelected += 1;
      bindings.push({
        kind: "skill",
        id: row.listing.id,
        name: row.listing.name,
        trustTier: row.listing.trustTier,
        source: "catalog",
        installed: false,
        selected,
        action: "install_then_bind",
        listingId: row.listing.id,
        matchReason: "catalog_suggestion",
        rationale: catalogRationale(
          row.listing.name,
          row.match.evidence || row.listing.name,
          selected,
          selected ? "will install on confirm" : undefined,
        ),
      });
    }

    const catalogMcps = (input.mcpCatalog ?? [])
      .map((listing) => {
        const match = inspectTextMatch(promptLower, {
          id: listing.id,
          name: listing.name,
          description: listing.description,
        });
        return {
          listing,
          match,
          score: match.score,
          installed: installedMcpListingIds.has(listing.id),
        };
      })
      .filter((row) => row.score >= MATCH_SCORE_MIN && !row.installed)
      .sort((a, b) => b.score - a.score);

    let catalogMcpSelected = 0;
    for (const row of catalogMcps.slice(0, MAX_CATALOG_MCP_SUGGEST + 4)) {
      const curated = row.listing.trustTier === "curated";
      const community = row.listing.trustTier === "community";
      const selected =
        curated &&
        !community &&
        catalogMcpSelected < MAX_CATALOG_MCP_SUGGEST &&
        row.score >= 8;
      if (selected) catalogMcpSelected += 1;
      bindings.push({
        kind: "mcp",
        id: row.listing.id,
        name: row.listing.name,
        trustTier: row.listing.trustTier,
        source: "catalog",
        installed: false,
        selected,
        action: "install_then_bind",
        listingId: row.listing.id,
        matchReason: "catalog_suggestion",
        ...(community ? { risk: "community_mcp" as const } : {}),
        rationale: community
          ? catalogRationale(
              row.listing.name,
              row.match.evidence || row.listing.name,
              false,
              "Community catalog MCP — install stays disabled until you enable it",
            )
          : catalogRationale(
              row.listing.name,
              row.match.evidence || row.listing.name,
              selected,
              selected ? "will install (disabled) on confirm" : undefined,
            ),
      });
    }

    const suggestOnly: AssemblyBinding[] = [];
    for (const listing of input.rulesCatalog ?? []) {
      const match = inspectTextMatch(promptLower, {
        id: listing.id,
        name: listing.name,
        description: listing.description,
      });
      if (match.score < 8) continue;
      const installed = input.installedRulesPackIds?.has(listing.id) ?? false;
      if (installed) continue;
      suggestOnly.push({
        kind: "rules",
        id: listing.id,
        name: listing.name,
        trustTier: listing.trustTier,
        source: "catalog",
        installed: false,
        selected: false,
        action: "suggest_install_only",
        listingId: listing.id,
        matchReason: "catalog_suggestion",
        rationale: catalogRationale(
          listing.name,
          match.evidence || listing.name,
          false,
          "Rules pack suggestion (not bound into the agent)",
        ),
      });
    }
    for (const listing of input.workflowCatalog ?? []) {
      const match = inspectTextMatch(promptLower, {
        id: listing.id,
        name: listing.name,
        description: listing.description,
      });
      if (match.score < 8) continue;
      const installed = input.installedWorkflowListingIds?.has(listing.id) ?? false;
      if (installed) continue;
      suggestOnly.push({
        kind: "workflow",
        id: listing.id,
        name: listing.name,
        trustTier: listing.trustTier,
        source: "catalog",
        installed: false,
        selected: false,
        action: "suggest_install_only",
        listingId: listing.id,
        matchReason: "catalog_suggestion",
        rationale: catalogRationale(
          listing.name,
          match.evidence || listing.name,
          false,
          "Workflow suggestion (not bound into the agent)",
        ),
      });
    }
    for (const listing of input.stencilCatalog ?? []) {
      const match = inspectTextMatch(promptLower, {
        id: listing.id,
        name: listing.name,
        description: listing.description,
      });
      if (match.score < 8) continue;
      const installed = input.installedStencilListingIds?.has(listing.id) ?? false;
      if (installed) continue;
      suggestOnly.push({
        kind: "stencil",
        id: listing.id,
        name: listing.name,
        trustTier: listing.trustTier,
        source: "catalog",
        installed: false,
        selected: false,
        action: "suggest_install_only",
        listingId: listing.id,
        matchReason: "catalog_suggestion",
        rationale: catalogRationale(
          listing.name,
          match.evidence || listing.name,
          false,
          "Stencil pack suggestion (not bound into the agent)",
        ),
      });
    }
    bindings.push(...suggestOnly.slice(0, MAX_SUGGEST_INSTALL));

    if (
      catalogSkills.length === 0 &&
      catalogMcps.length === 0 &&
      suggestOnly.length === 0
    ) {
      gaps.push("Catalog search found no additional matching capabilities");
    }
  }

  const selectedSkillIds = bindings
    .filter((b) => b.kind === "skill" && b.selected && b.installed && b.action === "bind")
    .map((b) => b.id);
  const selectedMcpIds = bindings
    .filter((b) => b.kind === "mcp" && b.selected && b.installed && b.action === "bind")
    .map((b) => b.id);

  // Draft only contains already-installed bind targets; pending installs stay in bindings.
  const draft = {
    ...base.draft,
    skillIds: uniqueById(selectedSkillIds.map((id) => ({ id }))).map((x) => x.id),
    mcpServerIds: uniqueById(selectedMcpIds.map((id) => ({ id }))).map((x) => x.id),
  };

  const selectedBindings = bindings.filter((b) => b.selected);
  const rationaleParts = [
    `Scope: ${input.scope === "local" ? "local library only" : "local library + marketplace catalog"}.`,
    selectedBindings.length > 0
      ? `${selectedBindings.length} capabilities selected by default — review checkboxes before creating.`
      : "No matching capabilities were selected — confirm only if you still want to create this agent.",
  ];
  if (selectedBindings.length > 0) {
    rationaleParts.push(
      `Match reasons: ${selectedBindings
        .map((b) => `${b.name} (${b.rationale ?? b.matchReason ?? "matched"})`)
        .join("; ")}.`,
    );
  }

  const suggestedAgentTemplates =
    input.agentCatalog && input.agentCatalog.length > 0
      ? suggestAgentTemplatesFromPrompt({
          prompt,
          listings: input.agentCatalog,
          limit: 5,
        })
      : [];

  if (suggestedAgentTemplates.length > 0) {
    rationaleParts.push(
      `Suggested specialist Templates: ${suggestedAgentTemplates
        .map((row) => row.name)
        .join(", ")} (install from Agents tab — not auto-bound).`,
    );
  }

  return AssembleWorkforceAgentResultSchema.parse({
    draft,
    sourcePrompt: prompt,
    scope: input.scope,
    bindings,
    ...(gaps.length ? { gaps } : {}),
    rationale: rationaleParts.join(" "),
    ...(suggestedAgentTemplates.length
      ? { suggestedAgentTemplates }
      : {}),
  });
}

/** Derive create-ready draft ids from current checkbox state after installs. */
export function draftFromAssemblyBindings(input: {
  draft: AssembleWorkforceAgentResult["draft"];
  bindings: AssemblyBinding[];
}): AssembleWorkforceAgentResult["draft"] {
  const skillIds = input.bindings
    .filter(
      (b) =>
        b.kind === "skill" &&
        b.selected &&
        (b.action === "bind" || b.action === "install_then_bind") &&
        b.installed,
    )
    .map((b) => b.id);
  const mcpServerIds = input.bindings
    .filter(
      (b) =>
        b.kind === "mcp" &&
        b.selected &&
        (b.action === "bind" || b.action === "install_then_bind") &&
        b.installed,
    )
    .map((b) => b.id);
  return {
    ...input.draft,
    skillIds: [...new Set(skillIds)],
    mcpServerIds: [...new Set(mcpServerIds)],
  };
}
