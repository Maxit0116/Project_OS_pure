import {
  CollaborationAgentTurnRequestSchema,
  CollaborationChatDocumentSchema,
  emptyCollaborationChatDocument,
  type CollaborationAgentTurnRequest,
  type CollaborationAgentTurnResult,
  type CollaborationChatDocument,
} from "../../contracts/team-cooperation.js";
import {
  readCollaborationChat,
  writeCollaborationChat,
} from "./team-cooperation-store.js";

export function getCollaborationChat(
  workspaceRoot: string,
): CollaborationChatDocument {
  return readCollaborationChat(workspaceRoot);
}

export function saveCollaborationChat(
  workspaceRoot: string,
  document: CollaborationChatDocument,
): CollaborationChatDocument {
  const parsed = CollaborationChatDocumentSchema.parse(document);
  return writeCollaborationChat(workspaceRoot, parsed);
}

/**
 * Build a prompt for askAgent from collaboration-chat context.
 * Caller supplies the askAgent runner so LocalApi can inject model gateway wiring.
 */
export function buildCollaborationAgentPrompt(
  request: CollaborationAgentTurnRequest,
): string {
  const parsed = CollaborationAgentTurnRequestSchema.parse(request);
  const historyLines = parsed.history
    .slice(-20)
    .map((item) => `${item.authorId}: ${item.body}`)
    .join("\n");
  return [
    `You are collaboration agent "${parsed.agentId}" in Project OS local team chat.`,
    "Answer helpfully and concretely for the workspace. Do not invent fake acknowledgements.",
    historyLines ? `Recent thread:\n${historyLines}` : "",
    `User message:\n${parsed.message}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

export async function runCollaborationAgentTurn(input: {
  request: CollaborationAgentTurnRequest;
  ask: (question: string) => Promise<{ answer: string; id?: string }>;
}): Promise<CollaborationAgentTurnResult> {
  const parsed = CollaborationAgentTurnRequestSchema.parse(input.request);
  try {
    const question = buildCollaborationAgentPrompt(parsed);
    const result = await input.ask(question);
    const body = result.answer?.trim();
    if (!body) {
      return {
        agentId: parsed.agentId,
        threadId: parsed.threadId,
        body: "The agent returned an empty answer.",
        status: "error",
        error: "empty_answer",
      };
    }
    return {
      agentId: parsed.agentId,
      threadId: parsed.threadId,
      body,
      status: "ok",
      answerId: result.id,
    };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Agent turn failed";
    return {
      agentId: parsed.agentId,
      threadId: parsed.threadId,
      body: `Agent turn failed: ${message}`,
      status: "error",
      error: message,
    };
  }
}

export function clearCollaborationChat(
  workspaceRoot: string,
): CollaborationChatDocument {
  return writeCollaborationChat(
    workspaceRoot,
    emptyCollaborationChatDocument(),
  );
}
