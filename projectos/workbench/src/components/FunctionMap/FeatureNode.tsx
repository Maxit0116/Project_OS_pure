import { memo } from 'react'
import { Handle, Position, type NodeProps } from '@xyflow/react'
import { FeatureNodeCard, type FeatureNodeData } from './FeatureNodeCard'
import LiveNodeQuickCard from './LiveNodeQuickCard'
import { useLiveQuickCardStore } from './liveQuickCardStore'
import styles from './FeatureNode.module.css'

export type { FeatureNodeData }
export { isPurposeFirstArchitectureLevel, featureNodeAccent } from './FeatureNodeCard'

/**
 * Feature cards. Invisible center handles satisfy React Flow's edge plumbing;
 * visible attachment points are computed per-edge on an ellipse in FloatingStraightEdge.
 */
function FeatureNode({ id, data }: NodeProps & { data: FeatureNodeData }) {
  const quickCardOpen = useLiveQuickCardStore((s) => s.openNodeId === id)
  const toggleQuickCard = useLiveQuickCardStore((s) => s.toggle)
  return (
    <div className={styles.flowHost}>
      <Handle type="target" position={Position.Top} className={styles.handleHidden} />
      <Handle type="source" position={Position.Bottom} className={styles.handleHidden} />
      <FeatureNodeCard
        data={data}
        liveBadgeExpanded={quickCardOpen}
        onToggleLiveBadge={() => toggleQuickCard(id)}
      />
      {data.liveSummary ? <LiveNodeQuickCard flowNodeId={id} summary={data.liveSummary} /> : null}
    </div>
  )
}

export default memo(FeatureNode)
