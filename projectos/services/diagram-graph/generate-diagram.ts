import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type {
  DiagramArtifact,
  GenerateDiagramInput,
} from "../../contracts/diagram-graph.js";
import { GenerateDiagramInputSchema } from "../../contracts/diagram-graph.js";
import type { ModelGateway } from "../model-gateway/index.js";
import type { ModelProfile } from "../../contracts/settings.js";
import {
  ensureDiagramDesignSkillPack,
  writeMinimalDiagramSkillPack,
} from "./ensure-skill-pack.js";
import {
  copyDiagramNotes,
  ensureUnifiedDiagramStyle,
  getDiagramArtifact,
  saveDiagramArtifact,
} from "./diagram-store.js";
import { diagramSkillDir, diagramsRoot } from "./paths.js";
import { collectWorkspaceDiagramContext } from "./project-context.js";
import {
  PROJECT_OS_SKILL_OVERRIDE,
  reskinUpstreamDiagramHtml,
  UNIFIED_DIAGRAM_STYLE_PROFILE,
} from "./unified-style-guide.js";
import { verifyDiagramHtml } from "./verify-diagram.js";
import { namedNodeTitlesMentionedInPrompt } from "./diagram-prompt-intent.js";

const SAMPLE_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Sample architecture</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    body { margin: 0; background: #181818; color: #ebebeb; font-family: 'Geist', system-ui, sans-serif; padding: 32px 24px; }
    .diagram-container { width: 100%; overflow-x: auto; max-width: 960px; margin: 0 auto; }
    .eyebrow { font-family: 'Geist Mono', ui-monospace, monospace; font-size: 11px; letter-spacing: 0.16em; text-transform: uppercase; color: #8a8a8a; margin-bottom: 6px; }
    h1 { font-size: 24px; font-weight: 500; letter-spacing: -0.02em; margin-bottom: 20px; }
    svg { display: block; min-width: 720px; width: 100%; height: auto; }
  </style>
</head>
<body>
  <div class="diagram-container">
    <p class="eyebrow">Architecture · Sample</p>
    <h1>Sample Diagram</h1>
    <svg viewBox="0 0 720 260" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="sample-arch-title sample-arch-desc">
      <title id="sample-arch-title">Sample Diagram</title>
      <desc id="sample-arch-desc">Fallback diagram showing Workbench connecting to Local API and Skills pack.</desc>
      <defs>
        <marker id="sample-arch-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M0 0 L10 5 L0 10 z" fill="#a0a0a0" />
        </marker>
        <marker id="sample-arch-arrow-accent" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M0 0 L10 5 L0 10 z" fill="#d3a76a" />
        </marker>
      </defs>
      <rect width="720" height="260" fill="#181818" />
      <path d="M200 116 H280" stroke="#a0a0a0" stroke-width="1.2" marker-end="url(#sample-arch-arrow)" />
      <path d="M440 116 H520" stroke="#d3a76a" stroke-width="1.4" marker-end="url(#sample-arch-arrow-accent)" />
      <rect x="218" y="96" width="44" height="12" fill="#181818" />
      <text x="240" y="105" text-anchor="middle" fill="#a0a0a0" font-family="ui-monospace, monospace" font-size="8" letter-spacing="0.08em">IPC</text>
      <rect x="454" y="96" width="52" height="12" fill="#181818" />
      <text x="480" y="105" text-anchor="middle" fill="#d3a76a" font-family="ui-monospace, monospace" font-size="8" letter-spacing="0.08em">INVOKE</text>
      <rect x="40" y="76" width="160" height="80" rx="6" fill="#181818" />
      <rect x="40" y="76" width="160" height="80" rx="6" fill="rgba(160,160,160,0.10)" stroke="#8a8a8a" stroke-width="1" />
      <text x="120" y="114" text-anchor="middle" fill="#ebebeb" font-size="13" font-weight="600">Workbench</text>
      <text x="120" y="132" text-anchor="middle" fill="#8a8a8a" font-family="ui-monospace, monospace" font-size="9">React · Renderer</text>
      <rect x="280" y="76" width="160" height="80" rx="6" fill="#181818" />
      <rect x="280" y="76" width="160" height="80" rx="6" fill="rgba(211,167,106,0.12)" stroke="#d3a76a" stroke-width="1.4" />
      <text x="360" y="114" text-anchor="middle" fill="#ebebeb" font-size="13" font-weight="600">Local API</text>
      <text x="360" y="132" text-anchor="middle" fill="#a0a0a0" font-family="ui-monospace, monospace" font-size="9">Focal service</text>
      <rect x="520" y="76" width="160" height="80" rx="6" fill="#181818" />
      <rect x="520" y="76" width="160" height="80" rx="6" fill="#1c1c1c" stroke="rgba(235,235,235,0.62)" stroke-width="1" />
      <text x="600" y="114" text-anchor="middle" fill="#ebebeb" font-size="13" font-weight="600">Skills</text>
      <text x="600" y="132" text-anchor="middle" fill="#8a8a8a" font-family="ui-monospace, monospace" font-size="9">diagram-design</text>
      <text x="360" y="220" text-anchor="middle" fill="#8a8a8a" font-family="ui-monospace, monospace" font-size="9">Generated without a live model (mock / fallback)</text>
    </svg>
  </div>
</body>
</html>`;

const MAX_OUTPUT_TOKENS = 16_000;
const DEFAULT_MAX_REPAIR_ATTEMPTS = 2;
const MAX_EXAMPLE_PROMPT_CHARS = 28_000;
const MAX_REF_CHARS = 18_000;

/** Known upstream diagram-design visual type slugs (54 types). */
export const UPSTREAM_VISUAL_TYPES = new Set([
  "architecture",
  "architecture-delta",
  "it-state",
  "flowchart",
  "sequence",
  "state",
  "er",
  "steps",
  "timeline",
  "git-graph",
  "swimlane",
  "quadrant",
  "radar",
  "polar",
  "loop",
  "nested",
  "tree",
  "org-chart",
  "layers",
  "exploded",
  "axonometric-plan",
  "venn",
  "pyramid",
  "bar",
  "waterfall",
  "treemap",
  "heatmap",
  "line",
  "gantt",
  "scatter",
  "high-level",
  "process",
  "medallion",
  "data-flow",
  "dp-integration",
  "dp-security-matrix",
  "sankey",
  "fishbone",
  "wardley",
  "kanban",
  "journey",
  "service-blueprint",
  "deployment",
  "dependency",
  "uml-class",
  "story-map",
  "db-schema",
  "sbgn",
  "requirement-traceability",
  "event-modeling",
  "unit-grid",
  "schedule-network",
  "packet-structure",
  "procedure-chart",
]);

function readOptionalFile(path: string, maxChars?: number): string {
  if (!existsSync(path)) return "";
  const raw = readFileSync(path, "utf8");
  return maxChars && raw.length > maxChars ? raw.slice(0, maxChars) : raw;
}

/**
 * Strip sections of upstream SKILL.md that are redundant after routing
 * (§0 onboarding gate, §3 54-row lookup table, §11 import docs, §13 bug reporting,
 * and the appended override marker which is injected at the top of the prompt).
 * This keeps every rule (§1, §4, §5, §6, §7, §8, §9, §10, §12) intact without truncation.
 */
function trimSkillMarkdownForSelectedType(raw: string): string {
  let body = raw;
  const sectionsToDrop = [
    /\n## 0\. First-time setup[\s\S]*?(?=\n## 1\. )/i,
    /\n### Visual-type guide \(54\)[\s\S]*?(?=\nRules of thumb:|\n### Confirm before drawing|\n## 4\. )/i,
    /\n## 11\. Importing an Existing Diagram[\s\S]*?(?=\n## 12\. )/i,
    /\n## 13\. Reporting a Problem[\s\S]*$/i,
  ];
  for (const pattern of sectionsToDrop) {
    body = body.replace(pattern, "\n");
  }
  return body.trim();
}

function inferVisualTypeHeuristic(prompt: string): string {
  const t = prompt.toLowerCase();
  if (/(sequence|lifeline|时序|時序|序列图|handshake|oauth|401|token refresh)/i.test(t)) return "sequence";
  if (/(flowchart|decision|流程图|流程圖|branch)/i.test(t)) return "flowchart";
  if (/(state\s*machine|lifecycle|状态机|狀態機|状态流转)/i.test(t)) return "state";
  if (/(data\s*flow|pipeline|etl|数据流|數據流|流水线)/i.test(t)) return "data-flow";
  if (/(er\s+diagram|entity[\s-]relationship|database schema|表结构|数据库设计|db\s*schema)/i.test(t)) return "db-schema";
  if (/(swimlane|泳道)/i.test(t)) return "swimlane";
  if (/(gantt|甘特|排期)/i.test(t)) return "gantt";
  if (/(timeline|roadmap|时间线|時間線|里程碑)/i.test(t)) return "timeline";
  if (/(sankey|桑基|流向占比)/i.test(t)) return "sankey";
  if (/(quadrant|四象限|2x2|优先级矩阵)/i.test(t)) return "quadrant";
  if (/(layer|分层|分層|tech stack|架构栈)/i.test(t)) return "layers";
  if (/(tree|hierarchy|树状|樹狀|目录树)/i.test(t)) return "tree";
  if (/(org\s*chart|组织架构)/i.test(t)) return "org-chart";
  if (/(deployment|部署图|k8s|kubernetes|vpc|subnet)/i.test(t)) return "deployment";
  if (/(dependency|依赖图|依賴圖)/i.test(t)) return "dependency";
  if (/(uml|class diagram|类图|類圖)/i.test(t)) return "uml-class";
  if (/(git\s*graph|branching|分支模型)/i.test(t)) return "git-graph";
  if (/(user journey|用户旅程)/i.test(t)) return "journey";
  if (/(service blueprint|服务蓝图)/i.test(t)) return "service-blueprint";
  if (/(kanban|看板)/i.test(t)) return "kanban";
  if (/(story map|故事地图)/i.test(t)) return "story-map";
  if (/(radar|雷达图)/i.test(t)) return "radar";
  if (/(venn|韦恩图|交集)/i.test(t)) return "venn";
  if (/(pyramid|funnel|金字塔|漏斗)/i.test(t)) return "pyramid";
  if (/(loop|flywheel|飞轮|闭环)/i.test(t)) return "loop";
  if (/(fishbone|鱼骨|根因)/i.test(t)) return "fishbone";
  if (/(wardley|沃德利)/i.test(t)) return "wardley";
  if (/(heatmap|热力图)/i.test(t)) return "heatmap";
  if (/(treemap|矩形树图)/i.test(t)) return "treemap";
  if (/(waterfall|瀑布图)/i.test(t)) return "waterfall";
  if (/(before\s*\/\s*after|delta|迁移对比|架构演进)/i.test(t)) return "architecture-delta";
  if (/(event modeling|事件建模)/i.test(t)) return "event-modeling";
  if (/(medallion|bronze|silver|gold)/i.test(t)) return "medallion";
  if (/(exploded|爆炸图|拆解图)/i.test(t)) return "exploded";
  if (/(steps|步骤图|步骤)/i.test(t)) return "steps";
  return "architecture";
}

function wantsLightTheme(prompt: string): boolean {
  return /\b(light\s*(mode|theme|background|skin|export)|white\s*background|print[\s-]ready|浅色|亮色|白底|打印版)\b/i.test(
    prompt,
  );
}

function wantsInteractive(prompt: string): boolean {
  return /\b(interactive|explore\s+connections|click\s+to\s+inspect|可交互|交互式|点击查看)\b/i.test(
    prompt,
  );
}

function wantsAnimated(prompt: string): boolean {
  return /\b(animat(ed|ion)|motion|step[\s-]by[\s-]step\s+play|动效|动画)\b/i.test(prompt);
}

type RoutingPlan = {
  visualType: string;
  semanticPattern: boolean;
  interactive: boolean;
  animated: boolean;
  light: boolean;
};

async function resolveRoutingPlan(
  deps: {
    prompt: string;
    hint: string;
    skillDir: string;
    gateway: ModelGateway;
    profile: ModelProfile;
    projectId: string;
    skipRouting?: boolean | undefined;
  },
): Promise<RoutingPlan> {
  const interactive = wantsInteractive(deps.prompt);
  const animated = wantsAnimated(deps.prompt);
  const light = wantsLightTheme(deps.prompt);
  if (deps.hint !== "auto") {
    const normalized = UPSTREAM_VISUAL_TYPES.has(deps.hint) ? deps.hint : "architecture";
    return { visualType: normalized, semanticPattern: false, interactive, animated, light };
  }

  const heuristic = inferVisualTypeHeuristic(deps.prompt);
  const hasFullPack = existsSync(join(deps.skillDir, "references", "type-architecture.md"));
  if (deps.skipRouting || !hasFullPack) {
    return { visualType: heuristic, semanticPattern: false, interactive, animated, light };
  }

  try {
    const routeResponse = await deps.gateway.complete(deps.profile, {
      projectId: deps.projectId,
      requestKind: "request_intent",
      redactionPolicy: "secrets_and_paths",
      maxOutputTokens: 200,
      systemPrompt: [
        "Pick the single best diagram-design visual type slug for the user request.",
        `Allowed slugs: ${Array.from(UPSTREAM_VISUAL_TYPES).join(", ")}.`,
        "Return ONLY valid JSON: {\"visualType\":\"<slug>\",\"semanticPattern\":true|false}.",
        "Set semanticPattern=true only when behavior involves fan-in queues, trust boundaries/paved road, policy-trace comparison, compensating security layers, lifecycle phases with retries/cancellation, or problem-investigation decomposition.",
      ].join("\n"),
      input: deps.prompt,
    });
    const match = /\{[\s\S]*\}/.exec(routeResponse.output);
    if (match) {
      const parsed = JSON.parse(match[0]) as { visualType?: unknown; semanticPattern?: unknown };
      if (typeof parsed.visualType === "string" && UPSTREAM_VISUAL_TYPES.has(parsed.visualType)) {
        return {
          visualType: parsed.visualType,
          semanticPattern: Boolean(parsed.semanticPattern),
          interactive,
          animated,
          light,
        };
      }
    }
  } catch {
    // Fall back safely to heuristic routing.
  }

  return { visualType: heuristic, semanticPattern: false, interactive, animated, light };
}

function buildSystemPrompt(skillDir: string, plan: RoutingPlan): string {
  const refsDir = join(skillDir, "references");
  const assetsDir = join(skillDir, "assets");

  const skillBody = trimSkillMarkdownForSelectedType(
    readOptionalFile(join(skillDir, "SKILL.md")),
  );
  const styleGuide = readOptionalFile(join(refsDir, "style-guide.md"));
  const typeRef = readOptionalFile(join(refsDir, `type-${plan.visualType}.md`), MAX_REF_CHARS);
  const primitivesCore = readOptionalFile(join(refsDir, "primitives-core.md"), MAX_REF_CHARS);
  const layoutBudget = readOptionalFile(join(refsDir, "layout-budget.md"), 10_000);
  const semanticPatterns = plan.semanticPattern
    ? readOptionalFile(join(refsDir, "semantic-patterns.md"), 12_000)
    : "";
  const animationRef = plan.animated
    ? readOptionalFile(join(refsDir, "animation.md"), 12_000)
    : "";

  const templateName = plan.interactive
    ? "template-explore.html"
    : plan.animated
      ? "template-motion.html"
      : plan.light
        ? "template.html"
        : "template-dark.html";
  const templateHtml = reskinUpstreamDiagramHtml(
    readOptionalFile(join(assetsDir, templateName), 10_000),
  );

  const exampleCandidates = plan.light
    ? [`example-${plan.visualType}.html`]
    : [`example-${plan.visualType}-dark.html`, `example-${plan.visualType}.html`];
  let exampleHtml = "";
  for (const candidate of exampleCandidates) {
    const raw = readOptionalFile(join(assetsDir, candidate));
    if (raw && raw.length <= MAX_EXAMPLE_PROMPT_CHARS) {
      exampleHtml = reskinUpstreamDiagramHtml(raw);
      break;
    }
  }

  const parts: string[] = [
    "You are an expert technical diagram designer inside Project OS (unified tech style).",
    "Output ONE complete, self-contained HTML document (`<!DOCTYPE html>...</html>`) with inline SVG only.",
    "No markdown fences. No commentary before or after the HTML.",
    "Do NOT pause to confirm a plan or ask for a style profile. Do NOT emit watermarks, tool credits, 'Diagram Design' branding, author signatures, or decorative brand marks.",
    "STRICT SVG QUALITY RULES:",
    "1. Paint order (z-order): background -> zones -> arrows -> arrow label masks & labels -> nodes -> legend.",
    "2. Draw an opaque paper-colored mask rect behind every node box and every arrow label.",
    "3. Orthogonal connectors ONLY (rounded right-angle elbows r=8, straight only when endpoints share x or y). No diagonal lines.",
    "4. Every connector leaves perpendicular to its box edge, at least 8px from rounded corners, and parallel connectors on the same edge are spaced >= 12px apart.",
    "5. Include rectangular type-tag chips (rx=2, not pills), crisp typography hierarchy (Instrument Serif title, Geist 600 node names, Geist Mono sublabels/eyebrows/arrow-labels), distinct node-type treatments, focal accent on 1-2 elements max, and a horizontal bottom legend covering every node/arrow type used.",
    "6. Keep every coordinate, size, and gap on the 4px grid. Ensure all text fits comfortably inside its box and all painted content stays inside viewBox.",
    "7. Accessible SVG: root `<svg>` carries `role=\"img\"` and `aria-labelledby=\"<slug>-title <slug>-desc\"`, with `<title>` and `<desc>` as its first children. Prefix all marker/pattern/clipPath IDs with `<slug>-`.",
    "",
    PROJECT_OS_SKILL_OVERRIDE.trim(),
  ];

  if (styleGuide) {
    parts.push("", "## Project OS Style Guide (SINGLE SOURCE OF TRUTH)", styleGuide);
  }
  if (typeRef) {
    parts.push("", `## Selected Type Reference (${plan.visualType})`, typeRef);
  }
  if (primitivesCore) {
    parts.push("", "## Core SVG Primitives & Connector Rules", primitivesCore);
  }
  if (layoutBudget) {
    parts.push("", "## Layout & Complexity Budget", layoutBudget);
  }
  if (semanticPatterns) {
    parts.push("", "## Semantic Patterns", semanticPatterns);
  }
  if (animationRef) {
    parts.push("", "## Animation Contract", animationRef);
  }
  if (skillBody) {
    parts.push("", "## Core Skill Rules", skillBody);
  }
  if (templateHtml) {
    parts.push(
      "",
      `## Base HTML Template (${templateName}, pre-skinned to Project OS tokens)`,
      templateHtml,
    );
  }
  if (exampleHtml) {
    parts.push(
      "",
      `## Reference Example (${plan.visualType}, pre-skinned to Project OS tokens — match this level of visual craft, z-order, tag chips, orthogonal routing, label masks, and bottom legend, but invent 100% original content for the user's request)`,
      exampleHtml,
    );
  }

  return parts.join("\n");
}

