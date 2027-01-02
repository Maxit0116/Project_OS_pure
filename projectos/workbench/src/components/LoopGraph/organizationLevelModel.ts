import {
  isLoopDepartmentWorkGroup,
  isWorkGroupSupervisorDefinitionId,
  listLoopDepartmentTemplates,
  nodeHasSupervisorDuties,
  type IntentGraphNode,
  type LoopGraphDocument,
  type LoopGraphHead,
  type LoopWorkGroup,
} from '@contracts/index'
import {
  collectLoopIds,
  type LoopGraphRailLayout,
} from './loopGraphRailLayout'

export type OrganizationLoopRef = {
  loopId: string
  title: string
  status: LoopGraphHead['status']
}

export type OrganizationWorkGroupEntry = {
  workGroupId: string
  loopId: string
  loopTitle: string
  title: string
  isDepartment: boolean
  departmentTemplateId?: string
  supervisorTitle: string | null
  memberCount: number
}

export type OrganizationDepartmentBucket = {
  templateId: string
  title: string
  description: string
  instances: OrganizationWorkGroupEntry[]
}

export type OrganizationSupervisorEntry = {
  nodeId: string
  title: string
  workGroupId: string
  workGroupTitle: string
  loopId: string
  loopTitle: string
}

export type OrganizationLayerEntry = {
  layerId: string
  title: string
  loopId: string
  loopTitle: string
  memberCount: number
}

export type OrganizationRailFolderView = {
  id: string
  title: string
  loops: OrganizationLoopRef[]
}

export type OrganizationLevelModel = {
  folders: OrganizationRailFolderView[]
  unfiledLoops: OrganizationLoopRef[]
  departments: OrganizationDepartmentBucket[]
  workGroups: OrganizationWorkGroupEntry[]
  supervisors: OrganizationSupervisorEntry[]
  layers: OrganizationLayerEntry[]
}

export type OrganizationDocumentSlice = Pick<
  LoopGraphDocument,
  'id' | 'title' | 'draft'
>

function headRef(
  headsById: Map<string, LoopGraphHead>,
  loopId: string,
): OrganizationLoopRef | null {
  const head = headsById.get(loopId)
  if (!head) return null
  return {
    loopId: head.id,
    title: head.title,
    status: head.status,
  }
}

function resolveSupervisorTitle(
  group: LoopWorkGroup,
  nodesById: Map<string, IntentGraphNode>,
): string | null {
  const candidates: IntentGraphNode[] = []
  if (group.coordinatorNodeId) {
    const coordinator = nodesById.get(group.coordinatorNodeId)
    if (coordinator) candidates.push(coordinator)
  }
  for (const memberId of group.memberNodeIds) {
    const node = nodesById.get(memberId)
    if (!node) continue
    if (
      isWorkGroupSupervisorDefinitionId(node.agentDefinitionId) ||
      nodeHasSupervisorDuties(node)
    ) {
      candidates.push(node)
    }
  }
  const picked = candidates[0]
  if (!picked) return null
  return picked.title?.trim() || null
}

function collectWorkGroupEntries(
  documents: OrganizationDocumentSlice[],
): OrganizationWorkGroupEntry[] {
  const entries: OrganizationWorkGroupEntry[] = []
  for (const doc of documents) {
    const nodesById = new Map(doc.draft.nodes.map((node) => [node.id, node]))
    for (const group of doc.draft.workGroups ?? []) {
      entries.push({
        workGroupId: group.id,
        loopId: doc.id,
        loopTitle: doc.title,
        title: group.title,
        isDepartment: isLoopDepartmentWorkGroup(group),
        departmentTemplateId: group.departmentTemplateId,
        supervisorTitle: resolveSupervisorTitle(group, nodesById),
        memberCount: group.memberNodeIds.length,
      })
    }
  }
  return entries
}

