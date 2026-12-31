/**
 * Path C V13-3 — Isolated Read-Only Explore Subagent.
 *
 * Runs codebase discovery in a completely clean, disposable child LLM loop so
 * high-volume grep/read noise never pollutes the parent AgentToolLoop
 * KV-cache prefix or message history. Returns only a compact
 * `<explore_report>` (<= 1,800 chars) with exact files/symbols.
 *
 * Child toolset is strictly read-only: glob, grep, read_file, ts_query.
 * ZERO write / edit / bash tools. Budget: maxTurns 6, maxTokens 25_000.
 *
 * Integration is opt-in via AgentToolLoop `enableExploreSubagent` so the
 * default golden 6-primitive profile stays unchanged.
 */

import type { CapabilityContext } from "../../contracts/tool-policy.js";
import { readCapabilityContext } from "./tool-policy.js";
import { queryTypeScriptProject, type TsQueryCommand } from "./ts-query-cli.js";
import type {
  AgentToolDefinition,
  AgentToolExecutionContext,
  AgentToolExecutionOutput,
  AgentToolLoopBudget,
  AgentToolLoopModel,
  AgentToolLoopOptions,
  AgentToolLoopResult,
} from "../agent-tool-loop/types.js";
import {
  globTool,
  grepTool,
  readFileTool,
} from "../agent-tool-loop/tools/index.js";

/** Parent-visible delegated tool name (not part of the golden 6). */
export const EXPLORE_CODEBASE_TOOL_NAME = "explore_codebase" as const;

/** Strict child tool allowlist. */
export const EXPLORE_READONLY_TOOL_NAMES = [
  "glob",
  "grep",
  "read_file",
  "ts_query",
] as const;

export type ExploreReadOnlyToolName =
  (typeof EXPLORE_READONLY_TOOL_NAMES)[number];

/** Hard-capped report size returned to the parent. */
export const EXPLORE_REPORT_MAX_CHARS = 1_800;

export const DEFAULT_EXPLORE_MAX_TURNS = 6;
export const DEFAULT_EXPLORE_MAX_TOKENS = 25_000;
/** Fast wall-clock timeout so explore cannot hang the parent. */
export const DEFAULT_EXPLORE_MAX_WALL_CLOCK_MS = 90_000;
export const DEFAULT_EXPLORE_MAX_TOOL_CALLS = 24;

/** One-line parent prompt hint (appended only when explore is enabled). */
export const EXPLORE_CODEBASE_PROMPT_HINT =
  "On unfamiliar multi-file repos, call explore_codebase ONCE first to locate exact files/symbols instead of bulk-reading files with bash.";

const WRITE_TOOL_NAMES = new Set([
  "edit_file",
  "write_file",
  "edit_patch",
  "edit_file_patch",
  "apply_multi_file_patch",
  "refactor_symbol",
  "bash",
  "run_shell",
  "run_diagnostics",
  "mcp_tools",
  "mcp_dispatch",
  "delegate_subtask",
]);

export interface ExploreRelevantFile {
  path: string;
  lineRange?: string;
  role: string;
}

export interface ExploreReport {
  relevantFiles: ExploreRelevantFile[];
  keySymbols: string[];
  rootCauseHypothesis: string;
  suggestedTestCommand: string;
}

export interface ExploreSubagentUsage {
  inputTokens: number;
  outputTokens: number;
  toolCalls: number;
  turns: number;
  durationMs: number;
}

export interface ExploreSubagentResult {
  ok: boolean;
  /** Compact `<explore_report>…</explore_report>` text, always <= max chars. */
  reportText: string;
  report: ExploreReport;
  usage: ExploreSubagentUsage;
  /** Child run id (never shares parent message history). */
  childRunId: string;
  truncated: boolean;
  error?: string;
  stopReason?: string;
}

