import type {
  AgentWiringOverride,
  IntentEdgeKind,
  IntentEdgePort,
  IntentGraph,
  IntentGraphEdge,
  IntentGraphNode,
  LoopAgentConfigPort,
  LoopAuthoringFocus,
  LoopComposerMode,
  LoopCompileResult,
  LoopConfigRef,
  LoopGoalClarificationAnswer,
  LoopGraphDocument,
  LoopGraphHead,
  LoopGraphPreset,
  LoopDutyChecklistMutateOp,
  LoopDutyItemStatus,
  LoopHitlAnswer,
  LoopLayerColorKey,
  LoopPaletteItem,
  LoopSatelliteKind,
  LoopSpec,
  LoopTaskMaterial,
  LoopWiringListMember,
  LoopWorkGroup,
  LoopWorkGroupCollaborationMode,
  LoopWorkGroupPort,
  LoopWorkGroupStaffingProposal,
} from '@contracts/index'
import {
  computeLoopWorkGroupFrameBounds,
  configPortForSatelliteKind,
  createLoopWorkGroupId,
  createLoopLayerId,
  createLoopWorkGroupStaffingProposalId,
  createNodeFromPaletteItem,
  dutyItemsFromPrompt,
  defaultEmptyLoopWorkGroupFrame,
  LOOP_LAYER_LIMIT,
  LOOP_WORK_GROUP_SUPERVISOR_LISTING_ID,
  LOOP_WORK_GROUP_SUPERVISOR_PALETTE_ID,
  nextLoopLayerColorKey,
  nextLoopLayerTitle,
  pruneLoopLayerMembers,
  estimateWorkGroupMemberChipSize,
  getIntentGraphCompileIssues,
  getLoopDepartmentTemplate,
  getLoopGraphPreset,
  getLoopPaletteItem,
  hasDutyAssignment,
  isLoopDepartmentPaletteItem,
  loopPaletteAgentListingId,
  isConfigNode,
  isIntentGraphReadyForCompile,
  isNestedWorkGroupInteriorNode,
  isLoopDepartmentWorkGroup,
  isWorkGroupEndpoint,
  isWorkGroupInteriorNode,
  isWorkGroupSurfaceAgent,
  layoutWorkGroupMemberMatrix,
  listWorkGroupSurfaceAgentIds,
  LOOP_WORK_GROUP_LIMITS,
  LOOP_WORK_GROUP_PADDING,
  LOOP_WORK_GROUP_TITLE_BAR_HEIGHT,
  mergeSupervisorDuties,
  applyLoopWorkGroupTaskTitle,
  LOOP_WORK_GROUP_UNTITLED_TASK,
  suggestIntentEdgeKind,
  suggestSpecialistPaletteFromNeed,
  withArchitectureDefaults,
} from '@contracts/index'
import {
  collectOrphanConfigNodeIds,
  collectOrphansAfterEdgeRemoval,
  expandWiringFromDefinition,
  resolveAgentWiring,
  type AgentWiringBase,
} from '../../../services/loop-agent-wiring'
import {
  appendWiringListMember,
  normalizeWiringLists,
  removeWiringListMember,
  type WiringListMemberKind,
} from '../../../services/loop-wiring-list'
import {
  decisionBranchKeyForPort,
  decisionBranchKindForNode,
  isDecisionBranchSourceNode,
} from '../components/LoopGraph/loopDecisionBranch'
import {
  nodeBoxSize,
  satelliteFollowAgentPatches,
} from '../components/LoopGraph/loopWiringVisuals'
import {
  applySemanticPositionsToNodes,
  layoutNodesSemantically,
  SEM_ORIGIN,
} from '../components/LoopGraph/semanticLayout'
import { buildPw7ContextMaterial } from '../../../services/loop-pw7-context-materials'
import {
  acknowledgeMaterialRereview,
  assessMaterialChangeImpact,
  writeMaterialRereviewEvidence,
  type MaterialRereviewWriteback,
} from '../../../services/loop-material-rereview'
import { create } from 'zustand'
import { useChatSessionStore } from './chatSessionStore'
import {
  buildLoopAuthoringPromptFromMessages,
  findLoopAuthoringTarget,
  newLoopEntityId,
  type LoopAuthoringTarget,
} from './loopAuthoring'
import { useWorkbenchStore } from './workbenchStore'

const PERSIST_DEBOUNCE_MS = 400
const UNTITLED_NODE = 'Untitled'

export type LoopPhase = 'draw' | 'review' | 'run'

/**
 * Draw-canvas Agent wiring presentation:
 * - `full`: Model / MCP / Skill satellites + provides edges visible
 * - `compact`: hide satellites & provides edges; keep Agent strip icon buttons
 */
export type LoopWiringViewMode = 'full' | 'compact'

const WIRING_VIEW_MODE_STORAGE_KEY = 'projectos.loopGraph.wiringViewMode'

function readWiringViewMode(): LoopWiringViewMode {
  try {
    const raw = sessionStorage.getItem(WIRING_VIEW_MODE_STORAGE_KEY)
    if (raw === 'compact' || raw === 'full') return raw
  } catch {
    /* ignore */
  }
  return 'full'
}

function writeWiringViewMode(mode: LoopWiringViewMode): void {
  try {
    sessionStorage.setItem(WIRING_VIEW_MODE_STORAGE_KEY, mode)
  } catch {
    /* ignore */
  }
}

/** Mutual-exclusive bookmark sheet above the goal composer. */
export type LoopComposerSheet = 'none' | 'flow' | 'context' | 'clarify'

/**
 * Authoring engine for the user prompt entry.
 * - provider (default): LocalApi → ModelGateway (useProvider:true); fails closed if unconfigured
 * - rules: explicit heuristic / non-AI path (useProvider:false); must be user-selected
 */
export type LoopAuthoringEngine = 'provider' | 'rules'

function sheetAfterAskTurn(document: LoopGraphDocument): LoopComposerSheet {
  const needsClarify = document.draftGoalContext?.openQuestions.some(
    (question) => !question.answer?.trim(),
  )
  return needsClarify ? 'clarify' : 'flow'
}

export type LoopDeleteTarget =
  | { type: 'node'; id: string }
  | { type: 'edge'; id: string }

export type SemanticLayoutActionOptions = {
  /** Measured diamond AABBs from the canvas, so layout centers match render. */
  diamondBoxes?: Record<string, { width: number; height: number }>
}

/**
 * Drop manual port pins on workflow edges between re-laid-out nodes so port
 * assignment picks sides for the new geometry.
 */
function clearWorkflowPortPins(
  edges: IntentGraph['edges'],
  movedIds: ReadonlySet<string>,
): IntentGraph['edges'] {
  return edges.map((edge) => {
    if (edge.kind === 'provides') return edge
    if (!movedIds.has(edge.source) || !movedIds.has(edge.target)) return edge
    if (
      edge.sourcePort == null &&
      edge.targetPort == null &&
      edge.sourcePortIndex == null &&
      edge.targetPortIndex == null
    ) {
      return edge
    }
    const {
      sourcePort: _sp,
      targetPort: _tp,
      sourcePortIndex: _spi,
      targetPortIndex: _tpi,
      ...rest
    } = edge
    return rest
  })
}

interface LoopGraphStore {
  heads: LoopGraphHead[]
  activeLoopId: string | null
  document: LoopGraphDocument | null
  phase: LoopPhase
  /** Agent wiring satellite visibility on the Intent canvas. */
  wiringViewMode: LoopWiringViewMode
  compileResult: LoopCompileResult | null
  loading: boolean
  saving: boolean
  error: string | null
  connectingFromId: string | null
  pendingDelete: LoopDeleteTarget | null
  applying: boolean
  composerDraft: string
  composerSheet: LoopComposerSheet
  authoringBusy: boolean
  /**
   * Bumped by cancelAuthoring so in-flight authoring responses are ignored
   * after the user stops from the composer.
   */
  authoringEpoch: number
  /** Default provider; rules only when user explicitly selects. */
  authoringEngine: LoopAuthoringEngine
  /** Canvas selection for AI Edit context (DutyCard / Overlay). */
  canvasSelectedNodeId: string | null
  /** Canvas edge selection for focused transfer-description Edit. */
  canvasSelectedEdgeId: string | null
  /**
   * Focused Edit target (node duty / edge transfer). Set by canvas click;
   * drives composer mode + provider scoping.
   */
  authoringFocus: LoopAuthoringFocus | null
  /** Bumped when beginFocusedEdit wants the composer textarea focused. */
  composerFocusNonce: number
  /**
   * Whether the goal prompt dock is pulled out. Collapsed by default so the
   * canvas uses more vertical space; expands on focus / user pull.
   */
  composerPromptOpen: boolean
  setComposerPromptOpen: (open: boolean) => void
  /** Selected Agent Work Group frame on the Draw canvas. */
  selectedWorkGroupId: string | null
  /**
   * When set, the matching L1 frame should open task-title editing
   * (used right after placing a work group / department).
   */
  pendingWorkGroupTaskEditId: string | null
  requestWorkGroupTaskEdit: (workGroupId: string | null) => void
  /** Selected visual stage layer (frontend-only). */
  selectedLayerId: string | null
  /**
   * When set, the Draw canvas drills into that work group's secondary (L2) graph:
   * Agents + interior Action/Logic/Human collaboration nodes.
   */
  focusedWorkGroupId: string | null

  loadForWorkspace: () => Promise<void>
  clear: () => void
  setPhase: (phase: LoopPhase) => void
  setWiringViewMode: (mode: LoopWiringViewMode) => void
  enterWorkGroupGraph: (workGroupId: string) => void
  exitWorkGroupGraph: () => void
  selectLoop: (loopId: string) => Promise<void>
  createLoop: (title?: string) => Promise<string | null>
  deleteLoop: (loopId: string) => Promise<boolean>
  updateDraft: (draft: IntentGraph, title?: string) => void
  schedulePersist: () => void
  persistNow: () => Promise<void>
  setConnectingFrom: (nodeId: string | null) => void
  setPendingDelete: (target: LoopDeleteTarget | null) => void
  setComposerDraft: (value: string) => void
  setCanvasSelectedNodeId: (nodeId: string | null) => void
  setCanvasSelectedEdgeId: (edgeId: string | null) => void
  /**
   * Select a node/edge for focused Edit planning: switch composer to edit,
   * set focus context, and request textarea focus.
   */
  beginFocusedEdit: (focus: LoopAuthoringFocus) => Promise<void>
  clearAuthoringFocus: () => void
  setSelectedWorkGroupId: (workGroupId: string | null) => void
  setSelectedLayerId: (layerId: string | null) => void
  /** Create a visual stage layer from member node ids (no layout change). */
  createLayerFromMembers: (memberNodeIds: string[]) => string | null
  renameLayer: (layerId: string, title: string) => void
  setLayerColor: (layerId: string, colorKey: LoopLayerColorKey) => void
  setLayerMembers: (layerId: string, memberNodeIds: string[]) => void
  dissolveLayer: (layerId: string) => void
  setAuthoringEngine: (engine: LoopAuthoringEngine) => void
  /** Create an empty dashed work-group frame at canvas origin (no members). */
  createWorkGroupAt: (position: { x: number; y: number }) => string | null
  /**
   * Empty work group + seeded Supervisor (coordinator). Used by palette
   * `workgroup.create`.
   */
  createWorkGroupWithSupervisorAt: (position: {
    x: number
    y: number
  }) => Promise<string | null>
  /** Ensure the coordinator node carries Supervisor staffing duties. */
  applySupervisorDutiesToNode: (nodeId: string) => void
  /**
   * Set the squad's task name. Persists `taskTitle` and recomputes display
   * `title` (department · task when applicable).
   */
  renameWorkGroup: (id: string, taskTitle: string) => void
  updateWorkGroup: (
    id: string,
    patch: {
      collaborationMode?: LoopWorkGroupCollaborationMode
      coordinatorNodeId?: string | null
      title?: string
      taskTitle?: string | null
      departmentTemplateId?: string | null
    },
  ) => void
  /**
   * Supervisor proposes admitting a specialist (pending until confirm).
   * Returns the proposal id, or null on failure.
   */
  proposeWorkGroupStaffing: (
    workGroupId: string,
    input: {
      reason: string
      suggestedPaletteItemId?: string
      suggestedAgentDefinitionId?: string
      suggestedTitle?: string
      requestedByNodeId?: string
    },
  ) => string | null
  /** Place the suggested specialist and join the work group. */
  confirmWorkGroupStaffingProposal: (
    workGroupId: string,
    proposalId: string,
  ) => Promise<string | null>
  dismissWorkGroupStaffingProposal: (
    workGroupId: string,
    proposalId: string,
  ) => void
  /** Join a specialist agent; returns false and sets error when rejected. */
  addNodeToWorkGroup: (workGroupId: string, nodeId: string) => boolean
  /**
   * Leave a work group. Optional `exitPosition` places the node in the same
   * store write as membership removal (avoids stale overlay patchDraft undoing
   * the remove + matrix reflow).
   */
  removeNodeFromWorkGroup: (
    nodeId: string,
    options?: { exitPosition?: { x: number; y: number } },
  ) => void
  /**
   * Pack L1 surface Agents into a rectangular matrix and hug the dashed frame.
   * Call after join/leave (or when a drag-out attempt snaps back inside).
   */
  reflowWorkGroupSurfaceLayout: (workGroupId: string) => void
  /**
   * L2 interior graph: TB semantic layout with full Loops Graph cards
   * (not L1 chips), and translate provides satellites by the same delta.
   */
  layoutWorkGroupInteriorGraph: (
    workGroupId: string,
    options?: SemanticLayoutActionOptions,
  ) => void
  /**
   * L1 Draw: collapse work groups to composite nodes, then TB semantic layout.
   * When focused on L2, delegates to {@link layoutWorkGroupInteriorGraph}.
   */
  layoutDraftSemantically: (options?: SemanticLayoutActionOptions) => void
  dissolveWorkGroup: (workGroupId: string) => void
  moveWorkGroup: (workGroupId: string, delta: { dx: number; dy: number }) => void
  createWorkGroupFromSelection: (nodeIds: string[]) => string | null
  /**
   * Talent / Workforce squad: place specialist agent nodes and wrap them in a work group.
   * Returns the new workGroupId, or null on failure.
   */
  placeTalentSquadAsWorkGroup: (
    members: Array<{
      agentDefinitionId: string
      title: string
      agentRole?: import('@contracts/index').LoopAgentRole
      wiringBase?: AgentWiringBase | null
    }>,
    position: { x: number; y: number },
  ) => Promise<string | null>
  /**
   * Built-in department: place curated specialist agents and wrap them in a
   * titled work group. Returns the new workGroupId, or null on failure.
   */
  placeDepartmentWorkGroup: (
    departmentPaletteId: string,
    position: { x: number; y: number },
  ) => Promise<string | null>
  /** Open a sheet, or collapse it if already open (bookmark toggle). */
  toggleComposerSheet: (sheet: Exclude<LoopComposerSheet, 'none'>) => void
  setComposerSheet: (sheet: LoopComposerSheet) => void
  setComposerMode: (mode: LoopComposerMode) => Promise<void>
  sendAuthoringTurn: (options?: {
    prompt?: string
    mode?: LoopComposerMode
  }) => Promise<void>
  /** Soft-cancel in-flight authoring: settles busy UI; late responses are ignored. */
  cancelAuthoring: () => void
  answerGoalClarification: (answers: LoopGoalClarificationAnswer[]) => Promise<void>
  cancelGoalClarification: () => Promise<void>
  confirmGoalContext: () => Promise<void>
  acceptGraphEditOffer: () => Promise<void>
  dismissGraphEditOffer: () => Promise<void>
  undoDraft: () => Promise<void>
  redoDraft: () => Promise<void>
  beginAuthorNode: (position: { x: number; y: number }) => Promise<string | null>
  beginAuthorNodeFromPalette: (
    paletteItemId: string,
    position: { x: number; y: number },
    options?: {
      agentDefinitionId?: string | null
      title?: string
      agentRole?: import('@contracts/index').LoopAgentRole
      configRef?: LoopConfigRef
      wiringBase?: AgentWiringBase | null
    },
  ) => Promise<string | null>
  setNodeAgentDefinition: (
    nodeId: string,
    agentDefinitionId: string | null,
    options?: {
      title?: string
      wiringBase?: AgentWiringBase | null
      /** Prefill Loop duty role from Template suggestion (optional). */
      agentRole?: import('@contracts/index').LoopAgentRole
    },
  ) => void
  /** Expand Model/Skill/MCP/Memory satellites from a Definition (or clear prior orphans). */
  expandAgentWiring: (
    agentNodeId: string,
    base: AgentWiringBase,
    options?: { replaceExistingProvides?: boolean },
  ) => void
  setAgentWiringOverride: (
    nodeId: string,
    override: AgentWiringOverride | null,
  ) => void
  beginAuthorConfigSatellite: (input: {
    satelliteKind: LoopSatelliteKind
    configRef?: LoopConfigRef
    title?: string
    position: { x: number; y: number }
    wireToAgentId?: string
  }) => Promise<string | null>
  updateConfigSatellite: (
    nodeId: string,
    patch: { title?: string; configRef?: LoopConfigRef },
  ) => void
  /**
   * Collapse MCP/Skills past the threshold into list satellites (and expand
   * back when ≤ threshold). Used on open + after wiring mutations.
   */
  normalizeWiringListsNow: () => boolean
  /** Append a member into an mcp_list / skill_list, then normalize. */
  appendWiringListMember: (
    listNodeId: string,
    member: LoopWiringListMember,
  ) => boolean
  /** Remove a member from a wiring list, then normalize (empty → delete). */
  removeWiringListMember: (listNodeId: string, memberId: string) => boolean
  /** Write current canvas wiring into the bound Workforce Agent definition (confirm first in UI). */
  applyWiringToAgentDefinition: (agentNodeId: string) => Promise<boolean>
  /** Create a new Workforce Agent from current canvas wiring and bind this node. */
  saveWiringAsNewAgent: (
    agentNodeId: string,
    options?: { displayName?: string },
  ) => Promise<string | null>
  applyLoopPreset: (presetId: string) => Promise<boolean>
  beginAuthorEdge: (
    source: string,
    target: string,
    ports?: {
      sourcePort?: IntentEdgePort
      targetPort?: IntentEdgePort
      sourcePortIndex?: number
      targetPortIndex?: number
      configPort?: LoopAgentConfigPort
      kind?: IntentEdgeKind
      /** Boundary port when source or target is a LoopWorkGroup id. */
      workGroupPort?: LoopWorkGroupPort
    },
  ) => Promise<string | null>
  applyAuthoringFromActiveSession: (options?: {
    edgeKind?: IntentEdgeKind
  }) => Promise<boolean>
  refineAuthoringTarget: (target: LoopDeleteTarget) => Promise<void>
  removeAuthoringTarget: (target: LoopDeleteTarget) => Promise<void>
  getAuthoringTargetForActiveSession: () => LoopAuthoringTarget | null
  suggestEdgeKindForActiveSession: () => IntentEdgeKind | null
  compile: () => Promise<void>
  approve: (spec?: LoopSpec) => Promise<void>
  /** Draft materials for the next manual start (not definition authoring). */
  runMaterials: LoopTaskMaterial[]
  runBranch: string
  preflightResult: {
    ok: boolean
    canStart: boolean
    items: Array<{
      id: string
      severity: 'blocker' | 'warning' | 'info'
      code: string
      message: string
      nodeId?: string
      materialId?: string
    }>
  } | null
  preflightBusy: boolean
  setRunBranch: (branch: string) => void
  addRunMaterial: (material: LoopTaskMaterial) => void
  replaceRunMaterial: (materialId: string, material: LoopTaskMaterial) => void
  removeRunMaterial: (materialId: string) => void
  clearRunMaterials: () => void
  /** Persist staging materials/branch into document.taskPack without touching draft. */
  persistTaskPackStaging: () => void
  /** TM-8: human acknowledged material re-review — clears start blocker. */
  acknowledgeMaterialRereview: () => void
  runPreflight: () => Promise<void>
  startRun: () => Promise<void>
  /** Poll armed schedules and createRun when due. */
  fireDueSchedules: () => Promise<void>
  /** Product entry: switch to Run with saved-flow taskPack materials restored. */
  openSavedFlowForRun: () => void
  /** PW-7: add Issue/PR/code/error context material from a real product entry. */
  addPw7ContextMaterial: (input: {
    kind: 'issue' | 'pull_request' | 'code_selection' | 'error_context'
    title: string
    body?: string
    ref?: string
    bindingNodeIds?: string[]
  }) => void
  pauseRun: () => Promise<void>
  resumeRun: () => Promise<void>
  advanceRun: () => Promise<void>
  resolveHitl: (answers: LoopHitlAnswer[]) => Promise<void>
  patchDutyProgress: (
    nodeId: string,
    itemId: string,
    status: LoopDutyItemStatus,
  ) => Promise<void>
  mutateDutyChecklist: (
    nodeId: string,
    mutate: LoopDutyChecklistMutateOp,
  ) => Promise<void>
  restoreFromCheckpoint: (instanceId: string) => Promise<void>
  deriveDraftFromRun: (instanceId: string) => Promise<void>
  refreshRunHistory: () => Promise<void>
  runHistory: Array<{
    id: string
    status: string
    specVersion: string
    startedAt: string
    completedAt?: string
    round: number
    errorMessage?: string
  }>
  /** Desktop recover/settle surface: persisted offline event queue entries. */
  offlineEventQueue: Array<{
    dedupeKey: string
    loopId: string
    eventId: string
    eventType: string
    status: string
    enqueuedAt: string
    lastError?: string
  }>
  /** Connector ops queued for async settle across this loop's instances. */
  pendingConnectorOps: Array<{
    instanceId: string
    nodeId: string
    vendorId: string
    displayName: string
    capabilityId: string
    queuedAt: string
    dispatchState?: string
    implStatus: string
    liveStatus: string
    risk?: string
  }>
  /** Last settle result per instance id (redacted; no secrets). */
  connectorSettleResults: Record<
    string,
    { ok: boolean; code?: string; message: string; at: string }
  >
  recoverBusy: boolean
  /** Last startup/reopen/manual offline auto-settle summary (UI poll). */
  offlineAutoSettleSummary: import('../../../contracts/api').LoopOfflineAutoSettleSummary | null
  /** Non-blocking top bar dismissed until next non-silent summary. */
  offlineAutoSettleBarDismissed: boolean
  /** When set, Recover panel focuses these auto-settle item ids. */
  recoverSettleFocusItemIds: string[]
  /** Reload the offline queue + pending connector ops for the active loop. */
  refreshRecoverState: () => Promise<void>
  /** Poll getLastLoopOfflineAutoSettleSummary after workspace open / hydration. */
  hydrateOfflineAutoSettleSummary: () => Promise<void>
  /** Dismiss the non-blocking offline auto-settle bar. */
  dismissOfflineAutoSettleBar: () => void
  /** Jump to Recover panel focused on failed/conflict/pending auto-settle items. */
  openRecoverSettleFromAutoSettleBar: () => void
  /** Single-item retry: re-run recoverAndSettle (manual). */
  retryOfflineAutoSettleItem: (itemId: string) => Promise<void>
  /** Single-item skip: mark skipped in summary snapshot. */
  skipOfflineAutoSettleItem: (itemId: string) => Promise<void>
  /** Recover + drain persisted offline events (loopback; not live push). */
  drainOfflineQueue: () => Promise<void>
  /** Settle one pending connector op through the loopback settle path. */
  settleConnectorOp: (instanceId: string) => Promise<void>
  linkActiveSession: () => Promise<void>
  unlinkSession: (sessionId: string) => Promise<void>
}

