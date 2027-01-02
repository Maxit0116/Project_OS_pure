import type { AgentFlowStep } from '@contracts/index'
import type { Locale } from '../i18n/types'
import { getStoreMessage } from '../i18n/storeMessages'
import type { ToastType } from '../components/ui/Toast'
import { useAgentFlowSampleStore } from '../components/AgentFlow/sample/agentFlowSampleStore'
import { createFlowCorrection, type FlowCorrection } from './handleRunEvent'

export interface RecordFlowStepNoteInput {
  stepId: string
  message: string
  flowSteps: AgentFlowStep[]
  locale: Locale
  sampleEnabled: boolean
  addSampleNote: (stepId: string, message: string) => void
  applyLiveNote: (correction: FlowCorrection) => void
  pushToast: (opts: { type: ToastType; message: string; autoDismiss?: number }) => void
}

/**
 * PSC-AF: there is no client/harness API that feeds a sentence back into an active run.
 * Record a local note (or a sample-only demo note). Never call continue/resume or pretend
 * the run was corrected.
 */
export async function recordFlowStepNote(input: RecordFlowStepNoteInput): Promise<void> {
  const trimmed = input.message.trim()
  if (!trimmed) return

  if (input.sampleEnabled) {
    input.addSampleNote(input.stepId, trimmed)
    input.pushToast({
      type: 'info',
      message: getStoreMessage(input.locale, 'agentFlow.sampleNoteRecorded'),
    })
    return
  }

  const step = input.flowSteps.find((item) => item.id === input.stepId)
  if (!step) return

  const correction = createFlowCorrection(input.stepId, trimmed)
  input.applyLiveNote(correction)
  input.pushToast({
    type: 'info',
    message: getStoreMessage(input.locale, 'agentFlow.noteRecorded'),
  })
}

export function recordFlowStepNoteFromStores(
  stepId: string,
  message: string,
  get: () => {
    flowSteps: AgentFlowStep[]
    locale: Locale
    pushToast: RecordFlowStepNoteInput['pushToast']
  },
  applyLiveNote: RecordFlowStepNoteInput['applyLiveNote'],
): Promise<void> {
  const sample = useAgentFlowSampleStore.getState()
  const { flowSteps, locale, pushToast } = get()
  return recordFlowStepNote({
    stepId,
    message,
    flowSteps,
    locale,
    sampleEnabled: sample.enabled,
    addSampleNote: sample.addLocalCorrection,
    applyLiveNote,
    pushToast,
  })
}
