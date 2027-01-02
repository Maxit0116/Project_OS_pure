/**
 * DEV-ONLY Diagram Graph sample fixtures.
 * Delete this module (and the sample toolbar/store wiring) before shipping.
 *
 * Shows what Diagram Graph can render today for each visual type hint,
 * plus an in-memory ui-wireframe pack — no model / GitHub / skill install.
 */
import {
  DIAGRAM_DESIGN_SKILL_ID,
  emptyDiagramNotes,
  WIREFRAME_PACK_VISUAL_FAMILY,
  type DiagramArtifact,
  type DiagramArtifactMeta,
  type DiagramNotesDocument,
  type DiagramSkillPackStatus,
  type DiagramVisualTypeHint,
  type WireframePack,
  type WireframeScreen,
} from '@contracts/index'
import {
  sampleArchitectureHtml,
  sampleDataFlowHtml,
  sampleFlowchartHtml,
  sampleSequenceHtml,
  sampleStateHtml,
  sampleWireframeCoverHtml,
  sampleWireframeScreenHtml,
} from './diagramSampleHtml'
import { diagramSampleSource } from './diagramSampleLinks'
import type { Locale } from '../../../i18n'

export const DIAGRAM_GRAPH_SAMPLE_MARK = 'dev-diagram-graph-sample'

export type DiagramGraphSampleScenario =
  | 'gallery'
  | 'architecture'
  | 'sequence'
  | 'flowchart'
  | 'data-flow'
  | 'state'
  | 'ui-wireframe'

export const DIAGRAM_GRAPH_SAMPLE_SCENARIOS: DiagramGraphSampleScenario[] = [
  'gallery',
  'architecture',
  'sequence',
  'flowchart',
  'data-flow',
  'state',
  'ui-wireframe',
]

const T0 = Date.parse('2026-11-08T12:00:00.000Z')

function iso(offsetDays: number): string {
  return new Date(T0 + offsetDays * 86_400_000).toISOString()
}

function notesFor(
  diagramId: string,
  blocks: Array<{ title: string; body: string }>,
): DiagramNotesDocument {
  return {
    version: 1,
    diagramId,
    updatedAt: iso(1),
    blocks: blocks.map((block, index) => ({
      id: `${diagramId}-note-${index + 1}`,
      title: block.title,
      body: block.body,
      updatedAt: iso(1),
    })),
  }
}

function artifact(input: {
  id: string
  title: string
  visualType: Exclude<DiagramVisualTypeHint, 'auto' | 'ui-wireframe'>
  prompt: string
  html: string
  day: number
  notes: DiagramNotesDocument
  locale: Locale
}): DiagramArtifact {
  // Where each diagram came from (chat message / manual), so Diagram Graph can link back to it.
  const source = diagramSampleSource(input.id, input.locale)
  return {
    id: input.id,
    title: input.title,
    visualType: input.visualType,
    prompt: input.prompt,
    createdAt: iso(input.day),
    sourceSessionId: source.sourceSessionId,
    origin: source.origin,
    htmlRelPath: `.projectos/diagrams/${input.id}.html`,
    styleProfile: 'project-os-tech',
    hasNotes: true,
    notesUpdatedAt: input.notes.updatedAt,
    html: input.html,
    notes: input.notes,
  }
}

