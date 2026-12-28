import { useEffect, useMemo, useState } from 'react'
import { Search } from 'lucide-react'
import { useI18n } from '../../i18n'
import {
  CUSTOM_MODE_ICONS,
  CustomModeIcon,
  loadLucideIconCatalog,
  normalizeIconName,
  type CustomModeIconOption,
} from './customModeIcons'
import styles from './CustomModeIconPicker.module.css'

interface Props {
  value?: string
  onChange: (icon: string) => void
  onReset?: () => void
}

const PAGE_SIZE = 48

export default function CustomModeIconPicker({ value, onChange, onReset }: Props) {
  const { ts, locale } = useI18n()
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(PAGE_SIZE)
  const [catalog, setCatalog] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let cancelled = false
    loadLucideIconCatalog()
      .then((entries) => {
        if (!cancelled) setCatalog(Object.keys(entries))
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const options = useMemo(() => {
    const known = new Set(CUSTOM_MODE_ICONS.map((o) => o.name))
    const extra: Array<Pick<CustomModeIconOption, 'name' | 'zh' | 'en'>> = catalog
      .filter((name) => !known.has(name))
      .map((name) => ({ name, zh: name, en: name }))
    return [...CUSTOM_MODE_ICONS, ...extra]
  }, [catalog])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return options
    return options.filter((o) =>
      [o.name, o.zh, o.en].some((text) => text.toLowerCase().includes(q)),
    )
  }, [options, query])

  const selected = value ? normalizeIconName(value) : ''

  return (
    <div className={styles.picker}>
      <div className={styles.toolbar}>
        <label className={styles.search}>
          <Search size={14} strokeWidth={1.75} aria-hidden />
          <input
            type="search"
            value={query}
            aria-label={ts('iconSystem.search')}
            placeholder={ts('iconSystem.search')}
            onChange={(event) => {
              setQuery(event.target.value)
              setLimit(PAGE_SIZE)
            }}
          />
        </label>
        <span className={styles.count} aria-live="polite">
          {ts('iconSystem.count', { count: filtered.length })}
        </span>
        {onReset ? (
          <button type="button" className={styles.textButton} onClick={onReset}>
            {ts('iconSystem.reset')}
          </button>
        ) : null}
      </div>
      {loading ? <p className={styles.note}>{ts('iconSystem.loading')}</p> : null}
      {failed ? <p className={styles.note}>{ts('iconSystem.loadFailed')}</p> : null}
      {filtered.length === 0 ? (
        <p className={styles.note}>{ts('iconSystem.empty')}</p>
      ) : (
        <div className={styles.grid} role="group" aria-label={ts('iconSystem.picker')}>
          {filtered.slice(0, limit).map((option) => {
            const label = locale === 'zh' ? option.zh : option.en
            return (
              <button
                key={option.name}
                type="button"
                className={styles.option}
                aria-pressed={selected === option.name}
                aria-label={`${label} (${option.name})`}
                title={`${label} · ${option.name}`}
                onClick={() => onChange(option.name)}
              >
                <CustomModeIcon icon={option.name} size={20} />
                <span>{label}</span>
              </button>
            )
          })}
        </div>
      )}
      {filtered.length > limit ? (
        <button
          type="button"
          className={styles.more}
          onClick={() => setLimit((current) => current + PAGE_SIZE)}
        >
          {ts('iconSystem.more')}
        </button>
      ) : null}
    </div>
  )
}
