import { describe, expect, it } from 'vitest'
import { useBrowserStore } from '../../../state/browserStore'
import {
  SAMPLE_DOC_IDS,
  buildBrowserHtmlDocSampleSnapshot,
  buildBrowserHtmlDocSamples,
} from './browserHtmlDocSampleData'
import { useBrowserHtmlDocSampleStore } from './browserHtmlDocSampleStore'

describe('browserHtmlDocSampleData', () => {
  it('builds standard, PRD, and Dev Plan HTML docs with components', () => {
    const docs = buildBrowserHtmlDocSamples()
    expect(docs).toHaveLength(3)
    expect(docs.map((doc) => doc.id)).toEqual([
      SAMPLE_DOC_IDS.standard,
      SAMPLE_DOC_IDS.prd,
      SAMPLE_DOC_IDS['dev-plan'],
    ])
    for (const doc of docs) {
      expect(doc.html).toContain('<!doctype html>')
      expect(doc.html).toContain('class="toc"')
      expect(doc.html).toContain('class="chip')
    }
    expect(docs[1]!.html).toContain('Pulse Inbox · PRD')
    expect(docs[2]!.html).toContain('Locked decisions')
  })

  it('focuses the matching doc for each scenario', () => {
    expect(buildBrowserHtmlDocSampleSnapshot('gallery').focusDocId).toBe(
      SAMPLE_DOC_IDS.standard,
    )
    expect(buildBrowserHtmlDocSampleSnapshot('prd').focusDocId).toBe(
      SAMPLE_DOC_IDS.prd,
    )
    expect(buildBrowserHtmlDocSampleSnapshot('dev-plan').focusDocId).toBe(
      SAMPLE_DOC_IDS['dev-plan'],
    )
  })
})

describe('browserHtmlDocSampleStore', () => {
  it('injects docs into browserStore and restores on disable', () => {
    useBrowserHtmlDocSampleStore.getState().disable()
    useBrowserStore.setState({
      htmlDocs: [
        {
          id: 'htmldoc_user_keep',
          title: 'User doc',
          html: '<html></html>',
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      activeHtmlDocId: 'htmldoc_user_keep',
      sidebarMode: 'docs',
    })

    useBrowserHtmlDocSampleStore.getState().enable('prd')
    expect(useBrowserHtmlDocSampleStore.getState().enabled).toBe(true)
    expect(useBrowserStore.getState().sidebarMode).toBe('docs')
    expect(useBrowserStore.getState().activeHtmlDocId).toBe(SAMPLE_DOC_IDS.prd)
    expect(useBrowserStore.getState().htmlDocs.some((d) => d.id === 'htmldoc_user_keep')).toBe(
      true,
    )

    useBrowserHtmlDocSampleStore.getState().setScenario('dev-plan')
    expect(useBrowserStore.getState().activeHtmlDocId).toBe(SAMPLE_DOC_IDS['dev-plan'])

    useBrowserHtmlDocSampleStore.getState().disable()
    expect(useBrowserHtmlDocSampleStore.getState().enabled).toBe(false)
    expect(useBrowserStore.getState().htmlDocs).toHaveLength(1)
    expect(useBrowserStore.getState().htmlDocs[0]?.id).toBe('htmldoc_user_keep')
  })
})
