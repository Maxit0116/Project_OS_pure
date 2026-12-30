import type { ReactNode } from 'react'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isStageRailOverlayArmed } from './stageManagerHover'
import styles from './WorkbenchStageRail.module.css'
import radialStyles from './stageRadial/StageRadialMenu.module.css'
import {
  STAGE_RADIAL_PRIMARY_ICONS,
  buildStageRadialSectors,
  resolveActiveStageHub,
} from './stageRadial/stageRadialConfig'

vi.mock('react-dom', async () => {
  const actual = await vi.importActual<typeof import('react-dom')>('react-dom')
  return {
    ...actual,
    createPortal: (children: ReactNode) => children,
  }
})

vi.mock('motion/react', () => {
  const React = require('react') as typeof import('react')
  const passthrough = ({
    children,
    className,
    ...rest
  }: {
    children?: ReactNode
    className?: string
    [key: string]: unknown
  }) => {
    const safe: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(rest)) {
      if (key === 'initial' || key === 'animate' || key === 'exit' || key === 'transition') continue
      if (key === 'variants' || key === 'layout' || key === 'layoutId') continue
      if (key === 'transformTemplate') continue
      if (typeof value === 'function') continue
      safe[key] = value
    }
    return React.createElement('div', { className, ...safe }, children)
  }
  const motionValue = (initial: number) => {
    let current = initial
    return {
      get: () => current,
      set: (next: number) => {
        current = next
      },
    }
  }
  return {
    motion: {
      div: passthrough,
      button: ({
        children,
        className,
        type = 'button',
        ...rest
      }: {
        children?: ReactNode
        className?: string
        type?: string
        [key: string]: unknown
      }) => {
        const safe: Record<string, unknown> = { type }
        for (const [key, value] of Object.entries(rest)) {
          if (key === 'initial' || key === 'animate' || key === 'exit' || key === 'transition') continue
          if (typeof value === 'function') continue
          safe[key] = value
        }
        return React.createElement('button', { className, ...safe }, children)
      },
      path: ({
        className,
        d,
        ...rest
      }: {
        className?: string
        d?: string
        [key: string]: unknown
      }) => {
        const safe: Record<string, unknown> = { d, className }
        for (const [key, value] of Object.entries(rest)) {
          if (key === 'initial' || key === 'animate' || key === 'exit' || key === 'transition') continue
          if (typeof value === 'function') continue
          if (key === 'style') safe[key] = value
          if (key.startsWith('data-') || key.startsWith('aria-') || key === 'role') safe[key] = value
        }
        return React.createElement('path', safe)
      },
    },
    AnimatePresence: ({ children }: { children?: ReactNode }) => children ?? null,
    useReducedMotion: () => true,
    useMotionValue: motionValue,
    useMotionTemplate: (
      strings: TemplateStringsArray,
      ...values: Array<{ get: () => number } | number | string>
    ) => {
      return strings.reduce((acc, part, index) => {
        const value = values[index - 1]
        if (index === 0) return part
        const rendered =
          value && typeof value === 'object' && 'get' in value
            ? String(value.get())
            : String(value ?? '')
        return acc + rendered + part
      }, '')
    },
    animate: () => ({ stop: () => {} }),
  }
})

async function resetStageStores() {
  const { useWorkbenchStore } = await import('../state/workbenchStore')
  const { useChatSessionStore } = await import('../state/chatSessionStore')
  useWorkbenchStore.setState({ centerTab: 'function-map' })
  useChatSessionStore.setState({
    canvasOverlay: 'none',
    browserOverlayOpen: false,
    githubGraphOpen: false,
    diagramGraphOpen: false,
    reminderGraphOpen: false,
    marketplaceOpen: false,
    agentFlowOpen: false,
    spatialCaptureOpen: false,
  })
}

