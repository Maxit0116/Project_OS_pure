import { useI18n } from '../../i18n'
import styles from './DiagramStagePager.module.css'

/** Unmistakable notice when the stage shows a mock/sample fallback diagram. */
export default function DiagramFallbackMockBanner() {
  const { ts } = useI18n()
  return (
    <div
      className={styles.fallbackBanner}
      role="status"
      data-diagram-fallback-mock=""
      title={ts('chat.diagramGraph.fallbackMockNotice')}
    >
      <span className={styles.fallbackBadge}>{ts('chat.diagramGraph.fallbackMockBadge')}</span>
      <span className={styles.fallbackNotice}>{ts('chat.diagramGraph.fallbackMockNotice')}</span>
    </div>
  )
}