let persistTimer: ReturnType<typeof setTimeout> | null = null

function patchDraftDocument(
  document: LoopGraphDocument,
  draft: IntentGraph,
): LoopGraphDocument {
  // Keep pending AI offer after manual revision bumps so UI can mark it stale
  // (data-loop-graph-edit-offer-stale) and Accept is disabled; server still
  // rejects mismatched baseRevision if Accept is forced.
  return {
    ...document,
    draft,
    updatedAt: new Date().toISOString(),
  }
}

/**
 * Bind a silent authoring chat session to a new node/edge.
 * Does not open the AI Chat sidebar — canvas create (palette drag / right-click)
 * should leave the chat panel alone. Pass `openPanel: true` only for explicit
 * "refine in chat" entry points.
 */
async function ensureAuthoringSession(options?: {
  openPanel?: boolean
}): Promise<string | null> {
  const sessionId = await useChatSessionStore
    .getState()
    .createSession({ seedWelcome: false, chatMode: 'ask' })
  if (options?.openPanel) {
    useWorkbenchStore.getState().setRightPanelOpen(true)
  }
  return sessionId || null
}

async function archiveAuthoringSession(sessionId: string | undefined): Promise<void> {
  if (!sessionId) return
  await useChatSessionStore.getState().setArchived(sessionId, true)
}

function isSpecialistAgentNode(node: IntentGraphNode): boolean {
  if (isConfigNode(node)) return false
  if ((node.type ?? 'agent') !== 'agent') return false
  return Boolean(node.agentDefinitionId)
}

function scrubNodesFromWorkGroups(
  workGroups: LoopWorkGroup[] | undefined,
  removeIds: Set<string>,
): LoopWorkGroup[] {
  if (!workGroups?.length || removeIds.size === 0) return workGroups ?? []
  const now = new Date().toISOString()
  return workGroups.map((group) => {
    const memberNodeIds = group.memberNodeIds.filter((id) => !removeIds.has(id))
    if (memberNodeIds.length === group.memberNodeIds.length) {
      if (group.coordinatorNodeId && removeIds.has(group.coordinatorNodeId)) {
        return { ...group, coordinatorNodeId: undefined, updatedAt: now }
      }
      return group
    }
    const coordinatorNodeId =
      group.coordinatorNodeId && memberNodeIds.includes(group.coordinatorNodeId)
        ? group.coordinatorNodeId
        : undefined
    return {
      ...group,
      memberNodeIds,
      coordinatorNodeId,
      updatedAt: now,
    }
  })
}