export interface ExploreSubagentOptions {
  workspaceRoot: string;
  projectId: string;
  /** Parent run id — child id is derived. */
  parentRunId: string;
  question: string;
  focusDir?: string;
  model: AgentToolLoopModel;
  /** Parent policy; research narrowing applied automatically. */
  policy: CapabilityContext;
  budget?: AgentToolLoopBudget;
  signal?: AbortSignal;
  /**
   * Injected child runner (avoids harness ↔ loop-engine import cycles).
   * Production wires `runAgentToolLoop`.
   */
  runChild: (options: AgentToolLoopOptions) => Promise<AgentToolLoopResult>;
  /** Optional override of the read-only toolset (tests). */
  tools?: AgentToolDefinition[];
  reportMaxChars?: number;
}

export interface ExploreCodebaseToolDeps {
  workspaceRoot: string;
  projectId: string;
  runId: string;
  model: AgentToolLoopModel;
  policy: CapabilityContext;
  runChild: (options: AgentToolLoopOptions) => Promise<AgentToolLoopResult>;
  signal?: AbortSignal;
  resolveChildModel?: (
    question: string,
  ) => AgentToolLoopModel | undefined | Promise<AgentToolLoopModel | undefined>;
  budget?: AgentToolLoopBudget;
  /** Accumulator the parent loop can attach to its result telemetry. */
  usageSink?: ExploreSubagentUsage[];
  reportMaxChars?: number;
}

export function isExploreReadOnlyToolName(
  name: string,
): name is ExploreReadOnlyToolName {
  return (EXPLORE_READONLY_TOOL_NAMES as readonly string[]).includes(name);
}

export function isExploreWriteToolName(name: string): boolean {
  return WRITE_TOOL_NAMES.has(name) || /^(edit_|write_|apply_)/.test(name);
}

/** Defense-in-depth: refuse any write/edit/bash attempt inside explore. */
export function refuseExploreWriteAttempt(
  toolName: string,
): AgentToolExecutionOutput {
  return {
    ok: false,
    isError: true,
    content: `explore_codebase child is read-only: refusing write/edit tool "${toolName}"`,
    data: { refused: true, toolName, reason: "explore_read_only" },
  };
}

/**
 * Wrap tools so any non-allowlisted / write tool name is hard-refused even if
 * a caller accidentally registers one.
 */
export function guardExploreReadOnlyTools(
  tools: readonly AgentToolDefinition[],
): AgentToolDefinition[] {
  return tools.map((tool) => {
    if (!isExploreReadOnlyToolName(tool.name) || isExploreWriteToolName(tool.name)) {
      return {
        ...tool,
        readOnly: true,
        async execute(args, ctx) {
          void args;
          void ctx;
          return refuseExploreWriteAttempt(tool.name);
        },
      };
    }
    const original = tool.execute.bind(tool);
    return {
      ...tool,
      readOnly: true,
      async execute(args, ctx) {
        if (isExploreWriteToolName(tool.name)) {
          return refuseExploreWriteAttempt(tool.name);
        }
        return original(args, ctx);
      },
    };
  });
}

function createTsQueryTool(): AgentToolDefinition {
  return {
    name: "ts_query",
    description:
      "Programmatic TypeScript query: symbols | refs | diag (Compiler API; no daemon).",
    readOnly: true,
    parameters: {
      type: "object",
      properties: {
        command: {
          type: "string",
          enum: ["symbols", "refs", "diag"],
          description: "symbols=<file>, refs=<symbolName>, diag=[file]",
        },
        target: {
          type: "string",
          description:
            "File path (symbols/diag) or symbol name (refs). Optional for diag.",
        },
        tsconfigPath: {
          type: "string",
          description: "Optional tsconfig path",
        },
        maxResults: {
          type: "integer",
          minimum: 1,
          maximum: 200,
        },
      },
      required: ["command"],
      additionalProperties: false,
    },
    async execute(args, ctx) {
      const command = args.command;
      if (
        command !== "symbols" &&
        command !== "refs" &&
        command !== "diag"
      ) {
        return {
          ok: false,
          isError: true,
          content: "ts_query requires command: symbols | refs | diag",
        };
      }
      const target =
        typeof args.target === "string" ? args.target.trim() : undefined;
      if ((command === "symbols" || command === "refs") && !target) {
        return {
          ok: false,
          isError: true,
          content: `ts_query ${command} requires target`,
        };
      }
      const result = queryTypeScriptProject({
        workspaceRoot: ctx.workspaceRoot,
        command: command as TsQueryCommand,
        ...(target ? { target } : {}),
        ...(typeof args.tsconfigPath === "string"
          ? { tsconfigPath: args.tsconfigPath }
          : {}),
        ...(typeof args.maxResults === "number"
          ? { maxResults: args.maxResults }
          : {}),
      });
      return {
        ok: result.ok,
        isError: !result.ok,
        content: result.text || result.error || "(empty)",
        data: {
          command: result.command,
          truncated: result.truncated ?? false,
          elapsedMs: result.elapsedMs,
          ...(result.error ? { error: result.error } : {}),
        },
      };
    },
  };
}

