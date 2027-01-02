import { ControlButton, Controls, useReactFlow, useStore, type FitViewOptions } from '@xyflow/react'
import { useI18n } from '../../i18n'
import Icon from './Icon'
import styles from './CanvasControls.module.css'

interface Props {
  fitViewOptions?: FitViewOptions
  onFitView?: () => void
  position?: 'bottom-left' | 'bottom-right'
}

export default function CanvasControls({ fitViewOptions, onFitView, position = 'bottom-left' }: Props) {
  const { ts } = useI18n()
  const { zoomIn, zoomOut, fitView } = useReactFlow()
  const minZoomReached = useStore((s) => s.transform[2] <= s.minZoom)
  const maxZoomReached = useStore((s) => s.transform[2] >= s.maxZoom)

  return (
    <Controls
      className={styles.controls}
      showZoom={false}
      showFitView={false}
      showInteractive={false}
      position={position}
    >
      <ControlButton
        className="react-flow__controls-zoomin"
        title={ts('spatialCaptures.zoomIn')}
        aria-label={ts('spatialCaptures.zoomIn')}
        disabled={maxZoomReached}
        onClick={() => void zoomIn()}
      >
        <Icon name="action.zoomIn" size="sm" />
      </ControlButton>
      <ControlButton
        className="react-flow__controls-zoomout"
        title={ts('spatialCaptures.zoomOut')}
        aria-label={ts('spatialCaptures.zoomOut')}
        disabled={minZoomReached}
        onClick={() => void zoomOut()}
      >
        <Icon name="action.zoomOut" size="sm" />
      </ControlButton>
      <ControlButton
        className="react-flow__controls-fitview"
        title={ts('spatialCaptures.zoomReset')}
        aria-label={ts('spatialCaptures.zoomReset')}
        onClick={() => {
          void fitView(fitViewOptions)
          onFitView?.()
        }}
      >
        <Icon name="action.fit" size="sm" />
      </ControlButton>
    </Controls>
  )
}
