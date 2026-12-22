import { z } from "zod";

/** Local Team Cooperation — workspace-persisted roster, claims, handoffs, decisions, chat. */

export const LOCAL_SELF_PERSON_ID = "person_me" as const;

export const CollabStatusSchema = z.enum([
  "unclaimed",
  "planned",
  "in_progress",
  "ai_review",
  "waiting_acceptance",
  "accepted",
]);
export type CollabStatus = z.infer<typeof CollabStatusSchema>;

export const AcceptanceCheckResultSchema = z.enum([
  "satisfied",
  "unsatisfied",
  "unverifiable",
]);
export type AcceptanceCheckResult = z.infer<typeof AcceptanceCheckResultSchema>;

export const AcceptanceStatusSchema = z.enum([
  "open",
  "accepted",
  "rejected",
  "accepted_with_gap",
]);
export type AcceptanceStatus = z.infer<typeof AcceptanceStatusSchema>;

export const TeamPersonSchema = z.object({
  id: z.string().min(1),
  displayName: z.string().min(1),
  emails: z.array(z.string()).default([]),
  gitAuthors: z.array(z.string()).default([]),
  roleTags: z
    .array(z.enum(["frontend", "backend", "agent", "design", "manager"]))
    .default([]),
  departmentId: z.string().optional(),
  managerId: z.string().optional(),
  githubLogin: z.string().optional(),
  isSelf: z.boolean().optional(),
  isAgent: z.boolean().optional(),
});
export type TeamPerson = z.infer<typeof TeamPersonSchema>;

export const TeamCollabNodeSchema = z.object({
  nodeId: z.string().min(1),
  ownerPersonId: z.string().optional(),
  collabStatus: CollabStatusSchema.default("unclaimed"),
  relatedArtifactIds: z.array(z.string()).default([]),
  relatedDecisionIds: z.array(z.string()).default([]),
});
export type TeamCollabNode = z.infer<typeof TeamCollabNodeSchema>;

export const TeamHandoffBlockedSchema = z.object({
  detail: z.string().min(1),
});

export const TeamHandoffSchema = z.object({
  id: z.string().min(1),
  fromPersonId: z.string().min(1),
  toPersonId: z.string().min(1),
  createdAt: z.string().min(1),
  currentWorkSnapshot: z.record(z.string(), z.unknown()).default({}),
  completedNodeIds: z.array(z.string()).default([]),
  currentSummary: z.string().default(""),
  blocked: z.array(TeamHandoffBlockedSchema).default([]),
  nextSteps: z.array(z.string()).default([]),
  importantContext: z.string().optional(),
  uncommittedPaths: z.array(z.string()).default([]),
  suggestedOwnerPersonId: z.string().optional(),
  continuedAt: z.string().optional(),
});
export type TeamHandoff = z.infer<typeof TeamHandoffSchema>;

export const TeamDecisionSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  date: z.string().min(1),
  participantPersonIds: z.array(z.string()).default([]),
  choice: z.string().min(1),
  reasons: z.array(z.string()).default([]),
  alternativesConsidered: z.array(z.string()).default([]),
  rejectedBecause: z.string().optional(),
  relatedNodeIds: z.array(z.string()).default([]),
});
export type TeamDecision = z.infer<typeof TeamDecisionSchema>;

export const AcceptanceChecklistItemSchema = z.object({
  id: z.string().min(1),
  requirement: z.string().min(1),
  result: AcceptanceCheckResultSchema.default("unverifiable"),
  evidence: z.array(z.string()).default([]),
  must: z.boolean().default(true),
});
export type AcceptanceChecklistItem = z.infer<typeof AcceptanceChecklistItemSchema>;

export const TeamAcceptanceSchema = z.object({
  id: z.string().min(1),
  nodeId: z.string().min(1),
  requestedBy: z.string().min(1),
  status: AcceptanceStatusSchema.default("open"),
  checklist: z.array(AcceptanceChecklistItemSchema).default([]),
  createdAt: z.string().min(1),
  resolvedAt: z.string().optional(),
  reviewerNote: z.string().optional(),
  reviewerPersonId: z.string().optional(),
});
export type TeamAcceptance = z.infer<typeof TeamAcceptanceSchema>;

