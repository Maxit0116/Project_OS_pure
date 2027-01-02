import { randomUUID } from "node:crypto";

import type {
  IntentEdgeKind,
  IntentGraph,
  IntentGraphEdge,
  IntentGraphNode,
  LoopAuthoringFocus,
  LoopAuthoringTraceStep,
  LoopGoalContext,
} from "../contracts/loop-graph.js";
import { emptyIntentGraph, newDutyItemId } from "../contracts/loop-graph.js";

export type LoopGraphHeuristicEditOutcome = "propose" | "clarify" | "fail";

export type LoopGraphHeuristicEditResult = {
  draft: IntentGraph;
  steps: LoopAuthoringTraceStep[];
  summary: string;
  /**
   * `propose` offers a reviewable draft patch.
   * `clarify` / `fail` leave the draft unchanged and must not append nodes.
   */
  outcome: LoopGraphHeuristicEditOutcome;
};

function nowIso(): string {
  return new Date().toISOString();
}

function step(
  kind: LoopAuthoringTraceStep["kind"],
  label: string,
): LoopAuthoringTraceStep {
  return {
    id: `step_${randomUUID()}`,
    kind,
    label,
    at: nowIso(),
  };
}

function nodeId(): string {
  return `node_${randomUUID().slice(0, 8)}`;
}

function edgeId(): string {
  return `edge_${randomUUID().slice(0, 8)}`;
}

function cloneDraft(draft: IntentGraph): IntentGraph {
  return {
    revision: draft.revision,
    graphPrompt: draft.graphPrompt,
    nodes: draft.nodes.map((node) => ({
      ...node,
      position: { ...node.position },
      ...(node.dutyItems
        ? { dutyItems: node.dutyItems.map((item) => ({ ...item })) }
        : {}),
    })),
    edges: draft.edges.map((edge) => ({ ...edge })),
  };
}

function interpretSteps(): LoopAuthoringTraceStep[] {
  return [
    step("thinking", "Interpreting graph edit request"),
    step("proposing_graph", "Proposing graph changes"),
  ];
}

function clarifyResult(
  draft: IntentGraph,
  summary: string,
  extraSteps: LoopAuthoringTraceStep[] = [],
): LoopGraphHeuristicEditResult {
  return {
    draft: cloneDraft(draft),
    steps: [...interpretSteps(), ...extraSteps],
    summary,
    outcome: "clarify",
  };
}

function failResult(
  draft: IntentGraph,
  summary: string,
): LoopGraphHeuristicEditResult {
  return {
    draft: cloneDraft(draft),
    steps: [
      step("thinking", "Interpreting graph edit request"),
      step("error", summary.slice(0, 240)),
    ],
    summary,
    outcome: "fail",
  };
}

function proposeResult(
  draft: IntentGraph,
  summary: string,
  extraSteps: LoopAuthoringTraceStep[] = [],
): LoopGraphHeuristicEditResult {
  return {
    draft,
    steps: [...interpretSteps(), ...extraSteps],
    summary,
    outcome: "propose",
  };
}

function resolveAuthoringFocus(input: {
  focus?: LoopAuthoringFocus;
  selectedNodeId?: string;
  selectedEdgeId?: string;
}): LoopAuthoringFocus | null {
  if (input.focus) return input.focus;
  if (input.selectedNodeId) return { type: "node", id: input.selectedNodeId };
  if (input.selectedEdgeId) return { type: "edge", id: input.selectedEdgeId };
  return null;
}

function looksLikeUnsupportedTopology(text: string): boolean {
  const lower = text.toLowerCase();
  if (
    /删掉|删除|移除|断开|改接到|接到|重连|rewire|reconnect|reroute/.test(text) &&
    /连线|边|edge|link|接到|from|到/.test(lower + text)
  ) {
    return true;
  }
  if (
    /delete.+(edge|link|connection)|remove.+(edge|link|connection)|drop.+(edge|link)/i.test(
      text,
    )
  ) {
    return true;
  }
  if (/rewire|reconnect|change topology|改拓扑|改接到/.test(lower + text)) {
    return true;
  }
  return false;
}

function looksLikeScheduleRequest(text: string): boolean {
  return /schedule|cron|每天|每周|定时|wall.?clock|scheduleAt|waitMs|armed schedule/i.test(
    text,
  );
}

function looksLikeDeleteNode(text: string): boolean {
  return /删除节点|删掉节点|remove node|delete node|去掉这个节点/i.test(text);
}

function extractAfterCue(text: string, cue: RegExp): string | null {
  const match = text.match(cue);
  const value = match?.[1]?.trim();
  return value ? value : null;
}

