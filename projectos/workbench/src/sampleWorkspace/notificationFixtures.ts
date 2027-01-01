import {
  clearNotificationSamples,
  runNotificationSample,
  type NotificationSampleScenario,
} from '../dev/notificationSample'

export type SampleWorkspaceNotificationScenario = NotificationSampleScenario

export function seedSampleWorkspaceNotifications(
  scenario: SampleWorkspaceNotificationScenario = 'full_mac_pass',
): void {
  runNotificationSample(scenario)
}

export function clearSampleWorkspaceNotifications(): void {
  clearNotificationSamples()
}
