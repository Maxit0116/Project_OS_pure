/**
 * DEV-ONLY Browser HTML Docs sample fixtures.
 * Delete with `sample/` before shipping.
 */
import type { BrowserHtmlDoc } from '../../../state/browserStore'
import {
  sampleDevPlanHtml,
  samplePrdHtml,
  sampleStandardDevDocHtml,
} from './browserSampleDocs'

export const BROWSER_HTML_DOC_SAMPLE_MARK = 'dev-browser-html-doc-sample'

export type BrowserHtmlDocSampleScenario =
  | 'gallery'
  | 'standard'
  | 'prd'
  | 'dev-plan'

export const BROWSER_HTML_DOC_SAMPLE_SCENARIOS: BrowserHtmlDocSampleScenario[] = [
  'gallery',
  'standard',
  'prd',
  'dev-plan',
]

export const SAMPLE_DOC_IDS = {
  standard: 'htmldoc_sample_standard',
  prd: 'htmldoc_sample_prd',
  'dev-plan': 'htmldoc_sample_dev_plan',
} as const

const T0 = '2026-11-08T12:00:00.000Z'

function doc(
  id: string,
  title: string,
  html: string,
  source: string,
): BrowserHtmlDoc {
  return {
    id,
    title,
    html,
    createdAt: T0,
    updatedAt: T0,
    source,
  }
}

export function buildBrowserHtmlDocSamples(): BrowserHtmlDoc[] {
  return [
    doc(
      SAMPLE_DOC_IDS.standard,
      '[DEV] Standard · HTML Docs guide',
      sampleStandardDevDocHtml(),
      BROWSER_HTML_DOC_SAMPLE_MARK,
    ),
    doc(
      SAMPLE_DOC_IDS.prd,
      '[DEV] PRD · Pulse Inbox',
      samplePrdHtml(),
      BROWSER_HTML_DOC_SAMPLE_MARK,
    ),
    doc(
      SAMPLE_DOC_IDS['dev-plan'],
      '[DEV] Dev Plan · Pulse Inbox',
      sampleDevPlanHtml(),
      BROWSER_HTML_DOC_SAMPLE_MARK,
    ),
  ]
}

export interface BrowserHtmlDocSampleSnapshot {
  scenario: BrowserHtmlDocSampleScenario
  docs: BrowserHtmlDoc[]
  focusDocId: string
}

export function buildBrowserHtmlDocSampleSnapshot(
  scenario: BrowserHtmlDocSampleScenario,
): BrowserHtmlDocSampleSnapshot {
  const docs = buildBrowserHtmlDocSamples()
  if (scenario === 'gallery' || scenario === 'standard') {
    return { scenario, docs, focusDocId: SAMPLE_DOC_IDS.standard }
  }
  if (scenario === 'prd') {
    return { scenario, docs, focusDocId: SAMPLE_DOC_IDS.prd }
  }
  return { scenario, docs, focusDocId: SAMPLE_DOC_IDS['dev-plan'] }
}

export function isBrowserSampleDocId(id: string): boolean {
  return (
    id === SAMPLE_DOC_IDS.standard ||
    id === SAMPLE_DOC_IDS.prd ||
    id === SAMPLE_DOC_IDS['dev-plan']
  )
}
