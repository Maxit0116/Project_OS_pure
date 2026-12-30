import {
  emptyReminderTimeline,
  type ReminderAuthoringTurnRequest,
  type ReminderAuthoringTurnResult,
  type ReminderComposerMode,
  type ReminderTimelineDocument,
} from "../contracts/reminder-graph.js";
import { runReminderAuthoringTurn } from "../services/reminder-graph/prompt-authoring.js";

const documents = new Map<string, ReminderTimelineDocument>();

function clone(document: ReminderTimelineDocument): ReminderTimelineDocument {
  return structuredClone(document);
}

function read(projectId: string): ReminderTimelineDocument {
  const existing = documents.get(projectId);
  if (existing) return clone(existing);
  const created = emptyReminderTimeline();
  documents.set(projectId, created);
  return clone(created);
}

function write(projectId: string, document: ReminderTimelineDocument): ReminderTimelineDocument {
  documents.set(projectId, clone(document));
  return clone(document);
}

export function mockGetReminderTimeline(projectId: string): ReminderTimelineDocument {
  return read(projectId);
}

export function mockSyncReminderTimeline(projectId: string): ReminderTimelineDocument {
  return read(projectId);
}

export async function mockSendReminderAuthoringTurn(
  projectId: string,
  request: ReminderAuthoringTurnRequest,
): Promise<ReminderAuthoringTurnResult> {
  const before = read(projectId);
  const result = await runReminderAuthoringTurn(before, request);
  write(projectId, result.document);
  return {
    document: clone(result.document),
    ...(result.reply ? { reply: result.reply } : {}),
    ...(result.disposition ? { disposition: result.disposition } : {}),
  };
}

export function mockAcceptReminderEditOffer(projectId: string): ReminderTimelineDocument {
  const document = read(projectId);
  const offer = document.pendingEditOffer;
  if (!offer) return document;
  return write(projectId, {
    ...document,
    items: offer.timelineAfter.items,
    sessions: offer.timelineAfter.sessions ?? document.sessions,
    memos: offer.timelineAfter.memos ?? document.memos,
    pendingEditOffer: null,
  });
}

export function mockDismissReminderEditOffer(projectId: string): ReminderTimelineDocument {
  const document = read(projectId);
  return write(projectId, { ...document, pendingEditOffer: null });
}

export function mockSetReminderComposerMode(
  projectId: string,
  mode: ReminderComposerMode,
): ReminderTimelineDocument {
  const document = read(projectId);
  return write(projectId, { ...document, composerMode: mode });
}
