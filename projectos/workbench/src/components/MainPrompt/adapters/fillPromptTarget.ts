import type { PromptTargetId } from '@contracts/main-prompt'
import { useDiagramGraphStore } from '../../../state/diagramGraphStore'
import { useLoopGraphStore } from '../../../state/loopGraphStore'
import { useMarketplaceComposeStore } from '../../../state/marketplaceComposeStore'
import { useReminderGraphStore } from '../../../state/reminderGraphStore'
import { useWireframePackStore } from '../../../state/wireframePackStore'
import { useOrganizationV2Store } from '../../OrganizationV2/state/organizationV2Store'
import { fillDraftIfEmpty } from './fillDraftIfEmpty'

export function fillPromptTarget(target: PromptTargetId, prompt: string): boolean {
  if (target === 'reminder') {
    const store = useReminderGraphStore.getState()
    return fillDraftIfEmpty(store.composerDraft, prompt, store.setComposerDraft)
  }
  if (target === 'loops') {
    const store = useLoopGraphStore.getState()
    return fillDraftIfEmpty(store.composerDraft, prompt, store.setComposerDraft)
  }
  if (target === 'organization_v2') {
    const store = useOrganizationV2Store.getState()
    return fillDraftIfEmpty(store.composerDraft, prompt, store.setComposerDraft)
  }
  if (target === 'wireframe') {
    const store = useWireframePackStore.getState()
    return fillDraftIfEmpty(store.composerDraft, prompt, store.setComposerDraft)
  }
  if (target === 'diagram') {
    const store = useDiagramGraphStore.getState()
    return fillDraftIfEmpty(store.composerDraft, prompt, store.setComposerDraft)
  }
  if (target === 'marketplace') {
    return useMarketplaceComposeStore.getState().fillIfEmpty(prompt)
  }
  return false
}
