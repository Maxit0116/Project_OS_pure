import { z } from "zod";

export const BoardInsightCategorySchema = z.enum([
  "direction",
  "feature",
  "bug",
  "decision",
  "blocker",
  "risk",
  "architecture",
  "question",
]);
export type BoardInsightCategory = z.infer<typeof BoardInsightCategorySchema>;

export const BOARD_INSIGHT_CATEGORIES: readonly BoardInsightCategory[] = [
  "direction",
  "feature",
  "bug",
  "decision",
  "blocker",
  "risk",
  "architecture",
  "question",
] as const;

export const BoardTopicColumnSchema = z.enum([
  "direction_decision",
  "features",
  "issues_risks",
  "architecture_open",
]);
export type BoardTopicColumn = z.infer<typeof BoardTopicColumnSchema>;

export const BOARD_TOPIC_COLUMNS: readonly BoardTopicColumn[] = [
  "direction_decision",
  "features",
  "issues_risks",
  "architecture_open",
] as const;

export function topicColumnForCategory(
  category: BoardInsightCategory,
): BoardTopicColumn {
  switch (category) {
    case "direction":
    case "decision":
      return "direction_decision";
    case "feature":
      return "features";
    case "blocker":
    case "bug":
    case "risk":
      return "issues_risks";
    case "architecture":
    case "question":
      return "architecture_open";
  }
}

export const BoardCardStatusSchema = z.enum([
  "proposed",
  "focus",
  "planned",
  "done",
]);
export type BoardCardStatus = z.infer<typeof BoardCardStatusSchema>;

export const BOARD_CARD_STATUSES: readonly BoardCardStatus[] = [
  "proposed",
  "focus",
  "planned",
  "done",
] as const;

export const BoardCardPrioritySchema = z.enum(["low", "medium", "high"]);
export type BoardCardPriority = z.infer<typeof BoardCardPrioritySchema>;

export const ProposalApprovalPolicySchema = z.enum(["any", "all"]);
export type ProposalApprovalPolicy = z.infer<typeof ProposalApprovalPolicySchema>;

export const ProposalStatusSchema = z.enum([
  "pending",
  "published",
  "dismissed",
  "expired",
]);
export type ProposalStatus = z.infer<typeof ProposalStatusSchema>;

export const BoardThreadKindSchema = z.enum(["dm", "channel", "work", "squad"]);
export type BoardThreadKind = z.infer<typeof BoardThreadKindSchema>;

export const BoardSignalSchema = z.object({
  id: z.string(),
  threadId: z.string(),
  threadTitle: z.string(),
  threadKind: BoardThreadKindSchema,
  repoKey: z.string().optional(),
  messageIds: z.array(z.string()).default([]),
  excerpt: z.string().optional(),
  participantIds: z.array(z.string()).default([]),
  participantNames: z.array(z.string()).default([]),
  anonymous: z.boolean().default(false),
  hideExcerpt: z.boolean().default(false),
  summary: z.string().optional(),
  approvedByIds: z.array(z.string()).default([]),
  createdAt: z.string(),
});
export type BoardSignal = z.infer<typeof BoardSignalSchema>;

export const BoardCommentSchema = z.object({
  id: z.string(),
  authorId: z.string(),
  authorName: z.string(),
  body: z.string(),
  mentions: z.array(z.string()).default([]),
  pinned: z.boolean().default(false),
  createdAt: z.string(),
});
export type BoardComment = z.infer<typeof BoardCommentSchema>;

