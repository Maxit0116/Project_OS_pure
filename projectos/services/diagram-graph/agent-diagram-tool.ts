import {
  CREATE_DIAGRAM_TOOL_NAME,
  DiagramProposalSchema,
  MAX_AGENT_DIAGRAMS_PER_TURN,
  type DiagramProposal,
} from "../../contracts/diagram-graph.js";
import type {
  ModelToolCall,
  ModelToolDefinition,
} from "../../contracts/model-gateway.js";

/**
 * `create_diagram` — the agent's way of saying "a picture would help the reader here".
 *
 * The tool is declarative: it only records a validated proposal. Generation is slow
 * (tens of seconds, several model calls), so the host generates after the answer is
 * delivered and attaches the result to the message as a DiagramRef. The agent's answer
 * is therefore never blocked on a diagram.
 */

export const CREATE_DIAGRAM_TOOL_DEFINITION: ModelToolDefinition = {
  type: "function",
  function: {
    name: CREATE_DIAGRAM_TOOL_NAME,
    description: [
      "Queue ONE diagram that will be generated and attached under your answer so the user can review it later.",
      "Call it only when a diagram makes the structure materially easier to understand than prose.",
      "Do not call it for small or single-file matters, simple Q&A, or when the user asked for no diagrams.",
    ].join(" "),
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["title", "prompt", "reason"],
      properties: {
        title: {
          type: "string",
          description: "Short diagram title (≤ 120 chars), in the user's language.",
        },
        prompt: {
          type: "string",
          description:
            "Self-contained brief for the diagram designer: the real components/files, who talks to whom, direction, and what to emphasize. Use only facts present in the supplied project context or your answer — never invent components.",
        },
        visualType: {
          type: "string",
          enum: ["auto", "architecture", "sequence", "flowchart", "data-flow", "state"],
          description: "Diagram family. Prefer auto unless the shape is obvious.",
        },
        kind: {
          type: "string",
          enum: ["plan", "as-built", "explain"],
          description:
            "plan = what will change; as-built = what exists after a change; explain = how existing code works.",
        },
        reason: {
          type: "string",
          description: "One line: why a diagram beats text here (≤ 300 chars).",
        },
      },
    },
  },
};

/** Appended to the Ask system prompt whenever the tool is offered. */
export const CREATE_DIAGRAM_TOOL_PROMPT = `You can call ${CREATE_DIAGRAM_TOOL_NAME} to attach a diagram to your answer. You decide whether one is warranted.
Draw when the answer involves: multi-module or cross-file structure, a data flow / pipeline / protocol, a state machine or lifecycle, a multi-actor sequence (auth, IPC, request chains), a schema or dependency graph, or a before/after of a larger change.
Do NOT draw for: greetings, single-file or small facts, short how-to answers, anything already clear in a few sentences, or when the user said they do not want diagrams.
Rules: at most ${MAX_AGENT_DIAGRAMS_PER_TURN} per answer, one per topic. Ground the brief strictly in the supplied project context — never invent components. Still write your complete textual answer; do not describe the diagram's layout, and mention at most in one short sentence that a diagram is attached below.`;

/**
 * Plan and Debug have no tool loop: their model output is one structured JSON object. The agent
 * proposes diagrams through an optional `diagramProposals` field instead. Parsing is lenient on
 * purpose — a malformed proposal is dropped, it never fails the plan or the analysis.
 */
export function sanitizeDiagramProposals(
  raw: unknown,
  max: number = MAX_AGENT_DIAGRAMS_PER_TURN,
): DiagramProposal[] {
  if (!Array.isArray(raw)) return [];
  const proposals: DiagramProposal[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (proposals.length >= max) break;
    const parsed = DiagramProposalSchema.safeParse(item);
    if (!parsed.success) continue;
    const key = parsed.data.title.trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    proposals.push(parsed.data);
  }
  return proposals;
}

const DIAGRAM_PROPOSAL_SHAPE = `{"title":"short title","prompt":"self-contained brief naming the real components/files, direction and emphasis","visualType":"auto|architecture|sequence|flowchart|data-flow|state","kind":"KIND","reason":"one line: why a diagram beats text here"}`;

/** Appended to the Plan system prompt when the host offers diagrams. */
export const PLAN_DIAGRAM_PROMPT = `Optional diagram: add a top-level "diagramProposals" array (at most ${MAX_AGENT_DIAGRAMS_PER_TURN}) to the JSON, each item ${DIAGRAM_PROPOSAL_SHAPE.replace("KIND", "plan")}.
Propose a diagram ONLY when the plan is ready (clarifyingQuestions is empty) AND the change spans several modules, a data flow, a state machine, or a multi-actor sequence that the reviewer must understand before approving. Otherwise use an empty array. Ground the brief strictly in the supplied context; never invent components.`;

/** Appended to the root-cause analysis prompt when the host offers diagrams. */
export const DEBUG_DIAGRAM_PROMPT = `Optional diagram: add a top-level "diagramProposals" array (at most 1) to the JSON, with an item ${DIAGRAM_PROPOSAL_SHAPE.replace("KIND", "explain")}.
Propose a diagram ONLY when the causal chain crosses several components or steps (request path, data flow, state transitions) and a picture explains the root cause faster than text. Otherwise use an empty array. Use only facts from the hypotheses and logs; never invent components.`;

export interface DiagramToolResult {
  content: string;
  isError?: boolean;
}

/**
 * Per-completion collector. Create a fresh one for every provider completion so a
 * retried answer (language mismatch, reasoning-only retry) never double-counts.
 */
export class DiagramProposalCollector {
  private readonly proposals: DiagramProposal[] = [];

  constructor(private readonly max: number = MAX_AGENT_DIAGRAMS_PER_TURN) {}

  static handles(toolName: string): boolean {
    return toolName === CREATE_DIAGRAM_TOOL_NAME;
  }

  handle(call: Pick<ModelToolCall, "arguments">): DiagramToolResult {
    if (this.proposals.length >= this.max) {
      return {
        isError: true,
        content: `Diagram limit reached (${this.max} per answer). Continue with your text answer.`,
      };
    }
    let raw: unknown;
    try {
      raw = JSON.parse(call.arguments);
    } catch {
      return { isError: true, content: "Tool arguments must be valid JSON." };
    }
    const parsed = DiagramProposalSchema.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const where = issue?.path.join(".") || "arguments";
      return {
        isError: true,
        content: `Invalid ${CREATE_DIAGRAM_TOOL_NAME} arguments (${where}: ${issue?.message ?? "invalid"}). Fix and retry, or skip the diagram.`,
      };
    }
    const proposal = parsed.data;
    const key = proposal.title.trim().toLowerCase();
    if (this.proposals.some((existing) => existing.title.trim().toLowerCase() === key)) {
      return {
        isError: true,
        content: `A diagram titled "${proposal.title}" is already queued. One diagram per topic.`,
      };
    }
    this.proposals.push(proposal);
    return {
      content: `Queued diagram "${proposal.title}". It will be generated and attached under your answer once you finish. Continue with your text answer; do not describe the diagram.`,
    };
  }

  get queued(): readonly DiagramProposal[] {
    return this.proposals;
  }
}
