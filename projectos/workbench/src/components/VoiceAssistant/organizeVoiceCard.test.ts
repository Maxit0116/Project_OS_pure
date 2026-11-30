import { describe, expect, it } from 'vitest'

import {
  buildOrganizeCardPrompt,
  formatOrganizeCardForSubmit,
  organizeCardUnavailableReason,
  parseOrganizeCardResponse,
} from './organizeVoiceCard'

describe('organizeVoiceCard', () => {
  it('builds a prompt that asks for JSON summary + checklist', () => {
    const prompt = buildOrganizeCardPrompt('open settings and toggle the terminal')
    expect(prompt).toMatch(/checklist/i)
    expect(prompt).toContain('open settings and toggle the terminal')
  })

  it('parses a structured model reply into a card', () => {
    const card = parseOrganizeCardResponse(
      JSON.stringify({
        summary: 'Open DevTool surfaces',
        checklist: ['Open Settings', 'Toggle terminal'],
      }),
      'open settings and toggle the terminal',
      1,
    )
    expect(card).toEqual({
      summary: 'Open DevTool surfaces',
      checklist: ['Open Settings', 'Toggle terminal'],
      sourceUtterance: 'open settings and toggle the terminal',
      revision: 1,
    })
  })

  it('parses JSON inside markdown fences', () => {
    const card = parseOrganizeCardResponse(
      '```json\n{"summary":"Do work","checklist":["A"]}\n```',
      'do work',
      2,
    )
    expect(card?.summary).toBe('Do work')
    expect(card?.checklist).toEqual(['A'])
    expect(card?.revision).toBe(2)
  })

  it('rejects raw transcript dumps without checklist structure', () => {
    expect(parseOrganizeCardResponse('just some prose', 'utterance', 1)).toBeNull()
    expect(
      parseOrganizeCardResponse(JSON.stringify({ summary: 'x', checklist: [] }), 'u', 1),
    ).toBeNull()
  })

  it('formats the card for a single submitUtterance handoff', () => {
    expect(
      formatOrganizeCardForSubmit({
        summary: 'Open apps',
        checklist: ['Open Safari', 'Open Calculator'],
        sourceUtterance: 'open safari and calculator',
        revision: 1,
      }),
    ).toBe('Open apps\n- Open Safari\n- Open Calculator')
  })

  it('reports no_model honestly when askAgent is unavailable', () => {
    expect(organizeCardUnavailableReason(false)).toBe('no_model')
    expect(organizeCardUnavailableReason(true)).toBe('failed')
  })
})