function extractDoneWhen(text: string): string | null {
  return extractAfterCue(
    text,
    /(?:完成标准|完成条件|验收标准|done[- ]?when|done when)\s*(?:改成|改为|变成|设为|设置为|to|as|:|：)\s*(.+)$/i,
  );
}

function extractTitle(text: string): string | null {
  const titled = extractAfterCue(
    text,
    /(?:标题|title)\s*(?:改成|改为|设为|to|:|：)\s*(.+)$/i,
  );
  return titled ? titled.slice(0, 120) : null;
}

function extractPromptPatch(text: string): string | null {
  return extractAfterCue(
    text,
    /(?:prompt|说明|描述|任务说明|节点说明)\s*(?:改成|改为|设为|to|:|：)\s*(.+)$/i,
  );
}

function extractDutyPatch(text: string): string | null {
  return extractAfterCue(
    text,
    /(?:duty|职责|任务清单|checklist)\s*(?:改成|改为|设为|to|:|：)\s*(.+)$/i,
  );
}

function extractEdgePrompt(text: string): string | null {
  return extractAfterCue(
    text,
    /(?:prompt|说明|描述|传递|handoff|label)\s*(?:改成|改为|设为|to|:|：)\s*(.+)$/i,
  );
}

function extractEdgeKind(text: string): IntentEdgeKind | null {
  const named = text.match(
    /\b(depends|feedback|conditional|fallback|provides)\b/i,
  );
  if (named?.[1]) return named[1].toLowerCase() as IntentEdgeKind;
  if (/反馈/.test(text)) return "feedback";
  if (/条件/.test(text) && /连线|边|edge|kind|类型/.test(text)) return "conditional";
  if (/回退|fallback/.test(text)) return "fallback";
  if (/依赖/.test(text) && /连线|边|edge|kind|类型/.test(text)) return "depends";
  return null;
}

function extractBranchKey(text: string): string | null {
  const match = text.match(
    /(?:branch(?:Key)?|分支(?:键|key)?)\s*[:：=]?\s*([A-Za-z0-9_\-\u4e00-\u9fff]{1,80})/i,
  );
  return match?.[1]?.trim() ?? null;
}

function applyDutyDoneWhen(node: IntentGraphNode, doneWhen: string): void {
  const text = doneWhen.slice(0, 240);
  const existing = node.dutyItems ?? [];
  if (existing.length > 0) {
    node.dutyItems = existing.map((item, index) =>
      index === 0 ? { ...item, text, source: "authoring" } : item,
    );
  } else {
    node.dutyItems = [
      {
        id: newDutyItemId("duty"),
        text,
        kind: "machine",
        required: true,
        source: "authoring",
      },
    ];
  }
  node.dutyEdited = true;
}

function patchSelectedNode(
  draft: IntentGraph,
  nodeId: string,
  text: string,
): LoopGraphHeuristicEditResult {
  const next = cloneDraft(draft);
  const node = next.nodes.find((item) => item.id === nodeId);
  if (!node) {
    return clarifyResult(
      draft,
      "The selected node is no longer on this graph. Select a node, then retry.",
    );
  }

  if (looksLikeUnsupportedTopology(text) || looksLikeScheduleRequest(text)) {
    return clarifyResult(
      draft,
      "Rules mode cannot rewire topology, delete a single edge, or set schedules. Describe a title, prompt, done-when, or duty change for the selected node, or switch to the model provider.",
    );
  }
  if (looksLikeDeleteNode(text)) {
    return clarifyResult(
      draft,
      "Rules mode will not delete a node from a prompt. Use the canvas delete confirmation, or rephrase as a title/prompt/done-when edit.",
    );
  }

  const doneWhen = extractDoneWhen(text);
  const title = extractTitle(text);
  const promptPatch = extractPromptPatch(text);
  const dutyPatch = extractDutyPatch(text);
  const changes: string[] = [];

  if (title) {
    node.title = title;
    changes.push(`title → “${title}”`);
  }
  if (promptPatch) {
    node.prompt = promptPatch.slice(0, 4000);
    changes.push("prompt");
  }
  if (doneWhen) {
    const criterion = doneWhen.slice(0, 500);
    node.prompt = `Done when: ${criterion}`.slice(0, 4000);
    applyDutyDoneWhen(node, criterion);
    changes.push(`done-when → “${criterion}”`);
  }
  if (dutyPatch) {
    applyDutyDoneWhen(node, dutyPatch);
    if (!doneWhen) {
      node.prompt = node.prompt?.trim()
        ? node.prompt
        : `Done when: ${dutyPatch.slice(0, 500)}`.slice(0, 4000);
    }
    changes.push("duty");
  }

  if (changes.length === 0) {
    node.prompt = text.slice(0, 4000);
    changes.push("prompt");
  }

  next.revision += 1;
  return proposeResult(
    next,
    `Patch selected node “${node.title}” (${changes.join(", ")}). This updates that node; it does not append a new node.`,
  );
}

