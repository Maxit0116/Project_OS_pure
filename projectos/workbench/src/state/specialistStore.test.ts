import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useSpecialistStore } from './specialistStore'
import { useWorkbenchStore } from './workbenchStore'

const summary = (id: string, name: string) => ({
  id,
  domain: id,
  name,
  description: `${name} playbook`,
  specialistName: `${name} Specialist`,
  specialistRoleLabel: `${name} Specialist`,
  topicCount: 3,
  source: 'llm_draft' as const,
  reviewStatus: 'unreviewed' as const,
})

function stateFor(id: string) {
  return {
    playbook: summary(id, id),
    autonomy: 'standard' as const,
    topics: [],
    counts: { total: 3, resolved: 0, gap: 3, resolvedPercent: 0 },
    nextUp: [],
    agentDefaults: [],
    specialistDraft: {
      displayName: `${id} Specialist`,
      roleLabel: `${id} Specialist`,
      instructions: 'Practitioner.',
      playbookIds: [id],
    },
  }
}

describe('specialistStore', () => {
  const client = {
    listDomainPlaybooks: vi.fn(),
    getSpecialistState: vi.fn(),
    updateSpecialistSettings: vi.fn(),
  }

  beforeEach(() => {
    vi.clearAllMocks()
    client.listDomainPlaybooks.mockResolvedValue({
      playbooks: [summary('ecommerce', 'E-commerce'), summary('game_design', 'Game')],
    })
    client.getSpecialistState.mockImplementation(async ({ playbookId }: { playbookId: string }) =>
      stateFor(playbookId),
    )
    client.updateSpecialistSettings.mockResolvedValue({ autonomy: 'standard' })
    useSpecialistStore.setState({ byPlaybook: {}, playbooks: [], error: null })
    useWorkbenchStore.setState({
      client: client as never,
      project: { projectId: 'p1' } as never,
      pendingWorkforceDraft: null,
      createAgentComposerActive: false,
    })
  })

  it('loads every bundled playbook for the CTA', async () => {
    await useSpecialistStore.getState().loadPlaybooks('en')
    expect(useSpecialistStore.getState().playbooks.map((p) => p.id)).toEqual([
      'ecommerce',
      'game_design',
    ])
  })

  it('sends the review sign-off and refreshes that playbook', async () => {
    await useSpecialistStore.getState().setReviewed('game_design', true, 'en')
    expect(client.updateSpecialistSettings).toHaveBeenCalledWith({
      projectId: 'p1',
      review: { playbookId: 'game_design', reviewed: true },
    })
    expect(client.getSpecialistState).toHaveBeenCalledWith(
      expect.objectContaining({ playbookId: 'game_design' }),
    )
    expect(useSpecialistStore.getState().byPlaybook.game_design).toBeDefined()
  })

  it('opens a pre-filled draft card carrying the chosen playbook id', async () => {
    await useSpecialistStore.getState().beginSpecialistDraft('game_design', 'en')
    const pending = useWorkbenchStore.getState().pendingWorkforceDraft
    expect(pending?.draft.playbookIds).toEqual(['game_design'])
    expect(pending?.sourcePrompt).toBe('playbook:game_design')
    expect(useWorkbenchStore.getState().createAgentComposerActive).toBe(true)
  })

  it('records an error instead of throwing when the API fails', async () => {
    client.getSpecialistState.mockRejectedValueOnce(new Error('boom'))
    await useSpecialistStore.getState().load('ecommerce', 'en')
    expect(useSpecialistStore.getState().error).toBe('boom')
  })
})