function extractHtml(raw: string): string | null {
  const fenced = /```html\s*([\s\S]*?)```/i.exec(raw);
  if (fenced?.[1]?.includes("<svg") && fenced[1].includes("</svg>")) {
    return fenced[1].trim();
  }
  const doc = /<!DOCTYPE html[\s\S]*<\/html>/i.exec(raw);
  if (doc?.[0] && doc[0].includes("<svg") && doc[0].includes("</svg>")) {
    return doc[0].trim();
  }
  const html = /<html[\s\S]*<\/html>/i.exec(raw);
  if (html?.[0] && html[0].includes("<svg") && html[0].includes("</svg>")) {
    return html[0].trim();
  }
  if (raw.includes("<svg") && raw.includes("</svg>")) {
    return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"/><style>body{margin:0;background:#181818;color:#ebebeb;font-family:system-ui,sans-serif}.diagram-container{overflow-x:auto;padding:24px}</style></head><body><div class="diagram-container">${raw.slice(raw.indexOf("<svg"), raw.lastIndexOf("</svg>") + 6)}</div></body></html>`;
  }
  return null;
}

function inferTitle(prompt: string, visualType: string): string {
  const cleaned = prompt.replace(/\s+/g, " ").trim();
  if (cleaned.length <= 72) return cleaned || visualType;
  return `${cleaned.slice(0, 69)}…`;
}