export const BoardCardSchema = z.object({
  id: z.string(),
  title: z.string(),
  summary: z.string(),
  why: z.string().optional(),
  impact: z.string().optional(),
  nextStep: z.string().optional(),
  relatedRefs: z.array(z.string()).default([]),
  category: BoardInsightCategorySchema,
  status: BoardCardStatusSchema,
  priority: BoardCardPrioritySchema.default("medium"),
  repoKey: z.string().optional(),
  signals: z.array(BoardSignalSchema).default([]),
  comments: z.array(BoardCommentSchema).default([]),
  archived: z.boolean().default(false),
  linkedTimelineMemoId: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type BoardCard = z.infer<typeof BoardCardSchema>;

export const BoardDigestCandidateSchema = z.object({
  id: z.string(),
  title: z.string(),
  summary: z.string(),
  why: z.string().optional(),
  impact: z.string().optional(),
  nextStep: z.string().optional(),
  relatedRefs: z.array(z.string()).default([]),
  category: BoardInsightCategorySchema,
  priority: BoardCardPrioritySchema.default("medium"),
  confidence: z.number().min(0).max(1).default(0.7),
  selected: z.boolean().default(true),
  mergeTargetCardId: z.string().nullable().default(null),
  mergeTargetTitle: z.string().nullable().default(null),
  messageIds: z.array(z.string()).default([]),
  excerpt: z.string().optional(),
});
export type BoardDigestCandidate = z.infer<typeof BoardDigestCandidateSchema>;

export const BoardDigestProposalSchema = z.object({
  id: z.string(),
  threadId: z.string(),
  threadTitle: z.string(),
  threadKind: BoardThreadKindSchema,
  repoKey: z.string().optional(),
  status: ProposalStatusSchema,
  approvalPolicy: ProposalApprovalPolicySchema,
  requiredApproverIds: z.array(z.string()).default([]),
  approvedByIds: z.array(z.string()).default([]),
  dismissedById: z.string().optional(),
  participantIds: z.array(z.string()).default([]),
  participantNames: z.array(z.string()).default([]),
  candidates: z.array(BoardDigestCandidateSchema).default([]),
  hideExcerpts: z.boolean().default(false),
  anonymousSource: z.boolean().default(false),
  windowStartAt: z.string(),
  windowEndAt: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  expiresAt: z.string(),
  publishedAt: z.string().optional(),
  publishedCount: z.number().int().min(0).optional(),
  publishedCardIds: z.array(z.string()).default([]),
});
export type BoardDigestProposal = z.infer<typeof BoardDigestProposalSchema>;

export const BoardDigestScheduleConfigSchema = z.object({
  enabled: z.boolean().default(true),
  /** Local HH:mm trigger time, 24-hour clock. */
  timeOfDay: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .default("18:00"),
  weekdaysOnly: z.boolean().default(true),
  /** Human-to-human DM threads are opt-in by default for privacy. */
  dmEnabledByDefault: z.boolean().default(false),
  defaultHideExcerpts: z.boolean().default(false),
  defaultAnonymousDm: z.boolean().default(true),
  expireAfterDays: z.number().int().min(1).max(30).default(3),
});
export type BoardDigestScheduleConfig = z.infer<
  typeof BoardDigestScheduleConfigSchema
>;

export const ThreadDigestCursorSchema = z.object({
  threadId: z.string(),
  lastScannedMessageAt: z.number(),
  lastScannedMessageId: z.string().optional(),
  updatedAt: z.string(),
});
export type ThreadDigestCursor = z.infer<typeof ThreadDigestCursorSchema>;

export const ThreadCapturePolicySchema = z.object({
  threadId: z.string(),
  enabled: z.boolean(),
});
export type ThreadCapturePolicy = z.infer<typeof ThreadCapturePolicySchema>;

export const TeamBoardDigestRunSummarySchema = z.object({
  runId: z.string(),
  source: z.enum(["scheduled", "manual"]),
  ranAt: z.string(),
  localDate: z.string(),
  scannedThreads: z.number().int().min(0),
  createdProposals: z.number().int().min(0),
  createdCandidates: z.number().int().min(0),
  mode: z.enum(["llm", "heuristic"]),
});
export type TeamBoardDigestRunSummary = z.infer<
  typeof TeamBoardDigestRunSummarySchema
>;

export const TeamBoardDocumentSchema = z.object({
  version: z.literal(1).default(1),
  cards: z.array(BoardCardSchema).default([]),
  proposals: z.array(BoardDigestProposalSchema).default([]),
  schedule: BoardDigestScheduleConfigSchema.default({}),
  cursors: z.record(z.string(), ThreadDigestCursorSchema).default({}),
  threadPolicies: z.record(z.string(), z.boolean()).default({}),
  lastRunLocalDate: z.string().nullable().default(null),
  lastRunSummary: TeamBoardDigestRunSummarySchema.nullable().default(null),
  updatedAt: z.string().default(() => new Date().toISOString()),
});
export type TeamBoardDocument = z.infer<typeof TeamBoardDocumentSchema>;

export function defaultBoardDigestSchedule(): BoardDigestScheduleConfig {
  return {
    enabled: true,
    timeOfDay: "18:00",
    weekdaysOnly: true,
    dmEnabledByDefault: false,
    defaultHideExcerpts: false,
    defaultAnonymousDm: true,
    expireAfterDays: 3,
  };
}

export function emptyTeamBoardDocument(
  nowIso = new Date().toISOString(),
): TeamBoardDocument {
  return {
    version: 1,
    cards: [],
    proposals: [],
    schedule: defaultBoardDigestSchedule(),
    cursors: {},
    threadPolicies: {},
    lastRunLocalDate: null,
    lastRunSummary: null,
    updatedAt: nowIso,
  };
}

export const ChatDigestThreadInputSchema = z.object({
  id: z.string(),
  kind: BoardThreadKindSchema,
  title: z.string(),
  repoKey: z.string().optional(),
  isAgentThread: z.boolean().default(false),
  memberIds: z.array(z.string()).default([]),
  humanMemberIds: z.array(z.string()).default([]),
  participantNames: z.record(z.string(), z.string()).default({}),
});
export type ChatDigestThreadInput = z.infer<typeof ChatDigestThreadInputSchema>;

export const ChatDigestMessageInputSchema = z.object({
  id: z.string(),
  threadId: z.string(),
  authorId: z.string(),
  authorName: z.string(),
  body: z.string(),
  createdAt: z.number(),
  kind: z.string().optional(),
});
export type ChatDigestMessageInput = z.infer<typeof ChatDigestMessageInputSchema>;

export const RunChatBoardDigestRequestSchema = z.object({
  source: z.enum(["scheduled", "manual"]).default("manual"),
  threads: z.array(ChatDigestThreadInputSchema).default([]),
  messages: z.array(ChatDigestMessageInputSchema).default([]),
  document: TeamBoardDocumentSchema.optional(),
  nowMs: z.number().optional(),
  timeZone: z.string().optional(),
  onlyThreadId: z.string().optional(),
});
export type RunChatBoardDigestRequest = z.infer<
  typeof RunChatBoardDigestRequestSchema
>;

export const RunChatBoardDigestResultSchema = z.object({
  document: TeamBoardDocumentSchema,
  newProposals: z.array(BoardDigestProposalSchema),
  summary: TeamBoardDigestRunSummarySchema,
});
export type RunChatBoardDigestResult = z.infer<
  typeof RunChatBoardDigestResultSchema
>;