function patchSelectedEdge(
  draft: IntentGraph,
  edgeIdValue: string,
  text: string,
): LoopGraphHeuristicEditResult {
  const next = cloneDraft(draft);
  const edge = next.edges.find((item) => item.id === edgeIdValue);
  if (!edge) {
    return clarifyResult(
      draft,
      "The selected edge is no longer on this graph. Select an edge, then retry.",
    );
  }

  if (
    looksLikeUnsupportedTopology(text) ||
    looksLikeScheduleRequest(text) ||
    looksLikeDeleteNode(text)
  ) {
    return failResult(
      draft,
      "Rules mode cannot delete, rewire, or reschedule this edge. Select the edge and change only its prompt, kind, or branch key.",
    );
  }

  const promptPatch = extractEdgePrompt(text) ?? extractPromptPatch(text);
  const kind = extractEdgeKind(text);
  const branchKey = extractBranchKey(text);
  const changes: string[] = [];

  if (kind) {
    edge.kind = kind;
    changes.push(`kind → ${kind}`);
  }
  if (branchKey) {
    edge.branchKey = branchKey;
    if (!edge.kind) edge.kind = "conditional";
    changes.push(`branchKey → ${branchKey}`);
  }
  if (promptPatch) {
    edge.prompt = promptPatch.slice(0, 2000);
    changes.push("prompt");
  } else if (!kind && !branchKey) {
    edge.prompt = text.slice(0, 2000);
    changes.push("prompt");
  }

  next.revision += 1;
  return proposeResult(
    next,
    `Patch selected edge (${changes.join(", ")}). Rules mode only changes prompt, kind, or branch key on a selected edge.`,
  );
}

const COARSE_SKELETON_NOTICE =
  "This is a coarse skeleton, not a full workflow. Refine nodes on the canvas, or switch to the model provider for a described graph.";

/** Coarse skeleton from a confirmed goal context (implement → verify). */
export function buildCoarseLoopSkeletonFromGoal(input: {
  context: LoopGoalContext;
  priorDraft?: IntentGraph | null;
}): {
  draft: IntentGraph;
  steps: LoopAuthoringTraceStep[];
  summary: string;
} {
  const steps = [
    step("proposing_graph", "Proposing a coarse loop skeleton"),
    step("applying_patch", "Applying skeleton to the draft graph"),
  ];
  const implementId = nodeId();
  const verifyId = nodeId();
  const goal = input.context.goal.slice(0, 120);
  const nodes: IntentGraphNode[] = [
    {
      id: implementId,
      title: "Implement",
      prompt: `Implement: ${input.context.goal}`.slice(0, 4000),
      role: "implement",
      position: { x: 80, y: 120 },
    },
    {
      id: verifyId,
      title: "Verify",
      prompt: (
        input.context.doneWhen[0]
          ? `Verify: ${input.context.doneWhen[0]}`
          : `Verify that “${goal}” is done`
      ).slice(0, 4000),
      role: "verify",
      position: { x: 320, y: 120 },
    },
  ];
  const edges: IntentGraphEdge[] = [
    {
      id: edgeId(),
      source: implementId,
      target: verifyId,
      kind: "depends",
      prompt: "After implementation, verify acceptance",
    },
  ];

  const graphPromptParts = [input.context.goal];
  if (input.context.constraints.length > 0) {
    graphPromptParts.push(`Constraints: ${input.context.constraints.join("; ")}`);
  }

  const draft: IntentGraph = {
    revision: (input.priorDraft?.revision ?? 0) + 1,
    graphPrompt: graphPromptParts.join("\n").slice(0, 4000),
    nodes,
    edges,
  };

  return {
    draft,
    steps,
    summary: `Created a coarse 2-node skeleton for “${goal}”. ${COARSE_SKELETON_NOTICE}`,
  };
}

function emptyGoalContext(text: string, prior?: LoopGoalContext): LoopGoalContext {
  return {
    goal: prior?.goal?.trim() || text.slice(0, 1000) || "Untitled goal",
    constraints: prior?.constraints ?? [],
    doneWhen: prior?.doneWhen ?? [],
    outOfScope: prior?.outOfScope ?? [],
    openQuestions: [],
    status: "draft",
    revision: prior?.revision ?? 1,
    updatedAt: nowIso(),
    sourceThreadLength: prior?.sourceThreadLength ?? 1,
  };
}