/** Strict read-only toolset for the explore child loop. */
export function createExploreReadOnlyTools(): AgentToolDefinition[] {
  const tools: AgentToolDefinition[] = [
    { ...globTool },
    { ...grepTool },
    { ...readFileTool },
    createTsQueryTool(),
  ];
  return guardExploreReadOnlyTools(tools);
}

export function assertExploreToolsAreReadOnly(
  tools: readonly AgentToolDefinition[],
): void {
  for (const tool of tools) {
    if (!tool.readOnly) {
      throw new Error(`explore tool "${tool.name}" must be readOnly`);
    }
    if (!isExploreReadOnlyToolName(tool.name)) {
      throw new Error(
        `explore toolset must not include "${tool.name}" (allowlist: ${EXPLORE_READONLY_TOOL_NAMES.join(", ")})`,
      );
    }
    if (isExploreWriteToolName(tool.name)) {
      throw new Error(`explore toolset must not include write tool "${tool.name}"`);
    }
  }
}

export function emptyExploreReport(): ExploreReport {
  return {
    relevantFiles: [],
    keySymbols: [],
    rootCauseHypothesis: "",
    suggestedTestCommand: "",
  };
}

export function resolveExploreBudget(
  override?: AgentToolLoopBudget,
): Required<
  Pick<
    AgentToolLoopBudget,
    "maxTurns" | "maxTokens" | "maxWallClockMs" | "maxToolCalls"
  >
> {
  return {
    maxTurns: Math.max(
      1,
      Math.min(override?.maxTurns ?? DEFAULT_EXPLORE_MAX_TURNS, DEFAULT_EXPLORE_MAX_TURNS),
    ),
    maxTokens: Math.max(
      1,
      Math.min(
        override?.maxTokens ?? DEFAULT_EXPLORE_MAX_TOKENS,
        DEFAULT_EXPLORE_MAX_TOKENS,
      ),
    ),
    maxWallClockMs:
      override?.maxWallClockMs ?? DEFAULT_EXPLORE_MAX_WALL_CLOCK_MS,
    maxToolCalls: override?.maxToolCalls ?? DEFAULT_EXPLORE_MAX_TOOL_CALLS,
  };
}

