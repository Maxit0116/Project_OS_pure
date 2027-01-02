import { describe, expect, it } from 'vitest'
import {
  getOrganizationLoopRailHost,
  registerOrganizationLoopRailHost,
  subscribeOrganizationLoopRailHost,
} from './organizationLoopRailHost'

describe('organizationLoopRailHost', () => {
  it('notifies subscribers when the LeftPanel host mounts and clears', () => {
    const seen: Array<HTMLElement | null> = []
    const unsubscribe = subscribeOrganizationLoopRailHost((host) => {
      seen.push(host)
    })
    expect(seen[0]).toBeNull()

    const el = { tagName: 'DIV' } as HTMLElement
    registerOrganizationLoopRailHost(el)
    expect(getOrganizationLoopRailHost()).toBe(el)
    expect(seen.at(-1)).toBe(el)

    registerOrganizationLoopRailHost(null)
    expect(getOrganizationLoopRailHost()).toBeNull()
    expect(seen.at(-1)).toBeNull()

    unsubscribe()
  })
})