/**
 * Deterministic Edit stub: keyword-driven coarse IntentGraph mutations.
 * Consumes canvas selection. Unreliable sentences clarify or fail instead of
 * appending a default implement node.
 */
export function editLoopGraphHeuristic(input: {
  prompt: string;
  draft: IntentGraph;
  goalContext?: LoopGoalContext;
  selectedNodeId?: string;
  selectedEdgeId?: string;
  focus?: LoopAuthoringFocus;
}): LoopGraphHeuristicEditResult {
  const text = input.prompt.trim();
  const next = cloneDraft(input.draft);
  const focus = resolveAuthoringFocus(input);

  if (looksLikeScheduleRequest(text)) {
    return clarifyResult(
      input.draft,
      "Rules mode cannot create or change schedules. Use the schedule controls, or switch to the model provider.",
    );
  }

  if (focus?.type === "node") {
    return patchSelectedNode(input.draft, focus.id, text);
  }
  if (focus?.type === "edge") {
    return patchSelectedEdge(input.draft, focus.id, text);
  }

  if (looksLikeUnsupportedTopology(text)) {
    return input.draft.nodes.length === 0
      ? clarifyResult(
          input.draft,
          "Rules mode cannot delete or rewire edges. Create a coarse skeleton first, then edit topology on the canvas or with the model provider.",
        )
      : failResult(
          input.draft,
          "Rules mode cannot delete one edge or rewire A → B onto C. Change topology on the canvas, or switch to the model provider.",
        );
  }

  if (next.nodes.length === 0) {
    const fromGoal = buildCoarseLoopSkeletonFromGoal({
      context: input.goalContext ?? emptyGoalContext(text),
      priorDraft: next,
    });
    return {
      draft: fromGoal.draft,
      steps: [...interpretSteps(), ...fromGoal.steps],
      summary: fromGoal.summary,
      outcome: "propose",
    };
  }

  if (/add\s+verify|加.*验证|增加.*verify/i.test(text)) {
    const source = next.nodes[next.nodes.length - 1];
    const id = nodeId();
    next.nodes.push({
      id,
      title: "Verify",
      prompt: "Verify the previous step",
      role: "verify",
      position: {
        x: (source?.position.x ?? 80) + 240,
        y: source?.position.y ?? 120,
      },
    });
    if (source) {
      next.edges.push({
        id: edgeId(),
        source: source.id,
        target: id,
        kind: "depends",
        prompt: "Then verify",
      });
    }
    next.revision += 1;
    return proposeResult(next, "Added a verify node and depends edge.");
  }

  if (/add\s+fix|加.*修复|增加.*fix/i.test(text)) {
    const id = nodeId();
    const anchor =
      next.nodes.find((n) => n.role === "verify") ?? next.nodes[next.nodes.length - 1];
    next.nodes.push({
      id,
      title: "Fix",
      prompt: "Fix failures from verification",
      role: "fix",
      position: {
        x: (anchor?.position.x ?? 80) - 40,
        y: (anchor?.position.y ?? 120) + 140,
      },
    });
    if (anchor) {
      next.edges.push({
        id: edgeId(),
        source: anchor.id,
        target: id,
        kind: "feedback",
        prompt: "On failure, fix and retry",
      });
    }
    next.revision += 1;
    return proposeResult(next, "Added a fix node with a feedback edge.");
  }

  if (/clear|reset|清空|重置/i.test(text)) {
    const cleared = emptyIntentGraph(next.revision + 1);
    cleared.graphPrompt = next.graphPrompt;
    return proposeResult(
      cleared,
      "Cleared all nodes and edges from the draft graph.",
    );
  }

  if (/rename\s+goal|改.*目标|set\s+goal/i.test(text)) {
    const goal = text.replace(/^(?:rename\s+goal|改.*目标|set\s+goal)[:：]?\s*/i, "").trim();
    if (goal) {
      next.graphPrompt = goal.slice(0, 4000);
      next.revision += 1;
      return proposeResult(
        next,
        `Updated graph-level goal text to “${goal.slice(0, 80)}”.`,
      );
    }
  }

  return clarifyResult(
    input.draft,
    "Rules mode could not apply that sentence reliably. Select a node to patch its title, prompt, done-when, or duty; select an edge to patch prompt/kind/branch key; or use an explicit command such as add verify, add fix, rename goal, or clear. Topology rewires and schedules need the canvas or the model provider.",
  );
}
