import { describe, expect, it } from 'vitest'
import { normalizeLoopGraphDocument } from '@contracts/index'
import { buildOrganizationLevelModel } from './organizationLevelModel'
import type { LoopGraphRailLayout } from './loopGraphRailLayout'

const baseDoc = normalizeLoopGraphDocument({
  version: '0.1.0',
  id: 'loop_auth',
  projectId: 'proj',
  title: 'Auth loop',
  draft: {
    revision: 1,
    graphPrompt: '',
    nodes: [
      {
        id: 'n_sv',
        title: 'Squad lead',
        prompt: '',
        type: 'agent',
        position: { x: 0, y: 0 },
        agentDefinitionId: 'builtin:curated.workgroup-supervisor',
      },
      {
        id: 'n_dev',
        title: 'Frontend',
        prompt: '',
        type: 'agent',
        position: { x: 40, y: 0 },
      },
    ],
    edges: [],
    workGroups: [
      {
        id: 'wg_dept',
        title: 'Product & Architecture · Clarify MVP',
        memberNodeIds: ['n_sv', 'n_dev'],
        collaborationMode: 'coordinator',
        coordinatorNodeId: 'n_sv',
        departmentTemplateId: 'workgroup.department.product-architecture',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'wg_plain',
        title: 'Incident response',
        memberNodeIds: ['n_sv'],
        collaborationMode: 'coordinator',
        coordinatorNodeId: 'n_sv',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    layers: [
      {
        id: 'layer_1',
        title: 'Intake',
        colorKey: 'sky',
        memberNodeIds: ['n_sv'],
      },
    ],
  },
  approvedSpecs: [],
  instances: [],
  linkedSessionIds: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
})

describe('buildOrganizationLevelModel', () => {
  it('indexes rail folders, departments, work groups, supervisors, and layers', () => {
    const rail: LoopGraphRailLayout = {
      version: 2,
      entries: [
        {
          kind: 'folder',
          id: 'folder_auth',
          title: 'Auth',
          children: [{ kind: 'loop', loopId: 'loop_auth' }],
        },
        { kind: 'loop', loopId: 'loop_other' },
      ],
    }

    const model = buildOrganizationLevelModel({
      heads: [
        {
          id: 'loop_auth',
          title: 'Auth loop',
          status: 'draft',
          linkedSessionIds: [],
          draftRevision: 1,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
        {
          id: 'loop_other',
          title: 'Other loop',
          status: 'approved',
          linkedSessionIds: [],
          draftRevision: 0,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      rail,
      documents: [baseDoc],
    })

    expect(model.folders).toEqual([
      {
        id: 'folder_auth',
        title: 'Auth',
        loops: [
          {
            loopId: 'loop_auth',
            title: 'Auth loop',
            status: 'draft',
          },
        ],
      },
    ])
    expect(model.unfiledLoops.map((item) => item.loopId)).toEqual(['loop_other'])

    const product = model.departments.find(
      (item) => item.templateId === 'workgroup.department.product-architecture',
    )
    expect(product?.instances).toHaveLength(1)
    expect(product?.instances[0]?.title).toContain('Product & Architecture')

    expect(model.workGroups.map((item) => item.title)).toEqual([
      'Incident response',
    ])
    expect(model.supervisors.some((item) => item.title === 'Squad lead')).toBe(
      true,
    )
    expect(model.layers).toEqual([
      {
        layerId: 'layer_1',
        title: 'Intake',
        loopId: 'loop_auth',
        loopTitle: 'Auth loop',
        memberCount: 1,
      },
    ])
  })
})
