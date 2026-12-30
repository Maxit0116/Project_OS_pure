import { describe, expect, it } from 'vitest'
import {
  createLongPressSpaceState,
  matchesMainPromptShortcut,
  reduceLongPressSpace,
} from './mainPromptShortcutMachine'

const config = { holdMs: 400, moveThresholdPx: 8 }

function spaceDown(now: number) {
  return reduceLongPressSpace(
    createLongPressSpaceState(),
    {
      type: 'keydown',
      key: ' ',
      repeat: false,
      composing: false,
      meta: false,
      ctrl: false,
      alt: false,
      shift: false,
      eligible: true,
      now,
    },
    config,
  )
}

describe('mainPromptShortcutMachine', () => {
  it('does not invoke on a short tap', () => {
    const pending = spaceDown(0)
    expect(pending.state.phase).toBe('pending')
    const released = reduceLongPressSpace(pending.state, { type: 'keyup', key: ' ' }, config)
    expect(released.state.phase).toBe('idle')
    expect(released.invoke).toBe(false)
  })

  it('invokes after the hold threshold', () => {
    const pending = spaceDown(0)
    const early = reduceLongPressSpace(pending.state, { type: 'tick', now: 200 }, config)
    expect(early.invoke).toBe(false)
    const ready = reduceLongPressSpace(pending.state, { type: 'tick', now: 400 }, config)
    expect(ready.invoke).toBe(true)
    expect(ready.state.phase).toBe('invoked')
  })

  it('cancels when the pointer drags past the threshold', () => {
    const pending = reduceLongPressSpace(
      createLongPressSpaceState(),
      {
        type: 'keydown',
        key: ' ',
        repeat: false,
        composing: false,
        meta: false,
        ctrl: false,
        alt: false,
        shift: false,
        eligible: true,
        now: 0,
        x: 10,
        y: 10,
      },
      config,
    )
    const dragged = reduceLongPressSpace(
      pending.state,
      { type: 'pointermove', x: 30, y: 10 },
      config,
    )
    expect(dragged.state.phase).toBe('idle')
    expect(dragged.invoke).toBe(false)
  })

  it('ignores space in ineligible targets and composing', () => {
    const blocked = reduceLongPressSpace(
      createLongPressSpaceState(),
      {
        type: 'keydown',
        key: ' ',
        repeat: false,
        composing: false,
        meta: false,
        ctrl: false,
        alt: false,
        shift: false,
        eligible: false,
        now: 0,
      },
      config,
    )
    expect(blocked.state.phase).toBe('idle')
    const composing = reduceLongPressSpace(
      createLongPressSpaceState(),
      {
        type: 'keydown',
        key: ' ',
        repeat: false,
        composing: true,
        meta: false,
        ctrl: false,
        alt: false,
        shift: false,
        eligible: true,
        now: 0,
      },
      config,
    )
    expect(composing.state.phase).toBe('idle')
  })

  it('swallows key repeat after invoke so the composer does not fill with spaces', () => {
    const pending = spaceDown(0)
    const invoked = reduceLongPressSpace(pending.state, { type: 'tick', now: 400 }, config)
    const repeated = reduceLongPressSpace(
      invoked.state,
      {
        type: 'keydown',
        key: ' ',
        repeat: true,
        composing: false,
        meta: false,
        ctrl: false,
        alt: false,
        shift: false,
        eligible: true,
        now: 450,
      },
      config,
    )
    expect(repeated.preventDefault).toBe(true)
    expect(repeated.invoke).toBe(false)
  })

  it('matches the default Mac and Windows backup shortcut', () => {
    expect(
      matchesMainPromptShortcut(
        { key: 'j', metaKey: true, ctrlKey: false, shiftKey: false, altKey: false },
        { key: 'j', meta: true, ctrl: true, shift: false, alt: false },
        true,
      ),
    ).toBe(true)
    expect(
      matchesMainPromptShortcut(
        { key: 'j', metaKey: false, ctrlKey: true, shiftKey: false, altKey: false },
        { key: 'j', meta: true, ctrl: true, shift: false, alt: false },
        false,
      ),
    ).toBe(true)
  })

  it('matches a customized backup shortcut exactly', () => {
    expect(
      matchesMainPromptShortcut(
        { key: 'k', metaKey: true, ctrlKey: false, shiftKey: true, altKey: false },
        { key: 'k', meta: true, ctrl: false, shift: true, alt: false },
        true,
      ),
    ).toBe(true)
    expect(
      matchesMainPromptShortcut(
        { key: 'k', metaKey: true, ctrlKey: false, shiftKey: false, altKey: false },
        { key: 'k', meta: true, ctrl: false, shift: true, alt: false },
        true,
      ),
    ).toBe(false)
  })
})
