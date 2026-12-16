/**
 * DEV-ONLY GitHub Graph sample store.
 * Delete with `sample/` before shipping.
 */
import { create } from 'zustand'
import {
  buildGithubGraphSampleSnapshot,
  type GithubGraphSampleScenario,
  type GithubGraphSampleSnapshot,
} from './githubGraphSampleData'

interface GithubGraphSampleState {
  enabled: boolean
  scenario: GithubGraphSampleScenario
  snapshot: GithubGraphSampleSnapshot
  /** Bumps when enable/scenario changes so the overlay can re-seed nav. */
  seedEpoch: number

  enable: (scenario?: GithubGraphSampleScenario) => void
  disable: () => void
  setScenario: (scenario: GithubGraphSampleScenario) => void
  /** Open graph + enable sample in one gesture (chrome launcher). */
  openSample: (scenario?: GithubGraphSampleScenario) => void
}

function rebuild(scenario: GithubGraphSampleScenario): Pick<
  GithubGraphSampleState,
  'snapshot' | 'scenario'
> {
  return {
    scenario,
    snapshot: buildGithubGraphSampleSnapshot(scenario),
  }
}

export const useGithubGraphSampleStore = create<GithubGraphSampleState>(
  (set, get) => ({
    enabled: false,
    seedEpoch: 0,
    ...rebuild('partition'),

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
        set({ ...rebuild(scenario) })
        return
      }
      set({
        seedEpoch: get().seedEpoch + 1,
        ...rebuild(scenario),
      })
    },

    openSample: (scenario = get().scenario) => {
      set({
        enabled: true,
        seedEpoch: get().seedEpoch + 1,
        ...rebuild(scenario),
      })
    },
  }),
)
