import { SkillIcon, AssetIcon, McpIcon } from '../ui/iconRegistry'
import {
  Bot,
  ScrollText,
  Shapes,
  Workflow,
  type LucideIcon,
} from 'lucide-react'
import { useI18n } from '../../i18n'
import { focusTabAtIndex, nextRovingTabIndex } from '../ui/rovingTabKeyboard'
import type { MarketplaceKindTab, MarketplaceTabId } from './marketplaceKinds'
import styles from './MarketplaceKindRail.module.css'

export type MarketplaceRailId = MarketplaceTabId | 'assets'

const KIND_ICONS: Record<MarketplaceRailId, LucideIcon> = {
  mcp: McpIcon,
  skills: SkillIcon,
  rules: ScrollText,
  agents: Bot,
  workflows: Workflow,
  stencils: Shapes,
  assets: AssetIcon,
}

interface Props {
  tabs: MarketplaceKindTab[]
  activeId: MarketplaceRailId
  installedCountByTab: Record<MarketplaceTabId, number>
  showInstalledCounts: boolean
  onSelectTab: (id: MarketplaceTabId) => void
  onSelectAssets: () => void
}

export default function MarketplaceKindRail({
  tabs,
  activeId,
  installedCountByTab,
  showInstalledCounts,
  onSelectTab,
  onSelectAssets,
}: Props) {
  const { ts } = useI18n()
  const items: Array<{
    id: MarketplaceRailId
    label: string
    count: number
    onSelect: () => void
  }> = [
    ...tabs.map((entry) => ({
      id: entry.id,
      label: ts(`chat.marketplace.${entry.labelKey}`),
      count: installedCountByTab[entry.id],
      onSelect: () => onSelectTab(entry.id),
    })),
    {
      id: 'assets',
      label: ts('chat.marketplace.tabAssets'),
      count: 0,
      onSelect: onSelectAssets,
    },
  ]

  return (
    <nav
      className={styles.rail}
      role="tablist"
      aria-orientation="vertical"
      aria-label={ts('chat.marketplace.kindRail')}
    >
      {items.map((item, index) => {
        const Icon = KIND_ICONS[item.id]
        const selected = activeId === item.id
        const showCount = showInstalledCounts && item.count > 0
        const accessibleName = showCount ? `${item.label} (${item.count})` : item.label
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-label={accessibleName}
            title={accessibleName}
            tabIndex={selected ? 0 : -1}
            className={`${styles.item} ${selected ? styles.itemActive : ''}`}
            onClick={item.onSelect}
            onKeyDown={(event) => {
              const next = nextRovingTabIndex(event.key, index, items.length)
              if (next === undefined) return
              event.preventDefault()
              const nextItem = items[next]
              nextItem?.onSelect()
              focusTabAtIndex(event.currentTarget, next)
            }}
          >
            <Icon size={16} strokeWidth={1.75} aria-hidden />
            {showCount ? (
              <span className={styles.badge} aria-hidden>
                {item.count > 99 ? '99+' : item.count}
              </span>
            ) : null}
          </button>
        )
      })}
    </nav>
  )
}
