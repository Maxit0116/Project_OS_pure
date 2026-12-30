import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  createReminderItemId,
  type ReminderAuthoringTurnRequest,
  type ReminderDocRewrite,
  type ReminderEditOffer,
  type ReminderMilestoneCompleteInput,
  type ReminderReorderInput,
  type ReminderTimelineDocument,
  type ReminderTimelineItem,
} from "../../contracts/reminder-graph.js";
import type { ModelProfile } from "../../contracts/settings.js";
import {
  normalizeTimeline,
  readReminderTimeline,
  toTimelineSnapshot,
  writeReminderTimeline,
} from "./timeline-store.js";
import { buildDemoReminderTimeline } from "./sync-service.js";
import {
  buildDocRewrites,
  type ReminderRewriteGateway,
} from "./llm-rewrite.js";
import { applyDueMilestoneStatuses } from "./notify-diff.js";
import { watchAndPersistBindings } from "./binding-watch.js";

export type ReminderRewriteDeps = {
  gateway?: ReminderRewriteGateway | null | undefined;
  profile?: ModelProfile | null | undefined;
};

function now() {
  return new Date().toISOString();
}

function buildOffer(args: {
  reason: string;
  summary?: string;
  changes?: ReminderEditOffer["changes"];
  before: ReminderTimelineDocument;
  after: ReminderTimelineDocument;
  docRewrites?: ReminderDocRewrite[];
  featuresTouched?: string[];
}): ReminderEditOffer {
  return {
    id: createReminderItemId("offer"),
    reason: args.reason,
    summary: args.summary,
    changes: args.changes ?? [],
    createdAt: now(),
    timelineBefore: toTimelineSnapshot(args.before),
    timelineAfter: toTimelineSnapshot(args.after),
    docRewrites: args.docRewrites ?? [],
    featuresTouched: args.featuresTouched ?? [],
  };
}

function applyDocRewrites(
  workspaceRoot: string,
  rewrites: ReminderDocRewrite[],
): void {
  for (const rewrite of rewrites) {
    const abs = join(workspaceRoot, rewrite.path);
    writeFileSync(abs, rewrite.after, "utf8");
  }
}

function touchFeaturesPhase(
  workspaceRoot: string,
  featureIds: string[],
  phaseNote: string,
): string[] {
  if (featureIds.length === 0) return [];
  const path = join(workspaceRoot, ".projectos", "features.json");
  if (!existsSync(path)) return [];
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as {
      features?: Array<Record<string, unknown> & { id?: string }>;
    };
    if (!Array.isArray(raw.features)) return [];
    const touched: string[] = [];
    for (const feature of raw.features) {
      if (!feature.id || !featureIds.includes(feature.id)) continue;
      feature.reminderPhaseNote = phaseNote;
      touched.push(feature.id);
    }
    if (touched.length > 0) {
      writeFileSync(path, `${JSON.stringify(raw, null, 2)}\n`, "utf8");
    }
    return touched;
  } catch {
    return [];
  }
}

export function getOrSeedReminderTimeline(
  workspaceRoot: string,
): ReminderTimelineDocument {
  const current = readReminderTimeline(workspaceRoot);
  const hasContent =
    current.items.length > 0 ||
    (current.sessions?.length ?? 0) > 0 ||
    (current.memos?.length ?? 0) > 0 ||
    Boolean(current.lastSyncedAt);
  if (hasContent) {
    const withDue = applyDueMilestoneStatuses(current);
    if (withDue !== current) {
      return writeReminderTimeline(workspaceRoot, withDue);
    }
    return current;
  }
  const demo = buildDemoReminderTimeline();
  return writeReminderTimeline(workspaceRoot, demo);
}

export function refreshReminderBindings(
  workspaceRoot: string,
): ReminderTimelineDocument {
  const current = getOrSeedReminderTimeline(workspaceRoot);
  return watchAndPersistBindings(workspaceRoot, current);
}

export async function proposeOrApplyReorder(
  workspaceRoot: string,
  input: ReminderReorderInput,
  deps: ReminderRewriteDeps = {},
): Promise<ReminderTimelineDocument> {
  const before = getOrSeedReminderTimeline(workspaceRoot);
  const item = before.items.find((entry) => entry.id === input.itemId);
  if (!item) {
    throw new Error(`Reminder item not found: ${input.itemId}`);
  }
  if (item.kind === "milestone" && item.locked) {
    throw new Error("Locked milestones cannot be reordered");
  }
  if (item.kind !== "reminder" && item.kind !== "inbox") {
    throw new Error("Only reminders can be drag-reordered in MVP");
  }

  const stamp = now();
  const moved: ReminderTimelineItem = {
    ...item,
    phaseIndex: input.newPhaseIndex,
    manualOrder: input.newManualOrder,
    userPinned: true,
    updatedAt: stamp,
  };
  const afterItems = before.items.map((entry) =>
    entry.id === moved.id ? moved : entry,
  );
  const after = normalizeTimeline({
    ...before,
    items: afterItems,
    pendingEditOffer: null,
  });

  const reason = `Move “${item.title}” to phase ${input.newPhaseIndex} (order ${input.newManualOrder})`;
  const docRewrites = await buildDocRewrites({
    workspaceRoot,
    item: moved,
    reason,
    gateway: deps.gateway,
    profile: deps.profile,
  });
  const featuresTouched = [...(moved.featureIds ?? [])];
  const offer = buildOffer({
    reason,
    before,
    after,
    docRewrites,
    featuresTouched,
  });

  if (!input.confirm) {
    return writeReminderTimeline(workspaceRoot, {
      ...before,
      pendingEditOffer: offer,
    });
  }

  applyDocRewrites(workspaceRoot, docRewrites);
  touchFeaturesPhase(workspaceRoot, featuresTouched, reason);
  return writeReminderTimeline(workspaceRoot, {
    ...after,
    pendingEditOffer: null,
  });
}

