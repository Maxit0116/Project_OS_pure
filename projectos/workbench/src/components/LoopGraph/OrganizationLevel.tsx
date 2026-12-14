import { useEffect, useMemo, useState } from 'react'
import {
  Building2,
  Crown,
  Folder,
  Layers,
  Plus,
  Users,
  Workflow,
} from 'lucide-react'
import type { LoopGraphHead } from '@contracts/index'
import { useI18n } from '../../i18n'
import { useWorkbenchStore } from '../../state/workbenchStore'
import type { LoopGraphRailLayout } from './loopGraphRailLayout'
import {
  buildOrganizationLevelModel,
  type OrganizationDocumentSlice,
  type OrganizationLoopRef,
} from './organizationLevelModel'
import styles from './OrganizationLevel.module.css'

interface Props {
  heads: LoopGraphHead[]
  rail: LoopGraphRailLayout
  /** Currently loaded loop document, if any — seeded into the overview immediately. */
  activeDocument: OrganizationDocumentSlice | null
  onOpenLoop: (loopId: string) => void
  onCreateLoop: () => void
}

function statusLabel(
  ts: (path: string, params?: Record<string, string | number>) => string,
  status: LoopGraphHead['status'],
): string {
  return ts(`chat.loopGraph.organization.status.${status}`)
}

function LoopRow({
  loop,
  onOpen,
  meta,
}: {
  loop: OrganizationLoopRef
  onOpen: (loopId: string) => void
  meta?: string
}) {
  const { ts } = useI18n()
  return (
    <li>
      <button
        type="button"
        className={styles.rowButton}
        onClick={() => onOpen(loop.loopId)}
        data-organization-loop={loop.loopId}
      >
        <span className={styles.rowMain}>
          <span className={styles.rowTitle}>{loop.title}</span>
          {meta ? <span className={styles.rowMeta}>{meta}</span> : null}
        </span>
        <span className={styles.rowAside}>
          <span className={styles.status}>{statusLabel(ts, loop.status)}</span>
          <Workflow size={14} aria-hidden />
        </span>
      </button>
    </li>
  )
}

