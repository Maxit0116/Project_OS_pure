import { createLucideIcon, type LucideIcon } from 'lucide-react'

// Project OS feature icons. Same 24×24 grid and rounded strokes as Lucide.
type Shape = ['path', string] | ['circle', number, number, number] | ['rect', number, number, number, number]

function custom(name: string, shapes: Shape[]): LucideIcon {
  return createLucideIcon(
    `projectos-${name}`,
    shapes.map((shape, index) => {
      const key = String(index)
      if (shape[0] === 'path') return ['path', { d: shape[1], key }]
      if (shape[0] === 'circle') return ['circle', { cx: String(shape[1]), cy: String(shape[2]), r: String(shape[3]), key }]
      return ['rect', { x: String(shape[1]), y: String(shape[2]), width: String(shape[3]), height: String(shape[4]), rx: '1.5', key }]
    }),
  )
}

/** Function map: a parent feature branching into child features. */
export const FunctionMapIcon = custom('function-map', [
  ['rect', 8, 3, 8, 5],
  ['rect', 3, 16, 7, 5],
  ['rect', 14, 16, 7, 5],
  ['path', 'M12 8v4M6.5 16v-4h11v4'],
])

/** Spatial captures: viewfinder corners framing a captured image. */
export const SpatialCaptureIcon = custom('spatial-capture', [
  ['path', 'M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3'],
  ['path', 'M6 9h3l1.5-2h3L15 9h3v8H6z'],
  ['circle', 12, 13, 2],
])

/** Sessions: a conversation connected to a follow-up conversation. */
export const SessionGraphIcon = custom('session-graph', [
  ['path', 'M5 3h9a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H8l-5 3V5a2 2 0 0 1 2-2z'],
  ['path', 'M19 8a2 2 0 0 1 2 2v11l-4-3h-5a2 2 0 0 1-2-2v-2'],
])

/** Diagram graph: different node shapes linked horizontally. */
export const DiagramGraphIcon = custom('diagram-graph', [
  ['circle', 5, 12, 2.5],
  ['rect', 15, 3, 6, 6],
  ['rect', 15, 15, 6, 6],
  ['path', 'M7.5 12H11M11 6v12M11 6h4M11 18h4'],
])

/** Reminder graph: a calendar note with a clock. */
export const ReminderGraphIcon = custom('reminder-graph', [
  ['path', 'M11 20H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v4'],
  ['path', 'M7 2v4M15 2v4M3 9h16'],
  ['circle', 17, 17, 4.5],
  ['path', 'M17 15v2l1.5 1'],
])

/** Agent flow: an execution path ending in a directed action. */
export const AgentFlowIcon = custom('agent-flow', [
  ['circle', 5, 5, 2.5],
  ['path', 'M7.5 5H16a3.5 3.5 0 0 1 0 7H8a3.5 3.5 0 0 0 0 7h12'],
  ['path', 'M17 16l3 3-3 3'],
])

/** Session fork: one conversation splitting into two conversation paths. */
export const SessionForkIcon = custom('session-fork', [
  ['path', 'M3 12h5a3 3 0 0 0 2.4-1.2l4.2-5.6A3 3 0 0 1 17 4h4'],
  ['path', 'M8 12a3 3 0 0 1 2.4 1.2l4.2 5.6A3 3 0 0 0 17 20h4'],
  ['path', 'M18 1.5 21 4l-3 2.5M18 17.5l3 2.5-3 2.5'],
])

/** Data flow: parallel directional streams between sources. */
export const DataFlowIcon = custom('data-flow', [
  ['circle', 4.5, 7, 1.5],
  ['circle', 19.5, 17, 1.5],
  ['path', 'M9 7h11M17 4l3 3-3 3'],
  ['path', 'M15 17H4M7 14l-3 3 3 3'],
])
