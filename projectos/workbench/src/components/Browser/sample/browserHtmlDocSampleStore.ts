/**
 * DEV-ONLY Browser HTML Docs sample store.
 * Delete with `sample/` before shipping.
 */
import { create } from 'zustand'
import { useChatSessionStore } from '../../../state/chatSessionStore'
import {
  useBrowserStore,
  type BrowserHtmlDoc,
} from '../../../state/browserStore'
import {
  buildBrowserHtmlDocSampleSnapshot,
  isBrowserSampleDocId,
  type BrowserHtmlDocSampleScenario,
  type BrowserHtmlDocSampleSnapshot,
} from './browserHtmlDocSampleData'

interface BrowserHtmlDocSampleState {
  enabled: boolean
  scenario: BrowserHtmlDocSampleScenario
  snapshot: BrowserHtmlDocSampleSnapshot
  seedEpoch: number
  /** Non-sample docs preserved while sample is on. */
  stashedDocs: BrowserHtmlDoc[]
  stashedActiveId: string | null

  enable: (
    scenario?: BrowserHtmlDocSampleScenario,
    options?: { openOverlay?: boolean },
  ) => void
  disable: () => void
  setScenario: (scenario: BrowserHtmlDocSampleScenario) => void
  openSample: (scenario?: BrowserHtmlDocSampleScenario) => void
  applyToWorkbench: () => void
}

function rebuild(scenario: BrowserHtmlDocSampleScenario): Pick<
  BrowserHtmlDocSampleState,
  'scenario' | 'snapshot'
> {
  return {
    scenario,
    snapshot: buildBrowserHtmlDocSampleSnapshot(scenario),
  }
}

function applySnapshot(
  snapshot: BrowserHtmlDocSampleSnapshot,
  options: { openOverlay?: boolean } = {},
) {
  const browser = useBrowserStore.getState()
  const nonSample = browser.htmlDocs.filter((doc) => !isBrowserSampleDocId(doc.id))
  useBrowserStore.setState({
    htmlDocs: [...snapshot.docs, ...nonSample],
    activeHtmlDocId: snapshot.focusDocId,
    sidebarMode: 'docs',
  })
  if (options.openOverlay !== false) {
    useChatSessionStore.getState().setBrowserOverlayOpen(true)
  }
}

export const useBrowserHtmlDocSampleStore = create<BrowserHtmlDocSampleState>(
  (set, get) => ({
    enabled: false,
    seedEpoch: 0,
    stashedDocs: [],
    stashedActiveId: null,
    ...rebuild('gallery'),

    enable: (scenario = get().scenario, options) => {
      const browser = useBrowserStore.getState()
      const next = rebuild(scenario)
      set({
        enabled: true,
        seedEpoch: get().seedEpoch + 1,
        stashedDocs: browser.htmlDocs.filter((doc) => !isBrowserSampleDocId(doc.id)),
        stashedActiveId: isBrowserSampleDocId(browser.activeHtmlDocId ?? '')
          ? null
          : browser.activeHtmlDocId,
        ...next,
      })
      applySnapshot(next.snapshot, options)
    },

    disable: () => {
      const { stashedDocs, stashedActiveId } = get()
      set({ enabled: false })
      useBrowserStore.setState({
        htmlDocs: stashedDocs,
        activeHtmlDocId:
          stashedActiveId && stashedDocs.some((doc) => doc.id === stashedActiveId)
            ? stashedActiveId
            : stashedDocs[0]?.id ?? null,
        sidebarMode: stashedDocs.length > 0 ? 'docs' : 'pages',
      })
    },

    setScenario: (scenario) => {
      const next = rebuild(scenario)
      if (!get().enabled) {
        set(next)
        return
      }
      set({
        seedEpoch: get().seedEpoch + 1,
        ...next,
      })
      applySnapshot(next.snapshot)
    },

    openSample: (scenario = get().scenario) => {
      get().enable(scenario)
    },

    applyToWorkbench: () => {
      if (!get().enabled) return
      applySnapshot(get().snapshot)
    },
  }),
)
