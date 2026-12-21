import type { ProjectGraph } from "../../contracts/graph.js";
import type { NodeContextBundle } from "../../contracts/local-context.js";

/**
 * Bounded iterative discovery shared by Agent intent extraction, Ask, and Plan:
 * inspectNode / listChildren / readSource / consultNode, capped by maxActions.
 * Pure control loop — callers supply node inspection and optional consultation.
 */

export const DEFAULT_MAX_DISCOVERY_ACTIONS = 24;

export type GraphDiscoveryAction =
  | { action: "inspect_node"; nodeId: string; reason: string }
  | { action: "list_children"; nodeId: string; reason: string }
  | { action: "read_source"; nodeId: string; path: string; question: string }
  | { action: "consult_node"; nodeId: string; question: string }
  | { action: "final" };

export type GraphDiscoveryObservation = {
  action: GraphDiscoveryAction["action"] | "final";
  nodeId?: string;
  path?: string;
  reason?: string;
  question?: string;
  result?: string;
  context?: NodeContextBundle;
  sha256?: string;
  source?: string;
  answer?: string;
};

export interface GraphDiscoveryHost {
  inspectNode(nodeId: string): Promise<NodeContextBundle>;
  consultNode?(input: {
    nodeId: string;
    question: string;
    context: NodeContextBundle;
  }): Promise<string>;
}

export interface RunBoundedGraphDiscoveryInput {
  graph: ProjectGraph;
  /** Node ids already known (immediate graph + selection hints). */
  seedNodeIds: readonly string[];
  host: GraphDiscoveryHost;
  /**
   * Chooses the next action from observations. Return `final` when done.
   * Called at most maxActions + 1 times (last may force final).
   */
  chooseAction(input: {
    observations: readonly GraphDiscoveryObservation[];
    actionsTaken: number;
    maxActions: number;
    knownNodeIds: ReadonlySet<string>;
    exhausted: boolean;
  }): Promise<GraphDiscoveryAction>;
  maxActions?: number;
}

export interface BoundedGraphDiscoveryResult {
  observations: GraphDiscoveryObservation[];
  actionsTaken: number;
  maxActions: number;
  knownNodeIds: string[];
  exhausted: boolean;
}

/**
 * Run the inspect/list/read/consult loop until `final` or the action budget.
 * Does not invent write authority; read_source only returns files from an
 * inspected node's projected fileManifest.
 */
