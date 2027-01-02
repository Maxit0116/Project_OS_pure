import { describe, expect, it } from 'vitest'
import {
  labAcceptanceChecksVisible,
  labAcceptanceItemShowsCheckbox,
  normalizeAcceptanceItemText,
} from './labAcceptanceChecklist'

describe('labAcceptanceChecklist', () => {
  it('hides checkboxes for empty and ordinary editable lists', () => {
    expect(
      labAcceptanceChecksVisible({
        acceptanceChecklist: undefined,
      }),
    ).toBe(false)

    expect(
      labAcceptanceChecksVisible({
        acceptanceChecklist: [],
      }),
    ).toBe(false)

    expect(
      labAcceptanceChecksVisible({
        acceptanceChecklist: [
          { id: 'a1', text: 'Note to self', required: false, done: false },
        ],
      }),
    ).toBe(false)
  })

  it('shows checkboxes when Loop binding or required acceptance items exist', () => {
    expect(
      labAcceptanceChecksVisible({
        loopBinding: {
          loopId: 'loop_1',
          instanceId: 'inst_1',
          nodeId: 'node_1',
        },
        acceptanceChecklist: [
          { id: 'a1', text: 'Login works', required: true, done: false },
        ],
      }),
    ).toBe(true)

    expect(
      labAcceptanceChecksVisible({
        acceptanceChecklist: [
          { id: 'a1', text: 'Required gate', required: true, done: false },
          { id: 'a2', text: 'Optional note', required: false, done: false },
        ],
      }),
    ).toBe(true)
  })

  it('only puts checkboxes on required rows in acceptance mode', () => {
    const session = {
      acceptanceChecklist: [
        { id: 'a1', text: 'Required', required: true, done: false },
        { id: 'a2', text: 'Ordinary', required: false, done: false },
      ],
    }
    expect(labAcceptanceItemShowsCheckbox(session, { required: true })).toBe(
      true,
    )
    expect(labAcceptanceItemShowsCheckbox(session, { required: false })).toBe(
      false,
    )
  })

  it('normalizes checklist item text', () => {
    expect(normalizeAcceptanceItemText('  hello   world  ')).toBe('hello world')
    expect(normalizeAcceptanceItemText('\n\t')).toBe('')
  })
})