export type GenerateDiagramDeps = {
  workspaceRoot: string;
  input: GenerateDiagramInput;
  profile?: ModelProfile | null | undefined;
  gateway?: ModelGateway | null | undefined;
  projectId?: string | undefined;
  vendorRoot?: string | undefined;
  /** Force sample HTML (tests / mock). */
  useSample?: boolean | undefined;
  /** Override max repair attempts after failed verification (default 2). */
  maxRepairAttempts?: number | undefined;
  /** Skip LLM auto-routing and use heuristic when hint is "auto" (useful in tests). */
  skipRouting?: boolean | undefined;
  /** Skip Python/structural verification loop (default false). */
  skipVerification?: boolean | undefined;
  /** Optional 1x PNG renderer (e.g. Electron offscreen BrowserWindow) for multimodal render-and-look review. */
  renderPreviewPng?: ((html: string) => Promise<string | null>) | undefined;
};

export async function generateDiagramArtifact(
  deps: GenerateDiagramDeps,
): Promise<DiagramArtifact> {
  const input = GenerateDiagramInputSchema.parse(deps.input);
  // Agent-initiated diagrams were never requested by the user: no sample fallback, and no
  // artifact that failed verification — a wrong auto-generated picture misleads.
  const strictAgentPath = input.origin?.trigger === "agent";
  if (strictAgentPath && (deps.useSample || !deps.gateway || !deps.profile)) {
    throw new Error("Agent-generated diagrams require a configured model profile");
  }
  mkdirSync(diagramsRoot(deps.workspaceRoot), { recursive: true });
  const skillDir = diagramSkillDir(deps.workspaceRoot);
  if (deps.useSample && !deps.vendorRoot) {
    writeMinimalDiagramSkillPack(skillDir);
  } else {
    await ensureDiagramDesignSkillPack({
      workspaceRoot: deps.workspaceRoot,
      vendorRoot: deps.vendorRoot,
      offline: Boolean(deps.vendorRoot),
    });
  }
  ensureUnifiedDiagramStyle(deps.workspaceRoot);

  const baseArtifact = input.baseDiagramId
    ? getDiagramArtifact(deps.workspaceRoot, input.baseDiagramId)
    : null;
  const hint = input.diagramTypeHint ?? "auto";
  const effectiveHint =
    hint === "auto" && baseArtifact?.visualType ? baseArtifact.visualType : hint;
  let visualType =
    effectiveHint === "auto"
      ? inferVisualTypeHeuristic(input.prompt)
      : effectiveHint;
  let html = SAMPLE_HTML;
  let isFallbackMock = true;
  let fallbackReason: string = deps.useSample
    ? "use_sample_flag"
    : "no_live_model";

  if (!deps.useSample && deps.gateway && deps.profile) {
    isFallbackMock = false;
    fallbackReason = "";
    const projectId = deps.projectId ?? "unknown";
    const plan = await resolveRoutingPlan({
      prompt: input.prompt,
      hint: effectiveHint,
      skillDir,
      gateway: deps.gateway,
      profile: deps.profile,
      projectId,
      skipRouting: deps.skipRouting || Boolean(baseArtifact),
    });
    visualType = plan.visualType;
    const slug = `${visualType}-diagram`;

    const workspaceSummary = collectWorkspaceDiagramContext(deps.workspaceRoot);
    const combinedContext = [input.contextNotes?.trim(), workspaceSummary]
      .filter(Boolean)
      .join("\n\n");

    const baseNotesText = baseArtifact?.notes?.blocks
      ?.filter((b) => b.title.trim() || b.body.trim())
      .map((b) => `- ${b.title.trim() ? `${b.title.trim()}: ` : ""}${b.body.trim()}`)
      .join("\n");
    const namedNodes = baseArtifact
      ? namedNodeTitlesMentionedInPrompt(input.prompt, baseArtifact.html)
      : [];

    const systemPrompt = buildSystemPrompt(skillDir, plan);
    const baseUserPrompt = [
      `Selected visual type: ${plan.visualType}`,
      `Theme: ${plan.light ? "light" : "dark (primary Project OS tech skin)"}`,
      plan.interactive ? "Mode: interactive exploration" : "",
      plan.animated ? "Mode: animated (with complete static fallback)" : "",
      `Required SVG ID prefix / slug: ${slug}`,
      combinedContext ? `Project context:\n${combinedContext}` : "",
      baseArtifact
        ? [
            "MODE: INCREMENTAL REFINE — Update the existing diagram below according to the user's request.",
            "Preserve the overall visual hierarchy, Project OS palette, and unchanged nodes/layout wherever possible. Only change what the user asked for (and fix any obvious defects).",
            `This refinement is based on previous diagram id: ${baseArtifact.id} (title: ${baseArtifact.title}).`,
            namedNodes.length
              ? `Named nodes from the current diagram: ${namedNodes.join(", ")}`
              : "",
            baseNotesText ? `## Existing notebook annotations on this diagram\n${baseNotesText}` : "",
            `## Existing HTML to refine (id: ${baseArtifact.id})\n${baseArtifact.html.slice(0, 48_000)}`,
          ]
            .filter(Boolean)
            .join("\n\n")
        : "",
      `${baseArtifact ? "Refinement instructions" : "User request"}:\n${input.prompt.trim()}`,
    ]
      .filter(Boolean)
      .join("\n\n");

    const maxRepairs = Math.max(0, deps.maxRepairAttempts ?? DEFAULT_MAX_REPAIR_ATTEMPTS);
    let currentInput = baseUserPrompt;
    let bestHtml: string | null = null;
    let bestIssueCount = Number.POSITIVE_INFINITY;
    let lastError = "Model did not return a complete HTML document with inline SVG.";

    for (let attempt = 0; attempt <= maxRepairs; attempt += 1) {
      const response = await deps.gateway.complete(deps.profile, {
        projectId,
        requestKind: "change_generation",
        input: currentInput,
        systemPrompt,
        redactionPolicy: "secrets_and_paths",
        maxOutputTokens: MAX_OUTPUT_TOKENS,
      });

      const extracted = extractHtml(response.output);
      if (!extracted) {
        lastError =
          "Output did not contain a complete `<!DOCTYPE html>...</html>` document with inline `<svg>...</svg>` (it may have been truncated or contained only prose).";
        if (attempt < maxRepairs) {
          currentInput = [
            baseUserPrompt,
            `RETRY REQUIRED (attempt ${attempt + 2}): Your previous response was rejected because: ${lastError}`,
            "Return ONLY one complete, self-contained `<!DOCTYPE html>...</html>` document with inline `<svg>...</svg>`. No markdown fences, no commentary.",
          ].join("\n\n");
          continue;
        }
        break;
      }

      if (deps.skipVerification) {
        bestHtml = extracted;
        bestIssueCount = 0;
        break;
      }

      const verification = verifyDiagramHtml(extracted, skillDir, slug);
      if (verification.ok) {
        bestHtml = extracted;
        bestIssueCount = 0;
        break;
      }

      if (verification.allIssues.length < bestIssueCount) {
        bestHtml = extracted;
        bestIssueCount = verification.allIssues.length;
      }
      lastError = `Verification failed with ${verification.allIssues.length} issue(s): ${verification.allIssues[0] ?? ""}`;

      if (attempt < maxRepairs) {
        currentInput = [
          baseUserPrompt,
          `REPAIR REQUIRED (attempt ${attempt + 2}): The previous diagram HTML failed automated checks. Fix EVERY finding below while preserving the design and content. When moving a node, also move its mask, badge, text, and attached connectors.`,
          "## Findings",
          ...verification.allIssues.map((issue, idx) => `${idx + 1}. ${issue}`),
          "",
          "## Previous HTML",
          extracted,
          "",
          "Return ONLY the complete, fixed `<!DOCTYPE html>...</html>` document. No markdown fences or commentary.",
        ].join("\n");
      }
    }

    if (!bestHtml) {
      throw new Error(`Diagram generation failed: ${lastError}`);
    }
    if (strictAgentPath && bestIssueCount > 0) {
      throw new Error(`Diagram generation failed quality checks: ${lastError}`);
    }

    // Optional single-pass multimodal render-and-look review when host supplies a PNG renderer.
    if (deps.renderPreviewPng && bestIssueCount === 0) {
      try {
        const pngBase64 = await deps.renderPreviewPng(bestHtml);
        if (pngBase64) {
          const visualReview = await deps.gateway.complete(deps.profile, {
            projectId,
            requestKind: "change_generation",
            redactionPolicy: "secrets_and_paths",
            maxOutputTokens: MAX_OUTPUT_TOKENS,
            systemPrompt,
            input: [
              "VISUAL REVIEW: Inspect the attached 1x screenshot of your diagram.",
              "Check for: clipped/overlapping text, labels detached from their connector, connectors crossing non-endpoint boxes or ending in empty space, uneven peer gaps, unbalanced whitespace, or content cut at the viewBox edge.",
              'If the diagram already looks crisp and accurate with NO visible defects, reply with ONLY "LOOKS_GOOD".',
              "Otherwise, output ONLY the complete, fixed `<!DOCTYPE html>...</html>` document.",
              "",
              "## Current HTML",
              bestHtml,
            ].join("\n"),
            images: [{ mimeType: "image/png", base64: pngBase64 }],
          });
          if (!/^LOOKS_GOOD\b/i.test(visualReview.output.trim())) {
            const polished = extractHtml(visualReview.output);
            if (polished) {
              const check = verifyDiagramHtml(polished, skillDir, slug);
              if (check.ok) bestHtml = polished;
            }
          }
        }
      } catch {
        // Visual review is best-effort; keep the verified HTML.
      }
    }

    html = bestHtml;
  }

  const id = `diag_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
  const saved = saveDiagramArtifact(deps.workspaceRoot, {
    id,
    title: baseArtifact
      ? inferTitle(`${baseArtifact.title.replace(/^\[DEV\]\s*/, "")} · refined`, visualType)
      : inferTitle(input.prompt, visualType),
    visualType,
    prompt: input.prompt.trim(),
    createdAt: new Date().toISOString(),
    sourceSessionId: input.sourceSessionId ?? null,
    htmlRelPath: `.projectos/diagrams/${id}.html`,
    styleProfile: input.styleProfile ?? UNIFIED_DIAGRAM_STYLE_PROFILE,
    ...(input.origin ? { origin: input.origin } : {}),
    ...(isFallbackMock
      ? {
          isFallbackMock: true as const,
          fallbackReason: fallbackReason || "no_live_model",
        }
      : {}),
    html,
  });
  if (baseArtifact) {
    const copied = copyDiagramNotes(deps.workspaceRoot, baseArtifact.id, saved.id);
    if (copied) {
      return {
        ...saved,
        hasNotes: true,
        notesUpdatedAt: copied.updatedAt,
        notes: copied,
      };
    }
  }
  return saved;
}

export {
  looksLikeDiagramRequest,
  looksLikeFunctionMapRequest,
} from "../../contracts/diagram-graph.js";
