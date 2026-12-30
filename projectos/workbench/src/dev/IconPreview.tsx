import { useState } from 'react'
import { Search } from 'lucide-react'
import { useI18n } from '../i18n'
import { useWorkbenchStore } from '../state/workbenchStore'
import Icon from '../components/ui/Icon'
import IconButton from '../components/ui/IconButton'
import { ICON_REGISTRY, ICON_SIZES, type IconName } from '../components/ui/iconRegistry'
import CustomModeIconPicker from '../components/ChatPanel/CustomModeIconPicker'
import styles from './IconPreview.module.css'

type Filter = 'all' | 'view' | 'entity' | 'action'

const NAMES = Object.keys(ICON_REGISTRY) as IconName[]

export default function IconPreview() {
  const { ts, locale } = useI18n()
  const setLocale = useWorkbenchStore((s) => s.setLocale)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [picked, setPicked] = useState('checklist')
  const [message, setMessage] = useState('')
  const [selected, setSelected] = useState<IconName>('view.functionMap')

  const filters: Array<{ id: Filter; label: string }> = [
    { id: 'all', label: ts('iconSystem.all') },
    { id: 'view', label: ts('iconSystem.views') },
    { id: 'entity', label: ts('iconSystem.entities') },
    { id: 'action', label: ts('iconSystem.actions') },
  ]

  const q = query.trim().toLowerCase()
  const visible = NAMES.filter((name) => {
    const def = ICON_REGISTRY[name]
    return (
      (filter === 'all' || name.startsWith(filter + '.')) &&
      (!q || [name, def.label, def.source].some((v) => v.toLowerCase().includes(q)))
    )
  })

  const copy = async (icon: string) => {
    setPicked(icon)
    const text = `icon: ${icon}`
    try {
      await navigator.clipboard.writeText(text)
      setMessage(ts('iconSystem.copied'))
    } catch {
      const textarea = document.createElement('textarea')
      const previous = document.activeElement as HTMLElement | null
      textarea.value = text
      textarea.setAttribute('readonly', '')
      textarea.className = styles.copyBuffer
      document.body.appendChild(textarea)
      textarea.select()
      let copied = false
      try {
        copied = document.execCommand('copy')
      } catch {
        copied = false
      }
      textarea.remove()
      previous?.focus({ preventScroll: true })
      setMessage(ts(copied ? 'iconSystem.copied' : 'iconSystem.copyFailed'))
    }
  }

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div>
          <a href="/" className={styles.back}>{ts('iconSystem.back')}</a>
          <h1>{ts('iconSystem.title')}</h1>
          <p>{ts('iconSystem.description')}</p>
        </div>
        <button
          type="button"
          className={styles.control}
          onClick={() => setLocale(locale === 'zh' ? 'en' : 'zh')}
        >
          {ts('iconSystem.language')}
        </button>
      </header>

      <div className={styles.toolbar}>
        <label className={styles.search}>
          <Search size={16} strokeWidth={1.75} aria-hidden />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label={ts('iconSystem.search')}
            placeholder={ts('iconSystem.search')}
          />
        </label>
        <div className={styles.filters}>
          {filters.map((f) => (
            <button
              key={f.id}
              type="button"
              className={styles.control}
              aria-pressed={filter === f.id}
              onClick={() => setFilter(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>
        <span className={styles.muted}>{ts('iconSystem.count', { count: visible.length })}</span>
      </div>

      <div className={styles.themes}>
        {(['dark', 'light'] as const).map((theme) => (
          <section key={theme} data-theme={theme} className={styles.theme} aria-label={ts(`iconSystem.${theme}`)}>
            <h2>{ts(`iconSystem.${theme}`)}</h2>
            {visible.length === 0 ? <p className={styles.muted}>{ts('iconSystem.empty')}</p> : null}
            <div className={styles.list}>
              {visible.map((name) => {
                const def = ICON_REGISTRY[name]
                const label = locale === 'zh' ? def.label : name
                return (
                  <div className={styles.row} key={name}>
                    <div className={styles.meta}>
                      <span className={styles.name}>{def.label}</span>
                      <code>{name}</code>
                      <span className={styles.source}>{ts(`iconSystem.${def.source}`)}</span>
                    </div>
                    <div className={styles.sizes}>
                      {Object.values(ICON_SIZES).map((size) => (
                        <span key={size} title={`${size}px`}>
                          <Icon name={name} size={size} label={`${label}, ${size}px`} />
                        </span>
                      ))}
                    </div>
                    <div className={styles.states} aria-label={ts('iconSystem.states')}>
                      <IconButton
                        name={name}
                        label={`${label} — ${ts('iconSystem.default')}`}
                        onClick={() => setSelected(name)}
                      />
                      <span className={styles.hover} title={ts('iconSystem.hover')}>
                        <Icon name={name} label={`${label} — ${ts('iconSystem.hover')}`} />
                      </span>
                      <IconButton
                        name={name}
                        label={`${label} — ${ts('iconSystem.selected')}`}
                        selected
                        onClick={() => setSelected(name)}
                      />
                      <IconButton
                        name={name}
                        label={`${label} — ${ts('iconSystem.disabled')}`}
                        disabled
                      />
                    </div>
                  </div>
                )
              })}
            </div>
            <p className={styles.legend}>
              {ts('iconSystem.default')} · {ts('iconSystem.hover')} · {ts('iconSystem.selected')} · {ts('iconSystem.disabled')}
              <span className={styles.current}>
                <Icon name={selected} size="sm" />
                <code>{selected}</code>
              </span>
            </p>
          </section>
        ))}
      </div>

      <section className={styles.pickerSection}>
        <h2>{ts('iconSystem.picker')}</h2>
        <p className={styles.muted}>{ts('iconSystem.pickerHint')}</p>
        <CustomModeIconPicker value={picked} onChange={(icon) => void copy(icon)} />
        <p className={styles.picked} aria-live="polite">
          <code>icon: {picked}</code>
          {message ? <span>{message}</span> : null}
        </p>
      </section>
    </main>
  )
}