export async function runBoundedGraphDiscovery(
  input: RunBoundedGraphDiscoveryInput,
): Promise<BoundedGraphDiscoveryResult> {
  const maxActions = Math.max(1, input.maxActions ?? DEFAULT_MAX_DISCOVERY_ACTIONS);
  const observations: GraphDiscoveryObservation[] = [];
  const inspectedContexts = new Map<string, NodeContextBundle>();
  const performedActions = new Set<string>();
  const knownNodeIds = new Set(input.seedNodeIds);
  let actionCount = 0;

  while (true) {
    const exhausted = actionCount >= maxActions;
    const action = await input.chooseAction({
      observations,
      actionsTaken: actionCount,
      maxActions,
      knownNodeIds,
      exhausted,
    });
    if (action.action === "final") {
      observations.push({ action: "final" });
      break;
    }
    if (exhausted) {
      observations.push({
        action: action.action,
        nodeId: action.nodeId,
        result: `Discovery reached its ${maxActions}-action limit without a final answer.`,
      });
      break;
    }

    const node = input.graph.nodes.find((candidate) => candidate.id === action.nodeId);
    if (!node) {
      observations.push({
        action: action.action,
        nodeId: action.nodeId,
        result: `Unknown node '${action.nodeId}'.`,
      });
      actionCount += 1;
      continue;
    }
    if (!knownNodeIds.has(action.nodeId)) {
      observations.push({
        action: action.action,
        nodeId: action.nodeId,
        result: `Node '${action.nodeId}' must be discovered before inspection.`,
      });
      actionCount += 1;
      continue;
    }

    const actionKey = action.action === "read_source"
      ? `${action.action}:${action.nodeId}:${action.path}`
      : `${action.action}:${action.nodeId}${"question" in action ? `:${action.question}` : ""}`;
    if (performedActions.has(actionKey)) {
      observations.push({
        action: action.action,
        nodeId: action.nodeId,
        result: "Repeated action skipped to prevent a discovery loop.",
      });
      actionCount += 1;
      continue;
    }
    performedActions.add(actionKey);

    const context = inspectedContexts.get(action.nodeId) ??
      await input.host.inspectNode(action.nodeId);
    inspectedContexts.set(action.nodeId, context);
    for (const related of [
      context.neighborhood.selected,
      ...context.neighborhood.children,
      ...(context.neighborhood.parent ? [context.neighborhood.parent] : []),
      ...context.neighborhood.upstream,
      ...context.neighborhood.downstream,
    ]) {
      knownNodeIds.add(related.id);
    }

    if (action.action === "inspect_node") {
      observations.push({
        action: action.action,
        nodeId: action.nodeId,
        reason: action.reason,
        context,
      });
    } else if (action.action === "list_children") {
      observations.push({
        action: action.action,
        nodeId: action.nodeId,
        reason: action.reason,
        result: context.neighborhood.children.length === 0
          ? "No children."
          : `Children: ${context.neighborhood.children.map((child) => child.id).join(", ")}`,
      });
    } else if (action.action === "read_source") {
      const file = context.fileManifest.find((candidate) => candidate.path === action.path);
      if (!file) {
        observations.push({
          action: action.action,
          nodeId: action.nodeId,
          path: action.path,
          question: action.question,
          result: "File is not in this node's inspected context; choose a listed file or inspect another owning node.",
        });
      } else if (file.content === undefined) {
        observations.push({
          action: action.action,
          nodeId: action.nodeId,
          path: action.path,
          question: action.question,
          result: `Source unavailable: ${file.omissionReason ?? file.disposition}.`,
        });
      } else {
        observations.push({
          action: action.action,
          nodeId: action.nodeId,
          path: action.path,
          ...(file.sha256 !== undefined ? { sha256: file.sha256 } : {}),
          question: action.question,
          source: file.content,
        });
      }
    } else {
      const answer = input.host.consultNode
        ? await input.host.consultNode({
          nodeId: action.nodeId,
          question: action.question,
          context,
        })
        : summarizeDiscoveryConsultation(context, action.question);
      observations.push({
        action: action.action,
        nodeId: action.nodeId,
        question: action.question,
        answer: answer.slice(0, 6000),
      });
    }
    actionCount += 1;
  }

  return {
    observations,
    actionsTaken: actionCount,
    maxActions,
    knownNodeIds: [...knownNodeIds],
    exhausted: actionCount >= maxActions,
  };
}

/** Deterministic consult fallback when no model is wired (Ask/Plan offline tests). */
export function summarizeDiscoveryConsultation(
  context: NodeContextBundle,
  question: string,
): string {
  const node = context.neighborhood.selected;
  const childNames = context.neighborhood.children.map((child) => child.name).slice(0, 12);
  const paths = context.allowedReadPaths.slice(0, 12);
  return [
    `Node '${node.name}' (${node.id}): ${node.summary || "no summary"}.`,
    paths.length > 0 ? `Readable paths: ${paths.join(", ")}.` : "No readable source paths in this projection.",
    childNames.length > 0 ? `Children: ${childNames.join(", ")}.` : "No children listed.",
    `Question: ${question.trim()}`,
  ].join(" ").slice(0, 6000);
}

/** Format discovery observations as markdown for Ask/Plan supplemental context. */
export function discoveryObservationsMarkdown(
  result: BoundedGraphDiscoveryResult,
): string {
  if (result.observations.length === 0) return "";
  const lines = [
    "## Graph discovery",
    `Actions: ${result.actionsTaken}/${result.maxActions}` +
      (result.exhausted ? " (budget reached)" : ""),
  ];
  for (const observation of result.observations) {
    if (observation.action === "final") {
      lines.push("- final");
      continue;
    }
    const head = `- ${observation.action} ${observation.nodeId ?? ""}`.trim();
    if (observation.answer) {
      lines.push(`${head}: ${observation.answer.slice(0, 400)}`);
    } else if (observation.source) {
      lines.push(`${head} ${observation.path}: read ${observation.source.length} chars`);
    } else if (observation.context) {
      const childCount = observation.context.neighborhood.children.length;
      lines.push(`${head}: ${childCount} children, ${observation.context.allowedReadPaths.length} readable paths`);
    } else if (observation.result) {
      lines.push(`${head}: ${observation.result}`);
    } else {
      lines.push(head);
    }
  }
  return lines.join("\n");
}
