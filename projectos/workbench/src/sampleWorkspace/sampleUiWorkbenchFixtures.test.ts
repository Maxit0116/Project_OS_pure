import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { FeaturesFileSchema } from '@contracts/features'
import { ProjectGraphSchema } from '@contracts/graph'
import { ProjectOSProjectSchema } from '@contracts/project'
import { ProjectOSSettingsSchema } from '@contracts/settings'
import { SemanticTreeSchema } from '@contracts/semantic-tree'
import { parseMapContentDocument } from '@contracts/map-content'
import { CurrentWorkStateSchema } from '@contracts/context'
import { TeamCooperationDocumentSchema } from '@contracts/team-cooperation'
import { TeamBoardDocumentSchema } from '@contracts/team-board'
import { ReminderTimelineDocumentSchema } from '@contracts/reminder-graph'
import { FileTimelineIndexSchema } from '@contracts/file-timeline'
import { ChatSessionIndexSchema, ChatSessionRecordSchema } from '@contracts/chat-session'
import { DiagramIndexSchema } from '@contracts/diagram-graph'
import {
  WireframeGapSchema,
  WireframePackIndexSchema,
  WireframePackSchema,
} from '@contracts/ui-wireframe-pack'
import { SpatialPinIndexSchema, SpatialPinSchema } from '@contracts/spatial-pin'
import { LoopGraphIndexSchema, normalizeLoopGraphDocument } from '@contracts/loop-graph'
import {
  SpatialCaptureSessionIndexSchema,
  SpatialCaptureSessionSchema,
} from '@contracts/spatial-capture-session'
import { parseUiSampleManifest } from './parseUiSampleManifest'
import { readCommittedSampleViewSignals } from './committedSampleViewSignals'
import { SAMPLE_UI_WORKBENCH_ID } from './types'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '../../../../')
const sampleRoot = join(repoRoot, 'sample-ui-workbench')
const projectosRoot = join(sampleRoot, '.projectos')

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8')) as unknown
}

function collectSrcFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) collectSrcFiles(full, out)
    else out.push(full.slice(sampleRoot.length + 1).replaceAll('\\', '/'))
  }
  return out
}