export default function OrganizationLevel({
  heads,
  rail,
  activeDocument,
  onOpenLoop,
  onCreateLoop,
}: Props) {
  const { ts } = useI18n()
  const client = useWorkbenchStore((s) => s.client)
  const project = useWorkbenchStore((s) => s.project)
  const [documents, setDocuments] = useState<OrganizationDocumentSlice[]>(() =>
    activeDocument ? [activeDocument] : [],
  )
  const [loadingDocs, setLoadingDocs] = useState(false)

  useEffect(() => {
    if (!activeDocument) return
    setDocuments((prev) => {
      const without = prev.filter((item) => item.id !== activeDocument.id)
      return [...without, activeDocument]
    })
  }, [activeDocument])

  const headIdsKey = useMemo(
    () => heads.map((head) => head.id).join('\0'),
    [heads],
  )

  useEffect(() => {
    if (!client || !project || !headIdsKey) {
      setLoadingDocs(false)
      return undefined
    }
    const ids = headIdsKey.split('\0').filter(Boolean)
    let cancelled = false
    setLoadingDocs(true)
    void (async () => {
      const next: OrganizationDocumentSlice[] = []
      for (const loopId of ids) {
        try {
          const doc = await client.getLoopGraph(project.projectId, loopId)
          if (!doc) continue
          next.push({
            id: doc.id,
            title: doc.title,
            draft: doc.draft,
          })
        } catch {
          // Skip loops that fail to load; heads/rail still render.
        }
      }
      if (cancelled) return
      setDocuments((prev) => {
        const byId = new Map(prev.map((item) => [item.id, item]))
        for (const item of next) byId.set(item.id, item)
        return [...byId.values()]
      })
      setLoadingDocs(false)
    })()
    return () => {
      cancelled = true
    }
  }, [client, project, headIdsKey])

  const model = useMemo(
    () =>
      buildOrganizationLevelModel({
        heads,
        rail,
        documents,
      }),
    [heads, rail, documents],
  )

  return (
    <section
      className={styles.surface}
      role="region"
      aria-label={ts('chat.loopGraph.organization.levelTitle')}
      data-organization-level=""
    >
      <header className={styles.header}>
        <div className={styles.headerCopy}>
          <h2 className={styles.title}>
            {ts('chat.loopGraph.organization.levelTitle')}
          </h2>
          <p className={styles.subtitle}>
            {ts('chat.loopGraph.organization.levelSubtitle')}
          </p>
        </div>
        <div className={styles.headerActions}>
          <button
            type="button"
            className={styles.createButton}
            onClick={onCreateLoop}
            data-organization-create-loop=""
          >
            <Plus size={14} aria-hidden />
            {ts('chat.loopGraph.create')}
          </button>
        </div>
      </header>

      <div className={styles.body}>
        <section className={styles.section} aria-labelledby="org-loops-heading">
          <h3 id="org-loops-heading" className={styles.sectionTitle}>
            {ts('chat.loopGraph.organization.loopsSection')}
          </h3>
          {heads.length === 0 ? (
            <p className={styles.sectionEmpty}>
              {ts('chat.loopGraph.organization.loopsEmpty')}
            </p>
          ) : (
            <ul className={styles.list}>
              {model.folders.map((folder) => (
                <li key={folder.id} className={styles.folder}>
                  <div className={styles.folderTitle}>
                    <Folder size={14} aria-hidden />
                    <span>{folder.title}</span>
                    <span className={styles.folderMeta}>
                      {ts('chat.loopGraph.folderCount', {
                        count: folder.loops.length,
                      })}
                    </span>
                  </div>
                  {folder.loops.length === 0 ? (
                    <p className={styles.sectionEmpty}>
                      {ts('chat.loopGraph.folderEmpty')}
                    </p>
                  ) : (
                    <ul className={styles.nestedList}>
                      {folder.loops.map((loop) => (
                        <LoopRow
                          key={loop.loopId}
                          loop={loop}
                          onOpen={onOpenLoop}
                          meta={ts('chat.loopGraph.organization.openLoopHint')}
                        />
                      ))}
                    </ul>
                  )}
                </li>
              ))}
              {model.unfiledLoops.map((loop) => (
                <LoopRow
                  key={loop.loopId}
                  loop={loop}
                  onOpen={onOpenLoop}
                  meta={ts('chat.loopGraph.organization.openLoopHint')}
                />
              ))}
            </ul>
          )}
        </section>

        <section
          className={styles.section}
          aria-labelledby="org-departments-heading"
        >
          <h3 id="org-departments-heading" className={styles.sectionTitle}>
            <Building2 size={12} aria-hidden />{' '}
            {ts('chat.loopGraph.organization.departmentsSection')}
          </h3>
          <ul className={styles.list}>
            {model.departments.map((department) => (
              <li key={department.templateId} className={styles.departmentCard}>
                <div className={styles.departmentHead}>
                  <h4 className={styles.departmentTitle}>{department.title}</h4>
                  {department.description ? (
                    <p className={styles.departmentDesc}>
                      {department.description}
                    </p>
                  ) : null}
                </div>
                {department.instances.length === 0 ? (
                  <p className={styles.sectionEmpty}>
                    {loadingDocs
                      ? ts('chat.loopGraph.organization.loadingStructure')
                      : ts('chat.loopGraph.organization.departmentUnused')}
                  </p>
                ) : (
                  <ul className={styles.nestedList}>
                    {department.instances.map((instance) => (
                      <li key={`${instance.loopId}:${instance.workGroupId}`}>
                        <button
                          type="button"
                          className={styles.rowButton}
                          onClick={() => onOpenLoop(instance.loopId)}
                          data-organization-department-instance={
                            instance.workGroupId
                          }
                        >
                          <span className={styles.rowMain}>
                            <span className={styles.rowTitle}>
                              {instance.title}
                            </span>
                            <span className={styles.rowMeta}>
                              {ts('chat.loopGraph.organization.carriedByLoop', {
                                title: instance.loopTitle,
                              })}
                            </span>
                          </span>
                          <span className={styles.rowAside}>
                            {instance.supervisorTitle ? (
                              <span className={styles.badge}>
                                <Crown size={11} aria-hidden />
                                {instance.supervisorTitle}
                              </span>
                            ) : null}
                            <span className={styles.badge}>
                              {ts('chat.loopGraph.workGroup.memberCount', {
                                count: instance.memberCount,
                              })}
                            </span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </section>

        <section
          className={styles.section}
          aria-labelledby="org-workgroups-heading"
        >
          <h3 id="org-workgroups-heading" className={styles.sectionTitle}>
            <Users size={12} aria-hidden />{' '}
            {ts('chat.loopGraph.organization.workGroupsSection')}
          </h3>
          {model.workGroups.length === 0 ? (
            <p className={styles.sectionEmpty}>
              {loadingDocs
                ? ts('chat.loopGraph.organization.loadingStructure')
                : ts('chat.loopGraph.organization.workGroupsEmpty')}
            </p>
          ) : (
            <ul className={styles.list}>
              {model.workGroups.map((group) => (
                <li key={`${group.loopId}:${group.workGroupId}`}>
                  <button
                    type="button"
                    className={styles.rowButton}
                    onClick={() => onOpenLoop(group.loopId)}
                    data-organization-work-group={group.workGroupId}
                  >
                    <span className={styles.rowMain}>
                      <span className={styles.rowTitle}>{group.title}</span>
                      <span className={styles.rowMeta}>
                        {ts('chat.loopGraph.organization.carriedByLoop', {
                          title: group.loopTitle,
                        })}
                      </span>
                    </span>
                    <span className={styles.rowAside}>
                      {group.supervisorTitle ? (
                        <span className={styles.badge}>
                          <Crown size={11} aria-hidden />
                          {group.supervisorTitle}
                        </span>
                      ) : null}
                      <span className={styles.badge}>
                        {ts('chat.loopGraph.workGroup.memberCount', {
                          count: group.memberCount,
                        })}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section
          className={styles.section}
          aria-labelledby="org-supervisors-heading"
        >
          <h3 id="org-supervisors-heading" className={styles.sectionTitle}>
            <Crown size={12} aria-hidden />{' '}
            {ts('chat.loopGraph.organization.supervisorsSection')}
          </h3>
          {model.supervisors.length === 0 ? (
            <p className={styles.sectionEmpty}>
              {loadingDocs
                ? ts('chat.loopGraph.organization.loadingStructure')
                : ts('chat.loopGraph.organization.supervisorsEmpty')}
            </p>
          ) : (
            <ul className={styles.list}>
              {model.supervisors.map((supervisor) => (
                <li
                  key={`${supervisor.loopId}:${supervisor.workGroupId}:${supervisor.nodeId}`}
                >
                  <button
                    type="button"
                    className={styles.rowButton}
                    onClick={() => onOpenLoop(supervisor.loopId)}
                    data-organization-supervisor={supervisor.nodeId}
                  >
                    <span className={styles.rowMain}>
                      <span className={styles.rowTitle}>{supervisor.title}</span>
                      <span className={styles.rowMeta}>
                        {ts('chat.loopGraph.organization.supervisorMeta', {
                          workGroup: supervisor.workGroupTitle,
                          loop: supervisor.loopTitle,
                        })}
                      </span>
                    </span>
                    <span className={styles.rowAside}>
                      <Crown size={14} aria-hidden />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section
          className={styles.section}
          aria-labelledby="org-layers-heading"
        >
          <h3 id="org-layers-heading" className={styles.sectionTitle}>
            <Layers size={12} aria-hidden />{' '}
            {ts('chat.loopGraph.organization.layersSection')}
          </h3>
          {model.layers.length === 0 ? (
            <p className={styles.sectionEmpty}>
              {loadingDocs
                ? ts('chat.loopGraph.organization.loadingStructure')
                : ts('chat.loopGraph.organization.layersEmpty')}
            </p>
          ) : (
            <ul className={styles.list}>
              {model.layers.map((layer) => (
                <li key={`${layer.loopId}:${layer.layerId}`}>
                  <button
                    type="button"
                    className={styles.rowButton}
                    onClick={() => onOpenLoop(layer.loopId)}
                    data-organization-layer={layer.layerId}
                  >
                    <span className={styles.rowMain}>
                      <span className={styles.rowTitle}>{layer.title}</span>
                      <span className={styles.rowMeta}>
                        {ts('chat.loopGraph.organization.carriedByLoop', {
                          title: layer.loopTitle,
                        })}
                      </span>
                    </span>
                    <span className={styles.rowAside}>
                      {ts('chat.loopGraph.organization.layerMembers', {
                        count: layer.memberCount,
                      })}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </section>
  )
}
