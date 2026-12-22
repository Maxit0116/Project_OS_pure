/**
 * Inbox idea → DeepTalk.
 *
 * A Reminder Graph memo is a scratch idea. This module takes one into AI Chat:
 * it opens a fresh DeepTalk conversation seeded with the idea (or jumps back to
 * the conversation that already discusses it) and keeps the memo's lifecycle
 * (`raw → exploring → specced → building → shipped`) in step with that thread.
 *
 * Kept out of `workbenchStore` on purpose — the store only calls the tiny
 * `syncMemo*` hooks below.
 */
import type {
  FirstPrinciplesHandoffTarget,
  FirstPrinciplesSession,
  FirstPrinciplesVerdict,
  ReminderMemo,
  ReminderMemoStatus,
} from '@contracts/index'
import { getStoreMessage } from '../i18n/storeMessages'
import { useChatSessionStore } from './chatSessionStore'
import { useReminderGraphStore } from './reminderGraphStore'
import { useWorkbenchStore } from './workbenchStore'

const TITLE_MAX = 40

/** Verdict of a confirmed thesis → memo status. */
export function memoStatusAfterThesis(
  verdict: FirstPrinciplesVerdict,
): ReminderMemoStatus {
  switch (verdict) {
    case 'go':
      return 'specced'
    case 'pivot':
      // The idea is being reshaped — still being worked out.
      return 'exploring'
    default:
      // park / kill: shelved. Links stay so the discussion can be reopened.
      return 'raw'
  }
}

/** Handoff target → memo status, or null when the handoff is not a start of work. */
export function memoStatusAfterHandoff(
  target: FirstPrinciplesHandoffTarget,
): ReminderMemoStatus | null {
  return target === 'plan' || target === 'agent' ? 'building' : null
}

/** A memo is "in discussion" once it has been linked to a chat thread. */
export function memoHasThread(memo: Pick<ReminderMemo, 'linkedChatSessionId'>): boolean {
  return Boolean(memo.linkedChatSessionId)
}

export function memoIdeaTitle(text: string): string {
  const flat = text.replace(/\s+/gu, ' ').trim()
  return flat.length > TITLE_MAX ? `${flat.slice(0, TITLE_MAX - 1)}…` : flat
}

function memoIdOf(session: FirstPrinciplesSession | null | undefined): string | null {
  return session?.origin?.kind === 'reminder_memo' ? session.origin.memoId : null
}

/** Thesis confirmed in DeepTalk → move the originating memo along. */
export function syncMemoOnThesisConfirmed(session: FirstPrinciplesSession): void {
  const memoId = memoIdOf(session)
  const verdict = session.thesis?.verdict
  if (!memoId || !verdict) return
  void useReminderGraphStore
    .getState()
    .linkMemo(memoId, { status: memoStatusAfterThesis(verdict) })
}

/** Thesis handed off to Plan / Agent → the idea is now being built. */
export function syncMemoOnHandoff(
  session: FirstPrinciplesSession,
  target: FirstPrinciplesHandoffTarget,
): void {
  const memoId = memoIdOf(session)
  const status = memoStatusAfterHandoff(target)
  if (!memoId || !status) return
  void useReminderGraphStore.getState().linkMemo(memoId, { status })
}

let openInFlight = false

export type OpenMemoResult = 'created' | 'reopened' | 'skipped'

/**
 * Take memo `memoId` into AI Chat as a DeepTalk conversation.
 *
 * - Already discussed (live linked chat) → jump back to it, restore the thread's cards.
 * - Otherwise → new chat session in DeepTalk, seeded with the idea. The previous
 *   conversation is left untouched.
 */
export async function openMemoInDeepTalk(memoId: string): Promise<OpenMemoResult> {
  if (openInFlight) return 'skipped'
  const workbench = useWorkbenchStore.getState()
  const { project, client, locale } = workbench
  if (!project || !client) return 'skipped'
  const memo = useReminderGraphStore.getState().document?.memos?.find((m) => m.id === memoId)
  if (!memo) return 'skipped'
  // One DeepTalk turn at a time: don't stomp an in-flight start/answer.
  if (workbench.firstPrinciplesBusy) return 'skipped'

  openInFlight = true
  try {
    const chat = useChatSessionStore.getState()
    useWorkbenchStore.setState({ rightPanelOpen: true, rightPanelTab: 'chat' })

    // ── Re-entry: the idea already has a live conversation ──────────────────
    const linkedId = memo.linkedChatSessionId
    if (linkedId && chat.heads.some((head) => head.id === linkedId)) {
      await chat.switchSession(linkedId)
      if (memo.linkedThesisId) {
        try {
          const thesis = await client.getThesisSession(project.projectId, memo.linkedThesisId)
          if (thesis) {
            useWorkbenchStore.setState({
              chatMode: 'deeptalk',
              askSubMode: 'first_principles',
              pendingFirstPrinciples: thesis,
            })
          }
        } catch {
          /* the transcript is still there; cards just won't be restored */
        }
      }
      useWorkbenchStore.getState().pushToast({
        type: 'info',
        message: getStoreMessage(locale, 'chat.reminderGraph.memoIdea.reopened'),
        autoDismiss: 2500,
      })
      return 'reopened'
    }

    // ── New conversation ────────────────────────────────────────────────────
    const sessionId = await chat.createSession({
      seedWelcome: false,
      chatMode: 'deeptalk',
      title: memoIdeaTitle(memo.text),
    })
    if (!sessionId) return 'skipped'
    // Fresh thread: drop any DeepTalk state carried over from the previous one.
    useWorkbenchStore.setState({
      pendingFirstPrinciples: null,
      firstPrinciplesSuggestDismissed: true,
    })

    await useWorkbenchStore.getState().beginFirstPrinciplesFromVision(memo.text, {
      origin: { kind: 'reminder_memo', memoId: memo.id },
      source: { kind: 'reminder_memo', memoId: memo.id },
    })

    const started = useWorkbenchStore.getState().pendingFirstPrinciples
    if (!started || memoIdOf(started) !== memo.id) {
      // Start failed (error already surfaced by the store) — leave the memo untouched.
      return 'skipped'
    }
    useChatSessionStore.getState().syncActiveHeadFromWorkbench()
    useChatSessionStore.getState().schedulePersist()
    await useReminderGraphStore.getState().linkMemo(memo.id, {
      status: 'exploring',
      linkedChatSessionId: sessionId,
      linkedThesisId: started.id,
    })
    return 'created'
  } finally {
    openInFlight = false
  }
}