describe('WorkbenchStageRail', () => {
  beforeEach(async () => {
    // Avoid vi.resetModules() here — it forks Zustand store singletons away from
    // the StageRadialMenu import graph, so later setState calls would not update
    // the rendered collapsed pill label.
    await resetStageStores()
  })

  afterEach(async () => {
    await resetStageStores()
  })

  it('renders a collapsed floating stage dial hub with portal host markers', async () => {
    const { default: WorkbenchStageRail } = await import('./WorkbenchStageRail')
    const html = renderToStaticMarkup(<WorkbenchStageRail />)
    expect(html).toContain('data-workbench-stage-rail')
    expect(html).toContain('data-expanded="false"')
    expect(html).toContain('data-stage-radial-overlay')
    expect(html).toContain('data-stage-radial-collapsed-pill')
    expect(html).toContain('data-stage-radial-page="function-map"')
    expect(html).toContain('data-stage-radial-page-label="功能地图"')
    expect(html).toContain('aria-label="工作台舞台拨盘: 功能地图"')
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('功能地图')
    expect(html).not.toContain('data-stage-radial-expanded-dial')
  })

  it('keeps the collapsed pill visibly styled (never opacity/visibility hidden)', () => {
    expect(radialStyles.pill).toBeTruthy()
    expect(radialStyles.pillLabel).toBeTruthy()
    const cssPath = join(
      dirname(fileURLToPath(import.meta.url)),
      'stageRadial/StageRadialMenu.module.css',
    )
    const css = readFileSync(cssPath, 'utf8')
    expect(css).toMatch(/\.pill\s*\{[^}]*opacity:\s*1/s)
    expect(css).toMatch(/\.pill\s*\{[^}]*visibility:\s*visible/s)
    expect(css).toMatch(/\.pillLabel\s*\{[^}]*text-overflow:\s*ellipsis/s)
  })

  it('positions the dial with GPU transform (no left/top drag thrash)', () => {
    const cssPath = join(
      dirname(fileURLToPath(import.meta.url)),
      'stageRadial/StageRadialMenu.module.css',
    )
    const css = readFileSync(cssPath, 'utf8')
    expect(css).toMatch(/\.interactive\s*\{[^}]*will-change:\s*transform/s)
    expect(css).toMatch(/\.interactive\s*\{[^}]*touch-action:\s*none/s)
    // Must not animate layout via left/top on the shell.
    expect(css).not.toMatch(/\.interactive\s*\{[^}]*will-change:[^;]*left/s)
    expect(css).not.toMatch(/\.interactive\s*\{[^}]*will-change:[^;]*top/s)
  })

  it('wires interaction constants for hover grace, drag threshold, and post-drag suppress', async () => {
    const {
      STAGE_RADIAL_COLLAPSE_DELAY_MS,
      STAGE_RADIAL_DRAG_THRESHOLD_PX,
      STAGE_RADIAL_POST_DRAG_SUPPRESS_MS,
    } = await import('./stageRadial/stageRadialInteraction')
    expect(STAGE_RADIAL_COLLAPSE_DELAY_MS).toBeGreaterThanOrEqual(450)
    expect(STAGE_RADIAL_DRAG_THRESHOLD_PX).toBeGreaterThanOrEqual(6)
    expect(STAGE_RADIAL_POST_DRAG_SUPPRESS_MS).toBeGreaterThanOrEqual(200)
  })

  it('updates the collapsed pill label when the active page changes', async () => {
    // renderToStaticMarkup uses Zustand's getServerSnapshot (initial state), so
    // live store writes are not visible across static renders. Verify the hub
    // resolver that StageRadialMenu binds into data-stage-radial-page-label,
    // then confirm the collapsed pill markup wires those fields.
    const base = {
      browserOverlayOpen: false,
      githubGraphOpen: false,
      diagramGraphOpen: false,
      reminderGraphOpen: false,
      marketplaceOpen: false,
      agentFlowOpen: false,
      spatialCaptureOpen: false,
    } as const

    expect(
      resolveActiveStageHub({ ...base, centerTab: 'function-map' }),
    ).toMatchObject({
      sectorId: 'function-map',
      labelKey: 'centerTabs.functionMap',
    })
    expect(resolveActiveStageHub({ ...base, centerTab: 'code' })).toMatchObject({
      sectorId: 'code',
      labelKey: 'centerTabs.codeDiff',
    })
    expect(
      resolveActiveStageHub({
        ...base,
        centerTab: 'function-map',
        diagramGraphOpen: true,
      }),
    ).toMatchObject({
      sectorId: 'graphs',
      labelKey: 'chat.diagramGraph.title',
    })

    const { default: WorkbenchStageRail } = await import('./WorkbenchStageRail')
    const html = renderToStaticMarkup(<WorkbenchStageRail />)
    expect(html).toContain('data-stage-radial-collapsed-pill')
    expect(html).toContain('data-stage-radial-page="function-map"')
    expect(html).toContain('data-stage-radial-page-label="功能地图"')
    // Collapsed pill text content is the resolved active page name.
    expect(html).toMatch(
      /data-stage-radial-collapsed-pill=""[^>]*>[\s\S]*<span class="[^"]*pillLabel[^"]*">功能地图<\/span>/,
    )
  })

  it('keeps overlay-armed CSS hook for bleed / peep compat', () => {
    expect(styles.overlayArmed).toBeTruthy()
    expect(isStageRailOverlayArmed({})).toBe(false)
    expect(isStageRailOverlayArmed({ browserOverlayOpen: true })).toBe(true)
    expect(isStageRailOverlayArmed({ settingsOpen: true })).toBe(true)
    expect(isStageRailOverlayArmed({ sessionsTabActive: true })).toBe(true)
  })

  it('maps every former rail destination into eight sectors + secondaries', () => {
    expect(STAGE_RADIAL_PRIMARY_ICONS).toHaveLength(8)
    expect(new Set(STAGE_RADIAL_PRIMARY_ICONS).size).toBe(8)

    const sectors = buildStageRadialSectors()
    expect(sectors).toHaveLength(8)
    expect(sectors.map((s) => s.id)).toEqual([
      'function-map',
      'code',
      'sessions',
      'organization',
      'graphs',
      'reminders',
      'agent-flow',
      'tools',
    ])

    const graphs = sectors.find((s) => s.id === 'graphs')!
    expect(graphs.secondary.map((a) => a.id)).toEqual([
      'diagram-graph',
      'github-graph',
      'spatial-captures',
    ])

    const reminders = sectors.find((s) => s.id === 'reminders')!
    expect(reminders.secondary.map((a) => a.id)).toEqual(['notifications', 'reminder-graph'])

    const tools = sectors.find((s) => s.id === 'tools')!
    expect(tools.secondary.some((a) => a.id === 'marketplace')).toBe(true)
  })

  it('exposes the desktop Browser control under the tools sector', () => {
    const previousWindow = globalThis.window
    vi.stubGlobal('window', { projectOS: {} })
    try {
      const sectors = buildStageRadialSectors()
      const tools = sectors.find((s) => s.id === 'tools')!
      expect(tools.icon).toBe('view.browser')
      expect(tools.secondary.map((a) => a.id)).toContain('browser')
      expect(tools.secondary.map((a) => a.id)).toContain('marketplace')
    } finally {
      if (previousWindow) vi.stubGlobal('window', previousWindow)
      else vi.unstubAllGlobals()
    }
  })

  it('resolves the collapsed hub from the active overlay or center tab', () => {
    expect(
      resolveActiveStageHub({
        centerTab: 'function-map',
        browserOverlayOpen: false,
        githubGraphOpen: false,
        diagramGraphOpen: false,
        reminderGraphOpen: false,
        marketplaceOpen: false,
        agentFlowOpen: false,
        spatialCaptureOpen: false,
      }).sectorId,
    ).toBe('function-map')

    expect(
      resolveActiveStageHub({
        centerTab: 'function-map',
        browserOverlayOpen: false,
        githubGraphOpen: false,
        diagramGraphOpen: true,
        reminderGraphOpen: false,
        marketplaceOpen: false,
        agentFlowOpen: false,
        spatialCaptureOpen: false,
      }),
    ).toMatchObject({ sectorId: 'graphs', icon: 'view.diagramGraph' })

    expect(
      resolveActiveStageHub({
        centerTab: 'code',
        browserOverlayOpen: false,
        githubGraphOpen: false,
        diagramGraphOpen: false,
        reminderGraphOpen: false,
        marketplaceOpen: false,
        agentFlowOpen: false,
        spatialCaptureOpen: false,
      }).sectorId,
    ).toBe('code')
  })

  it('never mutates hubPoint on expand/collapse in StageRadialMenu source', () => {
    const menuPath = join(
      dirname(fileURLToPath(import.meta.url)),
      'stageRadial/StageRadialMenu.tsx',
    )
    const source = readFileSync(menuPath, 'utf8')
    // Expand-edge settle used to animate + commit hubPoint — that caused leave flicker.
    expect(source).not.toContain('clampExpandedDialCenter')
    expect(source).not.toMatch(/animate\(\s*posX/)
    expect(source).not.toMatch(/animate\(\s*posY/)
    // setHubPoint may only appear on drag end, double-click reset, and resize reclamp.
    const setHubMatches = source.match(/setHubPoint\(/g) ?? []
    expect(setHubMatches.length).toBeLessThanOrEqual(4)
    expect(source).toContain('onPointerLeave')
    expect(source).toContain('scheduleCollapse')
  })

  it('secondary sub-arcs for multi-subpage sectors span the parent angle exactly', async () => {
    const {
      secondarySubArcRange,
      sectorAngleRange,
    } = await import('./stageRadial/radialGeometry')
    const sectors = buildStageRadialSectors()
    const multi = sectors
      .map((sector, index) => ({ sector, index }))
      .filter(({ sector }) => sector.secondary.length > 1)

    expect(multi.length).toBeGreaterThan(0)

    for (const { sector, index } of multi) {
      const parent = sectorAngleRange(index)
      const count = sector.secondary.length
      const first = secondarySubArcRange(index, 0, count)!
      const last = secondarySubArcRange(index, count - 1, count)!
      expect(first.start).toBeCloseTo(parent.start, 5)
      expect(last.end).toBeCloseTo(parent.end, 5)
    }
  })

  it('clicking a secondary sub-arc navigates to that real sub-page', async () => {
    const { useWorkbenchStore } = await import('../state/workbenchStore')
    const { useChatSessionStore } = await import('../state/chatSessionStore')
    const sectors = buildStageRadialSectors()

    const graphs = sectors.find((s) => s.id === 'graphs')!
    graphs.secondary.find((a) => a.id === 'github-graph')!.run()
    expect(useChatSessionStore.getState().githubGraphOpen).toBe(true)

    graphs.secondary.find((a) => a.id === 'spatial-captures')!.run()
    expect(useWorkbenchStore.getState().centerTab).toBe('spatial-captures')

    const reminders = sectors.find((s) => s.id === 'reminders')!
    reminders.secondary.find((a) => a.id === 'reminder-graph')!.run()
    expect(useChatSessionStore.getState().reminderGraphOpen).toBe(true)

    const tools = sectors.find((s) => s.id === 'tools')!
    tools.secondary.find((a) => a.id === 'marketplace')!.run()
    expect(useChatSessionStore.getState().marketplaceOpen).toBe(true)
  })

  it('renders secondary arc styles (not floating pills) for the outer ring', () => {
    expect(radialStyles.secondaryArc).toBeTruthy()
    expect(radialStyles.secondaryArcActive).toBeTruthy()
    expect(radialStyles.secondaryArcIcon).toBeTruthy()
    const cssPath = join(
      dirname(fileURLToPath(import.meta.url)),
      'stageRadial/StageRadialMenu.module.css',
    )
    const css = readFileSync(cssPath, 'utf8')
    expect(css).toContain('.secondaryArc')
    expect(css).not.toContain('.secondaryPill')
  })
})
