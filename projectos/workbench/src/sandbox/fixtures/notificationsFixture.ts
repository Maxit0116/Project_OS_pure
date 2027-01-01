import {
  clearNotificationSamples,
  runNotificationSample,
  type NotificationSampleScenario,
} from '../../dev/notificationSample'

export const SANDBOX_NOTIFICATION_SCENARIOS = [
  'single_ask',
  'diff_stack',
  'mixed_groups',
  'ephemeral_fp',
  'toast_success',
  'toast_warning',
  'toast_error',
  'toast_info',
  'full_mac_pass',
  'clear',
] as const satisfies readonly NotificationSampleScenario[]

export type SandboxNotificationScenario = (typeof SANDBOX_NOTIFICATION_SCENARIOS)[number]

export function seedSandboxNotifications(scenario: SandboxNotificationScenario): void {
  runNotificationSample(scenario)
}

export function clearSandboxNotifications(): void {
  clearNotificationSamples()
}