describe('sample-ui-workbench fixtures', () => {
  it('ships the ui-sample-manifest marker', () => {
    const manifest = parseUiSampleManifest(
      readJson(join(projectosRoot, 'ui-sample-manifest.json')),
    )
    expect(manifest).toEqual({
      version: 1,
      id: SAMPLE_UI_WORKBENCH_ID,
      name: 'Atlas Commerce UI Showcase',
      hydrateAllModules: true,
    })
  })

  it('parses core .projectos documents against contracts', () => {
    expect(ProjectOSProjectSchema.parse(readJson(join(projectosRoot, 'project.json'))).projectId).toBe(
      SAMPLE_UI_WORKBENCH_ID,
    )
    expect(ProjectOSSettingsSchema.parse(readJson(join(projectosRoot, 'settings.json'))).projectId).toBe(
      SAMPLE_UI_WORKBENCH_ID,
    )
    const graph = ProjectGraphSchema.parse(readJson(join(projectosRoot, 'graph.json')))
    expect(graph.nodes.length).toBeGreaterThan(5)
    expect(graph.fileIndex.length).toBeGreaterThan(5)
    expect(SemanticTreeSchema.parse(readJson(join(projectosRoot, 'semantic-tree.json'))).roots.length).toBeGreaterThan(0)
    expect(FeaturesFileSchema.parse(readJson(join(projectosRoot, 'features.json'))).features.length).toBeGreaterThan(0)
    expect(parseMapContentDocument(readJson(join(projectosRoot, 'map-content.json'))).artifacts.length).toBeGreaterThan(0)
    expect(CurrentWorkStateSchema.parse(readJson(join(projectosRoot, 'current-work.json'))).projectId).toBe(
      SAMPLE_UI_WORKBENCH_ID,
    )
    expect(
      TeamCooperationDocumentSchema.parse(readJson(join(projectosRoot, 'team', 'state.json'))).roster.length,
    ).toBeGreaterThan(1)
    expect(TeamBoardDocumentSchema.parse(readJson(join(projectosRoot, 'team-board.json'))).cards.length).toBeGreaterThan(0)
    expect(ReminderTimelineDocumentSchema.parse(readJson(join(projectosRoot, 'timeline.json'))).items.length).toBeGreaterThan(0)
    expect(FileTimelineIndexSchema.parse(readJson(join(projectosRoot, 'file-timeline.json'))).entries.length).toBeGreaterThan(0)
    expect(ChatSessionIndexSchema.parse(readJson(join(projectosRoot, 'chat-sessions', 'index.json'))).heads.length).toBeGreaterThan(0)
    const sessionId = (
      readJson(join(projectosRoot, 'chat-sessions', 'index.json')) as { lastActiveId: string }
    ).lastActiveId
    expect(
      ChatSessionRecordSchema.parse(readJson(join(projectosRoot, 'chat-sessions', `${sessionId}.json`))).messages
        .length,
    ).toBeGreaterThan(0)
    expect(DiagramIndexSchema.parse(readJson(join(projectosRoot, 'diagrams', 'index.json'))).artifacts.length).toBeGreaterThan(0)
    const wireframeIndex = WireframePackIndexSchema.parse(
      readJson(join(projectosRoot, 'wireframes', 'index.json')),
    )
    expect(wireframeIndex.packs.length).toBeGreaterThan(0)
    expect(
      WireframePackSchema.parse(readJson(join(projectosRoot, 'wireframes', 'wf_checkout', 'draft.json'))).screens
        .length,
    ).toBeGreaterThan(0)
    const teamBoard = WireframePackSchema.parse(
      readJson(join(projectosRoot, 'wireframes', 'wfp_sample_team_board', 'draft.json')),
    )
    expect(teamBoard.screens.length).toBeGreaterThanOrEqual(4)
    for (const screen of teamBoard.screens) {
      expect(existsSync(join(sampleRoot, screen.htmlRelPath))).toBe(true)
    }
    const gaps = readJson(
      join(projectosRoot, 'wireframes', 'wfp_sample_team_board', 'gaps.json'),
    ) as unknown[]
    expect(gaps.length).toBeGreaterThan(0)
    for (const gap of gaps) {
      WireframeGapSchema.parse(gap)
    }
    expect(wireframeIndex.packs.some((pack) => pack.id === 'wfp_sample_team_board')).toBe(true)
    expect(SpatialPinIndexSchema.parse(readJson(join(projectosRoot, 'spatial-pins', 'index.json'))).heads.length).toBeGreaterThan(0)
    expect(
      SpatialPinSchema.parse(readJson(join(projectosRoot, 'spatial-pins', 'pin_checkout_total.json'))).id,
    ).toBe('pin_checkout_total')

    const loopIndex = LoopGraphIndexSchema.parse(
      readJson(join(projectosRoot, 'loop-graphs', 'index.json')),
    )
    expect(loopIndex.heads.length).toBeGreaterThan(0)
    const loopId = loopIndex.lastActiveId ?? loopIndex.heads[0]!.id
    const loopDoc = normalizeLoopGraphDocument(
      readJson(join(projectosRoot, 'loop-graphs', `${loopId}.json`)),
    )
    expect(loopDoc.draft.nodes.length).toBeGreaterThan(3)
    expect(loopDoc.draft.edges.length).toBeGreaterThan(3)

    const captureIndex = SpatialCaptureSessionIndexSchema.parse(
      readJson(join(projectosRoot, 'spatial-captures', 'index.json')),
    )
    expect(captureIndex.heads.length).toBeGreaterThan(0)
    for (const head of captureIndex.heads) {
      const session = SpatialCaptureSessionSchema.parse(
        readJson(join(projectosRoot, 'spatial-captures', `${head.id}.json`)),
      )
      expect(session.regions.length).toBeGreaterThan(0)
      if (session.backdropAssetPath) {
        expect(existsSync(join(sampleRoot, session.backdropAssetPath)), session.backdropAssetPath).toBe(
          true,
        )
      }
    }

    const signals = readCommittedSampleViewSignals()
    expect(signals.organization).toBe(true)
    expect(signals['spatial-captures']).toBe(true)
    expect(signals.code).toBe(true)
    expect(signals.settings).toBe(true)
    expect(signals.wireframes).toBe(true)
  })

  it('graph + features linked files exist under sample-ui-workbench/src', () => {
    const srcFiles = new Set(collectSrcFiles(join(sampleRoot, 'src')))
    expect(srcFiles.size).toBeGreaterThan(10)

    const graph = ProjectGraphSchema.parse(readJson(join(projectosRoot, 'graph.json')))
    for (const node of graph.nodes) {
      for (const linked of node.linkedFiles ?? []) {
        const path = linked.path
        if (path.startsWith('src/')) {
          expect(existsSync(join(sampleRoot, path)), path).toBe(true)
        }
      }
    }
    for (const entry of graph.fileIndex) {
      if (entry.path.startsWith('src/')) {
        expect(srcFiles.has(entry.path), entry.path).toBe(true)
      }
    }

    const features = FeaturesFileSchema.parse(readJson(join(projectosRoot, 'features.json')))
    for (const feature of features.features) {
      for (const step of feature.steps) {
        for (const ref of step.refs ?? []) {
          if (ref.file.startsWith('src/')) {
            expect(existsSync(join(sampleRoot, ref.file)), ref.file).toBe(true)
          }
        }
      }
    }
  })

  it('keeps required legacy team-* files beside modern team/state.json', () => {
    for (const name of [
      'team-roster.json',
      'team-board.json',
      'team-collab.json',
      'team-decisions.json',
      'team-handoffs.json',
      'team-ideas.json',
      'team-meetings.json',
      'team-acceptances.json',
    ]) {
      expect(existsSync(join(projectosRoot, name)), name).toBe(true)
    }
  })
})
