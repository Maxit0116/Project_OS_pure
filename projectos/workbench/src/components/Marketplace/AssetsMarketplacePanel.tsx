import {
  Boxes,
  Check,
  Code2,
  Copy,
  Download,
  FolderGit2,
  Image as ImageIcon,
  Layers,
  Pencil,
  Plus,
  RefreshCw,
  ScanSearch,
  Search,
  Sparkles,
  Trash2,
  Upload,
  User,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  LOCAL_WORKSPACE_PROVIDER_ID,
  PERSONAL_ASSET_PACK_ID,
  PERSONAL_GLOBAL_PROVIDER_ID,
  REPO_ASSET_PACK_ID,
  STARTER_ASSET_PACK_SUMMARIES,
  categoryForAssetKind,
  type AssetCacheStats,
  type AssetCategory,
  type AssetIndexEntry,
  type AssetKind,
  type AssetLicenseTier,
  type AssetOrigin,
  type AssetSearchScope,
  type RepoAssetScanCandidate,
} from '@contracts/index'
import { useI18n } from '../../i18n'
import { useWorkbenchStore } from '../../state/workbenchStore'
import Button from '../ui/Button'
import styles from './AssetsMarketplacePanel.module.css'

type CategoryFilter = 'all' | AssetCategory
type OriginFilter = 'all' | AssetOrigin

interface DisplayPack {
  id: string
  name: string
  description: string
  recommendedRoles: string[]
  itemCount?: number
  isRepo: boolean
  isPersonal: boolean
}

