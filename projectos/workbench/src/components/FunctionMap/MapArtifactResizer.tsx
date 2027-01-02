import { useEffect, useRef, type CSSProperties, type PointerEvent } from 'react'
import { NodeResizeControl, ResizeControlVariant, useStore } from '@xyflow/react'
import { lockResizeCursor } from '../../hooks/resizeCursor'
import styles from './mapArtifactNodes.module.css'
import {
  useMapArtifactPointerResize,
  type ArtifactResizeEdge,
  type MapArtifactResizeEndParams,
} from './useMapArtifactPointerResize'

interface Props {
  /** React Flow node id — stack cards use `stack_*`, solo cards use `art_*`. */
  flowNodeId: string
  minWidth: number
  minHeight: number
  maxWidth: number
  maxHeight: number
  keepAspectRatio?: boolean
  onResizeStart?: () => void
  onResize?: (params: MapArtifactResizeEndParams) => void
  onResizeEnd?: (params: MapArtifactResizeEndParams) => void
}

const EDGE_CONFIG: { edge: ArtifactResizeEdge; className: string }[] = [
  { edge: 'west', className: styles.edgeWest },
  { edge: 'east', className: styles.edgeEast },
  { edge: 'north', className: styles.edgeNorth },
  { edge: 'south', className: styles.edgeSouth },
]

function MapArtifactEdgeHandle({
  flowNodeId,
  edge,
  className,
  minWidth,
  minHeight,
  maxWidth,
  maxHeight,
  onResizeStart,
  onResize,
  onResizeEnd,
}: Props & { edge: ArtifactResizeEdge; className: string }) {
  const { onPointerDown } = useMapArtifactPointerResize({
    nodeId: flowNodeId,
    edge,
    minWidth,
    minHeight,
    maxWidth,
    maxHeight,
    onResizeStart,
    onResize,
    onResizeEnd,
  })

  return (
    <div
      role="separator"
      aria-orientation={edge === 'north' || edge === 'south' ? 'horizontal' : 'vertical'}
      className={`${styles.edgeHandle} ${className} nodrag nopan`}
      onPointerDown={onPointerDown}
    />
  )
}

export default function MapArtifactResizer({
  flowNodeId,
  minWidth,
  minHeight,
  maxWidth,
  maxHeight,
  keepAspectRatio = true,
  onResizeStart,
  onResize,
  onResizeEnd,
}: Props) {
  const zoom = useStore((state) => state.transform[2])
  const releaseCursorRef = useRef<(() => void) | null>(null)

  useEffect(() => () => releaseCursorRef.current?.(), [])

  const onCornerPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    const target = event.target as HTMLElement
    const control = target.closest('.react-flow__resize-control')
    if (!control) return
    releaseCursorRef.current?.()
    const diagonal =
      (control.classList.contains('top') && control.classList.contains('right')) ||
      (control.classList.contains('bottom') && control.classList.contains('left'))
    const unlock = lockResizeCursor(diagonal ? 'nesw-resize' : 'nwse-resize')
    const release = () => {
      unlock()
      window.removeEventListener('pointerup', release, true)
      window.removeEventListener('pointercancel', release, true)
      window.removeEventListener('mouseup', release, true)
      window.removeEventListener('blur', release)
      if (releaseCursorRef.current === release) releaseCursorRef.current = null
    }
    releaseCursorRef.current = release
    window.addEventListener('pointerup', release, true)
    window.addEventListener('pointercancel', release, true)
    window.addEventListener('mouseup', release, true)
    window.addEventListener('blur', release)
  }

  const cornerOnResizeStart = onResizeStart ? () => onResizeStart() : undefined
  const cornerOnResize = onResize
    ? (_event: unknown, params: MapArtifactResizeEndParams) => onResize(params)
    : undefined
  const cornerOnResizeEnd = onResizeEnd
    ? (_event: unknown, params: MapArtifactResizeEndParams) => onResizeEnd(params)
    : undefined

  const cornerShared = {
    nodeId: flowNodeId,
    minWidth,
    minHeight,
    maxWidth,
    maxHeight,
    onResizeStart: cornerOnResizeStart,
    onResize: cornerOnResize,
    onResizeEnd: cornerOnResizeEnd,
    autoScale: false,
    keepAspectRatio,
  }

  const cornerClass = (corner: string) => `${corner} nodrag nopan`

  return (
    <div
      className={styles.resizeLayer}
      style={{ '--artifact-zoom': Math.max(zoom, 0.01) } as CSSProperties}
      onPointerDownCapture={onCornerPointerDown}
    >
      {EDGE_CONFIG.map(({ edge, className }) => (
        <MapArtifactEdgeHandle
          key={edge}
          flowNodeId={flowNodeId}
          edge={edge}
          className={className}
          minWidth={minWidth}
          minHeight={minHeight}
          maxWidth={maxWidth}
          maxHeight={maxHeight}
          onResizeStart={onResizeStart}
          onResize={onResize}
          onResizeEnd={onResizeEnd}
        />
      ))}

      <NodeResizeControl
        position="top-left"
        variant={ResizeControlVariant.Handle}
        className={cornerClass(styles.cornerNW)}
        {...cornerShared}
      />
      <NodeResizeControl
        position="top-right"
        variant={ResizeControlVariant.Handle}
        className={cornerClass(styles.cornerNE)}
        {...cornerShared}
      />
      <NodeResizeControl
        position="bottom-left"
        variant={ResizeControlVariant.Handle}
        className={cornerClass(styles.cornerSW)}
        {...cornerShared}
      />
      <NodeResizeControl
        position="bottom-right"
        variant={ResizeControlVariant.Handle}
        className={cornerClass(styles.cornerSE)}
        {...cornerShared}
      />
    </div>
  )
}
