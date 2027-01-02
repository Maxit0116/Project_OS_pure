import { emptyComposerDraft } from '@contracts/index'
import type { PromptContextSnapshot } from '@contracts/main-prompt'
import { useDiagramGraphSampleStore } from '../../DiagramGraph/sample/diagramGraphSampleStore'
import { useDiagramGraphStore } from '../../../state/diagramGraphStore'
import { useLoopGraphStore } from '../../../state/loopGraphStore'
import { useMarketplaceComposeStore } from '../../../state/marketplaceComposeStore'
import { useReminderGraphStore } from '../../../state/reminderGraphStore'
import { useWorkbenchStore } from '../../../state/workbenchStore'
import { clearSubmittedMainPromptDraft, useMainPromptStore } from '../../../state/mainPromptStore'
import { useOrganizationV2Store } from '../../OrganizationV2/state/organizationV2Store'
import { fillDraftIfEmpty } from './fillDraftIfEmpty'
import { resolveMainPromptDelivery } from './resolveMainPromptDelivery'

export interface MainPromptSubmitResult {
  ok: boolean
  error?: string
  filled?: boolean
}

function contextPreamble(snapshot: PromptContextSnapshot): string {
  const lines = [`Surface: ${snapshot.title}`]
  for (const ref of snapshot.refs) {
    lines.push(`${ref.kind}: ${ref.label}`)
    if (ref.kind === 'selection' && ref.meta?.text) {
      lines.push(ref.meta.text)
    }
    if (ref.kind === 'url' && ref.meta?.url) {
      lines.push(`url: ${ref.meta.url}`)
    }
  }
  if (snapshot.mode) {
    for (const [key, value] of Object.entries(snapshot.mode)) {
      lines.push(`${key}: ${value}`)
    }
  }
  return lines.join('\n')
}

function reminderRefs(snapshot: PromptContextSnapshot): Array<{
  kind: 'diagram' | 'file' | 'feature' | 'node'
  id?: string
  path?: string
  title?: string
}> {
  const refs: Array<{
    kind: 'diagram' | 'file' | 'feature' | 'node'
    id?: string
    path?: string
    title?: string
  }> = []
  for (const ref of snapshot.refs) {
    if (ref.kind === 'diagram') {
      refs.push({ kind: 'diagram', id: ref.id, title: ref.label })
    } else if (ref.kind === 'file' || ref.kind === 'selection') {
      refs.push({ kind: 'file', path: ref.id, title: ref.label })
    } else if (ref.kind === 'node') {
      refs.push({ kind: 'node', id: ref.id, title: ref.label })
    }
  }
  return refs
}

function finishSuccess(): MainPromptSubmitResult {
  clearSubmittedMainPromptDraft()
  useMainPromptStore.getState().setText('')
  useMainPromptStore.getState().close({ saveDraft: false })
  return { ok: true }
}

export async function submitMainPromptToCurrentSurface(
  prompt: string,
  snapshot: PromptContextSnapshot,
): Promise<MainPromptSubmitResult> {
  const text = prompt.trim()
  if (!text) return { ok: false, error: 'empty' }

  const workbench = useWorkbenchStore.getState()
  if (!workbench.project || workbench.phase !== 'ready') {
    return { ok: false, error: 'no-project' }
  }

  const capability = useMainPromptStore.getState().presentation?.capability
  const delivery = resolveMainPromptDelivery(snapshot, capability)

  try {
    if (delivery === 'diagram' || delivery === 'wireframe') {
      if (
        useDiagramGraphSampleStore.getState().enabled ||
        useDiagramGraphStore.getState().sampleMode
      ) {
        return { ok: false, error: 'sample' }
      }
      const diagram = useDiagramGraphStore.getState()
      if (diagram.busy) return { ok: false, error: 'busy' }
      const artifact = await diagram.generate('overlay', {
        prompt: text,
        preserveComposerDraft: true,
      })
      const after = useDiagramGraphStore.getState()
      if (after.error) return { ok: false, error: after.error }
      if (!artifact && after.surfaceMode !== 'wireframe' && !after.pendingSummary) {
        return { ok: false, error: after.error ?? 'diagram-failed' }
      }
      return finishSuccess()
    }

    if (delivery === 'reminder') {
      const reminder = useReminderGraphStore.getState()
      if (reminder.busy) return { ok: false, error: 'busy' }
      if (!reminder.document) {
        await reminder.loadForWorkspace()
      }
      if (!useReminderGraphStore.getState().document) {
        return { ok: false, error: 'busy' }
      }
      await useReminderGraphStore.getState().sendAuthoringTurn({
        prompt: text,
        refs: reminderRefs(snapshot),
      })
      const after = useReminderGraphStore.getState()
      if (after.error) return { ok: false, error: after.error }
      return finishSuccess()
    }

    if (delivery === 'loops') {
      const loop = useLoopGraphStore.getState()
      fillDraftIfEmpty(loop.composerDraft, text, loop.setComposerDraft)
      useMainPromptStore.getState().close({ saveDraft: false })
      return { ok: true, filled: true }
    }

    if (delivery === 'organization_v2') {
      const org = useOrganizationV2Store.getState()
      const outcome = await org.ingestOrganizationPrompt(text)
      if (outcome === 'rule_diff') {
        // Keep Main Prompt open so Rule Diff Card can confirm in upperDrawer.
        fillDraftIfEmpty(org.composerDraft, text, org.setComposerDraft)
        return { ok: true, filled: true }
      }
      if (outcome === 'steered') {
        useMainPromptStore.getState().close({ saveDraft: false })
        return { ok: true, filled: true }
      }
      fillDraftIfEmpty(org.composerDraft, text, org.setComposerDraft)
      useMainPromptStore.getState().close({ saveDraft: false })
      return { ok: true, filled: true }
    }

    if (delivery === 'marketplace') {
      useMarketplaceComposeStore.getState().fillIfEmpty(text)
      useMainPromptStore.getState().close({ saveDraft: false })
      return { ok: true, filled: true }
    }

    if (delivery === 'node') {
      const nodeIds = snapshot.refs.filter((ref) => ref.kind === 'node').map((ref) => ref.id)
      if (nodeIds[0]) await workbench.selectNode(nodeIds[0])
      const payload =
        nodeIds.length > 1
          ? `${text}\n\n---\nNodes: ${snapshot.refs
              .filter((ref) => ref.kind === 'node')
              .map((ref) => ref.label)
              .join(', ')}`
          : text
      await workbench.sendPrompt(emptyComposerDraft(payload), {
        revealChat: false,
        preserveComposerDraft: true,
      })
      return finishSuccess()
    }

    if (delivery === 'chat') {
      await workbench.sendPrompt(emptyComposerDraft(text), {
        revealChat: true,
        preserveComposerDraft: true,
      })
      return finishSuccess()
    }

    const composed = `${text}\n\n---\n${contextPreamble(snapshot)}`
    await workbench.sendPrompt(emptyComposerDraft(composed), {
      revealChat: true,
      preserveComposerDraft: true,
    })
    return finishSuccess()
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

export { reminderRefs }
