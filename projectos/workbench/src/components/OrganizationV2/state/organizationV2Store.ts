import { create } from 'zustand'
import type { OrgV2PushEvent } from '../../../../../contracts/organization-v2'
import {
  configureOrganizationV2Client,
  organizationV2Client,
  looksLikeClonePrompt,
} from '../client/organizationV2Client'
import {
  mapBlackboard,
  mapBudgetEvent,
  mapDomainClone,
  mapDomainDecisionCard,
  mapGate,
  mapWarRoom,
} from '../client/a4Mappers'
import {
  buildSpotlightTarget,
  type SpotlightInput,
} from '../camera/focusContextCamera'
import { budgetSemanticNodes, prefersReducedMotion } from '../camera/semanticNodeBudget'
import { DEFAULT_ORG_V2_FIXTURE } from './fixtures'
import type {
  BlueprintId,
  CloneId,
  DecisionActionId,
  DecisionCardId,
  DecisionChatMessage,
  OrgClone,
  OrganizationSnapshot,
  OrgViewMode,
  PodId,
  RuleDiffPreview,
  RuleId,
  SpotlightTarget,
  ToolLogEntry,
  ZoomLevel,
} from './types'

export type FocusDrawerMode = 'blueprint_archive' | 'clean_clone' | null

interface OrganizationV2Store {
  snapshot: OrganizationSnapshot
  viewMode: OrgViewMode
  zoom: ZoomLevel
  selectedPodId: PodId | null
  expandedPodId: PodId | null
  selectedBlueprintId: BlueprintId | null
  selectedCloneId: CloneId | null
  focusDrawerMode: FocusDrawerMode
  composerDraft: string
  reduceMotion: boolean
  spotlight: SpotlightTarget | null
  triageExpanded: boolean
  ruleDiffPreview: RuleDiffPreview | null
  executionStripExpandedByClone: Record<string, boolean>

  setViewMode: (mode: OrgViewMode) => void
  selectPod: (podId: PodId | null) => void
  expandPod: (podId: PodId) => void
  collapseToL1: () => void
  selectBlueprint: (blueprintId: BlueprintId) => void
  selectClone: (cloneId: CloneId) => void
  closeFocusDrawer: () => void
  setComposerDraft: (value: string) => void
  syncReducedMotion: () => void
  resetToFixtures: () => void

  setTriageExpanded: (open: boolean) => void
  spotlightDecision: (input: SpotlightInput) => void
  clearSpotlight: () => void
  resolveDecision: (id: DecisionCardId, action: DecisionActionId, note?: string) => Promise<void>
  toggleExecutionStrip: (cloneId: CloneId) => void
  sendCloneSteer: (cloneId: CloneId, text: string) => Promise<void>
  resolveConflictKeepAndFork: (cloneId: CloneId, text: string) => Promise<void>
  resolveConflictAbandonAndSwitch: (cloneId: CloneId, text: string) => Promise<void>
  promoteCloneRule: (cloneId: CloneId, ruleId: RuleId) => Promise<void>
  beginSpawnClone: (blueprintId: BlueprintId, missionPrompt?: string) => Promise<void>
  setRuleDiffPreview: (preview: RuleDiffPreview | null) => void
  toggleRuleDiffRowKeepParent: (fingerprint: string, keepParent: boolean) => void
  toggleInheritedCollapsed: () => void
  launchCloneFromRuleDiff: () => Promise<CloneId | null>
  ingestOrganizationPrompt: (text: string) => Promise<'filled' | 'rule_diff' | 'steered'>
  hydrateFromBackend: (projectId?: string) => Promise<void>
  applyPushEvent: (event: OrgV2PushEvent) => void
  startEventSubscription: (projectId?: string) => void
  stopEventSubscription: () => void
}

let eventSubscription: { dispose(): void } | null = null

function initialState() {
  const snapshot = structuredClone(DEFAULT_ORG_V2_FIXTURE)
  return {
    snapshot,
    viewMode: snapshot.defaultView as OrgViewMode,
    zoom: 'L1' as ZoomLevel,
    selectedPodId: null as PodId | null,
    expandedPodId: null as PodId | null,
    selectedBlueprintId: null as BlueprintId | null,
    selectedCloneId: null as CloneId | null,
    focusDrawerMode: null as FocusDrawerMode,
    composerDraft: '',
    reduceMotion: prefersReducedMotion(),
    spotlight: null as SpotlightTarget | null,
    triageExpanded: false,
    ruleDiffPreview: null as RuleDiffPreview | null,
    executionStripExpandedByClone: {} as Record<string, boolean>,
  }
}

