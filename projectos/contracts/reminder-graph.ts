import { z } from "zod";

export const ReminderComposerModeSchema = z.enum(["ask", "edit"]);
export type ReminderComposerMode = z.infer<typeof ReminderComposerModeSchema>;

export const ReminderItemKindSchema = z.enum(["milestone", "reminder", "inbox"]);
export type ReminderItemKind = z.infer<typeof ReminderItemKindSchema>;

export const MilestoneStatusSchema = z.enum([
  "upcoming",
  "due",
  "passed",
  "waived",
]);
export type MilestoneStatus = z.infer<typeof MilestoneStatusSchema>;

export const ReminderStatusSchema = z.enum([
  "parked",
  "ready",
  "snoozed",
  "done",
  "dropped",
  "conflict",
]);
export type ReminderStatus = z.infer<typeof ReminderStatusSchema>;

export const ReminderSourceRefSchema = z
  .object({
    path: z.string().min(1).max(512),
    heading: z.string().max(240).optional(),
    excerpt: z.string().max(2_000).optional(),
    updatedAt: z.string().max(64).optional(),
  })
  .strict();
export type ReminderSourceRef = z.infer<typeof ReminderSourceRefSchema>;

export const MilestoneBindingSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("manual") }).strict(),
  z
    .object({
      type: z.literal("git_tag"),
      tagPattern: z.string().min(1).max(120),
    })
    .strict(),
  z
    .object({
      type: z.literal("feature_acceptance"),
      featureId: z.string().min(1).max(120),
    })
    .strict(),
  z
    .object({
      type: z.literal("loop_run"),
      loopId: z.string().min(1).max(120),
      requireStatus: z.literal("succeeded"),
    })
    .strict(),
  z
    .object({
      type: z.literal("checklist"),
      docPath: z.string().min(1).max(512),
      headingAnchor: z.string().min(1).max(240),
    })
    .strict(),
]);
export type MilestoneBinding = z.infer<typeof MilestoneBindingSchema>;

/** Local calendar day key YYYY-MM-DD. */
export const ReminderDateKeySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "expected YYYY-MM-DD");
export type ReminderDateKey = z.infer<typeof ReminderDateKeySchema>;

/** Wall-clock time HH:mm (24h). */
export const ReminderTimeOfDaySchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "expected HH:mm");
export type ReminderTimeOfDay = z.infer<typeof ReminderTimeOfDaySchema>;

export const ReminderChecklistItemSchema = z
  .object({
    id: z.string().min(1).max(120),
    text: z.string().min(1).max(240),
    done: z.boolean().default(false),
  })
  .strict();
export type ReminderChecklistItem = z.infer<typeof ReminderChecklistItemSchema>;

/**
 * Work session: a user-defined start–end window on a calendar day.
 * Tasks inside a session are a parallel set (no completion sequence).
 */
export const ReminderWorkSessionSchema = z
  .object({
    id: z.string().min(1).max(120),
    date: ReminderDateKeySchema,
    startTime: ReminderTimeOfDaySchema,
    endTime: ReminderTimeOfDaySchema,
    title: z.string().max(120).optional(),
    createdAt: z.string().min(1).max(64),
    updatedAt: z.string().min(1).max(64),
  })
  .strict()
  .superRefine((session, ctx) => {
    if (session.startTime >= session.endTime) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "startTime must be before endTime",
        path: ["endTime"],
      });
    }
  });
export type ReminderWorkSession = z.infer<typeof ReminderWorkSessionSchema>;

/**
 * Lifecycle of an inbox idea once it is taken to AI Chat.
 * `raw` (or absent) → `exploring` (DeepTalk open) → `specced` (thesis go) →
 * `building` (handed to Plan / Agent) → `shipped` (memo ticked done).
 */
export const ReminderMemoStatusSchema = z.enum([
  "raw",
  "exploring",
  "specced",
  "building",
  "shipped",
]);
export type ReminderMemoStatus = z.infer<typeof ReminderMemoStatusSchema>;

/** Lightweight scratch notes — not formal timeline commitments. */
export const ReminderMemoSchema = z
  .object({
    id: z.string().min(1).max(120),
    text: z.string().min(1).max(2_000),
    done: z.boolean().default(false),
    /** Absent on legacy memos — treat as `raw`. */
    status: ReminderMemoStatusSchema.optional(),
    /** AI Chat session that discusses this idea (DeepTalk). */
    linkedChatSessionId: z.string().min(1).max(120).optional(),
    /** First Principles / DeepTalk session id (thesis store). */
    linkedThesisId: z.string().min(1).max(120).optional(),
    createdAt: z.string().min(1).max(64),
    updatedAt: z.string().min(1).max(64),
  })
  .strict();
