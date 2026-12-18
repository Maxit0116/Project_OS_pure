import {
  Boxes,
  Check,
  Code2,
  Download,
  Image as ImageIcon,
  Layers,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  STARTER_ASSET_PACK_SUMMARIES,
  type AssetCacheStats,
  type AssetCategory,
  type AssetIndexEntry,
  type AssetKind,
  type AssetLicenseTier,
} from '@contracts/index'
import { useI18n } from '../../i18n'
import { useWorkbenchStore } from '../../state/workbenchStore'
import Button from '../ui/Button'
import styles from './AssetsMarketplacePanel.module.css'

type CategoryFilter = 'all' | AssetCategory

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

export default function AssetsMarketplacePanel() {
  const { ts } = useI18n()
  const client = useWorkbenchStore((s) => s.client)
  const project = useWorkbenchStore((s) => s.project)
  const composerHub = useWorkbenchStore((s) => s.composerHub)
  const setComposerHub = useWorkbenchStore((s) => s.setComposerHub)

  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<CategoryFilter>('all')
  const [items, setItems] = useState<AssetIndexEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [statusMsg, setStatusMsg] = useState<string | null>(null)
  const [cacheStats, setCacheStats] = useState<AssetCacheStats | null>(null)
  const [captureOpen, setCaptureOpen] = useState(false)
  const [captureName, setCaptureName] = useState('')
  const [capturePath, setCapturePath] = useState('')
  const [captureSummary, setCaptureSummary] = useState('')
  const [captureKind, setCaptureKind] = useState<AssetKind>('private_snippet')
  const [busyId, setBusyId] = useState<string | null>(null)

  const equippedPackIds = useMemo(
    () => new Set(composerHub?.assetPackIds ?? []),
    [composerHub?.assetPackIds],
  )
  const equippedItemRefs = useMemo(
    () => new Set(composerHub?.assetItemRefs ?? []),
    [composerHub?.assetItemRefs],
  )

  const runSearch = useCallback(async () => {
    if (!client?.searchAssets || !project) {
      setItems([])
      return
    }
    setLoading(true)
    try {
      const res = await client.searchAssets(project.projectId, {
        query: query.trim(),
        ...(category !== 'all' ? { category } : {}),
        limit: 24,
      })
      setItems(res.items)
    } catch {
      setItems([])
    } finally {
      setLoading(false)
    }
  }, [client, project, query, category])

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
    void refreshCacheStats()
  }, [refreshCacheStats])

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
      }
    } catch (error) {
      setStatusMsg(error instanceof Error ? error.message : String(error))
    } finally {
      setBusyId(null)
    }
  }

  async function handleCapture() {
    if (!client?.capturePrivateAsset || !project) return
    const rel = capturePath.trim()
    const name = captureName.trim()
    if (!rel || !name) return
    setBusyId('capture')
    setStatusMsg(null)
    try {
      const created = await client.capturePrivateAsset(project.projectId, {
        name,
        summary: captureSummary.trim() || `Private asset from ${rel}`,
        category: 'code_logic',
        kind: captureKind,
        relativePaths: [rel],
        tags: ['private', captureKind],
        targetStacks: [],
      })
      setStatusMsg(`Saved private asset: ${created.id}`)
      setCaptureName('')
      setCapturePath('')
      setCaptureSummary('')
      setCaptureOpen(false)
      void runSearch()
    } catch (error) {
      setStatusMsg(error instanceof Error ? error.message : String(error))
    } finally {
      setBusyId(null)
    }
  }

  async function handleClearCache() {
    if (!client?.clearAssetCache || !project) return
    await client.clearAssetCache(project.projectId)
    setStatusMsg(ts('chat.marketplace.assetsCacheCleared'))
    void refreshCacheStats()
  }

  const categories: Array<{ id: CategoryFilter; label: string }> = [
    { id: 'all', label: ts('chat.marketplace.assetsCatAll') },
    { id: 'ui_system', label: ts('chat.marketplace.assetsCatUi') },
    { id: 'visual', label: ts('chat.marketplace.assetsCatVisual') },
    { id: 'code_logic', label: ts('chat.marketplace.assetsCatCode') },
    { id: 'motion_media', label: ts('chat.marketplace.assetsCatMotion') },
  ]

  return (
    <div className={styles.root}>
      <p className={styles.notice}>{ts('chat.marketplace.assetsIntro')}</p>

      <div className={styles.sectionHeader}>
        <h3 className={styles.sectionTitle}>
          {ts('chat.marketplace.assetsKitsSection')}
        </h3>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => setCaptureOpen((v) => !v)}
        >
          <Plus size={13} strokeWidth={2} aria-hidden />
          {ts('chat.marketplace.assetsCaptureBtn')}
        </Button>
      </div>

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
          <select
            className={styles.fieldInput}
            value={captureKind}
            onChange={(e) => setCaptureKind(e.target.value as AssetKind)}
            aria-label="Asset kind"
          >
            <option value="private_snippet">Snippet</option>
            <option value="ui_component">UI Component</option>
            <option value="form_schema">Form Schema</option>
            <option value="hook_util">Hook / Util</option>
            <option value="design_tokens">Design Tokens</option>
          </select>
          <Button
            size="sm"
            variant="primary"
            disabled={busyId === 'capture' || !captureName.trim() || !capturePath.trim()}
            onClick={() => void handleCapture()}
          >
            {ts('chat.marketplace.assetsCaptureSave')}
          </Button>
        </div>
      ) : null}

      <div className={styles.kitGrid}>
        {STARTER_ASSET_PACK_SUMMARIES.map((pack) => {
          const equipped = equippedPackIds.has(pack.id)
          return (
            <article
              key={pack.id}
              className={`${styles.kitCard}${equipped ? ` ${styles.kitCardEquipped}` : ''}`}
            >
              <div className={styles.kitTop}>
                <h4 className={styles.kitTitle}>{pack.nameZh}</h4>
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
              <p className={styles.kitDesc}>{pack.descriptionZh}</p>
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
                <p className={styles.kitDesc}>
                  {item.summaryZh || item.summary}
                </p>
                <div className={styles.itemActions}>
                  <span className={styles.kindLabel}>{item.kind}</span>
                  <div className={styles.filterRow}>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => togglePinItem(item.id)}
                    >
                      {pinned ? <Check size={12} aria-hidden /> : <Plus size={12} aria-hidden />}
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={busyId === item.id}
                      onClick={() => void handleInstall(item)}
                      aria-label={`Install ${item.name}`}
                    >
                      <Download size={12} strokeWidth={2} aria-hidden />
                    </Button>
                  </div>
                </div>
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
          <div style={{ display: 'flex', gap: 6 }}>
            {client?.generateAssetCredits ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={async () => {
                  if (!project || !client.generateAssetCredits) return
                  try {
                    const md = await client.generateAssetCredits(project.projectId)
                    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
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
            <Button size="sm" variant="secondary" onClick={() => void handleClearCache()}>
              <Trash2 size={12} strokeWidth={2} aria-hidden />
              {ts('chat.marketplace.assetsClearCache')}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
