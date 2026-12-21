/**
 * One continuous SVG for the History graph column — rails read as wires,
 * not per-row kinks. Nodes sit on lane centers; selected lane gets a soft band.
 */
import type { GithubSwimlaneRow } from './buildGithubSwimlaneModel'
import { gravatarUrl } from './swimlaneHistoryChrome'
import {
  SWIMLANE_ROW_H,
  type SwimlaneGap,
  authorInitials,
  buildSwimlaneRailPath,
  swimlaneCanvasHeight,
  swimlaneGapLanes,
  swimlaneGraphWidth,
  swimlaneLaneColor,
  swimlaneLaneX,
  swimlaneRailStrokeWidth,
  swimlaneRowTop,
} from './swimlaneRailPath'

type Props = {
  rows: readonly GithubSwimlaneRow[]
  laneCount: number
  selectedSha: string | null
  /** Inline commit accordion: rows after `afterIndex` shift down, lanes run through. */
  gap?: SwimlaneGap | null
  enableGravatar?: boolean
}

export default function SwimlaneGraphCanvas({
  rows,
  laneCount,
  selectedSha,
  gap = null,
  enableGravatar = true,
}: Props) {
  const width = swimlaneGraphWidth(laneCount)
  const height = swimlaneCanvasHeight(rows.length, SWIMLANE_ROW_H, gap?.height ?? 0)
  const selectedRow = rows.find(
    (row) => row.kind === 'commit' && row.sha === selectedSha,
  )
  const selectedLane = selectedRow?.layout.lane

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden
      style={{ display: 'block', overflow: 'visible' }}
    >
      {selectedLane !== undefined ? (
        <rect
          x={swimlaneLaneX(selectedLane) - 8}
          y={0}
          width={16}
          height={height}
          rx={4}
          fill={swimlaneLaneColor(selectedLane)}
          opacity={0.07}
        />
      ) : null}

      {gap && gap.height > 0
        ? swimlaneGapLanes(rows, gap.afterIndex).map((lane) => {
            const yTop = swimlaneRowTop(gap.afterIndex, gap) + SWIMLANE_ROW_H
            const x = swimlaneLaneX(lane)
            return (
              <path
                key={`gap-${lane}`}
                d={`M ${x} ${yTop} L ${x} ${yTop + gap.height}`}
                fill="none"
                stroke={swimlaneLaneColor(lane)}
                strokeWidth={swimlaneRailStrokeWidth(lane === selectedLane)}
                strokeOpacity={lane === selectedLane ? 1 : 0.72}
                strokeLinecap="butt"
              />
            )
          })
        : null}

      {rows.map((row, rowIndex) => {
        const y0 = swimlaneRowTop(rowIndex, gap)
        const selected =
          row.kind === 'commit' && row.sha === selectedSha
        return row.layout.rails.map((rail, railIndex) => {
          const color = swimlaneLaneColor(rail.toLane)
          const onSelectedLane =
            selectedLane !== undefined &&
            (rail.toLane === selectedLane || rail.fromLane === selectedLane)
          const d = buildSwimlaneRailPath(rail.fromLane, rail.toLane, {
            y0,
            rowH: SWIMLANE_ROW_H,
          })
          return (
            <path
              key={`${row.id}-r-${railIndex}`}
              d={d}
              fill="none"
              stroke={color}
              strokeWidth={swimlaneRailStrokeWidth(
                Boolean(selected && onSelectedLane) || onSelectedLane,
              )}
              strokeOpacity={onSelectedLane ? 1 : 0.72}
              strokeLinecap="butt"
              strokeLinejoin="round"
            />
          )
        })
      })}

      {selectedRow
        ? (() => {
            const idx = rows.findIndex((row) => row.id === selectedRow.id)
            if (idx < 0) return null
            const cy = swimlaneRowTop(idx, gap) + SWIMLANE_ROW_H / 2
            const x = swimlaneLaneX(selectedRow.layout.lane)
            return (
              <line
                x1={x}
                y1={cy}
                x2={width}
                y2={cy}
                stroke="var(--tech-accent)"
                strokeWidth={1}
                strokeOpacity={0.2}
              />
            )
          })()
        : null}

      {rows.map((row, rowIndex) => {
        const cy = swimlaneRowTop(rowIndex, gap) + SWIMLANE_ROW_H / 2
        const lane = row.layout.lane
        const color = swimlaneLaneColor(lane)
        const cx = swimlaneLaneX(lane)
        const selected =
          row.kind === 'commit' && row.sha === selectedSha

        if (row.kind === 'wip') {
          return (
            <rect
              key={row.id}
              x={cx - 5.5}
              y={cy - 5.5}
              width={11}
              height={11}
              rx={2}
              fill={color}
              stroke="var(--tech-bg-side-panel)"
              strokeWidth={1.5}
            />
          )
        }

        const rOuter = row.isMerge ? 9 : 8
        const rInner = row.isMerge ? 6.5 : 6.25
        const initials = authorInitials(row.authorName)
        const gravatar =
          enableGravatar && row.authorEmail
            ? gravatarUrl(row.authorEmail, 40)
            : null

        return (
          <g key={row.id}>
            {selected ? (
              <circle
                cx={cx}
                cy={cy}
                r={rOuter + 3}
                fill="none"
                stroke="var(--tech-accent)"
                strokeWidth={1}
                opacity={0.4}
              />
            ) : null}
            <circle
              cx={cx}
              cy={cy}
              r={rOuter}
              fill="var(--tech-bg-elevated, var(--tech-bg-side-panel))"
              stroke={color}
              strokeWidth={selected ? 2.25 : 1.75}
            />
            {row.isMerge ? (
              <>
                <circle cx={cx} cy={cy} r={rInner} fill={color} />
                <text
                  x={cx}
                  y={cy + 3.5}
                  textAnchor="middle"
                  fontSize={10}
                  fontWeight={700}
                  fill="var(--tech-bg-side-panel)"
                >
                  +
                </text>
              </>
            ) : gravatar ? (
              <>
                <clipPath id={`swim-node-${row.id}`}>
                  <circle cx={cx} cy={cy} r={rInner} />
                </clipPath>
                <circle
                  cx={cx}
                  cy={cy}
                  r={rInner}
                  fill="var(--tech-bg-muted)"
                />
                <image
                  href={gravatar}
                  x={cx - rInner}
                  y={cy - rInner}
                  width={rInner * 2}
                  height={rInner * 2}
                  clipPath={`url(#swim-node-${row.id})`}
                  preserveAspectRatio="xMidYMid slice"
                />
              </>
            ) : (
              <>
                <circle
                  cx={cx}
                  cy={cy}
                  r={rInner}
                  fill="var(--tech-bg-muted)"
                />
                <text
                  x={cx}
                  y={cy + 3.2}
                  textAnchor="middle"
                  fontSize={7.5}
                  fontWeight={650}
                  fill={color}
                  fontFamily="var(--tech-font-ui, system-ui, sans-serif)"
                >
                  {initials.slice(0, 2)}
                </text>
              </>
            )}
          </g>
        )
      })}
    </svg>
  )
}
