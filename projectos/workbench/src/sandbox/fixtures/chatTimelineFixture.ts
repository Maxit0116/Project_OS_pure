import { createSampleChatSessionFixtures } from '../../fixtures/sampleChatSessions'
import type { Locale } from '../../i18n'
import {
  replaceSampleSessions,
  setSessionGraphSampleActive,
} from '../../state/sampleSessionRegistry'

export function seedSandboxChatSessions(locale: Locale = 'en'): void {
  const fixtures = createSampleChatSessionFixtures(locale)
  replaceSampleSessions(fixtures)
  setSessionGraphSampleActive(true)
}

export function clearSandboxChatSessions(): void {
  replaceSampleSessions([])
  setSessionGraphSampleActive(false)
}
