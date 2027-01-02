import { describe, expect, it } from 'vitest'
import catalog from '../../../../services/agent-marketplace/bundled/catalog.json'
import {
  getAgentSampleReviews,
  localizeSampleReview,
} from './agentDetailSamples'

describe('agentDetailSamples', () => {
  it('provides 1–2 sample reviews for every bundled catalog agent', () => {
    for (const listing of catalog.listings) {
      const samples = getAgentSampleReviews(listing.id, listing.name)
      expect(samples.length).toBeGreaterThanOrEqual(1)
      expect(samples.length).toBeLessThanOrEqual(2)
      for (const sample of samples) {
        expect(sample.evidenceUrl).toMatch(/^https:\/\//)
        expect(sample.en.comment.trim().length).toBeGreaterThan(0)
        expect(sample.zh.comment.trim().length).toBeGreaterThan(0)
      }
    }
  })

  it('localizes sample copy by locale', () => {
    const [sample] = getAgentSampleReviews(
      'curated.frontend-engineer',
      'Frontend Engineer',
    )
    expect(sample).toBeTruthy()
    const zh = localizeSampleReview(sample!, 'zh')
    const en = localizeSampleReview(sample!, 'en')
    expect(zh.comment).toBe(sample!.zh.comment)
    expect(en.comment).toBe(sample!.en.comment)
  })

  it('falls back to generic samples for unknown listings', () => {
    const samples = getAgentSampleReviews('community.unknown-role', 'Unknown Role')
    expect(samples).toHaveLength(2)
    expect(samples[0]!.evidenceUrl).toContain('unknown-role')
  })
})
