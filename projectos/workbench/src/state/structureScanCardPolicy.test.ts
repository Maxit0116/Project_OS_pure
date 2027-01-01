import { describe, expect, it } from 'vitest'
import {
  shouldApplyStructureScanSnapshot,
  shouldHydrateCompletedScanSnapshot,
  shouldShowStructureScanCard,
} from './structureScanCardPolicy'

describe('structureScanCardPolicy', () => {
  it('shows the card only while running or failed', () => {
    expect(shouldShowStructureScanCard({ status: 'running' } as never)).toBe(true)
    expect(shouldShowStructureScanCard({ status: 'failed' } as never)).toBe(true)
    expect(shouldShowStructureScanCard({ status: 'success' } as never)).toBe(false)
    expect(shouldShowStructureScanCard({ status: 'cancelled' } as never)).toBe(false)
    expect(shouldShowStructureScanCard(null)).toBe(false)
  })

  it('rejects late snapshots for cleared scan ids and hydrates completed snapshots', () => {
    const cleared = new Set(['scan-old'])
    expect(
      shouldApplyStructureScanSnapshot({ scanId: 'scan-old', status: 'success' }, cleared),
    ).toBe(false)
    expect(
      shouldApplyStructureScanSnapshot({ scanId: 'scan-new', status: 'running' }, cleared),
    ).toBe(true)
    expect(shouldHydrateCompletedScanSnapshot({ status: 'success' })).toBe(true)
    expect(shouldHydrateCompletedScanSnapshot({ status: 'running' })).toBe(false)
  })
})