export const useLoopGraphStore = create<LoopGraphStore>((set, get) => ({
  heads: [],
  activeLoopId: null,
  document: null,
  phase: 'draw',
  wiringViewMode: readWiringViewMode(),
  compileResult: null,
  loading: false,
  saving: false,
  error: null,
  connectingFromId: null,
  pendingDelete: null,
  applying: false,
  composerDraft: '',
  composerSheet: 'none',
  authoringBusy: false,
  authoringEpoch: 0,
  runMaterials: [],
  runBranch: '',
  preflightResult: null,
  preflightBusy: false,
  authoringEngine: 'provider',
  canvasSelectedNodeId: null,
  canvasSelectedEdgeId: null,
  authoringFocus: null,
  composerFocusNonce: 0,
  composerPromptOpen: false,
  setComposerPromptOpen: (open) => set({ composerPromptOpen: open }),
  selectedWorkGroupId: null,
  pendingWorkGroupTaskEditId: null,
  requestWorkGroupTaskEdit: (workGroupId) =>
    set({ pendingWorkGroupTaskEditId: workGroupId }),
  selectedLayerId: null,
  focusedWorkGroupId: null,
  runHistory: [],
  offlineEventQueue: [],
  pendingConnectorOps: [],
  connectorSettleResults: {},
  recoverBusy: false,
  offlineAutoSettleSummary: null,
  offlineAutoSettleBarDismissed: false,
  recoverSettleFocusItemIds: [],

  clear: () => {
    if (persistTimer) {
      clearTimeout(persistTimer)
      persistTimer = null
    }
    set({
      heads: [],
      activeLoopId: null,
      document: null,
      phase: 'draw',
      // Keep wiringViewMode — session preference, not loop document state.
      compileResult: null,
      loading: false,
      saving: false,
      error: null,
      connectingFromId: null,
      pendingDelete: null,
      applying: false,
      runHistory: [],
      offlineEventQueue: [],
      pendingConnectorOps: [],
      connectorSettleResults: {},
      recoverBusy: false,
      offlineAutoSettleSummary: null,
      offlineAutoSettleBarDismissed: false,
      recoverSettleFocusItemIds: [],
      composerDraft: '',
      composerSheet: 'none',
      authoringBusy: false,
      authoringEpoch: 0,
      authoringEngine: 'provider',
      canvasSelectedNodeId: null,
      canvasSelectedEdgeId: null,
      authoringFocus: null,
      composerFocusNonce: 0,
      composerPromptOpen: false,
      selectedWorkGroupId: null,
      pendingWorkGroupTaskEditId: null,
      selectedLayerId: null,
      focusedWorkGroupId: null,
      runMaterials: [],
      runBranch: '',
      preflightResult: null,
      preflightBusy: false,
    })
  },

  setPhase: (phase) => set({ phase }),

  setWiringViewMode: (mode) => {
    writeWiringViewMode(mode)
    set({ wiringViewMode: mode })
  },

  enterWorkGroupGraph: (workGroupId) => {
    const current = get().document
    const exists = (current?.draft.workGroups ?? []).some(
      (group) => group.id === workGroupId,
    )
    if (!exists) {
      set({ error: 'Work group not found' })
      return
    }
    set({
      focusedWorkGroupId: workGroupId,
      selectedWorkGroupId: workGroupId,
      connectingFromId: null,
      error: null,
    })
    // Expand L1 chip matrix into full Loops Graph node cards for L2 editing.
    get().layoutWorkGroupInteriorGraph(workGroupId)
  },

  exitWorkGroupGraph: () => {
    const focused = get().focusedWorkGroupId
    set({ focusedWorkGroupId: null, connectingFromId: null })
    // Restore L1 compact chip matrix for surface Agents.
    if (focused) {
      get().reflowWorkGroupSurfaceLayout(focused)
    }
  },

  setConnectingFrom: (nodeId) => set({ connectingFromId: nodeId }),

  setPendingDelete: (target) => set({ pendingDelete: target }),

  setComposerDraft: (value) => set({ composerDraft: value }),
  setCanvasSelectedNodeId: (nodeId) => set({ canvasSelectedNodeId: nodeId }),
  setCanvasSelectedEdgeId: (edgeId) => set({ canvasSelectedEdgeId: edgeId }),
  beginFocusedEdit: async (focus) => {
    if (get().authoringBusy) return
    const document = get().document
    if (!document) return
    if (focus.type === 'node') {
      if (!document.draft.nodes.some((node) => node.id === focus.id)) return
      set({
        authoringFocus: focus,
        canvasSelectedNodeId: focus.id,
        canvasSelectedEdgeId: null,
        selectedWorkGroupId: null,
        composerFocusNonce: get().composerFocusNonce + 1,
        composerPromptOpen: true,
        error: null,
      })
    } else {
      if (!document.draft.edges.some((edge) => edge.id === focus.id)) return
      set({
        authoringFocus: focus,
        canvasSelectedNodeId: null,
        canvasSelectedEdgeId: focus.id,
        selectedWorkGroupId: null,
        composerFocusNonce: get().composerFocusNonce + 1,
        composerPromptOpen: true,
        error: null,
      })
    }
    if (document.composerMode !== 'edit') {
      await get().setComposerMode('edit')
    }
  },
  clearAuthoringFocus: () =>
    set({
      authoringFocus: null,
      canvasSelectedEdgeId: null,
    }),
  setSelectedWorkGroupId: (workGroupId) =>
    set({
      selectedWorkGroupId: workGroupId,
      ...(workGroupId ? {} : { pendingWorkGroupTaskEditId: null }),
    }),
  setSelectedLayerId: (layerId) => set({ selectedLayerId: layerId }),

  createLayerFromMembers: (memberNodeIds) => {
    const current = get().document
    if (!current) return null
    if (get().phase !== 'draw') {
      set({ error: 'Layers can only be created while the loop is in draft' })
      return null
    }
    const unique = [...new Set(memberNodeIds)].filter((id) =>
      current.draft.nodes.some(
        (node) => node.id === id && !isConfigNode(node),
      ),
    )
    if (unique.length === 0) {
      set({ error: 'Select at least one node to create a stage layer' })
      return null
    }
    const existing = current.draft.layers ?? []
    if (existing.length >= LOOP_LAYER_LIMIT) {
      set({ error: `At most ${LOOP_LAYER_LIMIT} stage layers` })
      return null
    }
    const seq = (current.draft.layerSeq ?? 0) + 1
    const id = createLoopLayerId()
    const layer = {
      id,
      title: nextLoopLayerTitle(seq),
      colorKey: nextLoopLayerColorKey(existing),
      memberNodeIds: unique,
      createdAt: new Date().toISOString(),
    }
    const draft: IntentGraph = {
      ...current.draft,
      revision: current.draft.revision + 1,
      layers: [...existing, layer],
      layerSeq: seq,
    }
    set({
      document: patchDraftDocument(current, draft),
      selectedLayerId: id,
      selectedWorkGroupId: null,
      error: null,
    })
    get().schedulePersist()
    return id
  },

  renameLayer: (layerId, title) => {
    const current = get().document
    if (!current) return
    const nextTitle = title.trim().slice(0, 120)
    if (!nextTitle) return
    const draft: IntentGraph = {
      ...current.draft,
      revision: current.draft.revision + 1,
      layers: (current.draft.layers ?? []).map((layer) =>
        layer.id === layerId ? { ...layer, title: nextTitle } : layer,
      ),
    }
    set({ document: patchDraftDocument(current, draft), error: null })
    get().schedulePersist()
  },

  setLayerColor: (layerId, colorKey) => {
    const current = get().document
    if (!current) return
    const draft: IntentGraph = {
      ...current.draft,
      revision: current.draft.revision + 1,
      layers: (current.draft.layers ?? []).map((layer) =>
        layer.id === layerId ? { ...layer, colorKey } : layer,
      ),
    }
    set({ document: patchDraftDocument(current, draft), error: null })
    get().schedulePersist()
  },

  setLayerMembers: (layerId, memberNodeIds) => {
    const current = get().document
    if (!current) return
    const unique = [...new Set(memberNodeIds)].filter((id) =>
      current.draft.nodes.some(
        (node) => node.id === id && !isConfigNode(node),
      ),
    )
    if (unique.length === 0) {
      set({ error: 'A stage layer needs at least one node' })
      return
    }
    const draft: IntentGraph = {
      ...current.draft,
      revision: current.draft.revision + 1,
      layers: (current.draft.layers ?? []).map((layer) =>
        layer.id === layerId ? { ...layer, memberNodeIds: unique } : layer,
      ),
    }
    set({ document: patchDraftDocument(current, draft), error: null })
    get().schedulePersist()
  },

  dissolveLayer: (layerId) => {
    const current = get().document
    if (!current) return
    const draft: IntentGraph = {
      ...current.draft,
      revision: current.draft.revision + 1,
      layers: (current.draft.layers ?? []).filter((layer) => layer.id !== layerId),
    }
    set({
      document: patchDraftDocument(current, draft),
      selectedLayerId:
        get().selectedLayerId === layerId ? null : get().selectedLayerId,
      error: null,
    })
    get().schedulePersist()
  },
  setAuthoringEngine: (engine) => set({ authoringEngine: engine }),

  createWorkGroupAt: (position) => {
    const current = get().document
    if (!current) return null
    if (get().phase !== 'draw') {
      set({ error: 'Work groups can only be edited while the loop is in draft' })
      return null
    }
    const existing = current.draft.workGroups ?? []
    if (existing.length >= LOOP_WORK_GROUP_LIMITS.workGroupsPerDocument) {
      set({
        error: `At most ${LOOP_WORK_GROUP_LIMITS.workGroupsPerDocument} work groups are allowed`,
      })
      return null
    }
    const seq = (current.draft.workGroupSeq ?? 0) + 1
    const now = new Date().toISOString()
    const group: LoopWorkGroup = {
      id: createLoopWorkGroupId(),
      title: LOOP_WORK_GROUP_UNTITLED_TASK,
      memberNodeIds: [],
      collaborationMode: 'coordinator',
      origin: { x: position.x, y: position.y },
      createdAt: now,
      updatedAt: now,
    }
    const draft: IntentGraph = {
      ...current.draft,
      revision: current.draft.revision + 1,
      workGroups: [...existing, group],
      workGroupSeq: seq,
    }
    set({
      document: patchDraftDocument(current, draft),
      selectedWorkGroupId: group.id,
      pendingWorkGroupTaskEditId: group.id,
      selectedLayerId: null,
      canvasSelectedNodeId: null,
      error: null,
    })
    get().schedulePersist()
    return group.id
  },

  createWorkGroupWithSupervisorAt: async (position) => {
    const workGroupId = get().createWorkGroupAt(position)
    if (!workGroupId) return null
    // Bind builtin definition up front — Supervisor is not a marketplace listing,
    // so skipping catalog install avoids a failed join (no agentDefinitionId).
    const nodeId = await get().beginAuthorNodeFromPalette(
      LOOP_WORK_GROUP_SUPERVISOR_PALETTE_ID,
      {
        x: position.x + 24,
        y: position.y + 40,
      },
      {
        agentDefinitionId: `builtin:${LOOP_WORK_GROUP_SUPERVISOR_LISTING_ID}`,
        title: 'Supervisor',
        agentRole: 'planner',
      },
    )
    if (!nodeId) {
      get().dissolveWorkGroup(workGroupId)
      set({ error: 'Could not place Work Group Supervisor' })
      return null
    }
    get().applySupervisorDutiesToNode(nodeId)
    if (!get().addNodeToWorkGroup(workGroupId, nodeId)) {
      get().dissolveWorkGroup(workGroupId)
      set({ error: 'Could not add Supervisor to the work group' })
      return null
    }
    get().updateWorkGroup(workGroupId, {
      coordinatorNodeId: nodeId,
      collaborationMode: 'coordinator',
    })
    get().reflowWorkGroupSurfaceLayout(workGroupId)
    get().setSelectedWorkGroupId(workGroupId)
    return workGroupId
  },

  applySupervisorDutiesToNode: (nodeId) => {
    const current = get().document
    if (!current) return
    if (get().phase !== 'draw') return
    const node = current.draft.nodes.find((item) => item.id === nodeId)
    if (!node || node.type !== 'agent') return
    const dutyItems = mergeSupervisorDuties(node.dutyItems)
    const draft: IntentGraph = {
      ...current.draft,
      revision: current.draft.revision + 1,
      nodes: current.draft.nodes.map((item) =>
        item.id === nodeId
          ? {
              ...item,
              dutyItems,
              dutyEdited: true,
              agentRole: item.agentRole ?? 'planner',
            }
          : item,
      ),
    }
    set({
      document: patchDraftDocument(current, draft),
      error: null,
    })
    get().schedulePersist()
  },

  proposeWorkGroupStaffing: (workGroupId, input) => {
    const current = get().document
    if (!current) return null
    if (get().phase !== 'draw') {
      set({ error: 'Work groups can only be edited while the loop is in draft' })
      return null
    }
    const group = (current.draft.workGroups ?? []).find(
      (item) => item.id === workGroupId,
    )
    if (!group) {
      set({ error: 'Work group not found' })
      return null
    }
    const reason = input.reason.trim()
    if (!reason) {
      set({ error: 'Staffing proposal needs a reason' })
      return null
    }
    const suggestedPaletteItemId =
      input.suggestedPaletteItemId ??
      suggestSpecialistPaletteFromNeed(reason)
    if (
      !suggestedPaletteItemId &&
      !input.suggestedAgentDefinitionId
    ) {
      set({
        error:
          'Could not suggest a specialist — pick a curated agent or bind a definition',
      })
      return null
    }
    if (
      group.memberNodeIds.length >= LOOP_WORK_GROUP_LIMITS.membersPerGroup
    ) {
      set({
        error: `Work group "${group.title}" is at the member limit`,
      })
      return null
    }
    const pendingCount = (group.staffingProposals ?? []).filter(
      (item) => item.status === 'pending',
    ).length
    if (pendingCount >= 8) {
      set({ error: 'Too many pending staffing proposals' })
      return null
    }
    const now = new Date().toISOString()
    const proposal: LoopWorkGroupStaffingProposal = {
      id: createLoopWorkGroupStaffingProposalId(),
      status: 'pending',
      reason: reason.slice(0, 500),
      ...(suggestedPaletteItemId
        ? { suggestedPaletteItemId }
        : {}),
      ...(input.suggestedAgentDefinitionId
        ? { suggestedAgentDefinitionId: input.suggestedAgentDefinitionId }
        : {}),
      ...(input.suggestedTitle
        ? { suggestedTitle: input.suggestedTitle.slice(0, 120) }
        : suggestedPaletteItemId
          ? {
              suggestedTitle:
                getLoopPaletteItem(suggestedPaletteItemId)?.title ??
                undefined,
            }
          : {}),
      ...(input.requestedByNodeId
        ? { requestedByNodeId: input.requestedByNodeId }
        : group.coordinatorNodeId
          ? { requestedByNodeId: group.coordinatorNodeId }
          : {}),
      createdAt: now,
    }
    const draft: IntentGraph = {
      ...current.draft,
      revision: current.draft.revision + 1,
      workGroups: (current.draft.workGroups ?? []).map((item) =>
        item.id === workGroupId
          ? {
              ...item,
              staffingProposals: [
                ...(item.staffingProposals ?? []),
                proposal,
              ],
              updatedAt: now,
            }
          : item,
      ),
    }
    set({
      document: patchDraftDocument(current, draft),
      error: null,
    })
    get().schedulePersist()
    return proposal.id
  },

  confirmWorkGroupStaffingProposal: async (workGroupId, proposalId) => {
    const current = get().document
    if (!current) return null
    if (get().phase !== 'draw') {
      set({ error: 'Work groups can only be edited while the loop is in draft' })
      return null
    }
    const group = (current.draft.workGroups ?? []).find(
      (item) => item.id === workGroupId,
    )
    const proposal = group?.staffingProposals?.find(
      (item) => item.id === proposalId,
    )
    if (!group || !proposal || proposal.status !== 'pending') {
      set({ error: 'Staffing proposal not found or already resolved' })
      return null
    }
    const origin = group.origin ?? { x: 80, y: 80 }
    const memberPitch = 28 + 10
    const index = group.memberNodeIds.length
    const position = {
      x: origin.x + 24,
      y: origin.y + 40 + index * memberPitch,
    }
    let nodeId: string | null = null
    if (proposal.suggestedPaletteItemId) {
      nodeId = await get().beginAuthorNodeFromPalette(
        proposal.suggestedPaletteItemId,
        position,
        proposal.suggestedTitle
          ? { title: proposal.suggestedTitle }
          : undefined,
      )
      const placed = get().document?.draft.nodes.find((n) => n.id === nodeId)
      if (placed && !placed.agentDefinitionId) {
        const listingId = loopPaletteAgentListingId(
          proposal.suggestedPaletteItemId,
        )
        get().setNodeAgentDefinition(
          nodeId!,
          `builtin:${listingId ?? proposal.suggestedPaletteItemId}`,
          {
            title:
              proposal.suggestedTitle ??
              getLoopPaletteItem(proposal.suggestedPaletteItemId)?.title,
          },
        )
      }
    } else if (proposal.suggestedAgentDefinitionId) {
      nodeId = await get().beginAuthorNodeFromPalette(
        'agent.specialist',
        position,
        {
          agentDefinitionId: proposal.suggestedAgentDefinitionId,
          title: proposal.suggestedTitle ?? 'Specialist',
        },
      )
    }
    if (!nodeId) {
      set({ error: 'Could not place the proposed specialist' })
      return null
    }
    if (!get().addNodeToWorkGroup(workGroupId, nodeId)) {
      return null
    }
    const now = new Date().toISOString()
    const after = get().document
    if (!after) return nodeId
    const draft: IntentGraph = {
      ...after.draft,
      revision: after.draft.revision + 1,
      workGroups: (after.draft.workGroups ?? []).map((item) => {
        if (item.id !== workGroupId) return item
        return {
          ...item,
          staffingProposals: (item.staffingProposals ?? []).map((entry) =>
            entry.id === proposalId
              ? {
                  ...entry,
                  status: 'accepted' as const,
                  resolvedAt: now,
                  admittedNodeId: nodeId!,
                }
              : entry,
          ),
          updatedAt: now,
        }
      }),
    }
    set({
      document: patchDraftDocument(after, draft),
      error: null,
    })
    get().schedulePersist()
    get().reflowWorkGroupSurfaceLayout(workGroupId)
    return nodeId
  },

  dismissWorkGroupStaffingProposal: (workGroupId, proposalId) => {
    const current = get().document
    if (!current) return
    if (get().phase !== 'draw') {
      set({ error: 'Work groups can only be edited while the loop is in draft' })
      return
    }
    const now = new Date().toISOString()
    const workGroups = current.draft.workGroups ?? []
    if (
      !workGroups.some((group) =>
        group.staffingProposals?.some(
          (item) => item.id === proposalId && item.status === 'pending',
        ),
      )
    ) {
      return
    }
    const draft: IntentGraph = {
      ...current.draft,
      revision: current.draft.revision + 1,
      workGroups: workGroups.map((item) => {
        if (item.id !== workGroupId) return item
        return {
          ...item,
          staffingProposals: (item.staffingProposals ?? []).map((entry) =>
            entry.id === proposalId && entry.status === 'pending'
              ? {
                  ...entry,
                  status: 'dismissed' as const,
                  resolvedAt: now,
                }
              : entry,
          ),
          updatedAt: now,
        }
      }),
    }
    set({
      document: patchDraftDocument(current, draft),
      error: null,
    })
    get().schedulePersist()
  },

  renameWorkGroup: (id, taskTitle) => {
    get().updateWorkGroup(id, { taskTitle })
  },

  updateWorkGroup: (id, patch) => {
    const current = get().document
    if (!current) return
    if (get().phase !== 'draw') {
      set({ error: 'Work groups can only be edited while the loop is in draft' })
      return
    }
    const workGroups = current.draft.workGroups ?? []
    if (!workGroups.some((group) => group.id === id)) return
    const now = new Date().toISOString()
    const nextTitle = patch.title?.trim()
    const draft: IntentGraph = {
      ...current.draft,
      revision: current.draft.revision + 1,
      workGroups: workGroups.map((group) => {
        if (group.id !== id) return group
        const departmentTemplateId =
          patch.departmentTemplateId !== undefined
            ? patch.departmentTemplateId || undefined
            : group.departmentTemplateId
        const departmentName = departmentTemplateId
          ? getLoopDepartmentTemplate(departmentTemplateId)?.title
          : undefined
        const taskPatch =
          patch.taskTitle !== undefined
            ? applyLoopWorkGroupTaskTitle(
                { departmentTemplateId },
                patch.taskTitle,
                departmentName,
              )
            : patch.departmentTemplateId !== undefined && !nextTitle
              ? applyLoopWorkGroupTaskTitle(
                  { departmentTemplateId },
                  group.taskTitle,
                  departmentName,
                )
              : null
        const nextGroup: LoopWorkGroup = {
          ...group,
          updatedAt: now,
        }
        if (patch.collaborationMode) {
          nextGroup.collaborationMode = patch.collaborationMode
        }
        if (patch.coordinatorNodeId !== undefined) {
          if (patch.coordinatorNodeId) {
            nextGroup.coordinatorNodeId = patch.coordinatorNodeId
          } else {
            delete nextGroup.coordinatorNodeId
          }
        }
        if (patch.departmentTemplateId !== undefined) {
          if (patch.departmentTemplateId) {
            nextGroup.departmentTemplateId = patch.departmentTemplateId
          } else {
            delete nextGroup.departmentTemplateId
          }
        }
        if (taskPatch) {
          nextGroup.title = taskPatch.title
          if (taskPatch.taskTitle) nextGroup.taskTitle = taskPatch.taskTitle
          else delete nextGroup.taskTitle
        } else if (nextTitle) {
          nextGroup.title = nextTitle.slice(0, 120)
        }
        return nextGroup
      }),
    }
    set({
      document: patchDraftDocument(current, draft),
      error: null,
    })
    get().schedulePersist()
  },

  addNodeToWorkGroup: (workGroupId, nodeId) => {
    const current = get().document
    if (!current) return false
    if (get().phase !== 'draw') {
      set({ error: 'Work groups can only be edited while the loop is in draft' })
      return false
    }
    const group = (current.draft.workGroups ?? []).find((item) => item.id === workGroupId)
    const node = current.draft.nodes.find((item) => item.id === nodeId)
    if (!group || !node) {
      set({ error: 'Work group or node not found' })
      return false
    }
    if (isConfigNode(node)) {
      set({ error: 'Config satellites cannot join a work group' })
      return false
    }
    const surfaceAgent = isWorkGroupSurfaceAgent(node)
    const interior = isWorkGroupInteriorNode(node)
    if (!surfaceAgent && !interior) {
      set({ error: 'Only Agent / Action / Logic / Human nodes can join a work group' })
      return false
    }
    if (surfaceAgent && !node.agentDefinitionId) {
      set({
        error:
          'Only specialist Agents with a bound definition can join a work group',
      })
      return false
    }
    if (group.memberNodeIds.includes(nodeId)) return true
    if (group.memberNodeIds.length >= LOOP_WORK_GROUP_LIMITS.membersPerGroup) {
      set({
        error: `Work group "${group.title}" exceeds member limit`,
      })
      return false
    }
    const now = new Date().toISOString()
    const priorGroupId = node.workGroupId
    const workGroups = (current.draft.workGroups ?? []).map((item) => {
      if (item.id === priorGroupId && priorGroupId !== workGroupId) {
        const memberNodeIds = item.memberNodeIds.filter((id) => id !== nodeId)
        return {
          ...item,
          memberNodeIds,
          coordinatorNodeId:
            item.coordinatorNodeId === nodeId
              ? undefined
              : item.coordinatorNodeId,
          updatedAt: now,
        }
      }
      if (item.id !== workGroupId) return item
      const memberNodeIds = [...item.memberNodeIds, nodeId]
      return {
        ...item,
        memberNodeIds,
        coordinatorNodeId:
          item.collaborationMode === 'coordinator' &&
          !item.coordinatorNodeId &&
          surfaceAgent
            ? nodeId
            : item.coordinatorNodeId,
        updatedAt: now,
      }
    })
    const draft: IntentGraph = {
      ...current.draft,
      revision: current.draft.revision + 1,
      nodes: current.draft.nodes.map((item) =>
        item.id === nodeId ? { ...item, workGroupId } : item,
      ),
      workGroups,
    }
    set({
      document: patchDraftDocument(current, draft),
      error: null,
    })
    get().schedulePersist()
    if (surfaceAgent) {
      get().reflowWorkGroupSurfaceLayout(workGroupId)
    }
    return true
  },

  removeNodeFromWorkGroup: (nodeId, options) => {
    const current = get().document
    if (!current) return
    const node = current.draft.nodes.find((item) => item.id === nodeId)
    if (!node?.workGroupId) return
    const workGroupId = node.workGroupId
    const wasSurface = isWorkGroupSurfaceAgent(node)
    const exitPosition = options?.exitPosition ?? node.position
    const now = new Date().toISOString()
    // Size as a free-canvas agent card (not the L1 work-group chip).
    const { workGroupId: _membership, ...agentWithoutGroup } = node
    const agentSize = nodeBoxSize(
      { ...agentWithoutGroup, position: exitPosition },
      current.draft,
      { compactWorkGroupMembers: false },
    )
    const satellitePatches = satelliteFollowAgentPatches({
      agentId: nodeId,
      previousAgentPosition: node.position,
      nextAgentPosition: exitPosition,
      agentSize,
      draft: current.draft,
    })
    const satelliteById = new Map(
      satellitePatches.map((patch) => [patch.id, patch.position]),
    )
    const draft: IntentGraph = {
      ...current.draft,
      revision: current.draft.revision + 1,
      nodes: current.draft.nodes.map((item) => {
        if (item.id === nodeId) {
          const { workGroupId: _removed, ...rest } = item
          return { ...rest, position: exitPosition }
        }
        const nextSat = satelliteById.get(item.id)
        return nextSat ? { ...item, position: nextSat } : item
      }),
      workGroups: (current.draft.workGroups ?? []).map((group) => {
        if (group.id !== workGroupId) return group
        return {
          ...group,
          memberNodeIds: group.memberNodeIds.filter((id) => id !== nodeId),
          coordinatorNodeId:
            group.coordinatorNodeId === nodeId
              ? undefined
              : group.coordinatorNodeId,
          updatedAt: now,
        }
      }),
    }
    set({
      document: patchDraftDocument(current, draft),
      error: null,
    })
    get().schedulePersist()
    if (wasSurface) {
      get().reflowWorkGroupSurfaceLayout(workGroupId)
    }
  },

  reflowWorkGroupSurfaceLayout: (workGroupId) => {
    const current = get().document
    if (!current) return
    const group = (current.draft.workGroups ?? []).find(
      (item) => item.id === workGroupId,
    )
    if (!group) return
    const surfaceIds = listWorkGroupSurfaceAgentIds(group, current.draft.nodes)
    if (surfaceIds.length === 0) return

    const surfaceNodes = surfaceIds
      .map((id) => current.draft.nodes.find((node) => node.id === id))
      .filter((node): node is IntentGraphNode => Boolean(node))
    if (surfaceNodes.length === 0) return

    const members = surfaceNodes.map((node) => {
      const dutyItemCount = node.dutyItems?.length ?? 0
      const showIncomplete = !(
        hasDutyAssignment(node) ||
        dutyItemCount > 0 ||
        Boolean(node.prompt?.trim())
      )
      return {
        id: node.id,
        ...estimateWorkGroupMemberChipSize({
          title: node.title || 'Agent',
          prompt: node.prompt,
          dutyItemCount,
          showIncomplete,
        }),
      }
    })

    let frameOrigin = group.origin
    if (!frameOrigin) {
      const minX = Math.min(...surfaceNodes.map((node) => node.position.x))
      const minY = Math.min(...surfaceNodes.map((node) => node.position.y))
      frameOrigin = {
        x: minX - LOOP_WORK_GROUP_PADDING,
        y: minY - LOOP_WORK_GROUP_PADDING - LOOP_WORK_GROUP_TITLE_BAR_HEIGHT,
      }
    }

    const laidOut = layoutWorkGroupMemberMatrix({
      frameOrigin,
      members,
    })
    const positionById = new Map(
      laidOut.positions.map((item) => [item.id, { x: item.x, y: item.y }]),
    )
    const positionsUnchanged = surfaceNodes.every((node) => {
      const next = positionById.get(node.id)
      return (
        next &&
        Math.abs(next.x - node.position.x) < 0.5 &&
        Math.abs(next.y - node.position.y) < 0.5
      )
    })
    const nextOrigin = (() => {
      const memberBounds = laidOut.positions.map((item) => {
        const size = members.find((member) => member.id === item.id)!
        return {
          id: item.id,
          x: item.x,
          y: item.y,
          width: size.width,
          height: size.height,
        }
      })
      const frame = computeLoopWorkGroupFrameBounds(memberBounds)
      return frame ? { x: frame.x, y: frame.y } : frameOrigin
    })()
    const originUnchanged =
      Boolean(group.origin) &&
      Math.abs((group.origin?.x ?? 0) - nextOrigin.x) < 0.5 &&
      Math.abs((group.origin?.y ?? 0) - nextOrigin.y) < 0.5
    if (positionsUnchanged && originUnchanged) return

    const now = new Date().toISOString()
    // Keep provides satellites tethered to each surface agent through the
    // matrix move so a later leave can carry them with the exit delta.
    const satelliteById = new Map<string, { x: number; y: number }>()
    for (const agent of surfaceNodes) {
      const next = positionById.get(agent.id)
      if (!next) continue
      const agentSize = nodeBoxSize(agent, current.draft, {
        compactWorkGroupMembers: true,
      })
      for (const patch of satelliteFollowAgentPatches({
        agentId: agent.id,
        previousAgentPosition: agent.position,
        nextAgentPosition: next,
        agentSize,
        draft: current.draft,
      })) {
        satelliteById.set(patch.id, patch.position)
      }
    }
    const draft: IntentGraph = {
      ...current.draft,
      revision: current.draft.revision + 1,
      nodes: current.draft.nodes.map((node) => {
        const next = positionById.get(node.id)
        if (next) return { ...node, position: next }
        const sat = satelliteById.get(node.id)
        return sat ? { ...node, position: sat } : node
      }),
      workGroups: (current.draft.workGroups ?? []).map((item) =>
        item.id === workGroupId
          ? {
              ...item,
              origin: nextOrigin,
              updatedAt: now,
            }
          : item,
      ),
    }
    set({
      document: patchDraftDocument(current, draft),
      error: null,
    })
    get().schedulePersist()
  },

  layoutWorkGroupInteriorGraph: (workGroupId, options) => {
    const current = get().document
    if (!current) return
    const group = (current.draft.workGroups ?? []).find(
      (item) => item.id === workGroupId,
    )
    if (!group || group.memberNodeIds.length === 0) return

    const memberIds = new Set(group.memberNodeIds)
    const memberNodes = group.memberNodeIds
      .map((id) => current.draft.nodes.find((node) => node.id === id))
      .filter((node): node is IntentGraphNode => Boolean(node))
    if (memberNodes.length === 0) return

    const sizeOpts = {
      compactWorkGroupMembers: false as const,
      diamondBoxes: options?.diamondBoxes,
    }
    const sizes = memberNodes.map((node) => ({
      id: node.id,
      ...nodeBoxSize(node, current.draft, sizeOpts),
    }))

    const laidOut = layoutNodesSemantically({
      draft: current.draft,
      sizes,
      includeIds: memberIds,
      options: { origin: { ...SEM_ORIGIN } },
    })

    const draft: IntentGraph = {
      ...current.draft,
      revision: current.draft.revision + 1,
      nodes: applySemanticPositionsToNodes({
        nodes: current.draft.nodes,
        edges: current.draft.edges,
        positions: laidOut.positions,
      }),
      edges: clearWorkflowPortPins(
        current.draft.edges,
        new Set(laidOut.positions.keys()),
      ),
    }
    set({
      document: patchDraftDocument(current, draft),
      error: null,
    })
    get().schedulePersist()
  },

  layoutDraftSemantically: (options) => {
    const current = get().document
    if (!current) return
    if (get().phase !== 'draw') {
      set({ error: 'Semantic layout is available in Draw' })
      return
    }
    const focused = get().focusedWorkGroupId
    if (focused) {
      get().layoutWorkGroupInteriorGraph(focused, options)
      return
    }

    const draft = current.draft
    const workGroups = draft.workGroups ?? []
    const chipOpts = {
      compactWorkGroupMembers: true as const,
      diamondBoxes: options?.diamondBoxes,
    }
    const redirect = new Map<string, string>()
    const sizes: Array<{ id: string; width: number; height: number }> = []
    const compositeOrigin = new Map<
      string,
      { x: number; y: number; memberIds: string[] }
    >()

    for (const group of workGroups) {
      const surfaceIds = listWorkGroupSurfaceAgentIds(group, draft.nodes)
      const compositeId = `wgcomp:${group.id}`
      for (const id of surfaceIds) {
        redirect.set(id, compositeId)
      }
      // Also redirect interior members so cross-boundary edges hit the frame.
      for (const id of group.memberNodeIds) {
        if (!redirect.has(id)) redirect.set(id, compositeId)
      }

      const memberBounds = surfaceIds
        .map((id) => {
          const node = draft.nodes.find((item) => item.id === id)
          if (!node) return null
          const size = nodeBoxSize(node, draft, chipOpts)
          return {
            id,
            x: node.position.x,
            y: node.position.y,
            width: size.width,
            height: size.height,
          }
        })
        .filter(
          (
            rect,
          ): rect is {
            id: string
            x: number
            y: number
            width: number
            height: number
          } => Boolean(rect),
        )
      const frame =
        computeLoopWorkGroupFrameBounds(memberBounds) ??
        defaultEmptyLoopWorkGroupFrame(
          group.origin ?? { x: SEM_ORIGIN.x, y: SEM_ORIGIN.y },
        )
      sizes.push({
        id: compositeId,
        width: frame.width,
        height: frame.height,
      })
      compositeOrigin.set(compositeId, {
        x: frame.x,
        y: frame.y,
        memberIds: [...group.memberNodeIds],
      })
    }

    for (const node of draft.nodes) {
      if (isConfigNode(node)) continue
      if (isNestedWorkGroupInteriorNode(node)) continue
      if (redirect.has(node.id)) continue
      sizes.push({
        id: node.id,
        ...nodeBoxSize(node, draft, chipOpts),
      })
    }

    if (sizes.length === 0) return

    const laidOut = layoutNodesSemantically({
      draft,
      sizes,
      redirect,
      options: { origin: { ...SEM_ORIGIN } },
    })

    const positions = new Map<string, { x: number; y: number }>()
    for (const [id, pos] of laidOut.positions) {
      if (id.startsWith('wgcomp:')) continue
      positions.set(id, pos)
    }

    const workGroupOriginPatches = new Map<
      string,
      { x: number; y: number }
    >()
    for (const [compositeId, meta] of compositeOrigin) {
      const next = laidOut.positions.get(compositeId)
      if (!next) continue
      const dx = next.x - meta.x
      const dy = next.y - meta.y
      const workGroupId = compositeId.slice('wgcomp:'.length)
      workGroupOriginPatches.set(workGroupId, { x: next.x, y: next.y })
      for (const memberId of meta.memberIds) {
        const member = draft.nodes.find((node) => node.id === memberId)
        if (!member) continue
        positions.set(memberId, {
          x: member.position.x + dx,
          y: member.position.y + dy,
        })
      }
    }

    const now = new Date().toISOString()
    const nextNodes = applySemanticPositionsToNodes({
      nodes: draft.nodes,
      edges: draft.edges,
      positions,
    })
    const movedIds = new Set<string>()
    for (const [id] of laidOut.positions) {
      if (!id.startsWith('wgcomp:')) movedIds.add(id)
    }
    const nextDraft: IntentGraph = {
      ...draft,
      revision: draft.revision + 1,
      nodes: nextNodes,
      edges: clearWorkflowPortPins(draft.edges, movedIds),
      workGroups: workGroups.map((group) => {
        const origin = workGroupOriginPatches.get(group.id)
        return origin
          ? { ...group, origin, updatedAt: now }
          : group
      }),
    }
    set({
      document: patchDraftDocument(current, nextDraft),
      error: null,
    })
    get().schedulePersist()
    // Re-pack surface chips inside each moved frame.
    for (const group of workGroups) {
      if (workGroupOriginPatches.has(group.id)) {
        get().reflowWorkGroupSurfaceLayout(group.id)
      }
    }
  },

  dissolveWorkGroup: (workGroupId) => {
    const current = get().document
    if (!current) return
    if (get().phase !== 'draw') {
      set({ error: 'Work groups can only be edited while the loop is in draft' })
      return
    }
    const group = (current.draft.workGroups ?? []).find(
      (item) => item.id === workGroupId,
    )
    if (!group) return
    const memberIds = new Set(group.memberNodeIds)

    // Departments are atomic on the graph: cancel/delete removes the frame
    // and every current member (plus their provides satellites). Plain work
    // groups still release members back to L1. Add/remove while the department
    // exists is unchanged — only dissolve is hard-delete.
    if (isLoopDepartmentWorkGroup(group)) {
      const removeIds = new Set(memberIds)
      for (const edge of current.draft.edges) {
        if (edge.kind !== 'provides' || !memberIds.has(edge.target)) continue
        const sat = current.draft.nodes.find((node) => node.id === edge.source)
        if (sat && isConfigNode(sat)) removeIds.add(sat.id)
      }
      const remainingIds = new Set(
        current.draft.nodes
          .filter((node) => !removeIds.has(node.id))
          .map((node) => node.id),
      )
      const nextLayers = pruneLoopLayerMembers(
        current.draft.layers ?? [],
        remainingIds,
      )
      let draft: IntentGraph = {
        ...current.draft,
        revision: current.draft.revision + 1,
        nodes: current.draft.nodes.filter((node) => !removeIds.has(node.id)),
        edges: current.draft.edges.filter(
          (edge) =>
            edge.source !== workGroupId &&
            edge.target !== workGroupId &&
            !removeIds.has(edge.source) &&
            !removeIds.has(edge.target),
        ),
        workGroups: (current.draft.workGroups ?? []).filter(
          (item) => item.id !== workGroupId,
        ),
        layers: nextLayers,
      }
      const normalized = normalizeWiringLists(draft, newLoopEntityId)
      if (normalized.changed) draft = normalized.draft
      const selectedLayerId = get().selectedLayerId
      set({
        document: patchDraftDocument(current, draft),
        selectedWorkGroupId:
          get().selectedWorkGroupId === workGroupId
            ? null
            : get().selectedWorkGroupId,
        focusedWorkGroupId:
          get().focusedWorkGroupId === workGroupId
            ? null
            : get().focusedWorkGroupId,
        connectingFromId:
          get().connectingFromId === workGroupId ||
          (get().connectingFromId
            ? removeIds.has(get().connectingFromId!)
            : false)
            ? null
            : get().connectingFromId,
        selectedLayerId:
          selectedLayerId &&
          !nextLayers.some((layer) => layer.id === selectedLayerId)
            ? null
            : selectedLayerId,
        error: null,
      })
      get().schedulePersist()
      return
    }

    const draft: IntentGraph = {
      ...current.draft,
      revision: current.draft.revision + 1,
      nodes: current.draft.nodes.map((node) => {
        if (node.workGroupId !== workGroupId && !memberIds.has(node.id)) {
          return node
        }
        const { workGroupId: _removed, ...rest } = node
        return rest
      }),
      workGroups: (current.draft.workGroups ?? []).filter(
        (item) => item.id !== workGroupId,
      ),
      edges: current.draft.edges.filter(
        (edge) => edge.source !== workGroupId && edge.target !== workGroupId,
      ),
    }
    set({
      document: patchDraftDocument(current, draft),
      selectedWorkGroupId:
        get().selectedWorkGroupId === workGroupId
          ? null
          : get().selectedWorkGroupId,
      focusedWorkGroupId:
        get().focusedWorkGroupId === workGroupId
          ? null
          : get().focusedWorkGroupId,
      connectingFromId:
        get().connectingFromId === workGroupId ? null : get().connectingFromId,
      error: null,
    })
    get().schedulePersist()
  },

  moveWorkGroup: (workGroupId, delta) => {
    const current = get().document
    if (!current) return
    if (delta.dx === 0 && delta.dy === 0) return
    const group = (current.draft.workGroups ?? []).find(
      (item) => item.id === workGroupId,
    )
    if (!group) return
    const memberSet = new Set(group.memberNodeIds)
    const satelliteSet = new Set<string>()
    for (const edge of current.draft.edges) {
      if (edge.kind !== 'provides' || !memberSet.has(edge.target)) continue
      const sat = current.draft.nodes.find((node) => node.id === edge.source)
      if (sat && isConfigNode(sat)) satelliteSet.add(sat.id)
    }
    const now = new Date().toISOString()
    const draft: IntentGraph = {
      ...current.draft,
      revision: current.draft.revision + 1,
      nodes: current.draft.nodes.map((node) =>
        memberSet.has(node.id) || satelliteSet.has(node.id)
          ? {
              ...node,
              position: {
                x: node.position.x + delta.dx,
                y: node.position.y + delta.dy,
              },
            }
          : node,
      ),
      workGroups: (current.draft.workGroups ?? []).map((item) =>
        item.id === workGroupId
          ? {
              ...item,
              origin: {
                x: (item.origin?.x ?? 0) + delta.dx,
                y: (item.origin?.y ?? 0) + delta.dy,
              },
              updatedAt: now,
            }
          : item,
      ),
    }
    set({
      document: patchDraftDocument(current, draft),
      error: null,
    })
    get().schedulePersist()
  },

  createWorkGroupFromSelection: (nodeIds) => {
    const current = get().document
    if (!current || nodeIds.length === 0) return null
    const specialists = nodeIds
      .map((id) => current.draft.nodes.find((node) => node.id === id))
      .filter((node): node is IntentGraphNode =>
        Boolean(node && isSpecialistAgentNode(node)),
      )
    if (specialists.length === 0) {
      set({
        error:
          'Only specialist Agents with a bound definition can join a work group',
      })
      return null
    }
    const anchor = specialists[0]!
    const workGroupId = get().createWorkGroupAt({
      x: anchor.position.x,
      y: anchor.position.y,
    })
    if (!workGroupId) return null
    for (const node of specialists) {
      get().addNodeToWorkGroup(workGroupId, node.id)
    }
    const coordinatorId = specialists[0]!.id
    get().updateWorkGroup(workGroupId, { coordinatorNodeId: coordinatorId })
    get().applySupervisorDutiesToNode(coordinatorId)
    return workGroupId
  },

  placeTalentSquadAsWorkGroup: async (members, position) => {
    if (members.length === 0) return null
    if (get().phase !== 'draw') {
      set({ error: 'Work groups can only be edited while the loop is in draft' })
      return null
    }
    const workGroupId = get().createWorkGroupAt(position)
    if (!workGroupId) return null
    const nodeIds: string[] = []
    let index = 0
    for (const member of members) {
      // Match LOOP_WORK_GROUP_MEMBER_H + STACK_GAP in loopWiringVisuals.
      const memberPitch = 28 + 10
      const nodeId = await get().beginAuthorNodeFromPalette(
        'agent.specialist',
        {
          x: position.x + 24,
          y: position.y + 40 + index * memberPitch,
        },
        {
          agentDefinitionId: member.agentDefinitionId,
          title: member.title,
          ...(member.agentRole ? { agentRole: member.agentRole } : {}),
          ...(member.wiringBase ? { wiringBase: member.wiringBase } : {}),
        },
      )
      if (nodeId) {
        nodeIds.push(nodeId)
        get().addNodeToWorkGroup(workGroupId, nodeId)
      }
      index += 1
    }
    if (nodeIds.length === 0) {
      get().dissolveWorkGroup(workGroupId)
      set({ error: 'Could not place specialist agents for the work group' })
      return null
    }
    get().updateWorkGroup(workGroupId, { coordinatorNodeId: nodeIds[0]! })
    get().applySupervisorDutiesToNode(nodeIds[0]!)
    get().setSelectedWorkGroupId(workGroupId)
    return workGroupId
  },

  placeDepartmentWorkGroup: async (departmentPaletteId, position) => {
    const template = getLoopDepartmentTemplate(departmentPaletteId)
    if (!template) {
      set({ error: `Unknown department: ${departmentPaletteId}` })
      return null
    }
    if (get().phase !== 'draw') {
      set({ error: 'Work groups can only be edited while the loop is in draft' })
      return null
    }
    const workGroupId = get().createWorkGroupAt(position)
    if (!workGroupId) return null
    // Tag as department before placing members so a failed place → dissolve
    // hard-deletes partial members instead of releasing them to L1.
    // Title stays department-only until the user names the task.
    get().updateWorkGroup(workGroupId, {
      departmentTemplateId: template.id,
      taskTitle: null,
    })

    const nodeIds: string[] = []
    // Match LOOP_WORK_GROUP_MEMBER chip pitch used by talent squads.
    const memberPitch = 28 + 10

    // Seed a visible Supervisor seat first — it is the department coordinator.
    const supervisorId = await get().beginAuthorNodeFromPalette(
      LOOP_WORK_GROUP_SUPERVISOR_PALETTE_ID,
      {
        x: position.x + 24,
        y: position.y + 40,
      },
      {
        agentDefinitionId: `builtin:${LOOP_WORK_GROUP_SUPERVISOR_LISTING_ID}`,
        title: 'Supervisor',
        agentRole: 'planner',
      },
    )
    if (supervisorId) {
      get().applySupervisorDutiesToNode(supervisorId)
      if (get().addNodeToWorkGroup(workGroupId, supervisorId)) {
        nodeIds.push(supervisorId)
      }
    }

    let index = nodeIds.length
    for (const memberPaletteId of template.memberPaletteIds) {
      const seed = getLoopPaletteItem(memberPaletteId)?.seed
      const nodeId = await get().beginAuthorNodeFromPalette(
        memberPaletteId,
        {
          x: position.x + 24,
          y: position.y + 40 + index * memberPitch,
        },
      )
      if (nodeId) {
        const placed = get().document?.draft.nodes.find(
          (node) => node.id === nodeId,
        )
        // Offline / catalog-miss: still bind a stable specialist id so L1
        // work-group membership accepts the curated seat.
        if (placed && !placed.agentDefinitionId) {
          const listingId = loopPaletteAgentListingId(memberPaletteId)
          get().setNodeAgentDefinition(
            nodeId,
            `builtin:${listingId ?? memberPaletteId}`,
            {
              title: seed?.title,
              ...(seed?.agentRole ? { agentRole: seed.agentRole } : {}),
            },
          )
        }
        if (get().addNodeToWorkGroup(workGroupId, nodeId)) {
          nodeIds.push(nodeId)
        }
      }
      index += 1
    }

    if (nodeIds.length === 0) {
      get().dissolveWorkGroup(workGroupId)
      set({
        error: `Could not place agents for department "${template.title}"`,
      })
      return null
    }

    const coordinatorId = supervisorId && nodeIds.includes(supervisorId)
      ? supervisorId
      : nodeIds[0]!
    get().updateWorkGroup(workGroupId, {
      coordinatorNodeId: coordinatorId,
      collaborationMode: 'coordinator',
    })
    get().applySupervisorDutiesToNode(coordinatorId)
    get().reflowWorkGroupSurfaceLayout(workGroupId)
    get().setSelectedWorkGroupId(workGroupId)
    get().requestWorkGroupTaskEdit(workGroupId)
    return workGroupId
  },

  setComposerSheet: (sheet) => set({ composerSheet: sheet }),

  toggleComposerSheet: (sheet) =>
    set((state) => ({
      composerSheet: state.composerSheet === sheet ? 'none' : sheet,
    })),

  setComposerMode: async (mode) => {
    const { client, project } = useWorkbenchStore.getState()
    const loopId = get().activeLoopId
    const document = get().document
    if (!client || !project || !loopId || !document) {
      set({ document: document ? { ...document, composerMode: mode } : null })
      return
    }
    try {
      const next = await client.setLoopComposerMode(project.projectId, loopId, mode)
      set({ document: next, error: null })
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Failed to set composer mode',
      })
    }
  },

  cancelAuthoring: () => {
    if (!get().authoringBusy) return
    set((state) => ({
      authoringBusy: false,
      authoringEpoch: state.authoringEpoch + 1,
    }))
  },

  sendAuthoringTurn: async (options) => {
    const { client, project } = useWorkbenchStore.getState()
    const loopId = get().activeLoopId
    const fromComposer = options?.prompt == null
    const text = (options?.prompt ?? get().composerDraft).trim()
    const document = get().document
    if (!client || !project || !loopId || !document || !text) return

    const turnMode = options?.mode ?? document.composerMode ?? 'ask'
    const unanswered = document.draftGoalContext?.openQuestions.some((q) => !q.answer?.trim())
    if (turnMode === 'ask' && unanswered) {
      set({ error: 'Answer clarifying questions before sending another Ask turn' })
      return
    }

    const epoch = get().authoringEpoch
    set({ authoringBusy: true, composerSheet: 'flow', error: null })
    try {
      const focus = get().authoringFocus
      const selectedNodeId =
        focus?.type === 'node'
          ? focus.id
          : (get().canvasSelectedNodeId ?? undefined)
      const selectedEdgeId =
        focus?.type === 'edge'
          ? focus.id
          : (get().canvasSelectedEdgeId ?? undefined)
      // Default engine is provider → useProvider:true on the real IPC/LocalApi path.
      // Rules mode is explicit user choice (heuristic); never silent fallback.
      const useProvider = get().authoringEngine !== 'rules'
      const next = await client.sendLoopAuthoringTurn(project.projectId, loopId, {
        mode: turnMode,
        text,
        ...(focus ? { focus } : {}),
        ...(selectedNodeId ? { selectedNodeId } : {}),
        ...(selectedEdgeId ? { selectedEdgeId } : {}),
        useProvider,
      })
      if (get().authoringEpoch !== epoch) return
      const heads = await client.listLoopGraphs(project.projectId)
      if (get().authoringEpoch !== epoch) return
      set({
        document: next,
        heads,
        // Explicit prompt is a one-shot submit; keep the composer draft.
        composerDraft: fromComposer ? '' : get().composerDraft,
        authoringBusy: false,
        composerSheet: turnMode === 'ask' ? sheetAfterAskTurn(next) : 'flow',
      })
    } catch (error) {
      if (get().authoringEpoch !== epoch) return
      set({
        authoringBusy: false,
        error: error instanceof Error ? error.message : 'Authoring turn failed',
      })
    }
  },

  answerGoalClarification: async (answers) => {
    const { client, project } = useWorkbenchStore.getState()
    const loopId = get().activeLoopId
    if (!client || !project || !loopId || answers.length === 0) return
    set({ authoringBusy: true, error: null })
    try {
      const next = await client.answerLoopGoalClarification(
        project.projectId,
        loopId,
        answers,
        { useProvider: get().authoringEngine !== 'rules' },
      )
      set({ document: next, authoringBusy: false, composerSheet: 'context' })
    } catch (error) {
      set({
        authoringBusy: false,
        error: error instanceof Error ? error.message : 'Clarification failed',
      })
    }
  },

  cancelGoalClarification: async () => {
    const { client, project } = useWorkbenchStore.getState()
    const loopId = get().activeLoopId
    const document = get().document
    if (!client || !project || !loopId || !document) return

    const lastUser = [...document.authoringThread]
      .reverse()
      .find((message) => message.role === 'user')
    const restoredPrompt = lastUser?.content ?? ''

    set({ authoringBusy: true, error: null })
    try {
      const next = await client.cancelLoopGoalClarification(project.projectId, loopId)
      set({
        document: next,
        authoringBusy: false,
        composerDraft: restoredPrompt,
        composerSheet: 'none',
      })
    } catch (error) {
      set({
        authoringBusy: false,
        error: error instanceof Error ? error.message : 'Cancel clarification failed',
      })
    }
  },

  confirmGoalContext: async () => {
    const { client, project } = useWorkbenchStore.getState()
    const loopId = get().activeLoopId
    if (!client || !project || !loopId) return
    set({ authoringBusy: true, composerSheet: 'context', error: null })
    try {
      const next = await client.confirmLoopGoalContext(project.projectId, loopId)
      const heads = await client.listLoopGraphs(project.projectId)
      set({ document: next, heads, authoringBusy: false, composerSheet: 'context' })
    } catch (error) {
      set({
        authoringBusy: false,
        error: error instanceof Error ? error.message : 'Confirm failed',
      })
    }
  },

  acceptGraphEditOffer: async () => {
    const { client, project } = useWorkbenchStore.getState()
    const loopId = get().activeLoopId
    if (!client || !project || !loopId) return
    set({ authoringBusy: true, composerSheet: 'flow', error: null })
    try {
      const next = await client.acceptLoopGraphEditOffer(project.projectId, loopId)
      const heads = await client.listLoopGraphs(project.projectId)
      set({ document: next, heads, authoringBusy: false, composerSheet: 'flow' })
    } catch (error) {
      set({
        authoringBusy: false,
        error: error instanceof Error ? error.message : 'Graph edit failed',
      })
    }
  },

  dismissGraphEditOffer: async () => {
    const { client, project } = useWorkbenchStore.getState()
    const loopId = get().activeLoopId
    if (!client || !project || !loopId) return
    try {
      const next = await client.dismissLoopGraphEditOffer(project.projectId, loopId)
      set({ document: next, error: null })
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Dismiss failed',
      })
    }
  },

  undoDraft: async () => {
    const { client, project } = useWorkbenchStore.getState()
    const loopId = get().activeLoopId
    if (!client || !project || !loopId) return
    set({ authoringBusy: true, error: null })
    try {
      const next = await client.undoLoopDraft(project.projectId, loopId)
      const heads = await client.listLoopGraphs(project.projectId)
      set({ document: next, heads, authoringBusy: false })
    } catch (error) {
      set({
        authoringBusy: false,
        error: error instanceof Error ? error.message : 'Undo failed',
      })
    }
  },

  redoDraft: async () => {
    const { client, project } = useWorkbenchStore.getState()
    const loopId = get().activeLoopId
    if (!client || !project || !loopId) return
    if (typeof client.redoLoopDraft !== 'function') {
      set({ error: 'redoLoopDraft unavailable on this client' })
      return
    }
    set({ authoringBusy: true, error: null })
    try {
      const next = await client.redoLoopDraft(project.projectId, loopId)
      const heads = await client.listLoopGraphs(project.projectId)
      set({ document: next, heads, authoringBusy: false })
    } catch (error) {
      set({
        authoringBusy: false,
        error: error instanceof Error ? error.message : 'Redo failed',
      })
    }
  },

  getAuthoringTargetForActiveSession: () => {
    const sessionId = useChatSessionStore.getState().activeSessionId
    return findLoopAuthoringTarget(get().document?.draft, sessionId)
  },

  suggestEdgeKindForActiveSession: () => {
    const target = get().getAuthoringTargetForActiveSession()
    const draft = get().document?.draft
    if (!target || target.type !== 'edge' || !draft) return null
    const edge = draft.edges.find((item) => item.id === target.id)
    if (!edge) return null
    return suggestIntentEdgeKind(edge, draft.nodes)
  },


  loadForWorkspace: async () => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return
    set({ loading: true, error: null })
    try {
      const index = await client.getLoopGraphIndex(project.projectId)
      const activeId = index.lastActiveId ?? index.heads[0]?.id ?? null
      const document = activeId
        ? await client.getLoopGraph(project.projectId, activeId)
        : null
      const pack = document?.taskPack
      set({
        heads: index.heads,
        activeLoopId: activeId,
        document,
        compileResult: document?.pendingCompile
          ? {
              specDraft: document.pendingCompile.specDraft,
              assumptions: document.pendingCompile.assumptions,
              cycleGates: document.pendingCompile.cycleGates,
            }
          : null,
        // Always land on the draw canvas when opening Loops Graph.
        // pendingCompile / approvedSpecs stay hydrated so Review / Run tabs remain available.
        phase: 'draw',
        loading: false,
        // Product entry: restore staging materials for the active saved flow.
        runMaterials: pack?.materials ? [...pack.materials] : [],
        runBranch: pack?.branch ?? '',
        preflightResult: null,
      })
    } catch (error) {
      set({
        loading: false,
        error: error instanceof Error ? error.message : 'Failed to load loop graphs',
      })
    }
  },

  selectLoop: async (loopId) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return
    set({ loading: true, error: null })
    try {
      await client.setLastActiveLoopGraph(project.projectId, loopId)
      const document = await client.getLoopGraph(project.projectId, loopId)
      const heads = await client.listLoopGraphs(project.projectId)
      const pack = document?.taskPack
      let nextDocument = document
      let shouldPersistNormalize = false
      if (document) {
        const normalized = normalizeWiringLists(document.draft, newLoopEntityId)
        if (normalized.changed) {
          nextDocument = patchDraftDocument(document, normalized.draft)
          shouldPersistNormalize = true
        }
      }
      set({
        activeLoopId: loopId,
        document: nextDocument,
        heads,
        compileResult: nextDocument?.pendingCompile
          ? {
              specDraft: nextDocument.pendingCompile.specDraft,
              assumptions: nextDocument.pendingCompile.assumptions,
              cycleGates: nextDocument.pendingCompile.cycleGates,
            }
          : null,
        loading: false,
        phase: 'draw',
        connectingFromId: null,
        pendingDelete: null,
        selectedWorkGroupId: null,
        focusedWorkGroupId: null,
        canvasSelectedNodeId: null,
        canvasSelectedEdgeId: null,
        authoringFocus: null,
        composerDraft: '',
        composerSheet: 'none',
        authoringBusy: false,
        // Restore staging task pack — never merges into Intent draft.
        runMaterials: pack?.materials ? [...pack.materials] : [],
        runBranch: pack?.branch ?? '',
        preflightResult: null,
      })
      if (shouldPersistNormalize) get().schedulePersist()
    } catch (error) {
      set({
        loading: false,
        error: error instanceof Error ? error.message : 'Failed to open loop',
      })
    }
  },

  createLoop: async (title) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return null
    try {
      const document = await client.createLoopGraph(project.projectId, title)
      await client.setLastActiveLoopGraph(project.projectId, document.id)
      const heads = await client.listLoopGraphs(project.projectId)
      set({
        document,
        activeLoopId: document.id,
        heads,
        compileResult: null,
        phase: 'draw',
        error: null,
        connectingFromId: null,
        pendingDelete: null,
        selectedWorkGroupId: null,
        focusedWorkGroupId: null,
        canvasSelectedNodeId: null,
        canvasSelectedEdgeId: null,
        authoringFocus: null,
        composerDraft: '',
        composerSheet: 'none',
        authoringBusy: false,
        // New saved flow must not inherit prior loop's staging materials.
        runMaterials: [],
        runBranch: '',
        preflightResult: null,
      })
      return document.id
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Failed to create loop',
      })
      return null
    }
  },

  deleteLoop: async (loopId) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return false
    try {
      const ok = await client.deleteLoopGraph(project.projectId, loopId)
      if (!ok) return false
      const nextHeads = get().heads.filter((head) => head.id !== loopId)
      const wasActive = get().activeLoopId === loopId
      const nextActiveId = wasActive ? (nextHeads[0]?.id ?? null) : get().activeLoopId
      set({
        heads: nextHeads,
        ...(wasActive
          ? {
              activeLoopId: nextActiveId,
              document: null,
              compileResult: null,
              connectingFromId: null,
              pendingDelete: null,
              composerDraft: '',
              composerSheet: 'none' as const,
              authoringBusy: false,
            }
          : {}),
        error: null,
      })
      if (wasActive && nextActiveId) {
        await get().selectLoop(nextActiveId)
      }
      return true
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Failed to delete loop',
      })
      return false
    }
  },

  updateDraft: (draft, title) => {
    const current = get().document
    if (!current) return
    set({
      document: {
        ...patchDraftDocument(current, draft),
        title: title?.trim() || current.title,
      },
    })
    get().schedulePersist()
  },

  schedulePersist: () => {
    if (persistTimer) clearTimeout(persistTimer)
    persistTimer = setTimeout(() => {
      void get().persistNow()
    }, PERSIST_DEBOUNCE_MS)
  },

  persistNow: async () => {
    const { client, project } = useWorkbenchStore.getState()
    const document = get().document
    if (!client || !project || !document) return
    set({ saving: true })
    try {
      const saved = await client.upsertLoopGraph(project.projectId, document)
      const heads = await client.listLoopGraphs(project.projectId)
      set({ document: saved, heads, saving: false, error: null })
    } catch (error) {
      set({
        saving: false,
        error: error instanceof Error ? error.message : 'Failed to save loop',
      })
    }
  },

  beginAuthorNode: async (position) => {
    const current = get().document
    if (!current) return null
    const sessionId = await ensureAuthoringSession()
    if (!sessionId) return null

    const node: IntentGraphNode = {
      id: newLoopEntityId('node'),
      title: UNTITLED_NODE,
      prompt: '',
      position,
      authoringSessionId: sessionId,
    }
    const draft: IntentGraph = {
      ...current.draft,
      revision: current.draft.revision + 1,
      nodes: [...current.draft.nodes, node],
    }
    const linkedSessionIds = current.linkedSessionIds.includes(sessionId)
      ? current.linkedSessionIds
      : [...current.linkedSessionIds, sessionId].slice(0, 20)

    set({
      document: {
        ...patchDraftDocument(current, draft),
        linkedSessionIds,
      },
      connectingFromId: null,
      error: null,
    })
    get().schedulePersist()
    return node.id
  },

  beginAuthorNodeFromPalette: async (paletteItemId, position, options) => {
    const current = get().document
    if (!current) return null
    const item: LoopPaletteItem | undefined = getLoopPaletteItem(paletteItemId)
    if (!item) {
      set({ error: `Unknown palette item: ${paletteItemId}` })
      return null
    }
    /**
     * Palette `workgroup.create` seeds a LoopWorkGroup frame (not a duty node).
     * Returns the workGroupId string so Overlay/Palette `onPlaced` can select it.
     */
    if (paletteItemId === 'workgroup.create') {
      return get().createWorkGroupWithSupervisorAt(position)
    }
    /**
     * Built-in department templates place a titled work group + curated members.
     * Returns the workGroupId (same contract as workgroup.create).
     */
    if (isLoopDepartmentPaletteItem(paletteItemId)) {
      return get().placeDepartmentWorkGroup(paletteItemId, position)
    }
    // Workforce picker entry is not a placeable seed by itself.
    if (paletteItemId === 'agent.workforce') {
      set({ error: 'Pick a specialist from My Agents' })
      return null
    }

    let agentDefinitionId = options?.agentDefinitionId
    let title = options?.title
    let agentRole = options?.agentRole
    let wiringBase = options?.wiringBase

    // Built-in Work Group Supervisor is not a marketplace listing — bind a
    // stable builtin id so L1 membership / chip render never depend on catalog.
    if (
      paletteItemId === LOOP_WORK_GROUP_SUPERVISOR_PALETTE_ID &&
      agentDefinitionId === undefined
    ) {
      agentDefinitionId = `builtin:${LOOP_WORK_GROUP_SUPERVISOR_LISTING_ID}`
      title = title ?? 'Supervisor'
      agentRole = agentRole ?? 'planner'
    }

    const listingId = loopPaletteAgentListingId(paletteItemId)
    if (
      listingId &&
      agentDefinitionId === undefined &&
      paletteItemId !== LOOP_WORK_GROUP_SUPERVISOR_PALETTE_ID
    ) {
      const wb = useWorkbenchStore.getState()
      const { client, project } = wb
      if (client?.listWorkforceAgents && project) {
        try {
          let listed = await client.listWorkforceAgents({
            projectId: project.projectId,
          })
          let match = listed.agents.find(
            (agent) => agent.config.marketplaceProvenance?.listingId === listingId,
          )
          if (!match && wb.installAgentFromCatalog) {
            const installed = await wb.installAgentFromCatalog({ listingId })
            match = installed?.definition ?? undefined
            if (!match) {
              listed = await client.listWorkforceAgents({
                projectId: project.projectId,
              })
              match = listed.agents.find(
                (agent) =>
                  agent.config.marketplaceProvenance?.listingId === listingId,
              )
            }
          }
          if (match) {
            agentDefinitionId = match.definitionId
            title = title ?? match.config.displayName
            const settings = wb.settings
            const defaultModelId =
              match.config.modelProfileId ??
              settings?.execution?.defaultModelProfileId ??
              settings?.modelProfiles?.find((profile) => profile.isDefault)?.id ??
              settings?.modelProfiles?.[0]?.id
            wiringBase = wiringBase ?? {
              modelProfileId: defaultModelId ?? undefined,
              skillIds: match.config.skillIds ?? [],
              mcpServerIds: match.config.mcpServerIds ?? [],
            }
          }
        } catch (error) {
          set({
            error:
              error instanceof Error
                ? error.message
                : 'Failed to bind curated specialist agent',
          })
        }
      }
      agentRole = agentRole ?? item.seed.agentRole
    }

    const sessionId = await ensureAuthoringSession()
    if (!sessionId) return null

    const seeded = createNodeFromPaletteItem(item, {
      id: newLoopEntityId('node'),
      position,
    })
    const node = withArchitectureDefaults({
      ...seeded,
      ...(title ? { title: title.slice(0, 120) } : {}),
      ...(agentDefinitionId !== undefined ? { agentDefinitionId } : {}),
      ...(agentRole ? { agentRole } : {}),
      ...(options?.configRef
        ? { configRef: { ...(seeded.configRef ?? {}), ...options.configRef } }
        : {}),
      authoringSessionId: sessionId,
    })
    const draft: IntentGraph = {
      ...current.draft,
      revision: current.draft.revision + 1,
      nodes: [...current.draft.nodes, node],
    }
    const linkedSessionIds = current.linkedSessionIds.includes(sessionId)
      ? current.linkedSessionIds
      : [...current.linkedSessionIds, sessionId].slice(0, 20)

    set({
      document: {
        ...patchDraftDocument(current, draft),
        linkedSessionIds,
      },
      connectingFromId: null,
      error: null,
    })
    get().schedulePersist()
    if (wiringBase) {
      get().expandAgentWiring(node.id, wiringBase, {
        replaceExistingProvides: true,
      })
    }
    const focused = get().focusedWorkGroupId
    if (focused && !isConfigNode(node)) {
      get().addNodeToWorkGroup(focused, node.id)
    }
    return node.id
  },

  setNodeAgentDefinition: (nodeId, agentDefinitionId, options) => {
    const current = get().document
    if (!current) return
    if (get().phase !== 'draw') {
      set({ error: 'Switch Agent is only available while the loop is in draft' })
      return
    }
    const draft: IntentGraph = {
      ...current.draft,
      revision: current.draft.revision + 1,
      nodes: current.draft.nodes.map((node) =>
        node.id === nodeId
          ? {
              ...node,
              agentDefinitionId,
              ...(options?.title ? { title: options.title.slice(0, 120) } : {}),
              ...(options?.agentRole ? { agentRole: options.agentRole } : {}),
            }
          : node,
      ),
    }
    set({
      document: patchDraftDocument(current, draft),
      error: null,
    })
    get().schedulePersist()
    if (options?.wiringBase) {
      get().expandAgentWiring(nodeId, options.wiringBase, {
        replaceExistingProvides: true,
      })
    }
  },

  expandAgentWiring: (agentNodeId, base, options) => {
    const current = get().document
    if (!current) return
    const agent = current.draft.nodes.find((node) => node.id === agentNodeId)
    if (!agent || isConfigNode(agent) || (agent.type ?? 'agent') !== 'agent') {
      set({ error: 'Wiring expand requires an agent node' })
      return
    }

    let working: IntentGraph = current.draft
    if (options?.replaceExistingProvides) {
      const provides = working.edges.filter(
        (edge) => edge.kind === 'provides' && edge.target === agentNodeId,
      )
      const provideIds = new Set(provides.map((edge) => edge.id))
      const withoutProvides: IntentGraph = {
        ...working,
        edges: working.edges.filter((edge) => !provideIds.has(edge.id)),
      }
      const stillUsed = new Set(
        withoutProvides.edges
          .filter((edge) => edge.kind === 'provides')
          .map((edge) => edge.source),
      )
      const orphanIds = new Set(
        provides
          .map((edge) => edge.source)
          .filter((sourceId) => !stillUsed.has(sourceId)),
      )
      working = {
        ...withoutProvides,
        nodes: withoutProvides.nodes.filter((node) => !orphanIds.has(node.id)),
      }
    }

    const idPool: string[] = []
    const nextId = () => {
      const id = newLoopEntityId('node')
      idPool.push(id)
      return id
    }
    const remapped = expandWiringFromDefinition({
      agentNodeId,
      agentPosition: agent.position,
      base,
      existing: working,
      newId: nextId,
    })
    // Edge ids from expand also use newId(); retag edges to edge_ prefix.
    const draft: IntentGraph = {
      ...working,
      revision: current.draft.revision + 1,
      nodes: [...working.nodes, ...remapped.nodes],
      edges: [
        ...working.edges,
        ...remapped.edges.map((edge) => ({
          ...edge,
          id: newLoopEntityId('edge'),
        })),
      ],
    }
    set({
      document: patchDraftDocument(current, draft),
      error: null,
    })
    get().schedulePersist()
  },

  setAgentWiringOverride: (nodeId, override) => {
    const current = get().document
    if (!current) return
    const draft: IntentGraph = {
      ...current.draft,
      revision: current.draft.revision + 1,
      nodes: current.draft.nodes.map((node) =>
        node.id === nodeId
          ? {
              ...node,
              ...(override
                ? { agentWiringOverride: override }
                : { agentWiringOverride: undefined }),
            }
          : node,
      ),
    }
    // Strip undefined agentWiringOverride cleanly
    draft.nodes = draft.nodes.map((node) => {
      if (node.id !== nodeId) return node
      if (override) return { ...node, agentWiringOverride: override }
      const { agentWiringOverride: _removed, ...rest } = node
      return rest
    })
    set({
      document: patchDraftDocument(current, draft),
      error: null,
    })
    get().schedulePersist()
  },

  updateConfigSatellite: (nodeId, patch) => {
    const current = get().document
    if (!current) return
    const draft: IntentGraph = {
      ...current.draft,
      revision: current.draft.revision + 1,
      nodes: current.draft.nodes.map((node) => {
        if (node.id !== nodeId || !isConfigNode(node)) return node
        return {
          ...node,
          ...(patch.title ? { title: patch.title.slice(0, 120) } : {}),
          ...(patch.configRef
            ? { configRef: { ...(node.configRef ?? {}), ...patch.configRef } }
            : {}),
        }
      }),
    }
    set({
      document: patchDraftDocument(current, draft),
      error: null,
    })
    get().schedulePersist()
  },

  applyWiringToAgentDefinition: async (agentNodeId) => {
    const current = get().document
    const { client, project, pushToast } = useWorkbenchStore.getState()
    if (!current || !client?.updateWorkforceAgent || !client.listWorkforceAgents || !project) {
      set({ error: 'Cannot apply wiring — client unavailable' })
      return false
    }
    const agent = current.draft.nodes.find((node) => node.id === agentNodeId)
    if (!agent || isConfigNode(agent) || (agent.type ?? 'agent') !== 'agent') {
      set({ error: 'Apply wiring requires an agent node' })
      return false
    }
    if (!agent.agentDefinitionId) {
      set({
        error: 'Bind or Save as Agent first — General Agent has no shared definition to update',
      })
      return false
    }
    try {
      const listed = await client.listWorkforceAgents({ projectId: project.projectId })
      const existing = listed.agents.find(
        (item) => item.definitionId === agent.agentDefinitionId,
      )
      if (!existing) {
        set({ error: 'Workforce agent definition not found' })
        return false
      }
      const resolved = resolveAgentWiring(agent, current.draft, {
        modelProfileId: existing.config.modelProfileId,
        skillIds: existing.config.skillIds ?? [],
        mcpServerIds: existing.config.mcpServerIds ?? [],
      })
      await client.updateWorkforceAgent({
        projectId: project.projectId,
        definitionId: existing.definitionId,
        draft: {
          displayName: existing.config.displayName,
          roleLabel: existing.config.roleLabel,
          instructions: existing.config.instructions ?? '',
          modelProfileId: resolved.modelProfileId ?? null,
          skillIds: resolved.skillIds,
          mcpServerIds: resolved.mcpServerIds,
          permissionNotes: existing.config.permissionNotes,
        },
      })
      get().setAgentWiringOverride(agentNodeId, null)
      pushToast({
        type: 'success',
        message: `Applied wiring to ${existing.config.displayName}`,
        autoDismiss: 3200,
      })
      return true
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to apply wiring'
      set({ error: message })
      pushToast({ type: 'error', message, autoDismiss: 4200 })
      return false
    }
  },

  saveWiringAsNewAgent: async (agentNodeId, options) => {
    const current = get().document
    const { client, project, pushToast } = useWorkbenchStore.getState()
    if (!current || !client?.createWorkforceAgent || !project) {
      set({ error: 'Cannot save agent — client unavailable' })
      return null
    }
    const agent = current.draft.nodes.find((node) => node.id === agentNodeId)
    if (!agent || isConfigNode(agent) || (agent.type ?? 'agent') !== 'agent') {
      set({ error: 'Save as Agent requires an agent node' })
      return null
    }
    try {
      const resolved = resolveAgentWiring(agent, current.draft)
      const displayName = (options?.displayName ?? agent.title ?? 'Specialized Agent').slice(
        0,
        120,
      )
      const created = await client.createWorkforceAgent({
        projectId: project.projectId,
        draft: {
          displayName,
          roleLabel: agent.agentRole,
          instructions: agent.prompt ?? '',
          modelProfileId: resolved.modelProfileId ?? null,
          skillIds: resolved.skillIds,
          mcpServerIds: resolved.mcpServerIds,
        },
      })
      get().setNodeAgentDefinition(agentNodeId, created.definitionId, {
        title: created.config.displayName,
      })
      get().setAgentWiringOverride(agentNodeId, null)
      pushToast({
        type: 'success',
        message: `Saved as agent ${created.config.displayName}`,
        autoDismiss: 3200,
      })
      return created.definitionId
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to save agent'
      set({ error: message })
      pushToast({ type: 'error', message, autoDismiss: 4200 })
      return null
    }
  },

  beginAuthorConfigSatellite: async (input) => {
    const current = get().document
    if (!current) return null
    const sessionId = await ensureAuthoringSession()
    if (!sessionId) return null
    const node: IntentGraphNode = {
      id: newLoopEntityId('node'),
      title: (input.title ?? input.satelliteKind).slice(0, 120),
      prompt: '',
      type: 'config',
      satelliteKind: input.satelliteKind,
      ...(input.configRef ? { configRef: input.configRef } : {}),
      position: input.position,
      authoringSessionId: sessionId,
    }
    let edges = current.draft.edges
    if (input.wireToAgentId) {
      const port = configPortForSatelliteKind(input.satelliteKind)
      edges = [
        ...edges,
        {
          id: newLoopEntityId('edge'),
          source: node.id,
          target: input.wireToAgentId,
          kind: 'provides',
          configPort: port,
          sourcePort: 'n',
          targetPort: 's',
          prompt: '',
          authoringSessionId: sessionId,
        },
      ]
    }
    let draft: IntentGraph = {
      ...current.draft,
      revision: current.draft.revision + 1,
      nodes: [...current.draft.nodes, node],
      edges,
    }
    // Auto-collapse MCP/Skills past threshold into a list satellite.
    if (
      input.wireToAgentId &&
      (input.satelliteKind === 'mcp' || input.satelliteKind === 'skill')
    ) {
      const normalized = normalizeWiringLists(draft, newLoopEntityId)
      if (normalized.changed) draft = normalized.draft
    }
    const linkedSessionIds = current.linkedSessionIds.includes(sessionId)
      ? current.linkedSessionIds
      : [...current.linkedSessionIds, sessionId].slice(0, 20)
    set({
      document: {
        ...patchDraftDocument(current, draft),
        linkedSessionIds,
      },
      connectingFromId: null,
      error: null,
    })
    get().schedulePersist()
    // After collapse the individual id may no longer exist — return list id if so.
    if (draft.nodes.some((item) => item.id === node.id)) return node.id
    if (input.wireToAgentId) {
      const port = configPortForSatelliteKind(input.satelliteKind) as
        | WiringListMemberKind
        | string
      if (port === 'mcp' || port === 'skill') {
        const list = draft.nodes.find(
          (item) =>
            item.satelliteKind ===
              (port === 'mcp' ? 'mcp_list' : 'skill_list') &&
            draft.edges.some(
              (edge) =>
                edge.kind === 'provides' &&
                edge.source === item.id &&
                edge.target === input.wireToAgentId,
            ),
        )
        if (list) return list.id
      }
    }
    return node.id
  },

  normalizeWiringListsNow: () => {
    const current = get().document
    if (!current) return false
    const normalized = normalizeWiringLists(current.draft, newLoopEntityId)
    if (!normalized.changed) return false
    set({
      document: patchDraftDocument(current, normalized.draft),
      error: null,
    })
    get().schedulePersist()
    return true
  },

  appendWiringListMember: (listNodeId, member) => {
    const current = get().document
    if (!current) return false
    const appended = appendWiringListMember(current.draft, listNodeId, member)
    if (!appended) return false
    const normalized = normalizeWiringLists(appended, newLoopEntityId)
    set({
      document: patchDraftDocument(current, normalized.draft),
      error: null,
    })
    get().schedulePersist()
    return true
  },

  removeWiringListMember: (listNodeId, memberId) => {
    const current = get().document
    if (!current) return false
    const removed = removeWiringListMember(current.draft, listNodeId, memberId)
    if (!removed) return false
    const normalized = normalizeWiringLists(removed, newLoopEntityId)
    set({
      document: patchDraftDocument(current, normalized.draft),
      error: null,
    })
    get().schedulePersist()
    return true
  },

  applyLoopPreset: async (presetId) => {
    const current = get().document
    if (!current) return false
    const resolved = await useWorkbenchStore.getState().resolveLoopGraphPreset(presetId)
    const preset: LoopGraphPreset | undefined =
      resolved ?? getLoopGraphPreset(presetId)
    if (!preset) {
      set({ error: `Unknown preset: ${presetId}` })
      return false
    }
    const sessionId = await ensureAuthoringSession()
    if (!sessionId) return false

    const nodes = preset.draft.nodes.map((node) =>
      withArchitectureDefaults({
        ...node,
        authoringSessionId: sessionId,
      }),
    )
    const draft: IntentGraph = {
      ...preset.draft,
      revision: current.draft.revision + 1,
      nodes,
      edges: preset.draft.edges.map((edge) => ({
        ...edge,
        authoringSessionId: sessionId,
      })),
    }
    const linkedSessionIds = current.linkedSessionIds.includes(sessionId)
      ? current.linkedSessionIds
      : [...current.linkedSessionIds, sessionId].slice(0, 20)

    set({
      document: {
        ...patchDraftDocument(current, draft),
        linkedSessionIds,
        title:
          current.title === 'Untitled loop' || !current.title.trim()
            ? preset.title
            : current.title,
      },
      connectingFromId: null,
      error: null,
      phase: 'draw',
    })
    get().schedulePersist()
    return true
  },

  beginAuthorEdge: async (source, target, ports) => {
    const current = get().document
    if (!current || source === target) return null
    if (current.draft.edges.some((edge) => edge.source === source && edge.target === target)) {
      set({ connectingFromId: null })
      return null
    }

    const workGroups = current.draft.workGroups ?? []
    const sourceIsWorkGroup = isWorkGroupEndpoint(source, workGroups)
    const targetIsWorkGroup = isWorkGroupEndpoint(target, workGroups)
    const sourceNode = current.draft.nodes.find((node) => node.id === source)
    const targetNode = current.draft.nodes.find((node) => node.id === target)
    if ((!sourceIsWorkGroup && !sourceNode) || (!targetIsWorkGroup && !targetNode)) {
      return null
    }

    let kind = ports?.kind
    let configPort = ports?.configPort
    let workGroupPort = ports?.workGroupPort

    if (sourceIsWorkGroup || targetIsWorkGroup) {
      if (
        (sourceNode && isConfigNode(sourceNode)) ||
        (targetNode && isConfigNode(targetNode))
      ) {
        set({
          connectingFromId: null,
          error: 'Config satellites cannot connect to work group boundaries',
        })
        return null
      }
      kind = kind ?? 'depends'
      if (kind === 'provides') {
        set({
          connectingFromId: null,
          error: 'provides edges cannot attach to work group boundaries',
        })
        return null
      }
      if (!workGroupPort) {
        workGroupPort = sourceIsWorkGroup ? 'e' : 'w'
      }
    } else if (sourceNode && targetNode) {
      const sourceIsConfig = isConfigNode(sourceNode)
      const targetIsConfig = isConfigNode(targetNode)
      const targetIsAgent =
        !isConfigNode(targetNode) && (targetNode.type ?? 'agent') === 'agent'
      const sourceIsAgent =
        !isConfigNode(sourceNode) && (sourceNode.type ?? 'agent') === 'agent'

      if (sourceIsConfig && targetIsAgent) {
        kind = 'provides'
        configPort =
          configPort ??
          (sourceNode.satelliteKind
            ? configPortForSatelliteKind(sourceNode.satelliteKind)
            : undefined)
      } else if (sourceIsAgent && targetIsConfig) {
        // Normalize direction: config → agent
        return get().beginAuthorEdge(target, source, {
          sourcePort: ports?.targetPort ?? 'n',
          targetPort: ports?.sourcePort ?? 's',
          configPort:
            ports?.configPort ??
            (targetNode.satelliteKind
              ? configPortForSatelliteKind(targetNode.satelliteKind)
              : undefined),
          kind: 'provides',
        })
      } else if (sourceIsConfig || targetIsConfig) {
        set({
          connectingFromId: null,
          error: 'Config satellites only connect to Agent nodes via provides',
        })
        return null
      }
    }

    // L1: work-group member chips are not workflow endpoints — wire the frame.
    // L2 (focusedWorkGroupId) still allows interior collaboration edges.
    // provides (config → agent) stays allowed so wiring satellites can attach.
    if (!get().focusedWorkGroupId && kind !== 'provides') {
      const sourceIsL1Member =
        Boolean(sourceNode?.workGroupId) &&
        sourceNode !== undefined &&
        !isConfigNode(sourceNode) &&
        !sourceIsWorkGroup
      const targetIsL1Member =
        Boolean(targetNode?.workGroupId) &&
        targetNode !== undefined &&
        !isConfigNode(targetNode) &&
        !targetIsWorkGroup
      if (sourceIsL1Member || targetIsL1Member) {
        set({
          connectingFromId: null,
          error:
            'Connect to the work group frame on the top-level graph — member agents are not endpoints',
        })
        return null
      }
    }

    if (kind === 'provides') {
      if (!configPort) {
        set({
          connectingFromId: null,
          error: 'provides edge needs a config port (Model / Memory / Capability)',
        })
        return null
      }
      const satelliteAlreadyWired = current.draft.edges.some(
        (edge) => edge.kind === 'provides' && edge.source === source,
      )
      if (satelliteAlreadyWired) {
        set({
          connectingFromId: null,
          error: 'Config satellite already provides to an agent — create a dedicated satellite',
        })
        return null
      }
      const dupPort = current.draft.edges.some(
        (edge) =>
          edge.kind === 'provides' &&
          edge.target === target &&
          edge.configPort === configPort &&
          (configPort === 'model' || configPort === 'memory'),
      )
      if (dupPort) {
        set({
          connectingFromId: null,
          error: `Agent already has a ${configPort} wiring`,
        })
        return null
      }
    }

    const sessionId = await ensureAuthoringSession()
    if (!sessionId) return null

    // Condition / Human Approval: seed branchKey from the source port. The
    // overlay fills / refreshes `branchLabel` from i18n and always follows port
    // reassignment (see syncDecisionBranchLabels).
    let sourcePort = ports?.sourcePort
    let branchKey: string | undefined
    if (
      kind !== 'provides' &&
      sourceNode &&
      isDecisionBranchSourceNode(sourceNode)
    ) {
      sourcePort = sourcePort ?? 's'
      const branchKind = decisionBranchKindForNode(sourceNode)
      branchKey = decisionBranchKeyForPort(sourcePort, branchKind)
      if (branchKind === 'condition') {
        kind = kind ?? 'conditional'
      }
    }

    const edge: IntentGraphEdge = {
      id: newLoopEntityId('edge'),
      source,
      target,
      ...(kind ? { kind } : {}),
      ...(configPort ? { configPort } : {}),
      ...(workGroupPort ? { workGroupPort } : {}),
      ...(sourcePort ? { sourcePort } : {}),
      ...(ports?.targetPort ? { targetPort: ports.targetPort } : {}),
      ...(ports?.sourcePortIndex != null
        ? { sourcePortIndex: ports.sourcePortIndex }
        : {}),
      ...(ports?.targetPortIndex != null
        ? { targetPortIndex: ports.targetPortIndex }
        : {}),
      ...(branchKey ? { branchKey } : {}),
      ...(kind === 'provides' ? { prompt: '' } : {}),
      authoringSessionId: sessionId,
    }
    const draft: IntentGraph = {
      ...current.draft,
      revision: current.draft.revision + 1,
      edges: [...current.draft.edges, edge],
    }
    const linkedSessionIds = current.linkedSessionIds.includes(sessionId)
      ? current.linkedSessionIds
      : [...current.linkedSessionIds, sessionId].slice(0, 20)

    set({
      document: {
        ...patchDraftDocument(current, draft),
        linkedSessionIds,
      },
      connectingFromId: null,
      error: null,
    })
    get().schedulePersist()
    return edge.id
  },

  applyAuthoringFromActiveSession: async (options = {}) => {
    const { client, project } = useWorkbenchStore.getState()
    const current = get().document
    if (!client || !project || !current) return false

    const sessionId = useChatSessionStore.getState().activeSessionId
    const target = findLoopAuthoringTarget(current.draft, sessionId)
    if (!sessionId || !target) {
      set({ error: 'No loop authoring target for the active session' })
      return false
    }

    set({ applying: true, error: null })
    try {
      const record = await client.getChatSession(project.projectId, sessionId)
      if (!record) {
        set({ applying: false, error: 'Authoring session not found' })
        return false
      }

      await useChatSessionStore.getState().summarizeSessionTitle(sessionId)
      const heads = useChatSessionStore.getState().heads
      const head = heads.find((item) => item.id === sessionId)
      const title =
        head?.title?.trim() ||
        (target.type === 'node' ? UNTITLED_NODE : 'Connection')

      if (target.type === 'node') {
        const prompt = buildLoopAuthoringPromptFromMessages(
          record.messages,
          4000,
          head?.responsibility ?? record.contextDigest?.responsibility,
        )
        if (!prompt.trim()) {
          set({ applying: false, error: 'Chat the node responsibilities before applying' })
          return false
        }
        const draft: IntentGraph = {
          ...current.draft,
          revision: current.draft.revision + 1,
          nodes: current.draft.nodes.map((node) => {
            if (node.id !== target.id) return node
            const kind = node.type === 'human' ? 'human' : 'machine'
            const dutyItems = dutyItemsFromPrompt(prompt, {
              kind,
              source: 'authoring',
            })
            return {
              ...node,
              title: title.slice(0, 120) || UNTITLED_NODE,
              prompt,
              dutyItems,
              dutyEdited: true,
            }
          }),
        }
        set({ document: patchDraftDocument(current, draft), applying: false })
        get().schedulePersist()
        return true
      }

      const prompt = buildLoopAuthoringPromptFromMessages(
        record.messages,
        2000,
        head?.responsibility ?? record.contextDigest?.responsibility,
      )
      if (!prompt.trim()) {
        set({ applying: false, error: 'Chat the connection purpose before applying' })
        return false
      }
      const edge = current.draft.edges.find((item) => item.id === target.id)
      if (!edge) {
        set({ applying: false, error: 'Edge not found' })
        return false
      }
      const kind =
        options.edgeKind ??
        suggestIntentEdgeKind(edge, current.draft.nodes)
      const draft: IntentGraph = {
        ...current.draft,
        revision: current.draft.revision + 1,
        edges: current.draft.edges.map((item) =>
          item.id === target.id ? { ...item, prompt, kind } : item,
        ),
      }
      set({ document: patchDraftDocument(current, draft), applying: false })
      get().schedulePersist()
      return true
    } catch (error) {
      set({
        applying: false,
        error: error instanceof Error ? error.message : 'Failed to apply authoring',
      })
      return false
    }
  },

  refineAuthoringTarget: async (target) => {
    const current = get().document
    if (!current) return
    const chat = useChatSessionStore.getState()

    if (target.type === 'node') {
      const node = current.draft.nodes.find((item) => item.id === target.id)
      if (!node) return
      let sessionId = node.authoringSessionId
      if (!sessionId) {
        sessionId =
          (await ensureAuthoringSession({ openPanel: true })) ?? undefined
        if (!sessionId) return
        const draft: IntentGraph = {
          ...current.draft,
          revision: current.draft.revision + 1,
          nodes: current.draft.nodes.map((item) =>
            item.id === node.id ? { ...item, authoringSessionId: sessionId } : item,
          ),
        }
        const linkedSessionIds = current.linkedSessionIds.includes(sessionId)
          ? current.linkedSessionIds
          : [...current.linkedSessionIds, sessionId].slice(0, 20)
        set({
          document: {
            ...patchDraftDocument(current, draft),
            linkedSessionIds,
          },
          pendingDelete: null,
        })
        get().schedulePersist()
      } else {
        await chat.switchSession(sessionId)
        useWorkbenchStore.getState().setRightPanelOpen(true)
        set({ pendingDelete: null })
      }
      return
    }

    const edge = current.draft.edges.find((item) => item.id === target.id)
    if (!edge) return
    let sessionId = edge.authoringSessionId
    if (!sessionId) {
      sessionId =
        (await ensureAuthoringSession({ openPanel: true })) ?? undefined
      if (!sessionId) return
      const draft: IntentGraph = {
        ...current.draft,
        revision: current.draft.revision + 1,
        edges: current.draft.edges.map((item) =>
          item.id === edge.id ? { ...item, authoringSessionId: sessionId } : item,
        ),
      }
      const linkedSessionIds = current.linkedSessionIds.includes(sessionId)
        ? current.linkedSessionIds
        : [...current.linkedSessionIds, sessionId].slice(0, 20)
      set({
        document: {
          ...patchDraftDocument(current, draft),
          linkedSessionIds,
        },
        pendingDelete: null,
      })
      get().schedulePersist()
    } else {
      await chat.switchSession(sessionId)
      useWorkbenchStore.getState().setRightPanelOpen(true)
      set({ pendingDelete: null })
    }
  },

  removeAuthoringTarget: async (target) => {
    const current = get().document
    if (!current) return

    if (target.type === 'node') {
      const node = current.draft.nodes.find((item) => item.id === target.id)
      const sessionId = node?.authoringSessionId
      const orphanIds =
        node && !isConfigNode(node) && (node.type ?? 'agent') === 'agent'
          ? collectOrphanConfigNodeIds(current.draft, node.id)
          : []
      const removeIds = new Set([target.id, ...orphanIds])
      const remainingIds = new Set(
        current.draft.nodes
          .filter((item) => !removeIds.has(item.id))
          .map((item) => item.id),
      )
      const nextLayers = pruneLoopLayerMembers(
        current.draft.layers ?? [],
        remainingIds,
      )
      let draft: IntentGraph = {
        ...current.draft,
        revision: current.draft.revision + 1,
        nodes: current.draft.nodes.filter((item) => !removeIds.has(item.id)),
        edges: current.draft.edges.filter(
          (edge) => !removeIds.has(edge.source) && !removeIds.has(edge.target),
        ),
        workGroups: scrubNodesFromWorkGroups(
          current.draft.workGroups,
          removeIds,
        ),
        layers: nextLayers,
      }
      const normalized = normalizeWiringLists(draft, newLoopEntityId)
      if (normalized.changed) draft = normalized.draft
      const linkedSessionIds = sessionId
        ? current.linkedSessionIds.filter((id) => id !== sessionId)
        : current.linkedSessionIds
      const selectedLayerId = get().selectedLayerId
      set({
        document: {
          ...patchDraftDocument(current, draft),
          linkedSessionIds,
        },
        pendingDelete: null,
        connectingFromId:
          get().connectingFromId === target.id ? null : get().connectingFromId,
        selectedLayerId:
          selectedLayerId &&
          !nextLayers.some((layer) => layer.id === selectedLayerId)
            ? null
            : selectedLayerId,
      })
      get().schedulePersist()
      await archiveAuthoringSession(sessionId)
      return
    }

    const edge = current.draft.edges.find((item) => item.id === target.id)
    const sessionId = edge?.authoringSessionId
    const orphanIds = edge
      ? collectOrphansAfterEdgeRemoval(current.draft, edge.id)
      : []
    const orphanSet = new Set(orphanIds)
    let draft: IntentGraph = {
      ...current.draft,
      revision: current.draft.revision + 1,
      nodes: current.draft.nodes.filter((item) => !orphanSet.has(item.id)),
      edges: current.draft.edges.filter(
        (item) => item.id !== target.id && !orphanSet.has(item.source),
      ),
    }
    const normalized = normalizeWiringLists(draft, newLoopEntityId)
    if (normalized.changed) draft = normalized.draft
    const linkedSessionIds = sessionId
      ? current.linkedSessionIds.filter((id) => id !== sessionId)
      : current.linkedSessionIds
    set({
      document: {
        ...patchDraftDocument(current, draft),
        linkedSessionIds,
      },
      pendingDelete: null,
    })
    get().schedulePersist()
    await archiveAuthoringSession(sessionId)
  },

  compile: async () => {
    const { client, project } = useWorkbenchStore.getState()
    const loopId = get().activeLoopId
    const draft = get().document?.draft
    if (!client || !project || !loopId || !draft) return

    const issues = getIntentGraphCompileIssues(draft)
    if (!isIntentGraphReadyForCompile(draft)) {
      set({
        error: issues[0]?.message ?? 'Loop graph is not ready to interpret',
      })
      return
    }

    await get().persistNow()
    set({ loading: true, error: null })
    try {
      const result = await client.compileLoopGraph(project.projectId, loopId)
      const document = await client.getLoopGraph(project.projectId, loopId)
      set({
        compileResult: result,
        document,
        phase: 'review',
        loading: false,
      })
    } catch (error) {
      set({
        loading: false,
        error: error instanceof Error ? error.message : 'Compile failed',
      })
    }
  },

  approve: async (spec) => {
    const { client, project } = useWorkbenchStore.getState()
    const loopId = get().activeLoopId
    const compileResult = get().compileResult
    if (!client || !project || !loopId || !compileResult) return
    set({ loading: true, error: null })
    try {
      const document = await client.approveLoopSpec(
        project.projectId,
        loopId,
        spec ?? compileResult.specDraft,
      )
      const heads = await client.listLoopGraphs(project.projectId)
      set({
        document,
        heads,
        phase: 'run',
        loading: false,
      })
    } catch (error) {
      set({
        loading: false,
        error: error instanceof Error ? error.message : 'Approve failed',
      })
    }
  },

  setRunBranch: (branch) => {
    set({ runBranch: branch, preflightResult: null })
    get().persistTaskPackStaging()
  },
  addRunMaterial: (material) => {
    set((state) => ({
      runMaterials: [...state.runMaterials, material],
      preflightResult: null,
    }))
    get().persistTaskPackStaging()
  },
  replaceRunMaterial: (materialId, material) => {
    set((state) => ({
      runMaterials: state.runMaterials.map((item) =>
        item.id === materialId ? material : item,
      ),
      preflightResult: null,
    }))
    get().persistTaskPackStaging()
  },
  removeRunMaterial: (materialId) => {
    set((state) => ({
      runMaterials: state.runMaterials.filter((item) => item.id !== materialId),
      preflightResult: null,
    }))
    get().persistTaskPackStaging()
  },
  clearRunMaterials: () => {
    set({ runMaterials: [], preflightResult: null })
    get().persistTaskPackStaging()
  },
  persistTaskPackStaging: () => {
    const { document, runMaterials, runBranch } = get()
    if (!document) return
    const draftRevision = document.draft.revision
    const branch = runBranch.trim()
    const priorMaterials = document.taskPack?.materials ?? []
    const impact = assessMaterialChangeImpact({
      previous: priorMaterials,
      next: runMaterials,
    })
    const priorWriteback = document.taskPack?.materialRereview as
      | MaterialRereviewWriteback
      | undefined
    const materialRereview = writeMaterialRereviewEvidence({
      impact,
      previous: priorWriteback ?? null,
    })
    set({
      document: {
        ...document,
        // Intent draft bytes must stay identical (definition isolation).
        draft: document.draft,
        taskPack: {
          ...(branch ? { branch } : {}),
          materials: runMaterials,
          updatedAt: new Date().toISOString(),
          ...(materialRereview ? { materialRereview } : {}),
        },
        updatedAt: new Date().toISOString(),
      },
    })
    // Guard: staging must not bump draft revision.
    if (get().document?.draft.revision !== draftRevision) {
      set({
        error: 'taskPack staging must not mutate draft revision',
      })
      return
    }
    get().schedulePersist()
  },
  acknowledgeMaterialRereview: () => {
    const { document } = get()
    const writeback = document?.taskPack?.materialRereview as
      | MaterialRereviewWriteback
      | undefined
    if (!document?.taskPack || !writeback) return
    const draftRevision = document.draft.revision
    const next = acknowledgeMaterialRereview(writeback)
    set({
      document: {
        ...document,
        draft: document.draft,
        taskPack: {
          ...document.taskPack,
          materialRereview: next,
          updatedAt: new Date().toISOString(),
        },
        updatedAt: new Date().toISOString(),
      },
      preflightResult: null,
    })
    if (get().document?.draft.revision !== draftRevision) {
      set({ error: 'taskPack staging must not mutate draft revision' })
      return
    }
    get().schedulePersist()
  },
  addPw7ContextMaterial: (input) => {
    const material = buildPw7ContextMaterial(input)
    get().addRunMaterial(material)
  },
  runPreflight: async () => {
    const { client, project } = useWorkbenchStore.getState()
    const loopId = get().activeLoopId
    if (!client || !project || !loopId) return
    if (typeof client.preflightLoopRun !== 'function') {
      set({
        error:
          'preflightLoopRun is unavailable on this client — Electron LocalApi host required',
        preflightResult: null,
      })
      return
    }
    set({ preflightBusy: true, error: null })
    try {
      const branch = get().runBranch.trim()
      const materials = get().runMaterials
      const preflightResult = await client.preflightLoopRun(project.projectId, loopId, {
        ...(branch ? { branch } : {}),
        ...(materials.length ? { materials } : {}),
      })
      set({ preflightResult, preflightBusy: false })
    } catch (error) {
      set({
        preflightBusy: false,
        preflightResult: null,
        error: error instanceof Error ? error.message : 'Preflight failed',
      })
    }
  },
  startRun: async () => {
    const { client, project, pushToast } = useWorkbenchStore.getState()
    const loopId = get().activeLoopId
    if (!client || !project || !loopId) return
    set({ loading: true, error: null })
    try {
      const featureNodeId = useWorkbenchStore.getState().selectedNodeId ?? undefined
      const branch = get().runBranch.trim()
      const materials = get().runMaterials
      const document = await client.startLoopInstance(
        project.projectId,
        loopId,
        undefined,
        featureNodeId,
        {
          ...(branch ? { branch } : {}),
          ...(materials.length ? { materials } : {}),
        },
      )
      const heads = await client.listLoopGraphs(project.projectId)
      const runHistory = await client.listLoopRunHistory(project.projectId, loopId)
      const armed = document.armedSchedules?.[0]
      const hasActiveInstance = document.instances.some((item) =>
        ['queued', 'running', 'paused', 'awaiting_hitl', 'awaiting_review', 'blocked'].includes(
          item.status,
        ),
      )
      // Instance binding holds the run snapshot; restore definition taskPack
      // for the next prep (runOverride must not have mutated Intent draft).
      const pack = document.taskPack
      set({
        document,
        heads,
        phase: 'run',
        loading: false,
        runHistory,
        runMaterials: pack?.materials ? [...pack.materials] : [],
        runBranch: pack?.branch ?? get().runBranch,
        preflightResult: null,
      })
      if (armed && !hasActiveInstance) {
        pushToast({
          type: 'info',
          message: `Schedule armed — createRun at ${new Date(armed.fireAt).toLocaleString()}`,
          autoDismiss: 5200,
        })
      }
    } catch (error) {
      set({
        loading: false,
        error: error instanceof Error ? error.message : 'Start failed',
      })
    }
  },

  fireDueSchedules: async () => {
    // Schedule firing moved to LocalApi background runner (Wave 3B).
    // Keep a best-effort refresh so an open overlay can pick up fired runs.
    const { client, project } = useWorkbenchStore.getState()
    const loopId = get().activeLoopId
    if (!client || !project || !loopId) return
    try {
      const document = await client.getLoopGraph(project.projectId, loopId)
      if (!document) return
      const runHistory = await client.listLoopRunHistory(project.projectId, loopId)
      set({ document, runHistory })
    } catch {
      // Best-effort refresh.
    }
  },

  /** Product entry: open the active saved flow on the Run tab with taskPack materials. */
  openSavedFlowForRun: () => {
    const document = get().document
    if (!document) return
    const pack = document.taskPack
    set({
      phase: 'run',
      runMaterials: pack?.materials ? [...pack.materials] : get().runMaterials,
      runBranch: pack?.branch ?? get().runBranch,
      preflightResult: null,
      error: null,
    })
  },

  refreshRunHistory: async () => {
    const { client, project } = useWorkbenchStore.getState()
    const loopId = get().activeLoopId
    if (!client || !project || !loopId) return
    try {
      const runHistory = await client.listLoopRunHistory(project.projectId, loopId)
      set({ runHistory })
    } catch {
      // History is best-effort for the Run panel.
    }
  },

  refreshRecoverState: async () => {
    const { client, project } = useWorkbenchStore.getState()
    const loopId = get().activeLoopId
    if (!client || !project || !loopId) return
    try {
      const [offlineEventQueue, pendingConnectorOps] = await Promise.all([
        client.listOfflineLoopEventQueue(project.projectId),
        client.listPendingLoopConnectorOps(project.projectId, loopId),
      ])
      set({ offlineEventQueue, pendingConnectorOps })
    } catch {
      // Recover panel is best-effort; leave prior snapshot on transient failure.
    }
  },

  hydrateOfflineAutoSettleSummary: async () => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project || !client.getLastLoopOfflineAutoSettleSummary) return
    try {
      // Startup auto-settle is deferred on LocalApi — poll briefly for the summary.
      let summary =
        (await client.getLastLoopOfflineAutoSettleSummary(project.projectId)) ??
        null
      if (!summary) {
        for (let i = 0; i < 8; i += 1) {
          await new Promise((resolve) => setTimeout(resolve, 50))
          summary =
            (await client.getLastLoopOfflineAutoSettleSummary(
              project.projectId,
            )) ?? null
          if (summary) break
        }
      }
      if (!summary) return
      const prev = get().offlineAutoSettleSummary
      const changed =
        !prev ||
        prev.completedAt !== summary.completedAt ||
        prev.failedOrConflictCount !== summary.failedOrConflictCount ||
        prev.pendingCount !== summary.pendingCount ||
        prev.settledCount !== summary.settledCount
      set({
        offlineAutoSettleSummary: summary,
        ...(changed
          ? {
              offlineAutoSettleBarDismissed: false,
            }
          : {}),
      })
    } catch {
      // Banner hydration is best-effort.
    }
  },

  dismissOfflineAutoSettleBar: () => {
    set({ offlineAutoSettleBarDismissed: true })
  },

  openRecoverSettleFromAutoSettleBar: () => {
    const summary = get().offlineAutoSettleSummary
    const focusIds = (summary?.items ?? [])
      .filter(
        (item) =>
          item.status === 'failed' ||
          item.status === 'conflict' ||
          item.status === 'pending',
      )
      .map((item) => item.id)
    set({
      phase: 'run',
      recoverSettleFocusItemIds: focusIds,
      offlineAutoSettleBarDismissed: true,
    })
    void get().refreshRecoverState()
  },

  retryOfflineAutoSettleItem: async (itemId) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project || !client.recoverAndSettleLoopOfflineQueue) return
    if (get().recoverBusy) return
    set({ recoverBusy: true })
    try {
      const summary = await client.recoverAndSettleLoopOfflineQueue(
        project.projectId,
        { trigger: 'manual' },
      )
      set({
        offlineAutoSettleSummary: summary,
        recoverBusy: false,
        recoverSettleFocusItemIds: summary.items
          .filter(
            (item) =>
              item.status === 'failed' ||
              item.status === 'conflict' ||
              item.status === 'pending',
          )
          .map((item) => item.id),
      })
      void get().refreshRecoverState()
      void itemId
    } catch (error) {
      set({
        recoverBusy: false,
        error: error instanceof Error ? error.message : 'Retry settle failed',
      })
    }
  },

  skipOfflineAutoSettleItem: async (itemId) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return
    const current = get().offlineAutoSettleSummary
    if (!current) return
    // Prefer LocalApi skip when available; otherwise update local snapshot.
    const skipRemote = (
      client as {
        skipLoopOfflineAutoSettleItem?: (
          projectId: string,
          itemId: string,
        ) => Promise<typeof current | null>
      }
    ).skipLoopOfflineAutoSettleItem
    try {
      if (skipRemote) {
        const next = await skipRemote(project.projectId, itemId)
        if (next) {
          set({
            offlineAutoSettleSummary: next,
            recoverSettleFocusItemIds: get().recoverSettleFocusItemIds.filter(
              (id) => id !== itemId,
            ),
          })
          return
        }
      }
      const items = current.items.map((item) =>
        item.id === itemId
          ? {
              ...item,
              status: 'settled' as const,
              message: item.message
                ? `${item.message} (skipped)`
                : 'skipped by user',
              retryable: false,
            }
          : item,
      )
      const failedOrConflictCount = items.filter(
        (i) => i.status === 'failed' || i.status === 'conflict',
      ).length
      const pendingCount = items.filter((i) => i.status === 'pending').length
      const settledCount = items.filter((i) => i.status === 'settled').length
      set({
        offlineAutoSettleSummary: {
          ...current,
          items,
          settledCount,
          pendingCount,
          failedOrConflictCount,
          silentSuccess:
            failedOrConflictCount === 0 &&
            pendingCount === 0 &&
            (settledCount > 0 || items.length === 0),
        },
        recoverSettleFocusItemIds: get().recoverSettleFocusItemIds.filter(
          (id) => id !== itemId,
        ),
      })
    } catch {
      // Skip is best-effort UI dismiss.
    }
  },

  drainOfflineQueue: async () => {
    const { client, project } = useWorkbenchStore.getState()
    const loopId = get().activeLoopId
    if (!client || !project || !loopId || get().recoverBusy) return
    set({ recoverBusy: true })
    try {
      await client.drainOfflineLoopEventQueue(project.projectId, { max: 50 })
      const document = await client.getLoopGraph(project.projectId, loopId)
      const [offlineEventQueue, pendingConnectorOps] = await Promise.all([
        client.listOfflineLoopEventQueue(project.projectId),
        client.listPendingLoopConnectorOps(project.projectId, loopId),
      ])
      set({
        offlineEventQueue,
        pendingConnectorOps,
        recoverBusy: false,
        ...(document ? { document } : {}),
      })
    } catch (error) {
      set({
        recoverBusy: false,
        error: error instanceof Error ? error.message : 'Drain failed',
      })
    }
  },

  settleConnectorOp: async (instanceId) => {
    const { client, project } = useWorkbenchStore.getState()
    const loopId = get().activeLoopId
    if (!client || !project || !loopId || get().recoverBusy) return
    set({ recoverBusy: true })
    try {
      const result = await client.settleLoopConnectorOp(
        project.projectId,
        loopId,
        instanceId,
      )
      const document = await client.getLoopGraph(project.projectId, loopId)
      const pendingConnectorOps = await client.listPendingLoopConnectorOps(
        project.projectId,
        loopId,
      )
      set((state) => ({
        pendingConnectorOps,
        recoverBusy: false,
        ...(document ? { document } : {}),
        connectorSettleResults: {
          ...state.connectorSettleResults,
          [instanceId]: {
            ok: result.ok,
            ...(result.code ? { code: result.code } : {}),
            message: result.message,
            at: new Date().toISOString(),
          },
        },
      }))
    } catch (error) {
      set((state) => ({
        recoverBusy: false,
        connectorSettleResults: {
          ...state.connectorSettleResults,
          [instanceId]: {
            ok: false,
            message: error instanceof Error ? error.message : 'Settle failed',
            at: new Date().toISOString(),
          },
        },
      }))
    }
  },

  restoreFromCheckpoint: async (instanceId) => {
    const { client, project } = useWorkbenchStore.getState()
    const loopId = get().activeLoopId
    if (!client || !project || !loopId) return
    set({ loading: true, error: null })
    try {
      const document = await client.restoreLoopInstanceFromCheckpoint(
        project.projectId,
        loopId,
        instanceId,
      )
      const runHistory = await client.listLoopRunHistory(project.projectId, loopId)
      set({ document, phase: 'run', loading: false, runHistory })
    } catch (error) {
      set({
        loading: false,
        error: error instanceof Error ? error.message : 'Restore failed',
      })
    }
  },

  deriveDraftFromRun: async (instanceId) => {
    const { client, project } = useWorkbenchStore.getState()
    const loopId = get().activeLoopId
    if (!client || !project || !loopId) return
    set({ loading: true, error: null })
    try {
      const document = await client.deriveDraftFromLoopInstance(
        project.projectId,
        loopId,
        instanceId,
      )
      set({ document, phase: 'draw', loading: false })
    } catch (error) {
      set({
        loading: false,
        error: error instanceof Error ? error.message : 'Derive draft failed',
      })
    }
  },

  pauseRun: async () => {
    const { client, project } = useWorkbenchStore.getState()
    const { activeLoopId, document } = get()
    const instance = [...(document?.instances ?? [])]
      .reverse()
      .find((item) =>
        item.status === 'running' ||
        item.status === 'queued' ||
        item.status === 'awaiting_review' ||
        item.status === 'awaiting_hitl',
      )
    if (!client || !project || !activeLoopId || !instance) return
    const next = await client.pauseLoopInstance(
      project.projectId,
      activeLoopId,
      instance.id,
    )
    set({ document: next })
  },

  resumeRun: async () => {
    const { client, project } = useWorkbenchStore.getState()
    const { activeLoopId, document } = get()
    const instance = [...(document?.instances ?? [])]
      .reverse()
      .find((item) => item.status === 'paused')
    if (!client || !project || !activeLoopId || !instance) return
    const next = await client.resumeLoopInstance(
      project.projectId,
      activeLoopId,
      instance.id,
    )
    set({ document: next })
  },

  advanceRun: async () => {
    const { client, project } = useWorkbenchStore.getState()
    const { activeLoopId, document } = get()
    const instance = [...(document?.instances ?? [])]
      .reverse()
      .find(
        (item) =>
          item.status === 'running' ||
          item.status === 'queued' ||
          item.status === 'paused',
      )
    if (!client || !project || !activeLoopId || !instance) return
    if (instance.status === 'paused') return
    const next = await client.advanceLoopInstance(
      project.projectId,
      activeLoopId,
      instance.id,
    )
    set({ document: next })
  },

  resolveHitl: async (answers) => {
    const { client, project } = useWorkbenchStore.getState()
    const { activeLoopId, document } = get()
    const instance = [...(document?.instances ?? [])]
      .reverse()
      .find((item) => item.status === 'awaiting_hitl')
    if (!client || !project || !activeLoopId || !instance) return
    const next = await client.resolveLoopHitl(
      project.projectId,
      activeLoopId,
      instance.id,
      answers,
    )
    set({ document: next })
  },

  patchDutyProgress: async (nodeId, itemId, status) => {
    const { client, project } = useWorkbenchStore.getState()
    const { activeLoopId, document } = get()
    const instance = [...(document?.instances ?? [])]
      .reverse()
      .find(
        (item) =>
          item.status === 'awaiting_hitl' ||
          item.status === 'running' ||
          item.status === 'paused',
      )
    if (!client || !project || !activeLoopId || !instance) return
    const next = await client.patchLoopDutyProgress(
      project.projectId,
      activeLoopId,
      instance.id,
      { nodeId, itemId, status },
    )
    set({ document: next })
  },

  mutateDutyChecklist: async (nodeId, mutate) => {
    const { client, project } = useWorkbenchStore.getState()
    const { activeLoopId, document } = get()
    const instance = [...(document?.instances ?? [])]
      .reverse()
      .find(
        (item) =>
          item.status === 'awaiting_hitl' ||
          item.status === 'running' ||
          item.status === 'paused',
      )
    if (!client || !project || !activeLoopId || !instance) return
    const next = await client.mutateLoopDutyChecklist(
      project.projectId,
      activeLoopId,
      instance.id,
      { nodeId, mutate },
    )
    set({ document: next })
  },

  linkActiveSession: async () => {
    const { client, project } = useWorkbenchStore.getState()
    const loopId = get().activeLoopId
    const sessionId = useChatSessionStore.getState().activeSessionId
    if (!client || !project || !loopId || !sessionId) return
    const document = await client.linkLoopGraphToSession(
      project.projectId,
      loopId,
      sessionId,
    )
    if (document) {
      const heads = await client.listLoopGraphs(project.projectId)
      set({ document, heads })
    }
  },

  unlinkSession: async (sessionId) => {
    const { client, project } = useWorkbenchStore.getState()
    const loopId = get().activeLoopId
    if (!client || !project || !loopId) return
    const document = await client.unlinkLoopGraphFromSession(
      project.projectId,
      loopId,
      sessionId,
    )
    if (document) {
      const heads = await client.listLoopGraphs(project.projectId)
      set({ document, heads })
    }
  },
}))
