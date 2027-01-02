import { describe, expect, it } from 'vitest'
import { fillDraftIfEmpty } from './fillDraftIfEmpty'
import { targetCanSubmit, targetNeedsConfirm } from './targetCapabilities'
import { settingsViewForPrompt } from './settingsLocate'

describe('fillDraftIfEmpty', () => {
  it('fills an empty draft and leaves an existing draft untouched', () => {
    let draft = ''
    expect(fillDraftIfEmpty(draft, 'hello', (value) => {
      draft = value
    })).toBe(true)
    expect(draft).toBe('hello')
    expect(fillDraftIfEmpty('keep me', 'overwrite', (value) => {
      draft = value
    })).toBe(false)
    expect(draft).toBe('hello')
  })
})

describe('target routing helpers', () => {
  it('requires confirmation before leaving the current feature', () => {
    expect(targetNeedsConfirm('diagram', 'reminder', false)).toBe(true)
    expect(targetNeedsConfirm('diagram', 'diagram', false)).toBe(false)
    expect(targetNeedsConfirm('diagram', 'diagram', true)).toBe(true)
  })

  it('submits only to targets that can handle the request', () => {
    expect(targetCanSubmit('reminder')).toBe(true)
    expect(targetCanSubmit('diagram')).toBe(true)
    expect(targetCanSubmit('wireframe')).toBe(false)
    expect(targetCanSubmit('loops')).toBe(false)
  })

  it('maps settings prompts onto existing settings views', () => {
    expect(settingsViewForPrompt('模型 API key 在哪')).toBe('models')
    expect(settingsViewForPrompt('where is the theme setting')).toBe('theme')
  })
})