export type ReminderMemo = z.infer<typeof ReminderMemoSchema>;

export const ReminderTimelineItemSchema = z
  .object({
    id: z.string().min(1).max(120),
    kind: ReminderItemKindSchema,
    title: z.string().min(1).max(240),
    summary: z.string().max(1_000).optional(),
    /** Micro-task checklist shown in the expandable row summary. */
    checklist: z.array(ReminderChecklistItemSchema).max(64).optional(),
    /** Primary sort key — phase slot on the hybrid axis (planning / legacy). */
    phaseIndex: z.number().int().min(0).max(10_000),
    /** Browse order only — not a completion sequence inside a work session. */
    manualOrder: z.number().int().min(0).max(10_000).default(0),
    targetDate: z.string().max(64).nullable().optional(),
    dueAt: z.string().max(64).nullable().optional(),
    /**
     * Work session membership. Null/undefined = not in a session.
     * Parallel with other items in the same session.
     */
    sessionId: z.string().min(1).max(120).nullable().optional(),
    /**
     * Explicit calendar-day pin when unscheduled (no session).
     * YYYY-MM-DD. Falls back to targetDate / dueAt date prefix when absent.
     */
    scheduledDate: z.string().max(64).nullable().optional(),
    milestoneStatus: MilestoneStatusSchema.optional(),
    reminderStatus: ReminderStatusSchema.optional(),
    dependsOn: z.array(z.string().min(1).max(120)).max(32).default([]),
    binding: MilestoneBindingSchema.optional(),
    sourceRefs: z.array(ReminderSourceRefSchema).max(32).default([]),
    supersededSources: z.array(ReminderSourceRefSchema).max(32).default([]),
    conflictNote: z.string().max(1_000).optional(),
    userPinned: z.boolean().default(false),
    locked: z.boolean().default(false),
    snoozeUntil: z.string().max(64).nullable().optional(),
    manualCompleteAt: z.string().max(64).nullable().optional(),
    bindingCompleteAt: z.string().max(64).nullable().optional(),
    featureIds: z.array(z.string().min(1).max(120)).max(32).default([]),
    createdAt: z.string().min(1).max(64),
    updatedAt: z.string().min(1).max(64),
  })
  .strict()
  .superRefine((item, ctx) => {
    if (item.kind === "milestone" && !item.milestoneStatus) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "milestone requires milestoneStatus",
        path: ["milestoneStatus"],
      });
    }
    if (item.kind === "reminder" && !item.reminderStatus) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "reminder requires reminderStatus",
        path: ["reminderStatus"],
      });
    }
  });
export type ReminderTimelineItem = z.infer<typeof ReminderTimelineItemSchema>;

export const ReminderSyncChangelogEntrySchema = z
  .object({
    at: z.string().min(1).max(64),
    message: z.string().min(1).max(500),
  })
  .strict();
export type ReminderSyncChangelogEntry = z.infer<
  typeof ReminderSyncChangelogEntrySchema
>;

export const ReminderDocRewriteSchema = z
  .object({
    path: z.string().min(1).max(512),
    before: z.string().max(200_000),
    after: z.string().max(200_000),
  })
  .strict();
export type ReminderDocRewrite = z.infer<typeof ReminderDocRewriteSchema>;

/** Snapshot of timeline used inside edit offers (no nested pending offer). */
export const ReminderTimelineSnapshotSchema = z
  .object({
    version: z.literal(1),
    items: z.array(ReminderTimelineItemSchema).max(500),
    sessions: z.array(ReminderWorkSessionSchema).max(200).optional(),
    memos: z.array(ReminderMemoSchema).max(200).optional(),
    lastSyncedAt: z.string().max(64).nullable().optional(),
    lastSyncChangelog: z
      .array(ReminderSyncChangelogEntrySchema)
      .max(50)
      .default([]),
    composerMode: ReminderComposerModeSchema.default("ask"),
  })
  .strict();
export type ReminderTimelineSnapshot = z.infer<
  typeof ReminderTimelineSnapshotSchema
