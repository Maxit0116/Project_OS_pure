import { memo } from 'react'
import { Handle, Position, type NodeProps } from '@xyflow/react'
import type { LiveNodeSummary } from '@contracts/index'
import { OpenGraphButton } from '../OpenGraphButton'
import LiveNodeBadge, { liveRingClass } from '../LiveNodeBadge'
import LiveNodeQuickCard from '../LiveNodeQuickCard'
import { useLiveQuickCardStore } from '../liveQuickCardStore'
import type { C4ShapeKind } from './types'
import { MAX_FILES_SHOWN } from './fileList'
import { useI18n } from '../../../i18n'
import { C4_SHAPE_COMPONENTS } from './shapes'
import styles from '../FeatureNode.module.css'

export interface C4FlowNodeData {
  shape: C4ShapeKind
  label: string
  description?: string
  technology?: string
  stereotype?: string
  members?: string[]
  /** File names listed under the box. */
  files?: string[]
  selected?: boolean
  dimmed?: boolean
  /** Live Graph activity summary for this architecture node. */
  liveSummary?: LiveNodeSummary | null
  /** Drill affordance for Wave 2 wiring. */
  canOpenGraph?: boolean
  onOpenGraph?: () => void
  openGraphLabel?: string
}

/**
 * React Flow wrapper around C4 shapes. Wave 2 registers this as node type `c4Shape`.
 * Hidden handles on all four sides so orthogonal edges can attach to any border;
 * actual attachment points are computed by the C4 orthogonal router.
 * Drill-in remains double-click on the canvas; optional button when canOpenGraph.
 */
function C4FlowNode({ id, data }: NodeProps & { data: C4FlowNodeData }) {
  const { ts } = useI18n()
  const hiddenFiles = (data.files?.length ?? 0) - MAX_FILES_SHOWN
  const Shape = C4_SHAPE_COMPONENTS[data.shape] ?? C4_SHAPE_COMPONENTS.system
  const ring = liveRingClass(data.liveSummary)
  const quickCardOpen = useLiveQuickCardStore((s) => s.openNodeId === id)
  const toggleQuickCard = useLiveQuickCardStore((s) => s.toggle)
  return (
    <div
      className={`${styles.flowHost} ${ring}`.trim()}
      data-c4-flow-node={data.shape}
      data-live-kind={data.liveSummary?.primaryKind}
    >
      <Handle id="t-top" type="target" position={Position.Top} className={styles.handleHidden} />
      <Handle id="t-bottom" type="target" position={Position.Bottom} className={styles.handleHidden} />
      <Handle id="t-left" type="target" position={Position.Left} className={styles.handleHidden} />
      <Handle id="t-right" type="target" position={Position.Right} className={styles.handleHidden} />
      <Handle id="s-top" type="source" position={Position.Top} className={styles.handleHidden} />
      <Handle id="s-bottom" type="source" position={Position.Bottom} className={styles.handleHidden} />
      <Handle id="s-left" type="source" position={Position.Left} className={styles.handleHidden} />
      <Handle id="s-right" type="source" position={Position.Right} className={styles.handleHidden} />
      <Shape
        label={data.label}
        description={data.description}
        technology={data.technology}
        stereotype={data.stereotype}
        members={data.members}
        files={data.files}
        moreFilesLabel={hiddenFiles > 0 ? ts('map.node.moreFiles', { count: hiddenFiles }) : undefined}
        selected={data.selected}
        dimmed={data.dimmed}
        className={data.canOpenGraph ? 'has-drill' : undefined}
      />
      {data.liveSummary ? (
        <>
          <LiveNodeBadge
            summary={data.liveSummary}
            compact
            reserveTopRight={Boolean(data.canOpenGraph && data.onOpenGraph)}
            expanded={quickCardOpen}
            onToggle={() => toggleQuickCard(id)}
          />
          <LiveNodeQuickCard flowNodeId={id} summary={data.liveSummary} />
        </>
      ) : null}
      {data.canOpenGraph && data.onOpenGraph ? (
        <OpenGraphButton
          label={data.openGraphLabel ?? 'Open'}
          active={data.selected}
          onOpen={data.onOpenGraph}
        />
      ) : null}
    </div>
  )
}

export default memo(C4FlowNode)
