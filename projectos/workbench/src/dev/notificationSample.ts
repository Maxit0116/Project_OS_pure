/**
 * Notification sample helpers for DEV / sample-ui-workbench hydration.
 */

import {
  FIRST_PRINCIPLES_SUGGEST_AUTO_DISMISS_MS,
  NOTIFICATION_DEV_SAMPLE_RUN_ID,
  type AppNotificationKind,
  type PushAppNotificationInput,
} from '../notifications/notificationCenterTypes'
import { isSampleWorkspaceHydrationActive } from '../sampleWorkspace/sampleWorkspaceActive'
import { useNotificationCenterStore } from '../state/notificationCenterStore'
import { useWorkbenchStore } from '../state/workbenchStore'

export { NOTIFICATION_DEV_SAMPLE_RUN_ID }

const sampleToastIds = new Set<string>()

function isSampleNotification(runIds: string[] | undefined): boolean {
  return Boolean(runIds?.includes(NOTIFICATION_DEV_SAMPLE_RUN_ID))
}

export function isDevNotificationSample(runIds: string[] | undefined): boolean {
  return isSampleNotification(runIds)
}

function pushSample(input: Omit<PushAppNotificationInput, 'runIds'> & { runIds?: string[] }) {
  return useNotificationCenterStore.getState().pushNotification({
    ...input,
    runIds: [NOTIFICATION_DEV_SAMPLE_RUN_ID, ...(input.runIds ?? [])],
    destination: input.destination ?? 'none',
  })
}

function pushSampleToast(
  type: 'success' | 'info' | 'warning' | 'error',
  message: string,
  autoDismiss = 5000,
) {
  const before = new Set(useWorkbenchStore.getState().toasts.map((t) => t.id))
  useWorkbenchStore.getState().pushToast({
    type,
    message,
    autoDismiss,
    skipNotificationCenter: true,
  })
  const added = useWorkbenchStore.getState().toasts.find((t) => !before.has(t.id))
  if (added) sampleToastIds.add(added.id)
}

/** Clear only sample banners + sample toasts — leaves real project notifications alone. */
export function clearNotificationSamples() {
  const store = useNotificationCenterStore.getState()
  for (const item of [...store.items]) {
    if (isSampleNotification(item.runIds)) {
      store.removeNotification(item.id)
    }
  }
  const dismissToast = useWorkbenchStore.getState().dismissToast
  for (const id of [...sampleToastIds]) {
    dismissToast(id)
    sampleToastIds.delete(id)
  }
}

export type NotificationSampleScenario =
  | 'single_ask'
  | 'diff_stack'
  | 'mixed_groups'
  | 'ephemeral_fp'
  | 'toast_success'
  | 'toast_warning'
  | 'toast_error'
  | 'toast_info'
  | 'full_mac_pass'
  | 'clear'

const SAMPLE_BODIES: Record<AppNotificationKind, { title: string; body: string }> = {
  agent_ask: {
    title: '[Sample] Ask ready',
    body: 'Hover to expand stacks · click opens (sample: no navigation) · swipe right to shelve.',
  },
  agent_diff: {
    title: '[Sample] Diff ready',
    body: 'Trackpad: two-finger swipe right to shelve, left for Clear. Mouse: use ×.',
  },
  reminder: {
    title: '[Sample] Reminder due',
    body: 'Pause-on-hover applies to ephemeral items; durable samples stay until you dismiss.',
  },
  decision: {
    title: '[Sample] Decision needed',
    body: 'This sample uses destination=none so your open repo is never switched.',
  },
  toast_error: {
    title: '[Sample] Alert',
    body: 'Alert-family banner (same rail as toasts sit under).',
  },
  toast_warning: {
    title: '[Sample] Warning',
    body: 'Warning banner for stack / Clear rail practice.',
  },
  toast_info: {
    title: '[Sample] Info',
    body: 'Info banner sample.',
  },
  first_principles_suggest: {
    title: '[Sample] First Principles',
    body: 'Ephemeral suggest — hover pauses auto-dismiss; Start/Dismiss are no-ops for samples.',
  },
}

export function runNotificationSample(scenario: NotificationSampleScenario) {
  // Normal Workbench production builds never expose this.
  // Vite DEV, legacy sandbox flag, or sample-ui-workbench hydration may.
  if (
    !import.meta.env.DEV &&
    import.meta.env.VITE_PROJECTOS_SANDBOX !== '1' &&
    !isSampleWorkspaceHydrationActive()
  ) {
    return
  }

  switch (scenario) {
    case 'clear':
      clearNotificationSamples()
      return
    case 'single_ask':
      pushSample({
        kind: 'agent_ask',
        ...SAMPLE_BODIES.agent_ask,
        destination: 'none',
        actionRequired: true,
        urgency: 2,
      })
      return
    case 'diff_stack':
      for (let i = 1; i <= 3; i += 1) {
        pushSample({
          kind: 'agent_diff',
          title: `[Sample] Diff ready ${i}`,
          body: SAMPLE_BODIES.agent_diff.body,
          destination: 'none',
          actionRequired: true,
          urgency: 2,
        })
      }
      return
    case 'mixed_groups':
      pushSample({ kind: 'agent_ask', ...SAMPLE_BODIES.agent_ask, destination: 'none' })
      pushSample({ kind: 'agent_diff', ...SAMPLE_BODIES.agent_diff, destination: 'none' })
      pushSample({ kind: 'reminder', ...SAMPLE_BODIES.reminder, destination: 'none' })
      pushSample({ kind: 'decision', ...SAMPLE_BODIES.decision, destination: 'none' })
      pushSample({ kind: 'toast_warning', ...SAMPLE_BODIES.toast_warning, destination: 'none' })
      return
    case 'ephemeral_fp':
      pushSample({
        kind: 'first_principles_suggest',
        ...SAMPLE_BODIES.first_principles_suggest,
        destination: 'none',
        ephemeral: true,
        autoDismissMs: FIRST_PRINCIPLES_SUGGEST_AUTO_DISMISS_MS,
        // No visionText — sample activate path is blocked by runId marker.
      })
      return
    case 'toast_success':
      pushSampleToast('success', '[Sample] Toast success — hover pauses timer; swipe right / × dismisses.')
      return
    case 'toast_info':
      pushSampleToast('info', '[Sample] Toast info — not mirrored into Notification Center.')
      return
    case 'toast_warning':
      pushSampleToast('warning', '[Sample] Toast warning — practice pause-on-hover + swipe.')
      return
    case 'toast_error':
      pushSampleToast('error', '[Sample] Toast error — same rail as banners, below stacks.')
      return
    case 'full_mac_pass':
      clearNotificationSamples()
      runNotificationSample('diff_stack')
      runNotificationSample('mixed_groups')
      runNotificationSample('ephemeral_fp')
      runNotificationSample('toast_success')
      runNotificationSample('toast_warning')
      return
    default:
      return
  }
}
