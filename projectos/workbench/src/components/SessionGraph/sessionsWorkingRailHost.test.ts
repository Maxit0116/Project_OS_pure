import { describe, expect, it } from 'vitest'
import {
  getSessionsWorkingRailHost,
  registerSessionsWorkingRailHost,
  subscribeSessionsWorkingRailHost,
} from './sessionsWorkingRailHost'

describe('sessionsWorkingRailHost', () => {
  it('notifies subscribers when the host mounts and clears', () => {
    const seen: Array<HTMLElement | null> = []
    const unsubscribe = subscribeSessionsWorkingRailHost((host) => {
      seen.push(host)
    })
    expect(seen[0]).toBeNull()

    const el = { id: 'sessions-rail-host' } as unknown as HTMLElement
    registerSessionsWorkingRailHost(el)
    expect(getSessionsWorkingRailHost()).toBe(el)
    expect(seen.at(-1)).toBe(el)

    registerSessionsWorkingRailHost(null)
    expect(getSessionsWorkingRailHost()).toBeNull()
    expect(seen.at(-1)).toBeNull()

    unsubscribe()
  })
})
