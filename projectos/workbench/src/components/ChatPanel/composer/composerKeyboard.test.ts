import { describe, expect, it, vi } from 'vitest'
import {
  handleComposerReactKeyDown,
  insertNewlineAtSelection,
  isComposerImeComposing,
} from './composerKeyboard'

function makeEvent(
  partial: Partial<{
    key: string
    metaKey: boolean
    ctrlKey: boolean
    altKey: boolean
    shiftKey: boolean
    keyCode: number
    isComposing: boolean
    nativeComposing: boolean
  }>,
) {
  const preventDefault = vi.fn()
  return {
    key: partial.key ?? 'Enter',
    metaKey: partial.metaKey ?? false,
    ctrlKey: partial.ctrlKey ?? false,
    altKey: partial.altKey ?? false,
    shiftKey: partial.shiftKey ?? false,
    keyCode: partial.keyCode ?? 13,
    isComposing: partial.isComposing ?? false,
    nativeEvent: { isComposing: partial.nativeComposing ?? false } as KeyboardEvent,
    preventDefault,
    currentTarget: null as unknown as HTMLTextAreaElement,
    target: null as unknown as EventTarget,
  } as unknown as import('react').KeyboardEvent<HTMLTextAreaElement> & {
    preventDefault: ReturnType<typeof vi.fn>
  }
}

describe('composerKeyboard', () => {
  it('inserts a newline at the caret', () => {
    expect(insertNewlineAtSelection('ab', 1, 1)).toEqual({ next: 'a\nb', cursor: 2 })
    expect(insertNewlineAtSelection('abcd', 1, 3)).toEqual({ next: 'a\nd', cursor: 2 })
  })

  it('detects IME composition', () => {
    expect(
      isComposerImeComposing({
        isComposing: true,
        keyCode: 13,
        nativeEvent: { isComposing: false } as KeyboardEvent,
      }),
    ).toBe(true)
    expect(
      isComposerImeComposing({
        isComposing: false,
        keyCode: 13,
        nativeEvent: { isComposing: true } as KeyboardEvent,
      }),
    ).toBe(true)
    expect(
      isComposerImeComposing({
        isComposing: false,
        keyCode: 229,
        nativeEvent: { isComposing: false } as KeyboardEvent,
      }),
    ).toBe(true)
    expect(
      isComposerImeComposing({
        isComposing: false,
        keyCode: 13,
        nativeEvent: { isComposing: false } as KeyboardEvent,
      }),
    ).toBe(false)
  })

  it('sends on plain Enter when allowed', () => {
    const onSend = vi.fn()
    const setValue = vi.fn()
    const event = makeEvent({})
    const handled = handleComposerReactKeyDown(event, {
      canSend: true,
      onSend,
      getValue: () => 'hi',
      setValue,
      getTextarea: () => null,
    })
    expect(handled).toBe(true)
    expect(event.preventDefault).toHaveBeenCalled()
    expect(onSend).toHaveBeenCalledTimes(1)
    expect(setValue).not.toHaveBeenCalled()
  })

  it('queues via onQueue while stop is visible (mid-run steer)', () => {
    const onSend = vi.fn()
    const onQueue = vi.fn()
    const event = makeEvent({})
    const handled = handleComposerReactKeyDown(event, {
      canSend: false,
      stopVisible: true,
      canQueue: true,
      onSend,
      onQueue,
      getValue: () => 'follow up',
      setValue: vi.fn(),
      getTextarea: () => null,
    })
    expect(handled).toBe(true)
    expect(onQueue).toHaveBeenCalledTimes(1)
    expect(onSend).not.toHaveBeenCalled()
  })

  it('falls back to onSend for mid-run queue when onQueue is omitted', () => {
    const onSend = vi.fn()
    const event = makeEvent({})
    const handled = handleComposerReactKeyDown(event, {
      canSend: false,
      stopVisible: true,
      onSend,
      getValue: () => 'follow up',
      setValue: vi.fn(),
      getTextarea: () => null,
    })
    expect(handled).toBe(true)
    expect(onSend).toHaveBeenCalledTimes(1)
  })

  it('does not queue while stop is visible with an empty draft', () => {
    const onSend = vi.fn()
    const onQueue = vi.fn()
    const event = makeEvent({})
    const handled = handleComposerReactKeyDown(event, {
      canSend: false,
      stopVisible: true,
      onSend,
      onQueue,
      getValue: () => '   ',
      setValue: vi.fn(),
      getTextarea: () => null,
    })
    expect(handled).toBe(true)
    expect(onQueue).not.toHaveBeenCalled()
    expect(onSend).not.toHaveBeenCalled()
  })

  it('does not send while IME is composing', () => {
    const onSend = vi.fn()
    const event = makeEvent({ isComposing: true })
    const handled = handleComposerReactKeyDown(event, {
      canSend: true,
      onSend,
      getValue: () => 'hi',
      setValue: vi.fn(),
      getTextarea: () => null,
    })
    expect(handled).toBe(false)
    expect(onSend).not.toHaveBeenCalled()
  })

  it('inserts a newline on Ctrl/Cmd+Enter', () => {
    const setValue = vi.fn()
    const onSend = vi.fn()
    const event = makeEvent({ ctrlKey: true })
    const handled = handleComposerReactKeyDown(event, {
      canSend: true,
      onSend,
      getValue: () => 'ab',
      setValue,
      getTextarea: () =>
        ({ selectionStart: 1, selectionEnd: 1 }) as HTMLTextAreaElement,
    })
    expect(handled).toBe(true)
    expect(onSend).not.toHaveBeenCalled()
    expect(setValue).toHaveBeenCalledWith('a\nb', 2)
  })

  it('allows native Shift+Enter newline', () => {
    const onSend = vi.fn()
    const event = makeEvent({ shiftKey: true })
    const handled = handleComposerReactKeyDown(event, {
      canSend: true,
      onSend,
      getValue: () => 'hi',
      setValue: vi.fn(),
      getTextarea: () => null,
    })
    expect(handled).toBe(false)
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(onSend).not.toHaveBeenCalled()
  })
})
