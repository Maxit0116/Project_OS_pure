import { create } from 'zustand'
import type {
  PlaybookSummary,
  SpecialistAutonomy,
  SpecialistLanguage,
  SpecialistResolution,
  SpecialistState,
} from '@contracts/index'
import { useWorkbenchStore } from './workbenchStore'

/**
 * Specialist Domain Playbook state (coverage, Next-up proposals, Agent defaults).
 * Kept out of `workbenchStore`: it only talks to the API client.
 */
interface SpecialistStoreState {
  byPlaybook: Record<string, SpecialistState>
  /** Bundled playbooks offered by the "add specialist" CTA. */
  playbooks: PlaybookSummary[]
  loading: boolean
  error: string | null
  load: (playbookId: string, language: SpecialistLanguage) => Promise<void>
  loadPlaybooks: (language: SpecialistLanguage) => Promise<void>
  /** Human review sign-off for a bundled playbook (per project). */
  setReviewed: (
    playbookId: string,
    reviewed: boolean,
    language: SpecialistLanguage,
  ) => Promise<void>
  resolve: (
    playbookId: string,
    topicId: string,
    resolution: SpecialistResolution,
    language: SpecialistLanguage,
  ) => Promise<void>
  setAutonomy: (
    playbookId: string,
    autonomy: SpecialistAutonomy,
    language: SpecialistLanguage,
  ) => Promise<void>
  /** Open the standard Draft Card pre-filled from the playbook's specialist persona. */
  beginSpecialistDraft: (playbookId: string, language: SpecialistLanguage) => Promise<void>
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export const useSpecialistStore = create<SpecialistStoreState>((set, get) => ({
  byPlaybook: {},
  playbooks: [],
  loading: false,
  error: null,

  loadPlaybooks: async (language) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client?.listDomainPlaybooks || !project) return
    try {
      const result = await client.listDomainPlaybooks({
        projectId: project.projectId,
        language,
      })
      set({ playbooks: result.playbooks })
    } catch (error) {
      set({ error: describe(error) })
    }
  },

  setReviewed: async (playbookId, reviewed, language) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client?.updateSpecialistSettings || !project) return
    set({ error: null })
    try {
      await client.updateSpecialistSettings({
        projectId: project.projectId,
        review: { playbookId, reviewed },
      })
      await get().load(playbookId, language)
    } catch (error) {
      set({ error: describe(error) })
    }
  },

  load: async (playbookId, language) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client?.getSpecialistState || !project) return
    set({ loading: true, error: null })
    try {
      const state = await client.getSpecialistState({
        projectId: project.projectId,
        playbookId,
        language,
      })
      set((current) => ({
        byPlaybook: { ...current.byPlaybook, [playbookId]: state },
        loading: false,
      }))
    } catch (error) {
      set({ loading: false, error: describe(error) })
    }
  },

  resolve: async (playbookId, topicId, resolution, language) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client?.resolveSpecialistProposal || !project) return
    set({ error: null })
    try {
      const state = await client.resolveSpecialistProposal({
        projectId: project.projectId,
        playbookId,
        topicId,
        resolution,
        language,
      })
      set((current) => ({
        byPlaybook: { ...current.byPlaybook, [playbookId]: state },
      }))
    } catch (error) {
      set({ error: describe(error) })
    }
  },

  setAutonomy: async (playbookId, autonomy, language) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client?.updateSpecialistSettings || !project) return
    set({ error: null })
    try {
      await client.updateSpecialistSettings({ projectId: project.projectId, autonomy })
      await get().load(playbookId, language)
    } catch (error) {
      set({ error: describe(error) })
    }
  },

  beginSpecialistDraft: async (playbookId, language) => {
    if (!get().byPlaybook[playbookId]) await get().load(playbookId, language)
    const draft = get().byPlaybook[playbookId]?.specialistDraft
    if (!draft) return
    useWorkbenchStore.setState({
      pendingWorkforceDraft: {
        draft: {
          displayName: draft.displayName,
          roleLabel: draft.roleLabel,
          instructions: draft.instructions,
          modelProfileId: null,
          skillIds: [],
          mcpServerIds: [],
          playbookIds: draft.playbookIds,
        },
        sourcePrompt: `playbook:${playbookId}`,
        source: 'chat',
      },
      createAgentComposerActive: true,
      chatMode: 'change',
      activeCustomModeSkillId: null,
      customModePreviousChatMode: null,
    })
  },
}))