function stampMessage(
  partial: Omit<DecisionChatMessage, 'id' | 'createdAtLabel'> & {
    id?: string
    createdAtLabel?: string
  },
): DecisionChatMessage {
  return {
    id: partial.id ?? `msg_${Math.random().toString(36).slice(2, 8)}`,
    createdAtLabel: partial.createdAtLabel ?? 'now',
    role: partial.role,
    text: partial.text,
    steeringClass: partial.steeringClass,
    forkedCloneId: partial.forkedCloneId,
    conflictCardId: partial.conflictCardId,
    optimistic: partial.optimistic,
  }
}

function upsertClone(snapshot: OrganizationSnapshot, clone: OrgClone): OrganizationSnapshot {
  const exists = snapshot.clones.some((c) => c.id === clone.id)
  const clones = exists
    ? snapshot.clones.map((c) => (c.id === clone.id ? clone : c))
    : [...snapshot.clones, clone]
  const pods = snapshot.pods.map((pod) => {
    if (pod.id !== clone.podId) return pod
    if (pod.activeCloneIds.includes(clone.id)) return pod
    return { ...pod, activeCloneIds: [...pod.activeCloneIds, clone.id] }
  })
  return { ...snapshot, clones, pods }
}

export const useOrganizationV2Store = create<OrganizationV2Store>((set, get) => ({
  ...initialState(),

  setViewMode: (mode) => set({ viewMode: mode }),

  selectPod: (podId) => set({ selectedPodId: podId }),

  expandPod: (podId) =>
    set({
      selectedPodId: podId,
      expandedPodId: podId,
      zoom: 'L2',
      selectedBlueprintId: null,
      selectedCloneId: null,
      focusDrawerMode: null,
    }),

  collapseToL1: () =>
    set({
      zoom: 'L1',
      expandedPodId: null,
      selectedBlueprintId: null,
      selectedCloneId: null,
      focusDrawerMode: null,
      spotlight: null,
    }),

  selectBlueprint: (blueprintId) =>
    set({
      selectedBlueprintId: blueprintId,
      selectedCloneId: null,
      focusDrawerMode: 'blueprint_archive',
    }),

  selectClone: (cloneId) =>
    set({
      selectedCloneId: cloneId,
      selectedBlueprintId: get().snapshot.clones.find((c) => c.id === cloneId)?.blueprintId ?? null,
      focusDrawerMode: 'clean_clone',
    }),

  closeFocusDrawer: () =>
    set({
      focusDrawerMode: null,
    }),

  setComposerDraft: (value) => set({ composerDraft: value }),

  syncReducedMotion: () => set({ reduceMotion: prefersReducedMotion() }),

  resetToFixtures: () => set(initialState()),

  setTriageExpanded: (open) => set({ triageExpanded: open }),

  spotlightDecision: (input) => {
    const state = get()
    const spotlight = buildSpotlightTarget(state.snapshot, input)
    const next: Partial<OrganizationV2Store> = {
      spotlight,
      triageExpanded: true,
    }
    if (spotlight.podId) {
      next.selectedPodId = spotlight.podId
      next.expandedPodId = spotlight.podId
      next.zoom = 'L2'
    }
    if (spotlight.cloneId) {
      next.selectedCloneId = spotlight.cloneId
      next.selectedBlueprintId = spotlight.blueprintId ?? null
      next.focusDrawerMode = 'clean_clone'
    } else if (spotlight.blueprintId) {
      next.selectedBlueprintId = spotlight.blueprintId
      next.selectedCloneId = null
      next.focusDrawerMode = 'blueprint_archive'
    }
    set(next)
  },

  clearSpotlight: () => set({ spotlight: null }),

  resolveDecision: async (id, action) => {
    const resolved = await organizationV2Client.resolveDecisionCard({ id, action })
    set((state) => ({
      snapshot: {
        ...state.snapshot,
        decisions: state.snapshot.decisions.map((card) => (card.id === id ? resolved : card)),
        executiveBriefing: {
          ...state.snapshot.executiveBriefing,
          summary: {
            en: `${state.snapshot.decisions.filter((c) => c.id !== id && c.status === 'open').length} open decisions remaining.`,
            zh: `剩余 ${state.snapshot.decisions.filter((c) => c.id !== id && c.status === 'open').length} 张待决卡。`,
          },
        },
      },
    }))
  },

  toggleExecutionStrip: (cloneId) =>
    set((state) => ({
      executionStripExpandedByClone: {
        ...state.executionStripExpandedByClone,
        [cloneId]: !state.executionStripExpandedByClone[cloneId],
      },
    })),

  sendCloneSteer: async (cloneId, text) => {
    const trimmed = text.trim()
    if (!trimmed) return
    const optimistic = stampMessage({
      role: 'human',
      text: trimmed,
      optimistic: true,
    })
    set((state) => ({
      snapshot: {
        ...state.snapshot,
        clones: state.snapshot.clones.map((clone) =>
          clone.id === cloneId ? { ...clone, messages: [...clone.messages, optimistic] } : clone,
        ),
      },
      composerDraft: '',
    }))

    const result = await organizationV2Client.steerClone({
      cloneId,
      text: trimmed,
      snapshot: get().snapshot,
    })

    set((state) => {
      let snapshot = { ...state.snapshot }
      let selectedCloneId = state.selectedCloneId

      const patchMessage = (msg: DecisionChatMessage): DecisionChatMessage => ({
        ...msg,
        id: optimistic.id,
        steeringClass: result.class,
        forkedCloneId: result.forkedClone?.id,
        conflictCardId: result.decisionCard?.id,
        optimistic: false,
      })

      snapshot = {
        ...snapshot,
        clones: snapshot.clones.map((clone) => {
          if (clone.id !== cloneId) return clone
          const messages = clone.messages.map((msg) =>
            msg.id === optimistic.id ? patchMessage(msg) : msg,
          )
          const nextStatus =
            result.class === 'conflict_gate' ? ('awaiting_human' as const) : clone.status
          return { ...clone, messages, status: nextStatus }
        }),
      }

      if (result.forkedClone) {
        snapshot = upsertClone(snapshot, result.forkedClone)
        selectedCloneId = result.forkedClone.id
      }

      if (result.decisionCard) {
        snapshot = {
          ...snapshot,
          decisions: [result.decisionCard, ...snapshot.decisions],
        }
      }

      return {
        snapshot,
        selectedCloneId,
        focusDrawerMode: selectedCloneId ? 'clean_clone' : state.focusDrawerMode,
        selectedBlueprintId:
          snapshot.clones.find((c) => c.id === selectedCloneId)?.blueprintId ??
          state.selectedBlueprintId,
      }
    })
  },

  resolveConflictKeepAndFork: async (cloneId, text) => {
    await get().sendCloneSteer(cloneId, `另开并行分身：${text}`)
  },

  resolveConflictAbandonAndSwitch: async (cloneId, text) => {
    set((state) => ({
      snapshot: {
        ...state.snapshot,
        clones: state.snapshot.clones.map((clone) =>
          clone.id === cloneId
            ? {
                ...clone,
                status: 'cancelled',
                workerStep: 'Abandoned for conflicting steer',
                messages: [
                  ...clone.messages,
                  stampMessage({
                    role: 'system',
                    text: `废弃当前进度切换：${text}`,
                  }),
                ],
              }
            : clone,
        ),
      },
    }))
    await get().sendCloneSteer(cloneId, `立刻改成：${text}`)
  },

  promoteCloneRule: async (cloneId, ruleId) => {
    const card = await organizationV2Client.proposeRulePromotion({
      cloneId,
      ruleId,
      snapshot: get().snapshot,
    })
    set((state) => ({
      snapshot: {
        ...state.snapshot,
        decisions: [card, ...state.snapshot.decisions],
      },
      triageExpanded: true,
    }))
    get().spotlightDecision(card.spotlight)
  },

  beginSpawnClone: async (blueprintId, missionPrompt) => {
    const blueprint = get().snapshot.blueprints.find((b) => b.id === blueprintId)
    if (!blueprint) return
    const prompt =
      missionPrompt?.trim() ||
      blueprint.oneSentencePrompt.en ||
      `Clone ${blueprint.displayName.en} with charter tweaks`
    const preview = await organizationV2Client.previewCloneFromPrompt({
      blueprintId,
      podId: blueprint.podId,
      missionPrompt: prompt,
      snapshot: get().snapshot,
    })
    set({
      ruleDiffPreview: preview,
      composerDraft: prompt,
      selectedBlueprintId: blueprintId,
      selectedPodId: blueprint.podId,
    })
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('projectos:main-prompt-invoke'))
    }
  },

  setRuleDiffPreview: (preview) => set({ ruleDiffPreview: preview }),

  toggleRuleDiffRowKeepParent: (fingerprint, keepParent) =>
    set((state) => {
      if (!state.ruleDiffPreview) return state
      const rows = state.ruleDiffPreview.rows.map((row) =>
        row.fingerprint === fingerprint ? { ...row, keepParent } : row,
      )
      const readyToLaunch = rows.every((row) => !row.conflict || row.keepParent)
      return {
        ruleDiffPreview: {
          ...state.ruleDiffPreview,
          rows,
          readyToLaunch,
        },
      }
    }),

  toggleInheritedCollapsed: () =>
    set((state) =>
      state.ruleDiffPreview
        ? {
            ruleDiffPreview: {
              ...state.ruleDiffPreview,
              inheritedCollapsed: !state.ruleDiffPreview.inheritedCollapsed,
            },
          }
        : state,
    ),

  launchCloneFromRuleDiff: async () => {
    const preview = get().ruleDiffPreview
    if (!preview || !preview.readyToLaunch) return null
    const clone = await organizationV2Client.launchCloneFromPreview({
      preview,
      snapshot: get().snapshot,
    })
    set((state) => {
      const snapshot = upsertClone(state.snapshot, clone)
      return {
        snapshot,
        ruleDiffPreview: null,
        selectedCloneId: clone.id,
        selectedBlueprintId: clone.blueprintId,
        selectedPodId: clone.podId,
        expandedPodId: clone.podId,
        zoom: 'L2',
        focusDrawerMode: 'clean_clone',
        viewMode: 'command_map',
      }
    })
    return clone.id
  },

  ingestOrganizationPrompt: async (text) => {
    const trimmed = text.trim()
    if (!trimmed) return 'filled'
    const state = get()

    if (state.selectedCloneId && state.focusDrawerMode === 'clean_clone') {
      await get().sendCloneSteer(state.selectedCloneId, trimmed)
      return 'steered'
    }

    if (looksLikeClonePrompt(trimmed) || state.selectedBlueprintId) {
      const blueprintId =
        state.selectedBlueprintId ??
        state.snapshot.blueprints.find((b) => b.podId === state.selectedPodId)?.id ??
        state.snapshot.blueprints[0]?.id
      if (blueprintId) {
        await get().beginSpawnClone(blueprintId, trimmed)
        return 'rule_diff'
      }
    }

    set({ composerDraft: trimmed })
    return 'filled'
  },

  hydrateFromBackend: async (projectId) => {
    if (projectId) configureOrganizationV2Client({ projectId })
    const snapshot = await organizationV2Client.getSnapshot()
    set((state) => ({
      snapshot,
      viewMode: state.viewMode || snapshot.defaultView,
    }))
  },

  applyPushEvent: (event) => {
    set((state) => {
      let snapshot = state.snapshot

      switch (event.type) {
        case 'clone.status': {
          snapshot = {
            ...snapshot,
            clones: snapshot.clones.map((clone) =>
              clone.id === event.cloneId ? { ...clone, status: event.status } : clone,
            ),
          }
          break
        }
        case 'clone.tool_log': {
          const entry: ToolLogEntry = {
            id: `tl_${Date.now()}`,
            tsLabel: event.ts.slice(11, 16) || 'now',
            tool: 'tool',
            summary: event.chunk.slice(0, 160),
          }
          snapshot = {
            ...snapshot,
            clones: snapshot.clones.map((clone) =>
              clone.id === event.cloneId
                ? { ...clone, toolLog: [...clone.toolLog, entry].slice(-80) }
                : clone,
            ),
          }
          break
        }
        case 'clone.spawned': {
          snapshot = upsertClone(snapshot, mapDomainClone(event.clone))
          break
        }
        case 'steering.ack': {
          const cloneId = event.event.cloneId
          snapshot = {
            ...snapshot,
            clones: snapshot.clones.map((clone) => {
              if (clone.id !== cloneId) return clone
              return {
                ...clone,
                messages: [
                  ...clone.messages,
                  stampMessage({
                    role: 'system',
                    text: `ACK ${event.event.class}: ${event.event.text}`,
                    steeringClass: event.event.class,
                    forkedCloneId: event.event.forkedCloneId as CloneId | undefined,
                    conflictCardId: event.event.decisionCardId as DecisionCardId | undefined,
                  }),
                ],
              }
            }),
          }
          break
        }
        case 'decision.upsert': {
          const mapped = mapDomainDecisionCard(event.card)
          const exists = snapshot.decisions.some((d) => d.id === mapped.id)
          snapshot = {
            ...snapshot,
            decisions: exists
              ? snapshot.decisions.map((d) => (d.id === mapped.id ? mapped : d))
              : [mapped, ...snapshot.decisions],
          }
          break
        }
        case 'blackboard.upsert':
        case 'blackboard.update': {
          const mapped = mapBlackboard(entryOrThrow(event))
          const exists = snapshot.blackboard.some((b) => b.id === mapped.id)
          snapshot = {
            ...snapshot,
            blackboard: exists
              ? snapshot.blackboard.map((b) => (b.id === mapped.id ? mapped : b))
              : [mapped, ...snapshot.blackboard].slice(0, 12),
          }
          break
        }
        case 'gate.status': {
          const mapped = mapGate(event.gate)
          const exists = snapshot.gates.some((g) => g.id === mapped.id)
          snapshot = {
            ...snapshot,
            gates: exists
              ? snapshot.gates.map((g) => (g.id === mapped.id ? mapped : g))
              : [mapped, ...snapshot.gates],
          }
          break
        }
        case 'war_room.status': {
          const mapped = mapWarRoom(event.room)
          const exists = snapshot.warRooms.some((w) => w.id === mapped.id)
          snapshot = {
            ...snapshot,
            warRooms: exists
              ? snapshot.warRooms.map((w) => (w.id === mapped.id ? mapped : w))
              : [mapped, ...snapshot.warRooms],
          }
          break
        }
        case 'budget.warning':
        case 'budget.alert': {
          const mapped = mapBudgetEvent(event)
          snapshot = {
            ...snapshot,
            budgetAlerts: [
              mapped,
              ...snapshot.budgetAlerts.filter((a) => a.cloneId !== mapped.cloneId),
            ].slice(0, 8),
            clones: snapshot.clones.map((clone) =>
              clone.id === mapped.cloneId && mapped.tokenUsage !== undefined
                ? {
                    ...clone,
                    budget: {
                      ...clone.budget,
                      usedTokens: mapped.tokenUsage,
                      softTokenLimit: mapped.softTokenLimit ?? clone.budget.softTokenLimit,
                      hardTokenLimit: mapped.hardTokenLimit ?? clone.budget.hardTokenLimit,
                    },
                    status: mapped.level === 'hard' ? 'paused' : clone.status,
                  }
                : clone,
            ),
          }
          break
        }
        default:
          break
      }

      return { snapshot }
    })
  },

  startEventSubscription: (projectId) => {
    if (projectId) configureOrganizationV2Client({ projectId })
    eventSubscription?.dispose()
    eventSubscription = organizationV2Client.subscribeEvents((event) => {
      get().applyPushEvent(event)
    })
  },

  stopEventSubscription: () => {
    eventSubscription?.dispose()
    eventSubscription = null
  },
}))

function entryOrThrow(event: Extract<OrgV2PushEvent, { type: 'blackboard.upsert' | 'blackboard.update' }>) {
  return event.entry
}

export function selectVisibleSemanticBudget(state: OrganizationV2Store) {
  return budgetSemanticNodes({
    zoom: state.zoom,
    pods: state.snapshot.pods,
    blueprints: state.snapshot.blueprints,
    clones: state.snapshot.clones,
    expandedPodId: state.expandedPodId,
  })
}

export function selectOpenDecisions(state: OrganizationV2Store) {
  return state.snapshot.decisions.filter((card) => card.status === 'open')
}
