import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FeaturesFileSchema } from '@contracts/features'
import { ProjectGraphSchema } from '@contracts/graph'
import { LoopGraphIndexSchema } from '@contracts/loop-graph'
import { ProjectOSSettingsSchema } from '@contracts/settings'
import { SpatialCaptureSessionIndexSchema } from '@contracts/spatial-capture-session'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '../../../../')
export const SAMPLE_UI_WORKBENCH_ROOT = join(repoRoot, 'sample-ui-workbench')
const projectosRoot = join(SAMPLE_UI_WORKBENCH_ROOT, '.projectos')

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
 * Disk-backed signals for Stage Radial views that load natively from
 * `sample-ui-workbench/.projectos` (not from hydrated sample stores).
 */
export function readCommittedSampleViewSignals(): {
  'function-map': boolean
  code: boolean
  organization: boolean
  'spatial-captures': boolean
  settings: boolean
} {
  try {
    const graph = ProjectGraphSchema.parse(readJson(join(projectosRoot, 'graph.json')))
    const features = FeaturesFileSchema.parse(readJson(join(projectosRoot, 'features.json')))
    const settings = ProjectOSSettingsSchema.parse(readJson(join(projectosRoot, 'settings.json')))
    const srcCount = countSrcFiles(join(SAMPLE_UI_WORKBENCH_ROOT, 'src'))

    return {
      'function-map': graph.nodes.length > 0 && features.features.length > 0,
      code: srcCount > 0,
      organization: loopGraphsNonEmpty(),
      'spatial-captures': spatialCapturesNonEmpty(),
      settings: Boolean(settings.projectId && settings.execution),
    }
  } catch {
    return {
      'function-map': false,
      code: false,
      organization: false,
      'spatial-captures': false,
      settings: false,
    }
  }
}