export const TeamIdeaSchema = z.object({
  id: z.string().min(1),
  rawText: z.string().min(1),
  problem: z.string().optional(),
  proposedSolution: z.string().optional(),
  potentialBenefit: z.string().optional(),
  relatedNodeIds: z.array(z.string()).default([]),
  suggestedImplementation: z.string().optional(),
  createdBy: z.string().min(1),
  createdAt: z.string().min(1),
});
export type TeamIdea = z.infer<typeof TeamIdeaSchema>;

export const MeetingProposedDecisionSchema = z.object({
  tempRef: z.string().min(1),
  title: z.string().min(1),
  choice: z.string().min(1),
  reasons: z.array(z.string()).default([]),
  relatedNodeIds: z.array(z.string()).default([]),
});

export const MeetingProposedNodeSchema = z.object({
  tempRef: z.string().min(1),
  name: z.string().min(1),
  summary: z.string().default(""),
  suggestedParentId: z.string().optional(),
});

export const TeamMeetingSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  rawTranscript: z.string().default(""),
  proposedDecisions: z.array(MeetingProposedDecisionSchema).default([]),
  proposedNodes: z.array(MeetingProposedNodeSchema).default([]),
  status: z.enum(["draft", "applied"]).default("draft"),
  createdAt: z.string().min(1),
});
export type TeamMeeting = z.infer<typeof TeamMeetingSchema>;

export const TeamCooperationDocumentSchema = z.object({
  version: z.literal(1).default(1),
  projectId: z.string().min(1).optional(),
  activePersonId: z.string().min(1).default(LOCAL_SELF_PERSON_ID),
  roster: z.array(TeamPersonSchema).default([]),
  collab: z.array(TeamCollabNodeSchema).default([]),
  handoffs: z.array(TeamHandoffSchema).default([]),
  decisions: z.array(TeamDecisionSchema).default([]),
  acceptances: z.array(TeamAcceptanceSchema).default([]),
  ideas: z.array(TeamIdeaSchema).default([]),
  meetings: z.array(TeamMeetingSchema).default([]),
  updatedAt: z.string().default(() => new Date().toISOString()),
});
export type TeamCooperationDocument = z.infer<typeof TeamCooperationDocumentSchema>;

export const TeamSnapshotSchema = z.object({
  activePersonId: z.string().min(1),
  roster: z.array(TeamPersonSchema),
  collab: z.array(TeamCollabNodeSchema),
  handoffs: z.array(TeamHandoffSchema),
  decisions: z.array(TeamDecisionSchema),
  acceptances: z.array(TeamAcceptanceSchema),
  ideas: z.array(TeamIdeaSchema),
  meetings: z.array(TeamMeetingSchema),
  updatedAt: z.string(),
});
export type TeamSnapshot = z.infer<typeof TeamSnapshotSchema>;

export const UpsertTeamPersonInputSchema = z.object({
  id: z.string().min(1).optional(),
  displayName: z.string().trim().min(1),
  emails: z.array(z.string()).optional(),
  gitAuthors: z.array(z.string()).optional(),
  roleTags: z
    .array(z.enum(["frontend", "backend", "agent", "design", "manager"]))
    .optional(),
  departmentId: z.string().optional(),
  managerId: z.string().optional(),
  githubLogin: z.string().optional(),
  isAgent: z.boolean().optional(),
});
export type UpsertTeamPersonInput = z.infer<typeof UpsertTeamPersonInputSchema>;

export const EndWorkInputSchema = z.object({
  summary: z.string().optional(),
  nextSteps: z.array(z.string()).optional(),
  blocked: z.array(z.object({ detail: z.string() })).optional(),
  toPersonId: z.string().optional(),
  importantContext: z.string().optional(),
  nodeId: z.string().optional(),
});
export type EndWorkInput = z.infer<typeof EndWorkInputSchema>;

export const CreateDecisionInputSchema = z.object({
  title: z.string().trim().min(1),
  date: z.string().min(1),
  participantPersonIds: z.array(z.string()).default([]),
  choice: z.string().min(1),
  reasons: z.array(z.string()).default([]),
  alternativesConsidered: z.array(z.string()).default([]),
  rejectedBecause: z.string().optional(),
  relatedNodeIds: z.array(z.string()).default([]),
});
export type CreateDecisionInput = z.infer<typeof CreateDecisionInputSchema>;

