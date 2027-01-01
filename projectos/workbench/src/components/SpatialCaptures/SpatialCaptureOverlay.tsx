import { useEffect, useState } from 'react'
import { useI18n } from '../../i18n'
import { useSpatialCaptureStore } from '../../state/spatialCaptureStore'
import { useWorkbenchStore } from '../../state/workbenchStore'
import SpatialCaptureCanvas from './SpatialCaptureCanvas'
import GraphOverlayHeaderTitle from '../GraphOverlay/GraphOverlayHeaderTitle'
import headerStyles from '../GraphOverlay/graphOverlayHeader.module.css'
import styles from './SpatialCaptureOverlay.module.css'

/**
 * Active spatial-capture canvas — rendered inside the spatial-captures center
 * tab when a session is open (replaces the former floating overlay).
 */
export default function SpatialCaptureOverlay() {
  const project = useWorkbenchStore((s) => s.project)
  const client = useWorkbenchStore((s) => s.client)
  const { ts } = useI18n()

  const session = useSpatialCaptureStore((s) => s.activeSession)
  const closeSession = useSpatialCaptureStore((s) => s.closeSession)
  const [backdropUrl, setBackdropUrl] = useState<string | null>(null)

  useEffect(() => {
    if (!session || !client || !project) {
      setBackdropUrl(null)
      return
    }
    const path = session.backdropAssetPath
    if (!path) {
      setBackdropUrl(null)
      return
    }
    let cancelled = false
    void (async () => {
      try {
        const asset = await client.readProjectAssetBase64(project.projectId, path)
        if (!cancelled && asset) {
          setBackdropUrl(`data:${asset.mimeType};base64,${asset.base64}`)
        }
      } catch {
        if (!cancelled) setBackdropUrl(null)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [session?.id, session?.backdropAssetPath, client, project])

  return (
    <div
      className={`${styles.root} ${styles.embeddedSurface}`}
      role="region"
      aria-label={ts('spatialCaptures.title')}
      data-prompt-surface="spatial"
    >
      <div className={`${headerStyles.chrome} ${styles.toolbar}`} data-graph-overlay-chrome="">
        <GraphOverlayHeaderTitle label={ts('spatialCaptures.title')}>
          <h2 className={styles.title}>{session?.title ?? ts('spatialCaptures.title')}</h2>
          <span className={styles.frozenTag}>{ts('spatialCaptures.frozenBanner')}</span>
        </GraphOverlayHeaderTitle>
        <div className={headerStyles.trailing}>
          <button
            type="button"
            className={styles.exitBtn}
            aria-label={ts('common.close')}
            title={ts('common.close')}
            onClick={() => closeSession()}
          >
            <span>{ts('common.close')}</span>
          </button>
        </div>
      </div>
      {session ? (
        <SpatialCaptureCanvas
          session={session}
          backdropUrl={backdropUrl}
          onExit={() => closeSession()}
        />
      ) : (
        <div className={styles.loading}>{ts('spatialCaptures.loadError')}</div>
      )}
    </div>
  )
}