>;

export const ReminderOfferChangeSchema = z
  .object({
    action: z.string().min(1).max(80),
    title: z.string().min(1).max(240),
    detail: z.string().max(500).optional(),
  })
  .strict();
export type ReminderOfferChange = z.infer<typeof ReminderOfferChangeSchema>;

export const ReminderEditOfferSchema = z
  .object({
    id: z.string().min(1).max(120),
    reason: z.string().min(1).max(500),
    summary: z.string().max(1_000).optional(),
    changes: z.array(ReminderOfferChangeSchema).max(32).default([]),
    createdAt: z.string().min(1).max(64),
    timelineBefore: ReminderTimelineSnapshotSchema,
    timelineAfter: ReminderTimelineSnapshotSchema,
    docRewrites: z.array(ReminderDocRewriteSchema).max(32).default([]),
    featuresTouched: z.array(z.string().min(1).max(120)).max(64).default([]),
  })
  .strict();
export type ReminderEditOffer = z.infer<typeof ReminderEditOfferSchema>;

export const ReminderTimelineDocumentSchema = z
  .object({
    version: z.literal(1),
    items: z.array(ReminderTimelineItemSchema).max(500),
    sessions: z.array(ReminderWorkSessionSchema).max(200).optional(),
    memos: z.array(ReminderMemoSchema).max(200).optional(),
    lastSyncedAt: z.string().max(64).nullable().optional(),
    lastSyncChangelog: z
      .array(ReminderSyncChangelogEntrySchema)
      .max(50)
      .default([]),
    composerMode: ReminderComposerModeSchema.default("ask"),
    pendingEditOffer: ReminderEditOfferSchema.nullable().optional(),
  })
  .strict();
export type ReminderTimelineDocument = z.infer<
  typeof ReminderTimelineDocumentSchema
>;

export const ReminderReorderInputSchema = z
  .object({
    itemId: z.string().min(1).max(120),
    newPhaseIndex: z.number().int().min(0).max(10_000),
    newManualOrder: z.number().int().min(0).max(10_000),
    /** When false, returns a pending offer without applying. */
    confirm: z.boolean().default(false),
  })
  .strict();
export type ReminderReorderInput = z.infer<typeof ReminderReorderInputSchema>;

export const ReminderMilestoneCompleteInputSchema = z
  .object({
    milestoneId: z.string().min(1).max(120),
    status: z.enum(["passed", "upcoming", "waived"]),
    source: z.enum(["manual", "binding"]).default("manual"),
  })
  .strict();
export type ReminderMilestoneCompleteInput = z.infer<
  typeof ReminderMilestoneCompleteInputSchema
>;

export const ReminderPromptRefSchema = z
  .object({
    kind: z.enum(["diagram", "file", "feature", "node"]),
    id: z.string().min(1).max(120).optional(),
    path: z.string().min(1).max(512).optional(),
    title: z.string().max(240).optional(),
  })
  .strict();
export type ReminderPromptRef = z.infer<typeof ReminderPromptRefSchema>;

export const ReminderAuthoringTurnRequestSchema = z
  .object({
    mode: ReminderComposerModeSchema,
    prompt: z.string().min(1).max(8_000),
    locale: z.enum(["zh", "en"]).optional(),
    timeZone: z.string().min(1).max(80).optional(),
    nowIso: z.string().min(1).max(64).optional(),
    selectedDate: ReminderDateKeySchema.optional(),
    selectedItemId: z.string().min(1).max(120).nullable().optional(),
    refs: z.array(ReminderPromptRefSchema).max(16).optional(),
  })
  .strict();
export type ReminderAuthoringTurnRequest = z.infer<
  typeof ReminderAuthoringTurnRequestSchema
>;

export const ReminderAuthoringDispositionSchema = z.enum([
  "query",
  "clarify",
  "offer",
  "blocked",
]);
export type ReminderAuthoringDisposition = z.infer<
  typeof ReminderAuthoringDispositionSchema
>;

export const ReminderAuthoringTurnResultSchema = z
  .object({
    document: ReminderTimelineDocumentSchema,
    reply: z.string().max(8_000).optional(),
    disposition: ReminderAuthoringDispositionSchema.optional(),
  })
  .strict();
export type ReminderAuthoringTurnResult = z.infer<
  typeof ReminderAuthoringTurnResultSchema
>;

