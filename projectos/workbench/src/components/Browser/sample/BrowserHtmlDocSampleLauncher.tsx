/**
 * DEV-ONLY chrome entry: open Browser HTML Doc samples from any repo.
 * Delete with `sample/` before shipping.
 */
import { FileCode2 } from 'lucide-react'
import { useI18n } from '../../../i18n'
import { useBrowserHtmlDocSampleStore } from './browserHtmlDocSampleStore'
import styles from './BrowserHtmlDocSampleLauncher.module.css'

interface Props {
  compact?: boolean
}

export default function BrowserHtmlDocSampleLauncher({ compact = false }: Props) {
  const { ts } = useI18n()
  const enabled = useBrowserHtmlDocSampleStore((s) => s.enabled)
  const openSample = useBrowserHtmlDocSampleStore((s) => s.openSample)
  const disable = useBrowserHtmlDocSampleStore((s) => s.disable)

  return (
    <button
      type="button"
      className={`${styles.trigger} ${compact ? styles.compactTrigger : ''} ${enabled ? styles.triggerOn : ''}`}
      title={ts('browser.sample.launcherTitle')}
      aria-label={ts('browser.sample.launcherTitle')}
      aria-pressed={enabled}
      data-browser-html-doc-sample-launcher=""
      onClick={() => {
        if (enabled) {
          disable()
          return
        }
        openSample('gallery')
      }}
    >
      <FileCode2 size={compact ? 14 : 16} strokeWidth={1.75} aria-hidden />
      <span className={styles.mark} aria-hidden>
        S
      </span>
    </button>
  )
}