export function buildDiagramSampleArtifacts(locale: Locale = 'en'): DiagramArtifact[] {
  return [
    artifact({
      id: 'diag_sample_architecture',
      title: '[DEV] Architecture · Pulse context',
      visualType: 'architecture',
      prompt: 'Draw the Pulse SaaS architecture: Web App, Local API, Agents, GitHub, Postgres, object store, skills.',
      html: sampleArchitectureHtml(),
      day: 0,
      locale,
      notes: notesFor('diag_sample_architecture', [
        {
          title: 'Design intent',
          body: 'Descriptive architecture only — not Function Map / C4. Accent = Local API focal system.',
        },
        {
          title: 'What to inspect',
          body: 'Rail item, iframe stage, notebook blocks, type hint Architecture.',
        },
      ]),
    }),
    artifact({
      id: 'diag_sample_sequence',
      title: '[DEV] Sequence · token refresh',
      visualType: 'sequence',
      prompt: 'Sequence diagram for bearer token refresh when GET /me returns 401.',
      html: sampleSequenceHtml(),
      day: 1,
      locale,
      notes: notesFor('diag_sample_sequence', [
        {
          title: 'Design intent',
          body: 'Time top→bottom. Accent messages = refresh path; blue = session persist.',
        },
      ]),
    }),
    artifact({
      id: 'diag_sample_flowchart',
      title: '[DEV] Flowchart · dirty-tree repair',
      visualType: 'flowchart',
      prompt: 'Flowchart for GitHub Graph dirty-tree repair confirm → stash or commit → retry.',
      html: sampleFlowchartHtml(),
      day: 2,
      locale,
      notes: notesFor('diag_sample_flowchart', [
        {
          title: 'Design intent',
          body: 'Diamonds for decisions; one accent happy-path (stash).',
        },
      ]),
    }),
    artifact({
      id: 'diag_sample_data_flow',
      title: '[DEV] Data flow · generate pipeline',
      visualType: 'data-flow',
      prompt: 'Data flow from prompt + type hint through skill/style into model gateway → HTML artifact.',
      html: sampleDataFlowHtml(),
      day: 3,
      locale,
      notes: notesFor('diag_sample_data_flow', [
        {
          title: 'Design intent',
          body: 'Show producers → transforms → sink. Accent = style guide injection.',
        },
      ]),
    }),
    artifact({
      id: 'diag_sample_state',
      title: '[DEV] State · wireframe lifecycle',
      visualType: 'state',
      prompt: 'State machine for ui-wireframe pack: draft → frozen → realized → archived.',
      html: sampleStateHtml(),
      day: 4,
      locale,
      notes: notesFor('diag_sample_state', [
        {
          title: 'Design intent',
          body: 'Named statuses from contract. Gaps notebook is an adjacent concern, not a state.',
        },
      ]),
    }),
  ]
}

function wireframeScreen(input: {
  id: string
  title: string
  role: WireframeScreen['role']
  regions: Array<{ label: string; brief: string; cta?: string }>
  notes?: string
}): WireframeScreen {
  return {
    id: input.id,
    title: input.title,
    role: input.role,
    htmlRelPath: `.projectos/wireframes/wfp_diagram_sample/${input.id}.html`,
    html: sampleWireframeScreenHtml({
      title: input.title,
      role: input.role,
      regions: input.regions,
    }),
    regions: input.regions.map((region, index) => ({
      id: `${input.id}_reg_${index + 1}`,
      label: region.label,
      intentBrief: region.brief,
      fields: [],
      ...(region.cta ? { cta: region.cta } : {}),
    })),
    notes: input.notes ?? '',
  }
}

export const DIAGRAM_SAMPLE_WIREFRAME_PACK_ID = 'wfp_diagram_graph_sample'