export const ReminderNotifyKindSchema = z.enum([
  "milestone_due",
  "milestone_passed",
  "reminder_ready",
  "reminder_due",
  "conflict",
  "digest",
]);
export type ReminderNotifyKind = z.infer<typeof ReminderNotifyKindSchema>;

export const ReminderNotifyEventSchema = z
  .object({
    kind: ReminderNotifyKindSchema,
    itemId: z.string().min(1).max(120),
    title: z.string().min(1).max(240),
    body: z.string().min(1).max(1_000),
  })
  .strict();
export type ReminderNotifyEvent = z.infer<typeof ReminderNotifyEventSchema>;

export const ReminderWorkSessionInputSchema = z
  .object({
    id: z.string().min(1).max(120).optional(),
    date: ReminderDateKeySchema,
    startTime: ReminderTimeOfDaySchema,
    endTime: ReminderTimeOfDaySchema,
    title: z.string().max(120).optional(),
  })
  .strict();
export type ReminderWorkSessionInput = z.infer<
  typeof ReminderWorkSessionInputSchema
>;

export const ReminderMemoInputSchema = z
  .object({
    id: z.string().min(1).max(120).optional(),
    text: z.string().min(1).max(2_000),
    done: z.boolean().optional(),
  })
  .strict();
export type ReminderMemoInput = z.infer<typeof ReminderMemoInputSchema>;

export const ReminderDayMutationSchema = z.discriminatedUnion("op", [
  z
    .object({
      op: z.literal("upsert_session"),
      session: ReminderWorkSessionInputSchema,
    })
    .strict(),
  z
    .object({
      op: z.literal("delete_session"),
      sessionId: z.string().min(1).max(120),
    })
    .strict(),
  z
    .object({
      op: z.literal("assign_item"),
      itemId: z.string().min(1).max(120),
      sessionId: z.string().min(1).max(120).nullable(),
      scheduledDate: ReminderDateKeySchema.nullable().optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal("upsert_memo"),
      memo: ReminderMemoInputSchema,
    })
    .strict(),
  z
    .object({
      op: z.literal("delete_memo"),
      memoId: z.string().min(1).max(120),
    })
    .strict(),
  z
    .object({
      op: z.literal("link_memo"),
      memoId: z.string().min(1).max(120),
      status: ReminderMemoStatusSchema.optional(),
      linkedChatSessionId: z.string().min(1).max(120).optional(),
      linkedThesisId: z.string().min(1).max(120).optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal("set_checklist"),
      itemId: z.string().min(1).max(120),
      checklist: z.array(ReminderChecklistItemSchema).max(64),
    })
    .strict(),
  z
    .object({
      op: z.literal("promote_memo"),
      memoId: z.string().min(1).max(120),
      date: ReminderDateKeySchema,
      sessionId: z.string().min(1).max(120).nullable().optional(),
    })
    .strict(),
]);
export type ReminderDayMutation = z.infer<typeof ReminderDayMutationSchema>;

export const ReminderSourceExcerptRequestSchema = z
  .object({
    path: z.string().min(1).max(512),
    heading: z.string().max(240).optional(),
    /** Soft cap on returned markdown characters. */
    maxChars: z.number().int().min(200).max(40_000).default(8_000),
  })
  .strict();
export type ReminderSourceExcerptRequest = z.infer<
  typeof ReminderSourceExcerptRequestSchema
>;

export const ReminderSourceExcerptResultSchema = z
  .object({
    path: z.string().min(1).max(512),
    heading: z.string().max(240).nullable(),
    content: z.string().max(40_000),
    truncated: z.boolean(),
    missing: z.boolean().default(false),
  })
  .strict();
export type ReminderSourceExcerptResult = z.infer<
  typeof ReminderSourceExcerptResultSchema
>;

export function emptyReminderTimeline(): ReminderTimelineDocument {
  return {
    version: 1,
    items: [],
    sessions: [],
    memos: [],
    lastSyncedAt: null,
    lastSyncChangelog: [],
    composerMode: "ask",
    pendingEditOffer: null,
  };
}

export function createReminderItemId(prefix: string): string {
  const stamp = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${stamp}_${rand}`;
}

/** Extract YYYY-MM-DD prefix from ISO / date strings when present. */
export function reminderDateKeyFromValue(
  value: string | null | undefined,
): string | null {
  if (!value) return null;
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim());
  return match?.[1] ?? null;
}
