/**
 * DEV-ONLY sample chrome for Browser HTML Docs.
 * Delete with `sample/` before shipping.
 */
import { FlaskConical } from 'lucide-react'
import { useI18n } from '../../../i18n'
import TabBar from '../../ui/TabBar'
import {
  BROWSER_HTML_DOC_SAMPLE_MARK,
  BROWSER_HTML_DOC_SAMPLE_SCENARIOS,
  type BrowserHtmlDocSampleScenario,
} from './browserHtmlDocSampleData'
import { useBrowserHtmlDocSampleStore } from './browserHtmlDocSampleStore'
import styles from './BrowserHtmlDocSampleToolbar.module.css'

export default function BrowserHtmlDocSampleToolbar() {
  const { ts } = useI18n()
  const enabled = useBrowserHtmlDocSampleStore((s) => s.enabled)
  const scenario = useBrowserHtmlDocSampleStore((s) => s.scenario)
  const enable = useBrowserHtmlDocSampleStore((s) => s.enable)
  const disable = useBrowserHtmlDocSampleStore((s) => s.disable)
  const setScenario = useBrowserHtmlDocSampleStore((s) => s.setScenario)

  return (
    <div
      className={styles.root}
      data-browser-html-doc-sample={BROWSER_HTML_DOC_SAMPLE_MARK}
    >
      <button
        type="button"
        className={`${styles.toggle} ${enabled ? styles.toggleOn : ''}`}
        aria-pressed={enabled}
        title={ts('browser.sample.toggleTitle')}
        onClick={() => {
          if (enabled) disable()
          else enable(scenario)
        }}
      >
        <FlaskConical size={14} aria-hidden />
        <span>{ts('browser.sample.toggle')}</span>
      </button>

      {enabled ? (
        <>
          <span className={styles.badge}>{ts('browser.sample.badge')}</span>
          <div className={styles.subjects}>
            <TabBar
              size="sm"
              chrome="nested"
              tabs={BROWSER_HTML_DOC_SAMPLE_SCENARIOS.map((id) => ({
                id,
                label: ts(
                  `browser.sample.scenario.${id}` as 'browser.sample.scenario.gallery',
                ),
              }))}
              activeId={scenario}
              onChange={(id) => setScenario(id as BrowserHtmlDocSampleScenario)}
            />
          </div>
        </>
      ) : (
        <span className={styles.hint}>{ts('browser.sample.hint')}</span>
      )}
    </div>
  )
}
