import type { AppNotification } from './notificationCenterTypes'

export function sessionReviewForNotification(
  item: AppNotification,
): 'tidy' | 'sweep' | undefined {
  if (item.sessionReview) return item.sessionReview
  // Legacy cleanup toasts were stored without a destination.
  if (item.kind !== 'toast_info' || item.destination !== 'none') return undefined
  if (
    /session groups? ready to tidy — Review continuity clusters/.test(item.body) ||
    /同功能会话可整理 — 打开清单，把散开的续作收成可读工作线/.test(item.body)
  ) {
    return 'tidy'
  }
  if (
    /low-value sessions ready to clean — Review the list/.test(item.body) ||
    /低价值会话可清理 — 打开清单确认要保留的会话/.test(item.body)
  ) {
    return 'sweep'
  }
  return undefined
}

export async function openSessionReviewNotification(
  review: 'tidy' | 'sweep',
): Promise<void> {
  const [{ useSessionSweepStore }, { useChatSessionStore }] = await Promise.all([
    import('../state/sessionSweepStore'),
    import('../state/chatSessionStore'),
  ])
  const sweep = useSessionSweepStore.getState()
  if (review === 'tidy') sweep.openTidyReview()
  else sweep.openSweepReview()
  useChatSessionStore.getState().setCanvasOverlay('none')
}
