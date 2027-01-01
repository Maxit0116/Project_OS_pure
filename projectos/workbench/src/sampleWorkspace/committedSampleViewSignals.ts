import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FeaturesFileSchema } from '@contracts/features'
import { ProjectGraphSchema } from '@contracts/graph'
import { LoopGraphIndexSchema } from '@contracts/loop-graph'
import { ProjectOSSettingsSchema } from '@contracts/settings'
import { SpatialCaptureSessionIndexSchema } from '@contracts/spatial-capture-session'
import {
  WireframeGapSchema,
  WireframePackIndexSchema,
  WireframePackSchema,
  type WireframePack,
  type WireframePackIndex,
} from '@contracts/ui-wireframe-pack'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '../../../../')
export const SAMPLE_UI_WORKBENCH_ROOT = join(repoRoot, 'sample-ui-workbench')
const projectosRoot = join(SAMPLE_UI_WORKBENCH_ROOT, '.projectos')
const wireframesRoot = join(projectosRoot, 'wireframes')

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8')) as unknown
}

function countSrcFiles(dir: string): number {
  let count = 0
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) count += countSrcFiles(full)
    else count += 1
  }
  return count
}

function loopGraphsNonEmpty(): boolean {
  const indexPath = join(projectosRoot, 'loop-graphs', 'index.json')
  if (!existsSync(indexPath)) return false
  try {
    const index = LoopGraphIndexSchema.parse(readJson(indexPath))
    if (index.heads.length === 0) return false
    const activeId = index.lastActiveId ?? index.heads[0]?.id
    if (!activeId) return false
    return existsSync(join(projectosRoot, 'loop-graphs', `${activeId}.json`))
  } catch {
    return false
  }
}

function spatialCapturesNonEmpty(): boolean {
  const indexPath = join(projectosRoot, 'spatial-captures', 'index.json')
  if (!existsSync(indexPath)) return false
  try {
    const index = SpatialCaptureSessionIndexSchema.parse(readJson(indexPath))
    if (index.heads.length === 0) return false
    return index.heads.every((head) =>
      existsSync(join(projectosRoot, 'spatial-captures', `${head.id}.json`)),
    )
  } catch {
    return false
  }
}

/**
 * Validate committed Diagram Graph · UI Wireframe Pack fixtures under
 * `sample-ui-workbench/.projectos/wireframes/` (index, draft, HTML paths, gaps).
 */
export function readCommittedWireframePackFixtures(): {
  ok: boolean
  index: WireframePackIndex | null
  packs: WireframePack[]
  reason?: string
} {
  try {
    const indexPath = join(wireframesRoot, 'index.json')
    if (!existsSync(indexPath)) {
      return { ok: false, index: null, packs: [], reason: 'missing wireframes/index.json' }
    }
    const index = WireframePackIndexSchema.parse(readJson(indexPath))
    if (index.packs.length === 0) {
      return { ok: false, index, packs: [], reason: 'wireframes index is empty' }
    }

    const packs: WireframePack[] = []
    for (const meta of index.packs) {
      const draftPath = join(wireframesRoot, meta.id, 'draft.json')
      if (!existsSync(draftPath)) {
        return {
          ok: false,
          index,
          packs,
          reason: `missing draft.json for ${meta.id}`,
        }
      }
      const pack = WireframePackSchema.parse(readJson(draftPath))
      for (const screen of pack.screens) {
        const workspaceAbs = join(SAMPLE_UI_WORKBENCH_ROOT, screen.htmlRelPath)
        const packAbs = join(wireframesRoot, meta.id, screen.htmlRelPath)
        if (!existsSync(workspaceAbs) && !existsSync(packAbs)) {
          return {
            ok: false,
            index,
            packs,
            reason: `missing htmlRelPath for ${pack.id}/${screen.id}: ${screen.htmlRelPath}`,
          }
        }
      }
      const gapsPath = join(wireframesRoot, meta.id, 'gaps.json')
      if (existsSync(gapsPath)) {
        const gaps = readJson(gapsPath)
        if (!Array.isArray(gaps)) {
          return {
            ok: false,
            index,
            packs,
            reason: `gaps.json for ${meta.id} is not an array`,
          }
        }
        for (const gap of gaps) {
          WireframeGapSchema.parse(gap)
        }
      }
      packs.push(pack)
    }

    return { ok: true, index, packs }
  } catch (error) {
    return {
      ok: false,
      index: null,
      packs: [],
      reason: error instanceof Error ? error.message : String(error),
    }
  }
}

/**
 * Disk-backed signals for Stage Radial views that load natively from
 * `sample-ui-workbench/.projectos` (not from hydrated sample stores).
 */
export function readCommittedSampleViewSignals(): {
  'function-map': boolean
  code: boolean
  organization: boolean
  'spatial-captures': boolean
  settings: boolean
  wireframes: boolean
} {
  try {
    const graph = ProjectGraphSchema.parse(readJson(join(projectosRoot, 'graph.json')))
    const features = FeaturesFileSchema.parse(readJson(join(projectosRoot, 'features.json')))
    const settings = ProjectOSSettingsSchema.parse(readJson(join(projectosRoot, 'settings.json')))
    const srcCount = countSrcFiles(join(SAMPLE_UI_WORKBENCH_ROOT, 'src'))
    const wireframes = readCommittedWireframePackFixtures()

    return {
      'function-map': graph.nodes.length > 0 && features.features.length > 0,
      code: srcCount > 0,
      organization: loopGraphsNonEmpty(),
      'spatial-captures': spatialCapturesNonEmpty(),
      settings: Boolean(settings.projectId && settings.execution),
      wireframes: wireframes.ok,
    }
  } catch {
    return {
      'function-map': false,
      code: false,
      organization: false,
      'spatial-captures': false,
      settings: false,
      wireframes: false,
    }
  }
}
