import type { CSSProperties, PointerEvent } from 'react'
import type { ScreenRect } from '@contracts/spatial-pin'
import { ALL_RESIZE_HANDLES, resizeHandleCursor, type ResizeHandle } from './regionDrag'

interface Props {
  rect: ScreenRect
  kind: 'region' | 'stencil'
  scale?: number
  /** Leave the edge midpoints available for drawing arrows. */
  preserveAnchors?: boolean
  onStart: (event: PointerEvent<HTMLDivElement>, handle: ResizeHandle) => void
}

export default function SpatialResizeHandles({
  rect,
  kind,
  scale = 1,
  preserveAnchors = false,
  onStart,
}: Props) {
  const zoom = Math.max(scale, 0.01)
  const smallest = Math.max(1, Math.min(rect.width, rect.height))
  const edge = Math.min(8 / zoom, smallest / 3)
  const corner = Math.min(12 / zoom, smallest / 2.5)
  const baseZ = kind === 'stencil' ? 29 : 27

  return (
    <>
      {ALL_RESIZE_HANDLES.flatMap((handle) => {
        const horizontal = handle === 'top' || handle === 'bottom'
        const vertical = handle === 'left' || handle === 'right'
        const segments = (horizontal || vertical) && preserveAnchors ? [0, 1] : [-1]

        return segments.map((segment) => {
          let style: CSSProperties
          if (horizontal || vertical) {
            const length = horizontal ? rect.width : rect.height
            const inset = Math.min(corner / 2, length / 2)
            const gap = Math.min(12 / zoom, length / 6)
            let start = inset
            let end = length - inset
            if (segment === 0) end = length / 2 - gap
            if (segment === 1) start = length / 2 + gap
            const size = Math.max(0, end - start)
            style = horizontal
              ? {
                  left: rect.x + start,
                  top: (handle === 'top' ? rect.y : rect.y + rect.height) - edge / 2,
                  width: size,
                  height: edge,
                }
              : {
                  left: (handle === 'left' ? rect.x : rect.x + rect.width) - edge / 2,
                  top: rect.y + start,
                  width: edge,
                  height: size,
                }
          } else {
            const x = handle === 'topLeft' || handle === 'bottomLeft' ? rect.x : rect.x + rect.width
            const y = handle === 'topLeft' || handle === 'topRight' ? rect.y : rect.y + rect.height
            style = {
              left: x - corner / 2,
              top: y - corner / 2,
              width: corner,
              height: corner,
            }
          }
          const isCorner = !horizontal && !vertical
          return (
            <div
              key={`${handle}-${segment}`}
              className="overlay-resize-handle"
              data-handle={handle}
              data-resize-kind={kind}
              style={{
                ...style,
                cursor: resizeHandleCursor(handle),
                zIndex: baseZ + (isCorner && kind === 'region' ? 1 : 0),
              }}
              onPointerDown={(event) => {
                if (event.button !== 0) {
                  event.stopPropagation()
                  return
                }
                onStart(event, handle)
              }}
            />
          )
        })
      })}
    </>
  )
}
