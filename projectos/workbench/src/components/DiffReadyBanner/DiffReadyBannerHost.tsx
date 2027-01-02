import DiffReadyBanner from './DiffReadyBanner'
import { useWorkbenchStore } from '../../state/workbenchStore'
import styles from './DiffReadyBanner.module.css'

/** Focused in-app Diff Ready banner (map / center) when Diff is no longer on the radial dial. */
export default function DiffReadyBannerHost() {
  const banner = useWorkbenchStore((s) => s.diffReadyBanner)
  const dismissDiffReadyBanner = useWorkbenchStore((s) => s.dismissDiffReadyBanner)
  const navigateFromAgentNotification = useWorkbenchStore((s) => s.navigateFromAgentNotification)

  if (!banner?.visible) return null

  return (
    <div className={styles.host} data-diff-ready-banner-host="">
      <DiffReadyBanner
        title={banner.title}
        body={banner.body}
        destination={banner.destination}
        onReview={() => {
          void navigateFromAgentNotification(
            banner.destination,
            banner.runIds[0],
          )
        }}
        onDismiss={dismissDiffReadyBanner}
      />
    </div>
  )
}
