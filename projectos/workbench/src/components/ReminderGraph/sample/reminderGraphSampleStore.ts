/**
 * DEV-ONLY Reminder Graph sample store.
 * Also enabled for sample-ui-workbench via SampleWorkspaceHydrator.
 */
import { create } from 'zustand'
import { isSampleWorkspaceHydrationActive } from '../../../sampleWorkspace/sampleWorkspaceActive'
import { useChatSessionStore } from '../../../state/chatSessionStore'
import {
  buildReminderGraphSampleSnapshot,
  type ReminderGraphSampleScenario,
  type ReminderGraphSampleSnapshot,
} from './reminderGraphSampleData'

interface ReminderGraphSampleState {
  enabled: boolean
  scenario: ReminderGraphSampleScenario
  snapshot: ReminderGraphSampleSnapshot
  seedEpoch: number

  enable: (scenario?: ReminderGraphSampleScenario) => void
  disable: () => void
  setScenario: (scenario: ReminderGraphSampleScenario) => void
  openSample: (scenario?: ReminderGraphSampleScenario) => void
  replaceDocument: (document: ReminderGraphSampleSnapshot['document']) => void
}

function rebuild(
  scenario: ReminderGraphSampleScenario,
): Pick<ReminderGraphSampleState, 'scenario' | 'snapshot'> {
  return {
    scenario,
    snapshot: buildReminderGraphSampleSnapshot(scenario),
  }
}

export function reminderGraphSampleEnabled(): boolean {
  const sandbox =
    import.meta.env.VITE_PROJECTOS_SANDBOX === '1' ||
    import.meta.env.VITE_PROJECTOS_SANDBOX === 'true'
  return (
    (Boolean(import.meta.env.DEV) || sandbox || isSampleWorkspaceHydrationActive()) &&
    useReminderGraphSampleStore.getState().enabled
  )
}

export const useReminderGraphSampleStore = create<ReminderGraphSampleState>(
  (set, get) => ({
    enabled: false,
    seedEpoch: 0,
    ...rebuild('day'),

    enable: (scenario = get().scenario) => {
      set({
        enabled: true,
        seedEpoch: get().seedEpoch + 1,
        ...rebuild(scenario),
      })
    },

    disable: () => {
      set({ enabled: false })
    },

    setScenario: (scenario) => {
      if (!get().enabled) {
        set(rebuild(scenario))
        return
      }
      set({
        seedEpoch: get().seedEpoch + 1,
        ...rebuild(scenario),
      })
    },

    openSample: (scenario = get().scenario) => {
      get().enable(scenario)
      useChatSessionStore.getState().setReminderGraphOpen(true)
    },

    replaceDocument: (document) => {
      if (!get().enabled) return
      set({
        snapshot: {
          ...get().snapshot,
          document,
        },
      })
    },
  }),
)
