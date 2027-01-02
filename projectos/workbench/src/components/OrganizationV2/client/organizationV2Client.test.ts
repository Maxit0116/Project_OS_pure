import { describe, expect, it } from 'vitest'
import { DEFAULT_ORG_V2_FIXTURE } from '../state/fixtures'
import { ORG_V2_HTTP_ROUTES, ORG_V2_IPC_METHODS, organizationV2Client } from './organizationV2Client'

describe('organizationV2Client mock fallback', () => {
  it('returns fixture snapshot with enterprise primitives', async () => {
    const snapshot = await organizationV2Client.getSnapshot()
    expect(snapshot.id).toBe('org_project_os')
    expect(snapshot.decisions.length).toBeGreaterThan(0)
    expect(snapshot.gates.some((g) => g.status === 'circuit_open')).toBe(true)
    expect(snapshot.blackboard.length).toBeGreaterThan(0)
  })

  it('exposes real A4 IPC method names and HTTP routes', () => {
    expect(ORG_V2_IPC_METHODS.steerOrganizationV2Clone).toBe('steerOrganizationV2Clone')
    expect(ORG_V2_HTTP_ROUTES.steer).toBe('/api/organization-v2/steer')
  })

  it('steers with auto_fork producing a sibling clone', async () => {
    const result = await organizationV2Client.steerClone({
      cloneId: 'clone_agent_v14_loop',
      text: '同时开一个 graph UI 分身',
      snapshot: DEFAULT_ORG_V2_FIXTURE,
    })
    expect(result.class).toBe('auto_fork')
    expect(result.forkedClone?.parentCloneId).toBe('clone_agent_v14_loop')
  })

  it('previews and launches a clone from prompt', async () => {
    const preview = await organizationV2Client.previewCloneFromPrompt({
      blueprintId: 'nbp_project_os_engineer',
      podId: 'pod_engineering',
      missionPrompt: 'Clone rules with API tweaks',
      snapshot: DEFAULT_ORG_V2_FIXTURE,
    })
    expect(preview.rows.length).toBeGreaterThan(0)
    const clone = await organizationV2Client.launchCloneFromPreview({
      preview: { ...preview, readyToLaunch: true },
      snapshot: DEFAULT_ORG_V2_FIXTURE,
    })
    expect(clone.blueprintId).toBe('nbp_project_os_engineer')
    expect(clone.status).toBe('provisioning')
  })
})