export function buildDiagramSampleWireframePack(
  now = new Date().toISOString(),
): WireframePack {
  const list = wireframeScreen({
    id: 'scr_inbox',
    title: 'Inbox · List',
    role: 'main',
    notes: 'Primary inbox landing.',
    regions: [
      { label: 'Top bar', brief: 'Workspace switcher + compose', cta: 'Compose' },
      { label: 'Filters', brief: 'Unread / starred / assigned' },
      { label: 'Thread list', brief: 'Scrollable threads with preview', cta: 'Open' },
    ],
  })
  const detail = wireframeScreen({
    id: 'scr_thread',
    title: 'Inbox · Thread',
    role: 'main',
    notes: 'Single conversation.',
    regions: [
      { label: 'Thread header', brief: 'Subject + participants', cta: 'Reply' },
      { label: 'Message stack', brief: 'Chronological messages' },
      { label: 'Composer', brief: 'Reply draft box', cta: 'Send' },
    ],
  })
  const empty = wireframeScreen({
    id: 'scr_empty',
    title: 'Inbox · Empty',
    role: 'empty',
    notes: 'Zero-state.',
    regions: [
      {
        label: 'Empty state',
        brief: 'Encourage first compose',
        cta: 'Compose first message',
      },
    ],
  })
  const title = '[DEV] Sample · Inbox (UI Wireframe)'
  return {
    id: DIAGRAM_SAMPLE_WIREFRAME_PACK_ID,
    title,
    prompt:
      '[DEV ONLY] Inbox wireframe pack for Diagram Graph · ui-wireframe — list, thread, empty.',
    featureId: null,
    fidelity: 'l1_annotated',
    status: 'draft',
    version: 0,
    scope: 'ui_only',
    coverHtml: sampleWireframeCoverHtml(title),
    nonGoals: ['Pixel polish', 'Mobile layouts', 'Realtime presence'],
    flow: [
      {
        id: 'flow_list_thread',
        fromScreenId: list.id,
        toScreenId: detail.id,
        label: 'Open thread',
      },
      {
        id: 'flow_list_empty',
        fromScreenId: list.id,
        toScreenId: empty.id,
        label: 'No messages',
      },
      {
        id: 'flow_empty_list',
        fromScreenId: empty.id,
        toScreenId: list.id,
        label: 'After compose',
      },
    ],
    screens: [list, detail, empty],
    createdAt: now,
    updatedAt: now,
    sourceSessionId: null,
    visualFamily: WIREFRAME_PACK_VISUAL_FAMILY,
  }
}

export interface DiagramGraphSampleSnapshot {
  scenario: DiagramGraphSampleScenario
  artifacts: DiagramArtifact[]
  focusArtifactId: string | null
  wireframePack: WireframePack | null
  skillStatus: DiagramSkillPackStatus
}

function metaOf(artifact: DiagramArtifact): DiagramArtifactMeta {
  return {
    id: artifact.id,
    title: artifact.title,
    visualType: artifact.visualType,
    prompt: artifact.prompt,
    createdAt: artifact.createdAt,
    sourceSessionId: artifact.sourceSessionId ?? null,
    ...(artifact.origin ? { origin: artifact.origin } : {}),
    htmlRelPath: artifact.htmlRelPath,
    styleProfile: artifact.styleProfile,
    hasNotes: artifact.hasNotes,
    notesUpdatedAt: artifact.notesUpdatedAt,
  }
}

export function sampleArtifactMetas(
  artifacts: DiagramArtifact[],
): DiagramArtifactMeta[] {
  return artifacts.map(metaOf)
}

export function buildDiagramGraphSampleSnapshot(
  scenario: DiagramGraphSampleScenario,
  locale: Locale = 'en',
): DiagramGraphSampleSnapshot {
  const artifacts = buildDiagramSampleArtifacts(locale)
  const skillStatus: DiagramSkillPackStatus = {
    installed: true,
    skillId: DIAGRAM_DESIGN_SKILL_ID,
    hasReferences: true,
    version: 'sample-dev',
  }

  if (scenario === 'ui-wireframe') {
    return {
      scenario,
      artifacts: [],
      focusArtifactId: null,
      wireframePack: buildDiagramSampleWireframePack(),
      skillStatus,
    }
  }

  const focusId =
    scenario === 'gallery'
      ? artifacts[0]!.id
      : artifacts.find((item) => item.visualType === scenario)?.id ??
        artifacts[0]!.id

  return {
    scenario,
    artifacts,
    focusArtifactId: focusId,
    wireframePack: null,
    skillStatus,
  }
}

export function emptySampleNotes(diagramId: string): DiagramNotesDocument {
  return emptyDiagramNotes(diagramId)
}