export function acceptReminderEditOffer(
  workspaceRoot: string,
): ReminderTimelineDocument {
  const current = readReminderTimeline(workspaceRoot);
  const offer = current.pendingEditOffer;
  if (!offer) return current;
  applyDocRewrites(workspaceRoot, offer.docRewrites ?? []);
  touchFeaturesPhase(
    workspaceRoot,
    offer.featuresTouched ?? [],
    offer.reason,
  );
  // Accept against the timeline's authored clock (lastSyncedAt) so a just-applied
  // snooze computed from the authoring turn's nowIso is not immediately expired by
  // wall-clock normalize during the same accept.
  const acceptNow = current.lastSyncedAt ?? new Date().toISOString();
  return writeReminderTimeline(
    workspaceRoot,
    normalizeTimeline(
      {
        ...current,
        items: offer.timelineAfter.items,
        sessions: offer.timelineAfter.sessions ?? current.sessions,
        memos: offer.timelineAfter.memos ?? current.memos,
        pendingEditOffer: null,
      },
      acceptNow,
    ),
    acceptNow,
  );
}

export function dismissReminderEditOffer(
  workspaceRoot: string,
): ReminderTimelineDocument {
  const current = readReminderTimeline(workspaceRoot);
  const offer = current.pendingEditOffer;
  if (!offer) return current;
  return writeReminderTimeline(workspaceRoot, {
    ...current,
    items: offer.timelineBefore.items,
    sessions: offer.timelineBefore.sessions ?? current.sessions,
    memos: offer.timelineBefore.memos ?? current.memos,
    pendingEditOffer: null,
  });
}

export function setReminderMilestoneStatus(
  workspaceRoot: string,
  input: ReminderMilestoneCompleteInput,
): ReminderTimelineDocument {
  const current = getOrSeedReminderTimeline(workspaceRoot);
  const stamp = now();
  const items = current.items.map((item) => {
    if (item.id !== input.milestoneId || item.kind !== "milestone") return item;
    const next: ReminderTimelineItem = {
      ...item,
      milestoneStatus: input.status,
      updatedAt: stamp,
      manualCompleteAt:
        input.source === "manual" && input.status === "passed"
          ? stamp
          : input.status === "upcoming"
            ? null
            : item.manualCompleteAt,
      bindingCompleteAt:
        input.source === "binding" && input.status === "passed"
          ? stamp
          : input.status === "upcoming"
            ? null
            : item.bindingCompleteAt,
    };
    return next;
  });
  return writeReminderTimeline(
    workspaceRoot,
    normalizeTimeline({ ...current, items, pendingEditOffer: null }),
  );
}

export async function sendReminderAuthoringTurn(
  workspaceRoot: string,
  request: ReminderAuthoringTurnRequest,
  deps: ReminderRewriteDeps = {},
): Promise<{
  document: ReminderTimelineDocument;
  reply?: string;
  disposition?: "query" | "clarify" | "offer" | "blocked";
}> {
  const { runReminderAuthoringTurn } = await import("./prompt-authoring.js");
  const before = getOrSeedReminderTimeline(workspaceRoot);
  const result = await runReminderAuthoringTurn(before, request, {
    gateway: deps.gateway ?? null,
    profile: deps.profile ?? null,
  });
  if (result.disposition === "offer" && result.document.pendingEditOffer) {
    return {
      document: writeReminderTimeline(workspaceRoot, {
        ...before,
        pendingEditOffer: result.document.pendingEditOffer,
      }),
      ...(result.reply ? { reply: result.reply } : {}),
      disposition: result.disposition,
    };
  }
  return {
    document: result.document,
    ...(result.reply ? { reply: result.reply } : {}),
    ...(result.disposition ? { disposition: result.disposition } : {}),
  };
}

export function setReminderComposerMode(
  workspaceRoot: string,
  mode: "ask" | "edit",
): ReminderTimelineDocument {
  const current = getOrSeedReminderTimeline(workspaceRoot);
  return writeReminderTimeline(workspaceRoot, {
    ...current,
    composerMode: mode,
  });
}
