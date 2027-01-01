import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FeaturesFileSchema } from '@contracts/features'
import { ProjectGraphSchema } from '@contracts/graph'
import { ProjectOSSettingsSchema } from '@contracts/settings'
import { WireframePackIndexSchema } from '@contracts/ui-wireframe-pack'
import { SpatialPinIndexSchema } from '@contracts/spatial-pin'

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

function teamDocNonEmpty(): boolean {
  const rosterPath = join(projectosRoot, 'team-roster.json')
  const modernPath = join(projectosRoot, 'team', 'state.json')
  if (existsSync(modernPath)) {
    const modern = readJson(modernPath) as { roster?: unknown[] }
    if (Array.isArray(modern.roster) && modern.roster.length > 0) return true
  }
  if (existsSync(rosterPath)) {
    const roster = readJson(rosterPath) as {
      members?: unknown[]
      people?: unknown[]
      persons?: unknown[]
    }
    const members = roster.members ?? roster.people ?? roster.persons
    if (Array.isArray(members) && members.length > 0) return true
  }
  return false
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
    const wireframes = WireframePackIndexSchema.parse(
      readJson(join(projectosRoot, 'wireframes', 'index.json')),
    )
    const pins = SpatialPinIndexSchema.parse(
      readJson(join(projectosRoot, 'spatial-pins', 'index.json')),
    )
    const srcCount = countSrcFiles(join(SAMPLE_UI_WORKBENCH_ROOT, 'src'))

    return {
      'function-map': graph.nodes.length > 0 && features.features.length > 0,
      code: srcCount > 0,
      organization: teamDocNonEmpty(),
      'spatial-captures': wireframes.packs.length > 0 && pins.heads.length > 0,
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
