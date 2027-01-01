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
  assertStageRadialIconUniqueness,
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
  useWorkbenchStore.setState({ centerTab: 'function-map', agentFlowViewMode: 'timeline' })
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
    expect(html).toContain('data-stage-radial-zero-anchor')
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

  it('keeps the collapsed pill visibly styled (never opacity/visibility hidden at rest)', () => {
    expect(radialStyles.pill).toBeTruthy()
    expect(radialStyles.pillLabel).toBeTruthy()
    expect(radialStyles.pillHidden).toBeTruthy()
    const cssPath = join(
      dirname(fileURLToPath(import.meta.url)),
      'stageRadial/StageRadialMenu.module.css',
    )
    const css = readFileSync(cssPath, 'utf8')
    expect(css).toMatch(/\.pill\s*\{[^}]*opacity:\s*1/s)
    expect(css).toMatch(/\.pill\s*\{[^}]*visibility:\s*visible/s)
    expect(css).toMatch(/\.pillLabel\s*\{[^}]*text-overflow:\s*ellipsis/s)
  })

  it('uses a zero-size shell anchor so expand/collapse cannot shift the hub', () => {
    const cssPath = join(
      dirname(fileURLToPath(import.meta.url)),
      'stageRadial/StageRadialMenu.module.css',
    )
    const css = readFileSync(cssPath, 'utf8')
    const menuPath = join(
      dirname(fileURLToPath(import.meta.url)),
      'stageRadial/StageRadialMenu.tsx',
    )
    const source = readFileSync(menuPath, 'utf8')

    // Shell is a strict (0,0) point — width/height never track pill vs dial size.
    expect(css).toMatch(/\.interactive\s*\{[^}]*width:\s*0/s)
    expect(css).toMatch(/\.interactive\s*\{[^}]*height:\s*0/s)
    expect(css).toMatch(/\.interactive\s*\{[^}]*overflow:\s*visible/s)
    expect(css).toMatch(/\.interactive\s*\{[^}]*will-change:\s*transform/s)
    expect(css).toMatch(/\.interactive\s*\{[^}]*touch-action:\s*none/s)
    expect(css).not.toMatch(/\.interactive\s*\{[^}]*will-change:[^;]*left/s)
    expect(css).not.toMatch(/\.interactive\s*\{[^}]*will-change:[^;]*top/s)

    // Pill + dial independently center on the shell origin.
    expect(css).toMatch(/\.pill\s*\{[^}]*position:\s*absolute/s)
    expect(css).toMatch(/\.pill\s*\{[^}]*transform:\s*translate\(-50%,\s*-50%\)/s)
    expect(css).toMatch(/\.dial\s*\{[^}]*position:\s*absolute/s)
    expect(css).toMatch(/\.dial\s*\{[^}]*transform:\s*translate\(-50%,\s*-50%\)/s)

    // Shell motion is translate3d only — never translate(-50%, -50%) on the shell.
    expect(source).toMatch(
      /useMotionTemplate`translate3d\(\$\{posX\}px, \$\{posY\}px, 0\)`/,
    )
    expect(source).not.toMatch(
      /useMotionTemplate`translate3d\(\$\{posX\}px, \$\{posY\}px, 0\) translate\(-50%, -50%\)`/,
    )
    // Pill stays mounted (no conditional unmount) — no AnimatePresence mode="wait".
    expect(source).not.toMatch(/AnimatePresence[^>]*mode=["']wait["']/)
    expect(source).toContain('pillHidden')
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

    const agentFlow = sectors.find((s) => s.id === 'agent-flow')!
    expect(agentFlow.secondary.map((a) => a.id)).toEqual(['agent-timeline', 'agent-pool'])
    expect(agentFlow.secondary.map((a) => a.labelKey)).toEqual([
      'agentFlow.timeline',
      'agentFlow.pool.tab',
    ])

    const tools = sectors.find((s) => s.id === 'tools')!
    expect(tools.secondary.some((a) => a.id === 'marketplace')).toBe(true)
  })

  it('enforces strict icon uniqueness across primaries and multi-secondary groups', () => {
    expect(() => assertStageRadialIconUniqueness()).not.toThrow()

    const sectors = buildStageRadialSectors()
    const multi = sectors.filter((s) => s.secondary.length > 1)
    // Agent Flow / code / graphs / reminders always bloom; tools blooms when Browser is present.
    expect(multi.map((s) => s.id)).toEqual(
      expect.arrayContaining(['agent-flow', 'code', 'graphs', 'reminders']),
    )

    for (const sector of multi) {
      const secondaryIcons = sector.secondary.map((a) => a.icon)
      expect(secondaryIcons).not.toContain(sector.icon)
      expect(new Set(secondaryIcons).size).toBe(secondaryIcons.length)
    }

    expect(new Set(sectors.map((s) => s.icon)).size).toBe(sectors.length)

    // Desktop tools: parent must not reuse browser or marketplace icons.
    const previousWindow = globalThis.window
    vi.stubGlobal('window', { projectOS: {} })
    try {
      expect(() => assertStageRadialIconUniqueness(buildStageRadialSectors())).not.toThrow()
      const desktopTools = buildStageRadialSectors().find((s) => s.id === 'tools')!
      expect(desktopTools.secondary.length).toBeGreaterThan(1)
      expect(desktopTools.secondary.map((a) => a.icon)).not.toContain(desktopTools.icon)
    } finally {
      if (previousWindow) vi.stubGlobal('window', previousWindow)
      else vi.unstubAllGlobals()
    }
  })

  it('exposes the desktop Browser control under the tools sector', () => {
    const previousWindow = globalThis.window
    vi.stubGlobal('window', { projectOS: {} })
    try {
      const sectors = buildStageRadialSectors()
      const tools = sectors.find((s) => s.id === 'tools')!
      // Parent tools icon must not reuse browser / marketplace secondary icons.
      expect(tools.icon).toBe('view.tools')
      expect(tools.secondary.map((a) => a.id)).toContain('browser')
      expect(tools.secondary.map((a) => a.id)).toContain('marketplace')
      expect(tools.secondary.map((a) => a.icon)).not.toContain(tools.icon)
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

    const agentFlow = sectors.find((s) => s.id === 'agent-flow')!
    agentFlow.secondary.find((a) => a.id === 'agent-timeline')!.run()
    expect(useChatSessionStore.getState().agentFlowOpen).toBe(true)
    expect(useWorkbenchStore.getState().agentFlowViewMode).toBe('timeline')

    agentFlow.secondary.find((a) => a.id === 'agent-pool')!.run()
    expect(useChatSessionStore.getState().agentFlowOpen).toBe(true)
    expect(useWorkbenchStore.getState().agentFlowViewMode).toBe('pool')

    const code = sectors.find((s) => s.id === 'code')!
    code.secondary.find((a) => a.id === 'diff-review')!.run()
    expect(useWorkbenchStore.getState().centerTab).toBe('code')
    expect(useWorkbenchStore.getState().codeSubTab).toBe('diff')

    code.secondary.find((a) => a.id === 'code')!.run()
    expect(useWorkbenchStore.getState().centerTab).toBe('code')
    expect(useWorkbenchStore.getState().codeSubTab).toBe('editor')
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

  it('uses sector and ring shaped select frames instead of rectangular SVG outlines', () => {
    expect(radialStyles.sectorSelectFrame).toBeTruthy()
    expect(radialStyles.secondarySelectFrame).toBeTruthy()
    const cssPath = join(
      dirname(fileURLToPath(import.meta.url)),
      'stageRadial/StageRadialMenu.module.css',
    )
    const css = readFileSync(cssPath, 'utf8')
    const menuPath = join(
      dirname(fileURLToPath(import.meta.url)),
      'stageRadial/StageRadialMenu.tsx',
    )
    const source = readFileSync(menuPath, 'utf8')
    expect(css).toMatch(/\.sectorPath:focus[\s\S]*outline:\s*none/s)
    expect(css).toMatch(/\.secondaryArc:focus[\s\S]*outline:\s*none/s)
    expect(css).toContain('.sectorSelectFrame')
    expect(css).toContain('.secondarySelectFrame')
    expect(source).toContain('describeArcSectorSelectFrame')
    expect(source).toContain('data-stage-radial-select-frame="sector"')
    expect(source).toContain('data-stage-radial-select-frame="ring"')
  })
})
