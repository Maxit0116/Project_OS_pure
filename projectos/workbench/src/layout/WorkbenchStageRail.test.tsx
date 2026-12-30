import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isStageRailOverlayArmed } from './stageManagerHover'
import styles from './WorkbenchStageRail.module.css'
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
      if (typeof value === 'function') continue
      safe[key] = value
    }
    return React.createElement('div', { className, ...safe }, children)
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
  }
})

describe('WorkbenchStageRail', () => {
  beforeEach(() => {
    vi.resetModules()
  })

  it('renders a collapsed floating stage dial hub with portal host markers', async () => {
    const { default: WorkbenchStageRail } = await import('./WorkbenchStageRail')
    const html = renderToStaticMarkup(<WorkbenchStageRail />)
    expect(html).toContain('data-workbench-stage-rail')
    expect(html).toContain('data-expanded="false"')
    expect(html).toContain('data-stage-radial-overlay')
    expect(html).toContain('aria-label="工作台舞台拨盘"')
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('功能地图')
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
})