export const UpdateDecisionInputSchema = z.object({
  id: z.string().min(1),
  title: z.string().optional(),
  date: z.string().optional(),
  participantPersonIds: z.array(z.string()).optional(),
  choice: z.string().optional(),
  reasons: z.array(z.string()).optional(),
  alternativesConsidered: z.array(z.string()).optional(),
  rejectedBecause: z.string().optional(),
  relatedNodeIds: z.array(z.string()).optional(),
});
export type UpdateDecisionInput = z.infer<typeof UpdateDecisionInputSchema>;

export const CreateIdeaInputObjectSchema = z.object({
  rawText: z.string().trim().min(1),
  relatedNodeIds: z.array(z.string()).optional(),
  problem: z.string().optional(),
  proposedSolution: z.string().optional(),
  potentialBenefit: z.string().optional(),
});
export type CreateIdeaInputObject = z.infer<typeof CreateIdeaInputObjectSchema>;

export type CreateIdeaInput = string | CreateIdeaInputObject;

export const ContinueHandoffResultSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("ok"),
      snapshot: TeamSnapshotSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("needs_overwrite_confirm"),
      handoffId: z.string().min(1),
      snapshot: TeamSnapshotSchema,
    })
    .strict(),
]);
export type ContinueHandoffResult = z.infer<typeof ContinueHandoffResultSchema>;

export const ImportMeetingNotesResultSchema = z.object({
  snapshot: TeamSnapshotSchema,
  meetingDraft: TeamMeetingSchema,
});
export type ImportMeetingNotesResult = z.infer<typeof ImportMeetingNotesResultSchema>;

/* ---------- Collaboration chat persistence ---------- */

export const CollaborationChatThreadKindSchema = z.enum([
  "dm",
  "channel",
  "work",
  "squad",
]);

export const CollaborationChatMessageKindSchema = z.enum([
  "text",
  "system",
  "task_card",
  "agent_event",
  "board_digest_proposal",
  "github_event",
]);

export const CollaborationChatTaskStatusSchema = z.enum([
  "draft",
  "queued",
  "running",
  "review",
  "done",
  "cancelled",
]);

export const CollaborationChatThreadSchema = z.object({
  id: z.string().min(1),
  kind: CollaborationChatThreadKindSchema,
  title: z.string(),
  memberIds: z.array(z.string()).default([]),
  personId: z.string().optional(),
  agentId: z.string().optional(),
  channelId: z.string().optional(),
  notificationId: z.string().optional(),
  repoKey: z.string().optional(),
  squad: z
    .object({
      goal: z.string().optional(),
      memberIds: z.array(z.string()).default([]),
      linkedRepoKey: z.string().optional(),
    })
    .optional(),
  pinnedMessageId: z.string().optional(),
  unread: z.number().int().nonnegative().default(0),
  updatedAt: z.number(),
});
export type CollaborationChatThread = z.infer<typeof CollaborationChatThreadSchema>;

export const CollaborationChatMessageSchema = z.object({
  id: z.string().min(1),
  threadId: z.string().min(1),
  authorId: z.string().min(1),
  body: z.string(),
  createdAt: z.number(),
  kind: CollaborationChatMessageKindSchema.default("text"),
  status: z.enum(["sending", "sent", "failed"]).optional(),
  replyToId: z.string().optional(),
  reactions: z.record(z.string(), z.array(z.string())).optional(),
  taskId: z.string().optional(),
  cardTitle: z.string().optional(),
  proposalId: z.string().optional(),
  githubEvent: z.record(z.string(), z.unknown()).optional(),
});
export type CollaborationChatMessage = z.infer<typeof CollaborationChatMessageSchema>;