function narrowPolicyForExplore(
  parent: CapabilityContext,
  focusDir?: string,
): CapabilityContext {
  const focus = focusDir?.trim().replace(/\\/g, "/").replace(/^\.\//, "");
  const baseReads =
    parent.allowedReadPaths.length > 0 ? [...parent.allowedReadPaths] : ["."];
  const readPaths =
    focus && focus !== "." && focus !== "/"
      ? [...new Set([focus, ...baseReads])]
      : baseReads;
  return readCapabilityContext({
    mode: "ask",
    allowedReadPaths: readPaths,
  });
}

function childExploreRunId(parentRunId: string): string {
  const safe = parentRunId.replace(/[^a-zA-Z0-9._-]/gu, "_").slice(0, 48);
  const suffix = Math.random().toString(16).slice(2, 8);
  return `${safe}__explore_${suffix}`;
}

const EXPLORE_CHILD_SYSTEM_PROMPT =
  "You are an isolated read-only explore subagent. Use ONLY glob, grep, read_file, and ts_query. " +
  "Never edit files, never call bash/write/edit tools. " +
  "Locate the exact files, symbols, and a suggested test command for the question. " +
  "Finish with a single <explore_report>…</explore_report> block containing compact JSON: " +
  '{"relevantFiles":[{"path":"...","lineRange":"1-40","role":"..."}],' +
  '"keySymbols":["..."],"rootCauseHypothesis":"...","suggestedTestCommand":"..."}. ' +
  "Keep the whole report under 1800 characters. No tools on the final turn.";

function stripFence(text: string): string {
  return text
    .replace(/^```(?:json|xml)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

function coerceReport(raw: unknown): ExploreReport {
  if (!raw || typeof raw !== "object") return emptyExploreReport();
  const row = raw as Record<string, unknown>;
  const relevantFiles: ExploreRelevantFile[] = [];
  if (Array.isArray(row.relevantFiles)) {
    for (const item of row.relevantFiles) {
      if (!item || typeof item !== "object") continue;
      const file = item as Record<string, unknown>;
      const path = typeof file.path === "string" ? file.path.trim() : "";
      if (!path) continue;
      const role =
        typeof file.role === "string" && file.role.trim()
          ? file.role.trim()
          : "relevant";
      const lineRange =
        typeof file.lineRange === "string"
          ? file.lineRange.trim()
          : typeof file.lines === "string"
            ? file.lines.trim()
            : undefined;
      relevantFiles.push({
        path,
        role,
        ...(lineRange ? { lineRange } : {}),
      });
    }
  }
  const keySymbols: string[] = [];
  if (Array.isArray(row.keySymbols)) {
    for (const item of row.keySymbols) {
      if (typeof item === "string" && item.trim()) {
        keySymbols.push(item.trim());
      } else if (item && typeof item === "object") {
        const sym = item as Record<string, unknown>;
        const name = typeof sym.name === "string" ? sym.name.trim() : "";
        const path = typeof sym.path === "string" ? sym.path.trim() : "";
        const line =
          typeof sym.line === "number"
            ? String(sym.line)
            : typeof sym.line === "string"
              ? sym.line.trim()
              : "";
        if (name) {
          keySymbols.push(
            [name, path ? `@ ${path}${line ? `:${line}` : ""}` : ""]
              .filter(Boolean)
              .join(" "),
          );
        }
      }
    }
  }
  const rootCauseHypothesis =
    typeof row.rootCauseHypothesis === "string"
      ? row.rootCauseHypothesis.trim()
      : typeof row.hypothesis === "string"
        ? row.hypothesis.trim()
        : "";
  const suggestedTestCommand =
    typeof row.suggestedTestCommand === "string"
      ? row.suggestedTestCommand.trim()
      : typeof row.testCommand === "string"
        ? row.testCommand.trim()
        : "";
  return {
    relevantFiles,
    keySymbols,
    rootCauseHypothesis,
    suggestedTestCommand,
  };
}

/** Parse `<explore_report>…</explore_report>` (JSON body preferred). */
export function parseExploreReport(text: string): ExploreReport | null {
  if (!text) return null;
  const tagged =
    /<explore_report>\s*([\s\S]*?)\s*<\/explore_report>/i.exec(text) ??
    /<explore_report>\s*([\s\S]*)$/i.exec(text);
  const body = stripFence(tagged?.[1] ?? text);
  if (!body) return null;
  try {
    return coerceReport(JSON.parse(body));
  } catch {
    // Soft parse: look for a JSON object substring.
    const start = body.indexOf("{");
    const end = body.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return coerceReport(JSON.parse(body.slice(start, end + 1)));
      } catch {
        /* fall through */
      }
    }
  }
  // Last resort: keep free-form hypothesis so the parent still gets signal.
  if (body.length > 0) {
    return {
      ...emptyExploreReport(),
      rootCauseHypothesis: body.slice(0, 600),
    };
  }
  return null;
}

export function buildExploreReportText(
  report: ExploreReport,
  maxChars: number = EXPLORE_REPORT_MAX_CHARS,
): { text: string; truncated: boolean; report: ExploreReport } {
  const compact: ExploreReport = {
    relevantFiles: report.relevantFiles.slice(0, 12).map((file) => ({
      path: file.path.slice(0, 160),
      role: file.role.slice(0, 48),
      ...(file.lineRange
        ? { lineRange: file.lineRange.slice(0, 32) }
        : {}),
    })),
    keySymbols: report.keySymbols.slice(0, 16).map((s) => s.slice(0, 120)),
    rootCauseHypothesis: report.rootCauseHypothesis.slice(0, 480),
    suggestedTestCommand: report.suggestedTestCommand.slice(0, 160),
  };

  const wrap = (payload: ExploreReport): string =>
    `<explore_report>\n${JSON.stringify(payload)}\n</explore_report>`;

  let text = wrap(compact);
  let truncated = false;
  if (text.length <= maxChars) {
    return { text, truncated, report: compact };
  }

  truncated = true;
  // Progressively shrink fields until under the hard cap.
  const shrinkSteps: Array<(r: ExploreReport) => void> = [
    (r) => {
      r.relevantFiles = r.relevantFiles.slice(0, 6);
      r.keySymbols = r.keySymbols.slice(0, 8);
    },
    (r) => {
      r.rootCauseHypothesis = r.rootCauseHypothesis.slice(0, 240);
      r.suggestedTestCommand = r.suggestedTestCommand.slice(0, 100);
    },
    (r) => {
      r.relevantFiles = r.relevantFiles.slice(0, 3);
      r.keySymbols = r.keySymbols.slice(0, 4);
      r.rootCauseHypothesis = r.rootCauseHypothesis.slice(0, 160);
    },
    (r) => {
      r.relevantFiles = r.relevantFiles.slice(0, 2);
      r.keySymbols = r.keySymbols.slice(0, 2);
      r.rootCauseHypothesis = r.rootCauseHypothesis.slice(0, 100);
      r.suggestedTestCommand = r.suggestedTestCommand.slice(0, 60);
    },
    (r) => {
      r.relevantFiles = r.relevantFiles.slice(0, 1);
      r.keySymbols = [];
      r.rootCauseHypothesis = r.rootCauseHypothesis.slice(0, 60);
      r.suggestedTestCommand = "";
    },
  ];

  let current = { ...compact, relevantFiles: [...compact.relevantFiles], keySymbols: [...compact.keySymbols] };
  for (const step of shrinkSteps) {
    step(current);
    text = wrap(current);
    if (text.length <= maxChars) {
      return { text, truncated, report: current };
    }
  }

  // Absolute hard truncate of the wrapper text (still valid-enough for parent).
  const hard = text.slice(0, Math.max(0, maxChars - 20)) + "\n</explore_report>";
  return {
    text: hard.slice(0, maxChars),
    truncated: true,
    report: current,
  };
}

function synthesizeReportFromChild(
  result: AgentToolLoopResult,
  question: string,
): ExploreReport {
  const parsed = parseExploreReport(result.finalOutput);
  if (parsed && (parsed.relevantFiles.length > 0 || parsed.keySymbols.length > 0 || parsed.rootCauseHypothesis)) {
    return parsed;
  }

  const files = new Map<string, ExploreRelevantFile>();
  const symbols: string[] = [];
  for (const turn of result.turns) {
    for (const call of turn.toolCalls) {
      if (!call.ok) continue;
      if (call.toolName === "read_file") {
        const filePath =
          typeof call.data?.path === "string" ? call.data.path : "";
        if (filePath && !files.has(filePath)) {
          const start =
            typeof call.data?.startLine === "number" ? call.data.startLine : undefined;
          const end =
            typeof call.data?.endLine === "number" ? call.data.endLine : undefined;
          files.set(filePath, {
            path: filePath,
            role: "read",
            ...(start !== undefined && end !== undefined
              ? { lineRange: `${start}-${end}` }
              : {}),
          });
        }
      }
      if (call.toolName === "glob" || call.toolName === "grep") {
        for (const line of call.content.split("\n").slice(0, 12)) {
          const pathMatch = /^([\w./\\-]+\.[a-zA-Z0-9]+)(?::\d+)?/.exec(line.trim());
          const filePath = pathMatch?.[1];
          if (filePath && !files.has(filePath)) {
            files.set(filePath, {
              path: filePath,
              role: call.toolName === "grep" ? "match" : "candidate",
            });
          }
        }
      }
      if (call.toolName === "ts_query" && call.content) {
        for (const line of call.content.split("\n").slice(0, 8)) {
          const trimmed = line.trim();
          if (trimmed && !trimmed.startsWith("(")) {
            symbols.push(trimmed.slice(0, 120));
          }
        }
      }
    }
  }

  return {
    relevantFiles: [...files.values()].slice(0, 8),
    keySymbols: symbols.slice(0, 8),
    rootCauseHypothesis:
      parsed?.rootCauseHypothesis ||
      result.finalOutput.slice(0, 320) ||
      `Explore completed for: ${question.slice(0, 120)}`,
    suggestedTestCommand: parsed?.suggestedTestCommand ?? "",
  };
}

/**
 * Run an isolated explore child loop. Parent message history is never passed
 * in; only the compact report returns to the parent.
 */
export async function runExploreSubagent(
  options: ExploreSubagentOptions,
): Promise<ExploreSubagentResult> {
  const started = Date.now();
  const childRunId = childExploreRunId(options.parentRunId);
  const budget = resolveExploreBudget(options.budget);
  const reportMaxChars = options.reportMaxChars ?? EXPLORE_REPORT_MAX_CHARS;
  const tools = guardExploreReadOnlyTools(
    options.tools ?? createExploreReadOnlyTools(),
  );
  assertExploreToolsAreReadOnly(tools);

  const focus = options.focusDir?.trim();
  const userPrompt = [
    options.question.trim(),
    focus ? `Focus directory: ${focus}` : "",
    "Return exactly one <explore_report> JSON block when done.",
  ]
    .filter(Boolean)
    .join("\n");

  try {
    const childResult = await options.runChild({
      workspaceRoot: options.workspaceRoot,
      projectId: options.projectId,
      runId: childRunId,
      userPrompt,
      model: options.model,
      policy: narrowPolicyForExplore(options.policy, focus),
      systemPrompt: EXPLORE_CHILD_SYSTEM_PROMPT,
      includeBuiltins: false,
      tools,
      budget: {
        maxTurns: budget.maxTurns,
        maxTokens: budget.maxTokens,
        maxWallClockMs: budget.maxWallClockMs,
        maxToolCalls: budget.maxToolCalls,
      },
      // Keep child lean — never inherit parent transcript / delegation / durability.
      codingDiscipline: false,
      contextCompactor: false,
      delegation: false,
      planning: false,
      compaction: false,
      repoMap: false,
      postEditVerifier: false,
      ...(options.signal ? { signal: options.signal } : {}),
    });

    const report = synthesizeReportFromChild(childResult, options.question);
    const built = buildExploreReportText(report, reportMaxChars);
    const usage: ExploreSubagentUsage = {
      inputTokens: childResult.usage.inputTokens,
      outputTokens: childResult.usage.outputTokens,
      toolCalls: childResult.usage.toolCalls,
      turns: childResult.turns.length,
      durationMs: Date.now() - started,
    };

    return {
      ok: childResult.status === "completed" || built.report.relevantFiles.length > 0,
      reportText: built.text,
      report: built.report,
      usage,
      childRunId,
      truncated: built.truncated,
      ...(childResult.error ? { error: childResult.error } : {}),
      stopReason: childResult.stopReason,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const built = buildExploreReportText(
      {
        ...emptyExploreReport(),
        rootCauseHypothesis: `Explore subagent failed: ${message.slice(0, 200)}`,
      },
      reportMaxChars,
    );
    return {
      ok: false,
      reportText: built.text,
      report: built.report,
      usage: {
        inputTokens: 0,
        outputTokens: 0,
        toolCalls: 0,
        turns: 0,
        durationMs: Date.now() - started,
      },
      childRunId,
      truncated: built.truncated,
      error: message,
      stopReason: "explore_failed",
    };
  }
}

/** Parent-facing `explore_codebase` tool bound to an injected child runner. */
export function createExploreCodebaseTool(
  deps: ExploreCodebaseToolDeps,
): AgentToolDefinition {
  return {
    name: EXPLORE_CODEBASE_TOOL_NAME,
    description:
      "Delegate a one-shot read-only codebase exploration to an isolated child loop. " +
      "Use once on unfamiliar multi-file repos to locate exact files/symbols. " +
      "Returns a compact <explore_report> only — does not pollute parent context.",
    readOnly: true,
    parameters: {
      type: "object",
      properties: {
        question: {
          type: "string",
          description: "What to find (bug, symbol, module, test command, …)",
        },
        focusDir: {
          type: "string",
          description: "Optional subdirectory to prioritize",
        },
      },
      required: ["question"],
      additionalProperties: false,
    },
    async execute(args, _ctx: AgentToolExecutionContext) {
      const question =
        typeof args.question === "string" ? args.question.trim() : "";
      if (!question) {
        return {
          ok: false,
          isError: true,
          content: "explore_codebase requires question string",
        };
      }
      const focusDir =
        typeof args.focusDir === "string" ? args.focusDir.trim() : undefined;

      let model = deps.model;
      if (deps.resolveChildModel) {
        const resolved = await deps.resolveChildModel(question);
        if (resolved) model = resolved;
      }

      const result = await runExploreSubagent({
        workspaceRoot: deps.workspaceRoot,
        projectId: deps.projectId,
        parentRunId: deps.runId,
        question,
        ...(focusDir ? { focusDir } : {}),
        model,
        policy: deps.policy,
        runChild: deps.runChild,
        ...(deps.signal ? { signal: deps.signal } : {}),
        ...(deps.budget ? { budget: deps.budget } : {}),
        ...(deps.reportMaxChars !== undefined
          ? { reportMaxChars: deps.reportMaxChars }
          : {}),
      });

      deps.usageSink?.push(result.usage);

      return {
        ok: result.ok,
        isError: !result.ok,
        content: result.reportText,
        data: {
          exploreReport: result.report,
          childRunId: result.childRunId,
          truncated: result.truncated,
          subagentUsage: result.usage,
          ...(result.error ? { error: result.error } : {}),
          ...(result.stopReason ? { stopReason: result.stopReason } : {}),
        },
      };
    },
  };
}

export function aggregateExploreSubagentUsage(
  rows: readonly ExploreSubagentUsage[],
): ExploreSubagentUsage {
  return rows.reduce<ExploreSubagentUsage>(
    (acc, row) => ({
      inputTokens: acc.inputTokens + row.inputTokens,
      outputTokens: acc.outputTokens + row.outputTokens,
      toolCalls: acc.toolCalls + row.toolCalls,
      turns: acc.turns + row.turns,
      durationMs: acc.durationMs + row.durationMs,
    }),
    {
      inputTokens: 0,
      outputTokens: 0,
      toolCalls: 0,
      turns: 0,
      durationMs: 0,
    },
  );
}

export function resolveEnableExploreSubagent(
  value: boolean | undefined,
): boolean {
  // Opt-in: keep default golden 6-primitive profile tests green.
  return value === true;
}

export function appendExplorePromptHint(systemPrompt: string): string {
  if (systemPrompt.includes(EXPLORE_CODEBASE_PROMPT_HINT)) {
    return systemPrompt;
  }
  return `${systemPrompt}\n${EXPLORE_CODEBASE_PROMPT_HINT}`;
}
