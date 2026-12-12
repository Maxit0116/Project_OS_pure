/**
 * DEV-ONLY Agent Flow sample store.
 * Delete with `sample/` before shipping.
 */
import { create } from 'zustand'
import { createFlowCorrection, type FlowCorrection } from '../../../state/handleRunEvent'
import {
  buildAgentFlowSampleSnapshot,
  emptySamplePoolOverlay,
  type AgentFlowSampleSnapshot,
  type AgentFlowSampleSubject,
} from './agentFlowSampleData'
import type { AgentPoolOverlayState } from '../AgentPool/projectAgentPool'
import type { AgentPoolTask } from '../AgentPool/projectAgentPool'

interface AgentFlowSampleState {
  enabled: boolean
  subject: AgentFlowSampleSubject
  snapshot: AgentFlowSampleSnapshot
  /** Local-only corrections while sample is on (never persist / never hit backend). */
  localCorrections: FlowCorrection[]
  poolOverlay: AgentPoolOverlayState
  expandedTaskIds: string[]
  historyExpandedTaskIds: string[]
  reviewingTaskId: string | null

  enable: (subject?: AgentFlowSampleSubject) => void
  disable: () => void
  setSubject: (subject: AgentFlowSampleSubject) => void
  refreshSnapshot: () => void
  addLocalCorrection: (stepId: string, message: string) => void
  toggleExpandedTaskId: (taskId: string) => void
  toggleHistoryExpandedTaskId: (taskId: string) => void
  startSampleReview: (task: AgentPoolTask) => void
  clearSampleReview: () => void
  acceptSampleTask: (taskId: string) => void
}

function rebuild(subject: AgentFlowSampleSubject): Pick<
  AgentFlowSampleState,
  'snapshot' | 'localCorrections' | 'poolOverlay' | 'expandedTaskIds' | 'historyExpandedTaskIds' | 'reviewingTaskId'
> {
  const snapshot = buildAgentFlowSampleSnapshot(subject)
  return {
    snapshot,
    localCorrections: snapshot.flowCorrections,
    poolOverlay: emptySamplePoolOverlay(snapshot.poolBaseHistory),
    expandedTaskIds: [],
    historyExpandedTaskIds: [],
    reviewingTaskId: null,
  }
}

export const useAgentFlowSampleStore = create<AgentFlowSampleState>((set, get) => ({
  enabled: false,
  subject: 'agent',
  ...rebuild('agent'),

  enable: (subject = get().subject) => {
    set({
      enabled: true,
      subject,
      ...rebuild(subject),
    })
  },

  disable: () => {
    set({
      enabled: false,
      reviewingTaskId: null,
    })
  },

  setSubject: (subject) => {
    if (!get().enabled) {
      set({ subject })
      return
    }
    set({
      subject,
      ...rebuild(subject),
    })
  },

  refreshSnapshot: () => {
    const { subject, localCorrections, poolOverlay, expandedTaskIds, historyExpandedTaskIds, reviewingTaskId } =
      get()
    const snapshot = buildAgentFlowSampleSnapshot(subject)
    set({
      snapshot,
      // Keep local UI overlays across refresh; replace baked corrections only if empty.
      localCorrections: localCorrections.length > 0 ? localCorrections : snapshot.flowCorrections,
      poolOverlay: {
        ...poolOverlay,
        historyByTaskId:
          Object.keys(poolOverlay.historyByTaskId).length > 0
            ? poolOverlay.historyByTaskId
            : snapshot.poolBaseHistory,
      },
      expandedTaskIds,
      historyExpandedTaskIds,
      reviewingTaskId,
    })
  },

  addLocalCorrection: (stepId, message) => {
    const correction = createFlowCorrection(stepId, message.trim())
    set((state) => ({
      localCorrections: [...state.localCorrections, correction],
      snapshot: {
        ...state.snapshot,
        steps: state.snapshot.steps.map((step) =>
          step.id === stepId ? { ...step, status: 'warning' as const } : step,
        ),
      },
    }))
  },

  toggleExpandedTaskId: (taskId) => {
    const current = get().expandedTaskIds
    set({
      expandedTaskIds: current.includes(taskId)
        ? current.filter((id) => id !== taskId)
        : [...current, taskId],
    })
  },

  toggleHistoryExpandedTaskId: (taskId) => {
    const current = get().historyExpandedTaskIds
    set({
      historyExpandedTaskIds: current.includes(taskId)
        ? current.filter((id) => id !== taskId)
        : [...current, taskId],
    })
  },

  startSampleReview: (task) => {
    set((state) => ({
      reviewingTaskId: task.taskId,
      poolOverlay: {
        ...state.poolOverlay,
        reviewingTaskIds: new Set([task.taskId]),
      },
    }))
  },

  clearSampleReview: () => {
    set((state) => ({
      reviewingTaskId: null,
      poolOverlay: {
        ...state.poolOverlay,
        reviewingTaskIds: new Set(),
      },
    }))
  },

  acceptSampleTask: (taskId) => {
    set((state) => {
      const removed = new Set(state.poolOverlay.removedTaskIds)
      removed.add(taskId)
      return {
        reviewingTaskId: null,
        poolOverlay: {
          ...state.poolOverlay,
          removedTaskIds: removed,
          reviewingTaskIds: new Set(),
          acceptanceByTaskId: {
            ...(state.poolOverlay.acceptanceByTaskId ?? {}),
            [taskId]: 'accepted',
          },
        },
      }
    })
  },
}))
