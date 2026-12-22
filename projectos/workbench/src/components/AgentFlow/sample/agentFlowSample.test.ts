import { describe, expect, it } from 'vitest'
import { projectAgentPool } from '../AgentPool/projectAgentPool'
import {
  buildAgentFlowSampleSnapshot,
  emptySamplePoolOverlay,
} from './agentFlowSampleData'
import { useAgentFlowSampleStore } from './agentFlowSampleStore'

describe('Agent Flow sample fixtures', () => {
  it('builds agent / ask / debug snapshots without throwing', () => {
    const agent = buildAgentFlowSampleSnapshot('agent', Date.parse('2026-11-08T12:00:00.000Z'))
    expect(agent.agentFlowSubject).toBe('run')
    expect(agent.steps.length).toBeGreaterThan(2)
    expect(agent.flowActions.length).toBeGreaterThan(2)
    expect(agent.flowDelegationEvents.some((event) => event.type === 'plan_created')).toBe(true)

    const ask = buildAgentFlowSampleSnapshot('ask', Date.parse('2026-11-08T12:00:00.000Z'))
    expect(ask.agentFlowSubject).toBe('ask')
    expect(ask.latestAskTrace?.status).toBe('complete')
    expect(ask.messages[0]?.diagramRefs?.map((ref) => ref.status)).toEqual(['ready', 'generating'])

    const debug = buildAgentFlowSampleSnapshot('debug', Date.parse('2026-11-08T12:00:00.000Z'))
    expect(debug.agentFlowSubject).toBe('debug')
    expect(debug.debugSession?.phase).toBe('analyze')
    expect(debug.debugSession?.diagramRefs).toHaveLength(1)
  })

  it('projects a multi-lane pool for the agent sample', () => {
    const snapshot = buildAgentFlowSampleSnapshot('agent', Date.parse('2026-11-08T12:00:00.000Z'))
    const tasks = projectAgentPool({
      ...snapshot.poolInput,
      overlay: emptySamplePoolOverlay(snapshot.poolBaseHistory),
    })
    expect(tasks.length).toBeGreaterThan(2)
    expect(tasks.some((task) => task.source === 'root')).toBe(true)
    expect(tasks.some((task) => task.source === 'delegation')).toBe(true)
    expect(tasks.some((task) => task.source === 'session')).toBe(true)
    expect(tasks.some((task) => task.source === 'compose')).toBe(true)
    const root = tasks.find((task) => task.source === 'root')
    expect(root?.decisions?.decisions.length).toBeGreaterThan(0)
    expect(root?.missionBrief).toMatch(/Login heading is unclear/)
    expect(root?.missionBrief).toMatch(/Follow the confirmed plan/)
    expect(root?.agent.mark).toBe('GA')
    const child = tasks.find((task) => task.title === 'app/login/page.tsx')
    expect(child?.decisions?.decisions.length).toBeGreaterThan(0)
    expect(child?.missionBrief).toBe('Update the login heading')
    expect(child?.agent.seed).toBe(root?.agent.seed)
    const polish = tasks.find((task) => task.agent.displayName === 'UI Polish')
    const auth = tasks.find((task) => task.agent.displayName === 'Auth Guard')
    const explorer = tasks.find((task) => task.source === 'compose')
    expect(polish?.agent.mark).toBe('UP')
    expect(auth?.agent.mark).toBe('AG')
    expect(explorer?.agent.mark).toBe('E')
    expect(new Set(tasks.map((task) => task.agent.mark)).size).toBeGreaterThan(1)
  })

  it('keeps sample enable/disable local to the sample store', () => {
    useAgentFlowSampleStore.getState().disable()
    useAgentFlowSampleStore.getState().enable('ask')
    expect(useAgentFlowSampleStore.getState().enabled).toBe(true)
    expect(useAgentFlowSampleStore.getState().subject).toBe('ask')
    expect(useAgentFlowSampleStore.getState().snapshot.latestAskTrace?.status).toBe('complete')

    useAgentFlowSampleStore.getState().setSubject('agent')
    expect(useAgentFlowSampleStore.getState().snapshot.steps.length).toBeGreaterThan(0)

    useAgentFlowSampleStore.getState().addLocalCorrection(
      useAgentFlowSampleStore.getState().snapshot.steps[0]!.id,
      'Sample correction',
    )
    expect(useAgentFlowSampleStore.getState().localCorrections.at(-1)?.message).toBe(
      'Sample correction',
    )

    useAgentFlowSampleStore.getState().disable()
    expect(useAgentFlowSampleStore.getState().enabled).toBe(false)
  })
})
