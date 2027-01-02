/**
 * Frozen A4 surface shared with origin/agent Organization v2 backend.
 * Keep route / IPC / push-event names byte-aligned with:
 * - projectos/contracts/organization-v2.ts
 * - projectos/services/organization-v2/organization-v2-routes.ts
 * - projectos/contracts/api.ts LocalApi methods
 */

export const ORG_V2_HTTP_ROUTES = {
  organization: '/api/organization-v2/organization',
  pods: '/api/organization-v2/pods',
  blueprints: '/api/organization-v2/blueprints',
  clones: '/api/organization-v2/clones',
  clonesCreate: '/api/organization-v2/clones/create',
  clonesFork: '/api/organization-v2/clones/fork',
  charterResolve: '/api/organization-v2/charter/resolve',
  charterPromote: '/api/organization-v2/charter/promote',
  steer: '/api/organization-v2/steer',
  decisions: '/api/organization-v2/decisions',
  decisionsResolve: '/api/organization-v2/decisions/resolve',
  blackboard: '/api/organization-v2/blackboard',
  artifactsDeliver: '/api/organization-v2/artifacts/deliver',
  artifactsUpsert: '/api/organization-v2/artifacts/upsert',
  gatesRun: '/api/organization-v2/gates/run',
  gatesUpsert: '/api/organization-v2/gates/upsert',
  warRooms: '/api/organization-v2/war-rooms',
  warRoomsArchive: '/api/organization-v2/war-rooms/archive',
  budgetUsage: '/api/organization-v2/budget/usage',
  briefing: '/api/organization-v2/briefing',
  eventsRecent: '/api/organization-v2/events/recent',
} as const

export const ORG_V2_IPC_METHODS = {
  getOrganizationV2: 'getOrganizationV2',
  listOrganizationV2Pods: 'listOrganizationV2Pods',
  listOrganizationV2Blueprints: 'listOrganizationV2Blueprints',
  listOrganizationV2Clones: 'listOrganizationV2Clones',
  createOrganizationV2Clone: 'createOrganizationV2Clone',
  forkOrganizationV2Clone: 'forkOrganizationV2Clone',
  resolveOrganizationV2Charter: 'resolveOrganizationV2Charter',
  steerOrganizationV2Clone: 'steerOrganizationV2Clone',
  listOrganizationV2DecisionCards: 'listOrganizationV2DecisionCards',
  resolveOrganizationV2DecisionCard: 'resolveOrganizationV2DecisionCard',
  publishOrganizationV2Blackboard: 'publishOrganizationV2Blackboard',
  deliverOrganizationV2Artifact: 'deliverOrganizationV2Artifact',
  runOrganizationV2VerificationGate: 'runOrganizationV2VerificationGate',
  createOrganizationV2WarRoom: 'createOrganizationV2WarRoom',
  archiveOrganizationV2WarRoom: 'archiveOrganizationV2WarRoom',
  recordOrganizationV2BudgetUsage: 'recordOrganizationV2BudgetUsage',
  getOrganizationV2ExecutiveBriefing: 'getOrganizationV2ExecutiveBriefing',
  streamOrganizationV2Events: 'streamOrganizationV2Events',
} as const

export const ORG_V2_IPC_EVENT_CHANNELS = {
  event: 'projectos:organizationV2Event',
  subscribe: 'projectos:organizationV2EventsSubscribe',
  unsubscribe: 'projectos:organizationV2EventsUnsubscribe',
} as const

/** Exact push event type strings from ORG_V2_PUSH_EVENT_TYPES. */
export const ORG_V2_PUSH_EVENT_TYPES = [
  'clone.status',
  'clone.tool_log',
  'clone.spawned',
  'steering.ack',
  'decision.upsert',
  'blackboard.upsert',
  'blackboard.update',
  'gate.status',
  'war_room.status',
  'budget.warning',
  'budget.alert',
] as const

export type OrgV2PushEventTypeName = (typeof ORG_V2_PUSH_EVENT_TYPES)[number]

export const ORG_V2_PUSH_EVENT_ALIASES = {
  /** Backend may twin-publish blackboard.update alongside upsert. */
  blackboardUpdate: 'blackboard.update',
  blackboardUpsert: 'blackboard.upsert',
  budgetWarning: 'budget.warning',
  budgetAlert: 'budget.alert',
} as const