function collectSupervisors(
  documents: OrganizationDocumentSlice[],
): OrganizationSupervisorEntry[] {
  const entries: OrganizationSupervisorEntry[] = []
  const seen = new Set<string>()
  for (const doc of documents) {
    const nodesById = new Map(doc.draft.nodes.map((node) => [node.id, node]))
    for (const group of doc.draft.workGroups ?? []) {
      const supervisorIds = new Set<string>()
      if (group.coordinatorNodeId) supervisorIds.add(group.coordinatorNodeId)
      for (const memberId of group.memberNodeIds) {
        const node = nodesById.get(memberId)
        if (!node) continue
        if (
          isWorkGroupSupervisorDefinitionId(node.agentDefinitionId) ||
          nodeHasSupervisorDuties(node)
        ) {
          supervisorIds.add(memberId)
        }
      }
      for (const nodeId of supervisorIds) {
        const node = nodesById.get(nodeId)
        if (!node) continue
        const key = `${doc.id}:${group.id}:${nodeId}`
        if (seen.has(key)) continue
        seen.add(key)
        entries.push({
          nodeId,
          title: node.title?.trim() || nodeId,
          workGroupId: group.id,
          workGroupTitle: group.title,
          loopId: doc.id,
          loopTitle: doc.title,
        })
      }
    }
  }
  return entries
}

function collectLayers(
  documents: OrganizationDocumentSlice[],
): OrganizationLayerEntry[] {
  const entries: OrganizationLayerEntry[] = []
  for (const doc of documents) {
    for (const layer of doc.draft.layers ?? []) {
      entries.push({
        layerId: layer.id,
        title: layer.title,
        loopId: doc.id,
        loopTitle: doc.title,
        memberCount: layer.memberNodeIds.length,
      })
    }
  }
  return entries
}

/**
 * Builds the Organization tab overview from structures that already exist in
 * the Loops graph: rail folders, loop heads, department templates, work groups,
 * supervisors, and stage layers.
 */
export function buildOrganizationLevelModel(input: {
  heads: LoopGraphHead[]
  rail: LoopGraphRailLayout
  documents: OrganizationDocumentSlice[]
}): OrganizationLevelModel {
  const headsById = new Map(input.heads.map((head) => [head.id, head]))
  const folders: OrganizationRailFolderView[] = []
  const filedIds = new Set<string>()

  for (const entry of input.rail.entries) {
    if (entry.kind !== 'folder') continue
    const loops = collectLoopIds(entry.children)
      .map((loopId) => headRef(headsById, loopId))
      .filter((item): item is OrganizationLoopRef => item != null)
    for (const loop of loops) filedIds.add(loop.loopId)
    folders.push({
      id: entry.id,
      title: entry.title.trim() || entry.id,
      loops,
    })
  }

  const unfiledLoops = input.heads
    .filter((head) => !filedIds.has(head.id))
    .map((head) => ({
      loopId: head.id,
      title: head.title,
      status: head.status,
    }))

  const workGroupEntries = collectWorkGroupEntries(input.documents)
  const departmentInstances = workGroupEntries.filter((item) => item.isDepartment)
  const workGroups = workGroupEntries.filter((item) => !item.isDepartment)

  const departments: OrganizationDepartmentBucket[] =
    listLoopDepartmentTemplates().map((template) => ({
      templateId: template.id,
      title: template.title,
      description: template.description,
      instances: departmentInstances.filter(
        (item) => item.departmentTemplateId === template.id,
      ),
    }))

  // Include placed departments whose template id is no longer in the catalog.
  for (const orphan of departmentInstances) {
    if (
      departments.some((bucket) => bucket.templateId === orphan.departmentTemplateId)
    ) {
      continue
    }
    departments.push({
      templateId: orphan.departmentTemplateId ?? orphan.workGroupId,
      title: orphan.title,
      description: '',
      instances: [orphan],
    })
  }

  return {
    folders,
    unfiledLoops,
    departments,
    workGroups,
    supervisors: collectSupervisors(input.documents),
    layers: collectLayers(input.documents),
  }
}