export const CollaborationChatTaskSchema = z.object({
  id: z.string().min(1),
  threadId: z.string().min(1),
  title: z.string(),
  body: z.string(),
  assigneeId: z.string().min(1),
  status: CollaborationChatTaskStatusSchema,
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type CollaborationChatTask = z.infer<typeof CollaborationChatTaskSchema>;

export const CollaborationChatDocumentSchema = z.object({
  version: z.literal(1).default(1),
  mode: z.enum(["mailbox", "chat"]).default("mailbox"),
  lens: z.enum(["repo", "org", "role", "agents", "direct"]).default("repo"),
  threads: z.array(CollaborationChatThreadSchema).default([]),
  messages: z.array(CollaborationChatMessageSchema).default([]),
  tasks: z.array(CollaborationChatTaskSchema).default([]),
  profiles: z.record(z.string(), z.unknown()).default({}),
  updatedAt: z.string().default(() => new Date().toISOString()),
});
export type CollaborationChatDocument = z.infer<typeof CollaborationChatDocumentSchema>;

export const CollaborationDirectoryAgentSchema = z.object({
  id: z.string().min(1),
  displayName: z.string().min(1),
  roleLabel: z.string().default("Agent"),
  departmentId: z.string().default("general"),
  departmentLabel: z.string().default("General"),
  responsibilities: z.string().default(""),
  boundaries: z.string().default(""),
  capabilities: z.string().default(""),
  taskTypes: z.string().default(""),
  installed: z.boolean().default(true),
});
export type CollaborationDirectoryAgent = z.infer<
  typeof CollaborationDirectoryAgentSchema
>;

export const CollaborationDirectorySchema = z.object({
  selfPersonId: z.string().min(1),
  people: z.array(TeamPersonSchema),
  agents: z.array(CollaborationDirectoryAgentSchema),
  departments: z
    .array(z.object({ id: z.string(), name: z.string() }))
    .default([]),
  repos: z
    .array(z.object({ key: z.string(), current: z.boolean().optional() }))
    .default([]),
  channels: z
    .array(
      z.object({
        id: z.string(),
        title: z.string(),
        kind: z.enum(["general", "role", "dept"]),
        repoKey: z.string().optional(),
        departmentId: z.string().optional(),
        roleTag: z
          .enum(["frontend", "backend", "agent", "design", "manager"])
          .optional(),
        memberIds: z.array(z.string()).default([]),
      }),
    )
    .default([]),
});
export type CollaborationDirectory = z.infer<typeof CollaborationDirectorySchema>;

export const CollaborationAgentTurnRequestSchema = z.object({
  projectId: z.string().min(1),
  threadId: z.string().min(1),
  agentId: z.string().min(1),
  message: z.string().trim().min(1),
  history: z
    .array(
      z.object({
        authorId: z.string(),
        body: z.string(),
        createdAt: z.number(),
      }),
    )
    .max(40)
    .default([]),
});
export type CollaborationAgentTurnRequest = z.infer<
  typeof CollaborationAgentTurnRequestSchema
>;

export const CollaborationAgentTurnResultSchema = z.object({
  agentId: z.string().min(1),
  threadId: z.string().min(1),
  body: z.string().min(1),
  status: z.enum(["ok", "error"]),
  error: z.string().optional(),
  answerId: z.string().optional(),
});
export type CollaborationAgentTurnResult = z.infer<
  typeof CollaborationAgentTurnResultSchema
>;

export function emptyTeamCooperationDocument(
  projectId?: string,
  nowIso = new Date().toISOString(),
): TeamCooperationDocument {
  const self: TeamPerson = {
    id: LOCAL_SELF_PERSON_ID,
    displayName: "You",
    emails: [],
    gitAuthors: [],
    roleTags: [],
    isSelf: true,
  };
  return {
    version: 1,
    projectId,
    activePersonId: LOCAL_SELF_PERSON_ID,
    roster: [self],
    collab: [],
    handoffs: [],
    decisions: [],
    acceptances: [],
    ideas: [],
    meetings: [],
    updatedAt: nowIso,
  };
}

export function emptyCollaborationChatDocument(
  nowIso = new Date().toISOString(),
): CollaborationChatDocument {
  return {
    version: 1,
    mode: "mailbox",
    lens: "repo",
    threads: [],
    messages: [],
    tasks: [],
    profiles: {},
    updatedAt: nowIso,
  };
}

export function teamSnapshotFromDocument(
  document: TeamCooperationDocument,
): TeamSnapshot {
  return {
    activePersonId: document.activePersonId,
    roster: document.roster,
    collab: document.collab,
    handoffs: document.handoffs,
    decisions: document.decisions,
    acceptances: document.acceptances,
    ideas: document.ideas,
    meetings: document.meetings,
    updatedAt: document.updatedAt,
  };
}