function licenseClass(tier: AssetLicenseTier): string {
  switch (tier) {
    case 'oss_permissive':
      return `${styles.licenseBadge} ${styles.licensePermissive}`
    case 'source_available_restricted':
    case 'oss_copyleft_caution':
      return `${styles.licenseBadge} ${styles.licenseRestricted}`
    case 'free_api_no_redistribute':
      return `${styles.licenseBadge} ${styles.licenseProxy}`
    default:
      return styles.licenseBadge
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function PreviewIcon({ category }: { category: AssetCategory }) {
  switch (category) {
    case 'visual':
      return <ImageIcon size={20} strokeWidth={1.75} aria-hidden />
    case 'motion_media':
      return <Sparkles size={20} strokeWidth={1.75} aria-hidden />
    case 'ui_system':
      return <Layers size={20} strokeWidth={1.75} aria-hidden />
    case 'code_logic':
      return <Code2 size={20} strokeWidth={1.75} aria-hidden />
  }
}

const FALLBACK_PACKS: DisplayPack[] = STARTER_ASSET_PACK_SUMMARIES.map((p) => ({
  id: p.id,
  name: p.nameZh,
  description: p.descriptionZh,
  recommendedRoles: p.recommendedRoles,
  isRepo: false,
  isPersonal: false,
}))

export default function AssetsMarketplacePanel() {
  const { ts } = useI18n()
  const client = useWorkbenchStore((s) => s.client)
  const project = useWorkbenchStore((s) => s.project)
  const composerHub = useWorkbenchStore((s) => s.composerHub)
  const setComposerHub = useWorkbenchStore((s) => s.setComposerHub)

  const [packs, setPacks] = useState<DisplayPack[]>(FALLBACK_PACKS)
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<AssetSearchScope>('all')
  const [originFilter, setOriginFilter] = useState<OriginFilter>('all')
  const [category, setCategory] = useState<CategoryFilter>('all')
  const [items, setItems] = useState<AssetIndexEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [statusMsg, setStatusMsg] = useState<string | null>(null)
  const [cacheStats, setCacheStats] = useState<AssetCacheStats | null>(null)

  // Capture form state
  const [captureOpen, setCaptureOpen] = useState(false)
  const [captureName, setCaptureName] = useState('')
  const [capturePath, setCapturePath] = useState('')
  const [captureSummary, setCaptureSummary] = useState('')
  const [captureImportHint, setCaptureImportHint] = useState('')
  const [captureKind, setCaptureKind] = useState<AssetKind>('ui_component')
  const [captureMode, setCaptureMode] = useState<'workspace_ref' | 'snapshot'>(
    'workspace_ref',
  )

  // Repo scan state
  const [scanOpen, setScanOpen] = useState(false)
  const [scanCandidates, setScanCandidates] = useState<RepoAssetScanCandidate[]>([])
  const [scanSelected, setScanSelected] = useState<Set<string>>(new Set())

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [editSummary, setEditSummary] = useState('')
  const [editTags, setEditTags] = useState('')
  const [editPath, setEditPath] = useState('')

  const [busyId, setBusyId] = useState<string | null>(null)

  const equippedPackIds = useMemo(
    () => new Set(composerHub?.assetPackIds ?? []),
    [composerHub?.assetPackIds],
  )
  const equippedItemRefs = useMemo(
    () => new Set(composerHub?.assetItemRefs ?? []),
    [composerHub?.assetItemRefs],
  )

  const refreshPacks = useCallback(async () => {
    if (!client?.listAssetPacks || !project) {
      setPacks(FALLBACK_PACKS)
      return
    }
    try {
      const listed = await client.listAssetPacks(project.projectId)
      if (listed.length === 0) {
        setPacks(FALLBACK_PACKS)
        return
      }
      setPacks(
        listed.map((p) => ({
          id: p.id,
          name: p.nameZh || p.name,
          description: p.descriptionZh || p.description,
          recommendedRoles: p.recommendedRoles,
          itemCount: p.pinnedItemIds.length,
          isRepo: p.id === REPO_ASSET_PACK_ID,
          isPersonal: p.id === PERSONAL_ASSET_PACK_ID,
        })),
      )
    } catch {
      setPacks(FALLBACK_PACKS)
    }
  }, [client, project])

  const runSearch = useCallback(async () => {
    if (!client?.searchAssets || !project) {
      setItems([])
      return
    }
    setLoading(true)
    try {
      const res = await client.searchAssets(project.projectId, {
        query: query.trim(),
        scope,
        ...(scope === 'repo' && originFilter !== 'all'
          ? { origin: originFilter }
          : {}),
        ...(category !== 'all' ? { category } : {}),
        limit: 30,
      })
      setItems(res.items)
    } catch {
      setItems([])
    } finally {
      setLoading(false)
    }
  }, [client, project, query, scope, originFilter, category])

  const refreshCacheStats = useCallback(async () => {
    if (!client?.getAssetCacheStats || !project) return
    try {
      setCacheStats(await client.getAssetCacheStats(project.projectId))
    } catch {
      setCacheStats(null)
    }
  }, [client, project])

  useEffect(() => {
    const timer = setTimeout(() => {
      void runSearch()
    }, 180)
    return () => clearTimeout(timer)
  }, [runSearch])

  useEffect(() => {
    void refreshPacks()
    void refreshCacheStats()
  }, [refreshPacks, refreshCacheStats])

  function togglePack(packId: string) {
    if (!composerHub) return
    const current = composerHub.assetPackIds ?? []
    const next = current.includes(packId)
      ? current.filter((id) => id !== packId)
      : [...current, packId]
    setComposerHub({ ...composerHub, assetPackIds: next })
  }

  function togglePinItem(itemId: string) {
    if (!composerHub) return
    const current = composerHub.assetItemRefs ?? []
    const next = current.includes(itemId)
      ? current.filter((id) => id !== itemId)
      : [...current, itemId]
    setComposerHub({ ...composerHub, assetItemRefs: next })
  }

  async function handleInstall(item: AssetIndexEntry) {
    if (!client?.installAsset || !project) {
      togglePinItem(item.id)
      return
    }
    setBusyId(item.id)
    setStatusMsg(null)
    try {
      const res = await client.installAsset(project.projectId, {
        id: item.id,
        dryRun: false,
        overwrite: false,
      })
      if (!res.ok) {
        setStatusMsg(res.warnings[0] ?? 'Install failed')
      } else {
        const parts: string[] = []
        if (res.writtenFiles.length > 0) {
          parts.push(`Written: ${res.writtenFiles.join(', ')}`)
        }
        if (res.pendingCommands.length > 0) {
          parts.push(`Run: ${res.pendingCommands.join(' && ')}`)
        }
        if (res.attributionRecorded) {
          parts.push('Attribution recorded')
        }
        setStatusMsg(parts.join(' · ') || 'Installed')
        void refreshCacheStats()
        void refreshPacks()
        void runSearch()
      }
    } catch (error) {
      setStatusMsg(error instanceof Error ? error.message : String(error))
    } finally {
      setBusyId(null)
    }
  }

  async function handleCapture() {
    if (!client?.capturePrivateAsset || !project) return
    const relativePaths = capturePath
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean)
    const name = captureName.trim()
    if (relativePaths.length === 0 || !name) return
    setBusyId('capture')
    setStatusMsg(null)
    try {
      const created = await client.capturePrivateAsset(project.projectId, {
        name,
        summary: captureSummary.trim() || `Repo asset from ${relativePaths[0]}`,
        category: categoryForAssetKind(captureKind),
        kind: captureKind,
        relativePaths,
        tags: ['repo', captureKind],
        targetStacks: [],
        mode: captureMode,
        ...(captureImportHint.trim()
          ? { importHint: captureImportHint.trim() }
          : {}),
      })
      setStatusMsg(`Saved: ${created.id}`)
      setCaptureName('')
      setCapturePath('')
      setCaptureSummary('')
      setCaptureImportHint('')
      setCaptureOpen(false)
      void refreshPacks()
      void runSearch()
    } catch (error) {
      setStatusMsg(error instanceof Error ? error.message : String(error))
    } finally {
      setBusyId(null)
    }
  }

  async function handleScanRepo() {
    if (!client?.scanRepoAssets || !project) return
    setBusyId('scan')
    setStatusMsg(null)
    try {
      const candidates = await client.scanRepoAssets(project.projectId)
      setScanCandidates(candidates)
      setScanSelected(
        new Set(
          candidates
            .filter((c) => !c.alreadyTracked)
            .slice(0, 12)
            .map((c) => c.relativePath),
        ),
      )
      setScanOpen(true)
    } catch (error) {
      setStatusMsg(error instanceof Error ? error.message : String(error))
    } finally {
      setBusyId(null)
    }
  }

  async function handleImportScanned() {
    if (!client?.capturePrivateAsset || !project) return
    const chosen = scanCandidates.filter(
      (c) => !c.alreadyTracked && scanSelected.has(c.relativePath),
    )
    if (chosen.length === 0) return
    setBusyId('scan-import')
    setStatusMsg(null)
    let saved = 0
    try {
      for (const c of chosen) {
        await client.capturePrivateAsset(project.projectId, {
          name: c.suggestedName,
          summary: c.summary,
          category: c.category,
          kind: c.kind,
          relativePaths: [c.relativePath],
          tags: c.tags,
          targetStacks: [],
          mode: 'workspace_ref',
          ...(c.importHint ? { importHint: c.importHint } : {}),
        })
        saved += 1
      }
      setStatusMsg(`Captured ${saved} asset(s) into repo library.`)
      setScanOpen(false)
      setScope('repo')
      void refreshPacks()
      void runSearch()
    } catch (error) {
      setStatusMsg(error instanceof Error ? error.message : String(error))
    } finally {
      setBusyId(null)
    }
  }

  function startEdit(item: AssetIndexEntry) {
    setEditingId(item.id)
    setEditName(item.nameZh || item.name)
    setEditSummary(item.summaryZh || item.summary)
    setEditTags(item.tags.join(', '))
    setEditPath(item.recipeSummary.primaryPath ?? '')
  }

  async function handleSaveEdit(item: AssetIndexEntry) {
    if (!client?.updatePrivateAsset || !project) return
    const tags = editTags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
    const relativePaths = editPath
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean)
    const pathChanged =
      relativePaths.length > 0 &&
      relativePaths.join(',') !== (item.recipeSummary.primaryPath ?? '')
    setBusyId(item.id)
    try {
      await client.updatePrivateAsset(project.projectId, {
        id: item.id,
        name: editName.trim() || item.name,
        summary: editSummary.trim() || item.summary,
        tags,
        ...(pathChanged ? { relativePaths } : {}),
      })
      setEditingId(null)
      void refreshPacks()
      void runSearch()
    } catch (error) {
      setStatusMsg(error instanceof Error ? error.message : String(error))
    } finally {
      setBusyId(null)
    }
  }

  async function handleRefreshHash(item: AssetIndexEntry) {
    if (!client?.updatePrivateAsset || !project) return
    setBusyId(item.id)
    try {
      await client.updatePrivateAsset(project.projectId, {
        id: item.id,
        refreshHashes: true,
      })
      setStatusMsg(ts('chat.marketplace.assetsHashSyncedNotice'))
      void runSearch()
    } catch (error) {
      setStatusMsg(error instanceof Error ? error.message : String(error))
    } finally {
      setBusyId(null)
    }
  }

  async function handleRemoveRepoAsset(item: AssetIndexEntry) {
    if (!client?.deletePrivateAsset || !project) return
    setBusyId(item.id)
    try {
      const removed = await client.deletePrivateAsset(project.projectId, item.id)
      if (removed) {
        if (equippedItemRefs.has(item.id)) {
          togglePinItem(item.id)
        }
        setStatusMsg(ts('chat.marketplace.assetsRemovedNotice'))
        void refreshPacks()
        void runSearch()
      }
    } catch (error) {
      setStatusMsg(error instanceof Error ? error.message : String(error))
    } finally {
      setBusyId(null)
    }
  }

  async function handlePromoteToPersonal(item: AssetIndexEntry) {
    if (!client?.promoteAssetToPersonal || !project) return
    setBusyId(item.id)
    setStatusMsg(null)
    try {
      await client.promoteAssetToPersonal(project.projectId, {
        id: item.id,
      })
      setStatusMsg(ts('chat.marketplace.assetsPromotedNotice'))
      void refreshPacks()
      void runSearch()
    } catch (error) {
      setStatusMsg(error instanceof Error ? error.message : String(error))
    } finally {
      setBusyId(null)
    }
  }

  async function handleRemovePersonalAsset(item: AssetIndexEntry) {
    if (!client?.deletePersonalAsset || !project) return
    setBusyId(item.id)
    try {
      const removed = await client.deletePersonalAsset(project.projectId, item.id)
      if (removed) {
        if (equippedItemRefs.has(item.id)) {
          togglePinItem(item.id)
        }
        setStatusMsg(ts('chat.marketplace.assetsPersonalRemovedNotice'))
        void refreshPacks()
        void runSearch()
      }
    } catch (error) {
      setStatusMsg(error instanceof Error ? error.message : String(error))
    } finally {
      setBusyId(null)
    }
  }

  async function handleCopyImport(item: AssetIndexEntry) {
    const text =
      item.recipeSummary.importHint || item.recipeSummary.primaryPath || item.id
    try {
      await navigator.clipboard.writeText(text)
      setStatusMsg(ts('chat.marketplace.assetsCopiedNotice'))
    } catch {
      setStatusMsg(text)
    }
  }

  async function handleClearCache() {
    if (!client?.clearAssetCache || !project) return
    await client.clearAssetCache(project.projectId)
    setStatusMsg(ts('chat.marketplace.assetsCacheCleared'))
    void refreshCacheStats()
  }

  function originLabel(origin?: AssetOrigin): string | null {
    switch (origin) {
      case 'self_authored':
        return ts('chat.marketplace.assetsOriginSelf')
      case 'external_installed':
        return ts('chat.marketplace.assetsOriginInstalled')
      case 'external_adapted':
        return ts('chat.marketplace.assetsOriginAdapted')
      default:
        return null
    }
  }

  const scopes: Array<{ id: AssetSearchScope; label: string }> = [
    { id: 'all', label: ts('chat.marketplace.assetsScopeAll') },
    { id: 'repo', label: ts('chat.marketplace.assetsScopeRepo') },
    { id: 'personal', label: ts('chat.marketplace.assetsScopePersonal') },
    { id: 'external', label: ts('chat.marketplace.assetsScopeExternal') },
  ]

  const origins: Array<{ id: OriginFilter; label: string }> = [
    { id: 'all', label: ts('chat.marketplace.assetsOriginAll') },
    { id: 'self_authored', label: ts('chat.marketplace.assetsOriginSelf') },
    {
      id: 'external_installed',
      label: ts('chat.marketplace.assetsOriginInstalled'),
    },
    { id: 'external_adapted', label: ts('chat.marketplace.assetsOriginAdapted') },
  ]

  const categories: Array<{ id: CategoryFilter; label: string }> = [
    { id: 'all', label: ts('chat.marketplace.assetsCatAll') },
    { id: 'ui_system', label: ts('chat.marketplace.assetsCatUi') },
    { id: 'visual', label: ts('chat.marketplace.assetsCatVisual') },
    { id: 'code_logic', label: ts('chat.marketplace.assetsCatCode') },
    { id: 'motion_media', label: ts('chat.marketplace.assetsCatMotion') },
  ]

  const selectedScanCount = scanCandidates.filter(
    (c) => !c.alreadyTracked && scanSelected.has(c.relativePath),
  ).length

  return (
    <div className={styles.root}>
      <p className={styles.notice}>{ts('chat.marketplace.assetsIntro')}</p>

      <div className={styles.sectionHeader}>
        <h3 className={styles.sectionTitle}>
          {ts('chat.marketplace.assetsKitsSection')}
        </h3>
        <div className={styles.headerActions}>
          {client?.scanRepoAssets ? (
            <Button
              size="sm"
              variant="secondary"
              disabled={busyId === 'scan'}
              onClick={() => void handleScanRepo()}
            >
              <ScanSearch size={13} strokeWidth={2} aria-hidden />
              {ts('chat.marketplace.assetsScanBtn')}
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setCaptureOpen((v) => !v)}
          >
            <Plus size={13} strokeWidth={2} aria-hidden />
            {ts('chat.marketplace.assetsCaptureBtn')}
          </Button>
        </div>
      </div>

      {scanOpen ? (
        <div className={styles.scanPanel}>
          <div className={styles.sectionHeader}>
            <span className={styles.sectionTitle}>
              {ts('chat.marketplace.assetsScanBtn')} ({scanCandidates.length})
            </span>
            <div className={styles.headerActions}>
              <Button
                size="sm"
                variant="primary"
                disabled={busyId === 'scan-import' || selectedScanCount === 0}
                onClick={() => void handleImportScanned()}
              >
                {ts('chat.marketplace.assetsScanImportSelected')} ({selectedScanCount})
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setScanOpen(false)}
              >
                {ts('chat.marketplace.assetsEditCancel')}
              </Button>
            </div>
          </div>
          {scanCandidates.length === 0 ? (
            <p className={styles.notice}>{ts('chat.marketplace.assetsScanEmpty')}</p>
          ) : (
            <div className={styles.scanList}>
              {scanCandidates.map((c) => (
                <div key={c.relativePath} className={styles.scanRow}>
                  <label className={styles.scanRowLabel}>
                    <input
                      type="checkbox"
                      disabled={c.alreadyTracked}
                      checked={c.alreadyTracked || scanSelected.has(c.relativePath)}
                      onChange={(e) => {
                        const next = new Set(scanSelected)
                        if (e.target.checked) next.add(c.relativePath)
                        else next.delete(c.relativePath)
                        setScanSelected(next)
                      }}
                    />
                    <span>{c.suggestedName}</span>
                    <span className={styles.scanRowPath}>{c.relativePath}</span>
                  </label>
                  <span className={styles.kindLabel}>
                    {c.alreadyTracked
                      ? ts('chat.marketplace.assetsScanTracked')
                      : c.kind}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}

      {captureOpen ? (
        <div className={styles.captureForm}>
          <input
            className={styles.fieldInput}
            value={captureName}
            onChange={(e) => setCaptureName(e.target.value)}
            placeholder={ts('chat.marketplace.assetsCaptureName')}
            aria-label={ts('chat.marketplace.assetsCaptureName')}
          />
          <input
            className={styles.fieldInput}
            value={capturePath}
            onChange={(e) => setCapturePath(e.target.value)}
            placeholder="src/components/MyButton.tsx"
            aria-label={ts('chat.marketplace.assetsCapturePath')}
          />
          <input
            className={styles.fieldInput}
            value={captureSummary}
            onChange={(e) => setCaptureSummary(e.target.value)}
            placeholder={ts('chat.marketplace.assetsCaptureSummary')}
            aria-label={ts('chat.marketplace.assetsCaptureSummary')}
          />
          <input
            className={styles.fieldInput}
            value={captureImportHint}
            onChange={(e) => setCaptureImportHint(e.target.value)}
            placeholder={ts('chat.marketplace.assetsCaptureImportHint')}
            aria-label={ts('chat.marketplace.assetsCaptureImportHint')}
          />
          <select
            className={styles.fieldInput}
            value={captureKind}
            onChange={(e) => setCaptureKind(e.target.value as AssetKind)}
            aria-label="Asset kind"
          >
            <option value="ui_component">UI Component</option>
            <option value="design_tokens">Design Tokens</option>
            <option value="page_template">Page Template</option>
            <option value="icon">Icon / SVG</option>
            <option value="photo">Image / Photo</option>
            <option value="illustration">Illustration</option>
            <option value="font">Font</option>
            <option value="motion_preset">Motion Preset</option>
            <option value="form_schema">Form Schema</option>
            <option value="hook_util">Hook / Util</option>
            <option value="regex_validator">Validator / Regex</option>
            <option value="private_snippet">Snippet</option>
          </select>
          <select
            className={styles.fieldInput}
            value={captureMode}
            onChange={(e) =>
              setCaptureMode(e.target.value as 'workspace_ref' | 'snapshot')
            }
            aria-label="Capture mode"
          >
            <option value="workspace_ref">
              {ts('chat.marketplace.assetsCaptureModeRef')}
            </option>
            <option value="snapshot">
              {ts('chat.marketplace.assetsCaptureModeSnapshot')}
            </option>
          </select>
          <Button
            size="sm"
            variant="primary"
            disabled={
              busyId === 'capture' || !captureName.trim() || !capturePath.trim()
            }
            onClick={() => void handleCapture()}
          >
            {ts('chat.marketplace.assetsCaptureSave')}
          </Button>
        </div>
      ) : null}

      <div className={styles.kitGrid}>
        {packs.map((pack) => {
          const equipped = equippedPackIds.has(pack.id)
          return (
            <article
              key={pack.id}
              className={`${styles.kitCard}${pack.isRepo || pack.isPersonal ? ` ${styles.kitCardRepo}` : ''}${equipped ? ` ${styles.kitCardEquipped}` : ''}`}
            >
              <div className={styles.kitTop}>
                <div className={styles.kitTitleRow}>
                  {pack.isRepo ? (
                    <FolderGit2 size={14} strokeWidth={2} aria-hidden />
                  ) : pack.isPersonal ? (
                    <User size={14} strokeWidth={2} aria-hidden />
                  ) : null}
                  <h4 className={styles.kitTitle}>{pack.name}</h4>
                  {pack.isRepo || pack.isPersonal ? (
                    <span className={styles.repoBadge}>
                      {pack.isRepo
                        ? ts('chat.marketplace.assetsRepoBadge')
                        : ts('chat.marketplace.assetsPersonalBadge')}
                      {typeof pack.itemCount === 'number'
                        ? ` · ${pack.itemCount}`
                        : ''}
                    </span>
                  ) : null}
                </div>
                <Button
                  size="sm"
                  variant={equipped ? 'secondary' : 'primary'}
                  onClick={() => togglePack(pack.id)}
                >
                  {equipped ? (
                    <>
                      <Check size={12} strokeWidth={2.2} aria-hidden />
                      {ts('chat.marketplace.assetsEquipped')}
                    </>
                  ) : (
                    <>
                      <Boxes size={12} strokeWidth={2} aria-hidden />
                      {ts('chat.marketplace.assetsEquip')}
                    </>
                  )}
                </Button>
              </div>
              <p className={styles.kitDesc}>{pack.description}</p>
              <div className={styles.roleRow}>
                {pack.recommendedRoles.map((role) => (
                  <span key={role} className={styles.roleTag}>
                    {role}
                  </span>
                ))}
              </div>
            </article>
          )
        })}
      </div>

      <div className={styles.toolbar}>
        <div className={styles.filterRow} role="group" aria-label="Asset source scope">
          {scopes.map((s) => (
            <button
              key={s.id}
              type="button"
              className={`${styles.filterChip}${scope === s.id ? ` ${styles.filterChipActive}` : ''}`}
              aria-pressed={scope === s.id}
              onClick={() => setScope(s.id)}
            >
              {s.label}
            </button>
          ))}
        </div>
        <div className={styles.searchWrap}>
          <Search
            size={14}
            strokeWidth={2}
            className={styles.searchIcon}
            aria-hidden
          />
          <input
            type="search"
            className={styles.searchInput}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={ts('chat.marketplace.assetsSearchPlaceholder')}
            aria-label={ts('chat.marketplace.assetsSearchPlaceholder')}
          />
        </div>
        <div className={styles.filterRow} role="group" aria-label="Asset category">
          {categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              className={`${styles.filterChip}${category === cat.id ? ` ${styles.filterChipActive}` : ''}`}
              aria-pressed={category === cat.id}
              onClick={() => setCategory(cat.id)}
            >
              {cat.label}
            </button>
          ))}
        </div>
        {scope === 'repo' ? (
          <div className={styles.filterRow} role="group" aria-label="Repo asset origin">
            {origins.map((o) => (
              <button
                key={o.id}
                type="button"
                className={`${styles.filterChip}${originFilter === o.id ? ` ${styles.filterChipActive}` : ''}`}
                aria-pressed={originFilter === o.id}
                onClick={() => setOriginFilter(o.id)}
              >
                {o.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {statusMsg ? <p className={styles.notice}>{statusMsg}</p> : null}

      {loading ? (
        <p className={styles.empty}>{ts('chat.marketplace.loadingTitle')}</p>
      ) : items.length === 0 ? (
        <p className={styles.empty}>{ts('chat.marketplace.assetsEmptySearch')}</p>
      ) : (
        <div className={styles.itemGrid}>
          {items.map((item) => {
            const pinned = equippedItemRefs.has(item.id)
            const isRepoItem = item.providerId === LOCAL_WORKSPACE_PROVIDER_ID
            const isPersonalItem = item.providerId === PERSONAL_GLOBAL_PROVIDER_ID
            const isWorkspaceRef = item.recipeSummary.type === 'workspace_ref'
            const originText = originLabel(item.provenance.origin)
            const health = item.provenance.health
            const isEditing = editingId === item.id

            return (
              <article key={item.id} className={styles.itemCard}>
                <div className={styles.previewBox}>
                  {item.preview?.type === 'image' && item.preview.url ? (
                    <img
                      className={styles.previewImg}
                      src={item.preview.url}
                      alt={item.name}
                      loading="lazy"
                    />
                  ) : item.preview?.type === 'svg_inline' && item.preview.inline ? (
                    <img
                      className={styles.previewImg}
                      src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(item.preview.inline)}`}
                      alt={item.name}
                      loading="lazy"
                    />
                  ) : item.preview?.type === 'color_swatches' &&
                    item.preview.swatches ? (
                    <div className={styles.swatches}>
                      {item.preview.swatches.map((hex) => (
                        <span
                          key={hex}
                          className={styles.swatch}
                          style={{ background: hex }}
                          title={hex}
                        />
                      ))}
                    </div>
                  ) : item.preview?.type === 'font_specimen' &&
                    item.preview.inline ? (
                    <span className={styles.fontSpecimen}>
                      {item.preview.inline}
                    </span>
                  ) : (
                    <PreviewIcon category={item.category} />
                  )}
                </div>

                {isEditing ? (
                  <div className={styles.editForm}>
                    <input
                      className={styles.fieldInput}
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      aria-label={ts('chat.marketplace.assetsCaptureName')}
                    />
                    <input
                      className={styles.fieldInput}
                      value={editSummary}
                      onChange={(e) => setEditSummary(e.target.value)}
                      aria-label={ts('chat.marketplace.assetsCaptureSummary')}
                    />
                    <input
                      className={styles.fieldInput}
                      value={editPath}
                      onChange={(e) => setEditPath(e.target.value)}
                      placeholder="src/components/MyButton.tsx"
                      aria-label={ts('chat.marketplace.assetsCapturePath')}
                    />
                    <input
                      className={styles.fieldInput}
                      value={editTags}
                      onChange={(e) => setEditTags(e.target.value)}
                      placeholder="tag1, tag2"
                      aria-label="Tags"
                    />
                    <div className={styles.filterRow}>
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={busyId === item.id}
                        onClick={() => void handleSaveEdit(item)}
                      >
                        {ts('chat.marketplace.assetsEditSave')}
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setEditingId(null)}
                      >
                        {ts('chat.marketplace.assetsEditCancel')}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className={styles.itemMeta}>
                      <span className={styles.itemName} title={item.name}>
                        {item.nameZh || item.name}
                      </span>
                      <span
                        className={licenseClass(item.license.tier)}
                        title={item.license.notes ?? item.license.spdx}
                      >
                        {item.license.spdx.replace(/^LicenseRef-/, '')}
                      </span>
                    </div>
                    {isRepoItem ? (
                      <div className={styles.badgeRow}>
                        <span className={styles.repoBadge}>
                          {ts('chat.marketplace.assetsRepoBadge')}
                        </span>
                        {originText ? (
                          <span className={styles.originBadge}>{originText}</span>
                        ) : null}
                        {health === 'modified' ? (
                          <span className={styles.healthModified}>
                            {ts('chat.marketplace.assetsHealthModified')}
                          </span>
                        ) : null}
                        {health === 'missing' ? (
                          <span className={styles.healthMissing}>
                            {ts('chat.marketplace.assetsHealthMissing')}
                          </span>
                        ) : null}
                      </div>
                    ) : isPersonalItem ? (
                      <div className={styles.badgeRow}>
                        <span className={styles.repoBadge}>
                          {ts('chat.marketplace.assetsPersonalBadge')}
                        </span>
                        {item.provenance.sourceRepoName ? (
                          <span className={styles.originBadge}>
                            {item.provenance.sourceRepoName}
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                    <p className={styles.kitDesc}>
                      {item.summaryZh || item.summary}
                    </p>
                    {item.recipeSummary.primaryPath ? (
                      <p
                        className={styles.pathHint}
                        title={item.recipeSummary.importHint || item.recipeSummary.primaryPath}
                      >
                        {item.recipeSummary.primaryPath}
                      </p>
                    ) : null}
                    <div className={styles.itemActions}>
                      <span className={styles.kindLabel}>{item.kind}</span>
                      <div className={styles.filterRow}>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => togglePinItem(item.id)}
                          aria-label={pinned ? `Unpin ${item.name}` : `Pin ${item.name}`}
                        >
                          {pinned ? (
                            <Check size={12} aria-hidden />
                          ) : (
                            <Plus size={12} aria-hidden />
                          )}
                        </Button>
                        {isWorkspaceRef ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => void handleCopyImport(item)}
                            aria-label={ts('chat.marketplace.assetsCopyImport')}
                            title={item.recipeSummary.importHint || ts('chat.marketplace.assetsCopyImport')}
                          >
                            <Copy size={12} strokeWidth={2} aria-hidden />
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="primary"
                            disabled={busyId === item.id}
                            onClick={() => void handleInstall(item)}
                            aria-label={`Install ${item.name}`}
                          >
                            <Download size={12} strokeWidth={2} aria-hidden />
                          </Button>
                        )}
                        {isRepoItem && health === 'modified' && client?.updatePrivateAsset ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={busyId === item.id}
                            onClick={() => void handleRefreshHash(item)}
                            aria-label={ts('chat.marketplace.assetsRefreshHash')}
                            title={ts('chat.marketplace.assetsRefreshHash')}
                          >
                            <RefreshCw size={12} strokeWidth={2} aria-hidden />
                          </Button>
                        ) : null}
                        {isRepoItem && client?.updatePrivateAsset ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => startEdit(item)}
                            aria-label={`Edit ${item.name}`}
                          >
                            <Pencil size={12} strokeWidth={2} aria-hidden />
                          </Button>
                        ) : null}
                        {isRepoItem && client?.promoteAssetToPersonal ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={busyId === item.id || health === 'missing'}
                            onClick={() => void handlePromoteToPersonal(item)}
                            aria-label={ts('chat.marketplace.assetsPromoteBtn')}
                            title={ts('chat.marketplace.assetsPromoteBtn')}
                          >
                            <Upload size={12} strokeWidth={2} aria-hidden />
                          </Button>
                        ) : null}
                        {isRepoItem && client?.deletePrivateAsset ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={busyId === item.id}
                            onClick={() => void handleRemoveRepoAsset(item)}
                            aria-label={ts('chat.marketplace.assetsRemoveMeta')}
                            title={ts('chat.marketplace.assetsRemoveMeta')}
                          >
                            <Trash2 size={12} strokeWidth={2} aria-hidden />
                          </Button>
                        ) : null}
                        {isPersonalItem && client?.deletePersonalAsset ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={busyId === item.id}
                            onClick={() => void handleRemovePersonalAsset(item)}
                            aria-label={ts('chat.marketplace.assetsRemoveMeta')}
                            title={ts('chat.marketplace.assetsRemoveMeta')}
                          >
                            <Trash2 size={12} strokeWidth={2} aria-hidden />
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  </>
                )}
              </article>
            )
          })}
        </div>
      )}

      {cacheStats ? (
        <div className={styles.statusBar}>
          <span>
            {ts('chat.marketplace.assetsCacheLabel')}: {cacheStats.entryCount} ·{' '}
            {formatBytes(cacheStats.totalBytes)} / {formatBytes(cacheStats.maxBytes)}
          </span>
          <div className={styles.headerActions}>
            {client?.generateAssetCredits ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={async () => {
                  if (!project || !client.generateAssetCredits) return
                  try {
                    const md = await client.generateAssetCredits(project.projectId)
                    const blob = new Blob([md], {
                      type: 'text/markdown;charset=utf-8',
                    })
                    const url = URL.createObjectURL(blob)
                    const a = document.createElement('a')
                    a.href = url
                    a.download = 'CREDITS.md'
                    a.click()
                    URL.revokeObjectURL(url)
                    setStatusMsg('CREDITS.md')
                  } catch (err) {
                    setStatusMsg(err instanceof Error ? err.message : String(err))
                  }
                }}
              >
                {ts('chat.marketplace.assetsExportCredits')}
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void handleClearCache()}
            >
              <Trash2 size={12} strokeWidth={2} aria-hidden />
              {ts('chat.marketplace.assetsClearCache')}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
