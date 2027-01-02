const NAV_STYLE_ATTR = 'data-projectos-html-doc-nav'
const CLICK_LOCK_MS = 450
const BOTTOM_THRESHOLD_PX = 4
const TOC_LINK_SELECTOR = '.toc a[href^="#"], nav a[href^="#"], aside a[href^="#"]'
const HEADING_SCROLL_SELECTOR =
  'section[id], h1[id], h2[id], h3[id], h4[id], h5[id], h6[id]'

const DEFAULT_NAV_CSS = `
${HEADING_SCROLL_SELECTOR} {
  scroll-margin-top: 24px;
}
.toc a,
nav a[href^="#"],
aside a[href^="#"] {
  transition: background 150ms ease-out, color 150ms ease-out;
}
.toc a[aria-current="location"],
.toc a.active {
  background: var(--paper-3, rgba(128, 128, 128, 0.16));
  color: var(--ink, currentColor);
  font-weight: 600;
  box-shadow: inset 2px 0 0 var(--accent, var(--link, currentColor));
}
a[href^="#"]:focus-visible {
  outline: 2px solid var(--accent, var(--link, currentColor));
  outline-offset: 2px;
}
@media (prefers-reduced-motion: reduce) {
  html {
    scroll-behavior: auto !important;
  }
  .toc a,
  nav a[href^="#"],
  aside a[href^="#"] {
    transition: none;
  }
}
`

interface TocEntry {
  id: string
  link: HTMLAnchorElement
  target: HTMLElement
}

function decodeFragment(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

export function resolveScrollBehavior(win: Window | null | undefined): ScrollBehavior {
  const hostWin = win ?? (typeof window !== 'undefined' ? window : null)
  try {
    return hostWin?.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      ? 'auto'
      : 'smooth'
  } catch {
    return 'smooth'
  }
}

export function resolveAnchorTarget(doc: Document, rawHref: string): HTMLElement | null {
  if (!rawHref.startsWith('#') || rawHref === '#') return null
  const rawId = rawHref.slice(1)
  if (!rawId) return null

  const decoded = decodeFragment(rawId)
  const byDecoded = doc.getElementById(decoded)
  if (byDecoded) return byDecoded

  if (decoded !== rawId) {
    const byRaw = doc.getElementById(rawId)
    if (byRaw) return byRaw
  }

  const byName = doc.getElementsByName?.(decoded)?.[0]
  return byName && 'scrollIntoView' in byName ? (byName as HTMLElement) : null
}

function expandAncestorDetails(element: Element): void {
  let current: Element | null = element.parentElement
  while (current) {
    if (current.tagName === 'DETAILS') {
      const details = current as HTMLDetailsElement
      if (!details.open) {
        details.open = true
      }
    }
    current = current.parentElement
  }
}

function injectNavigationStyles(doc: Document): void {
  const container = doc.head ?? doc.documentElement
  if (!container) return
  if (container.querySelector?.(`style[${NAV_STYLE_ATTR}]`)) return
  const style = doc.createElement('style')
  style.setAttribute(NAV_STYLE_ATTR, 'true')
  style.textContent = DEFAULT_NAV_CSS
  container.appendChild(style)
}

function findAnchorFromTarget(target: EventTarget | null): HTMLAnchorElement | null {
  if (!target || typeof target !== 'object') return null
  if ('closest' in target && typeof target.closest === 'function') {
    return (target as Element).closest('a[href^="#"]')
  }
  if ('parentElement' in target && target.parentElement) {
    const parent = target.parentElement as Element
    return typeof parent.closest === 'function' ? parent.closest('a[href^="#"]') : null
  }
  return null
}

function collectTocEntries(doc: Document): TocEntry[] {
  const nodes = doc.querySelectorAll?.(TOC_LINK_SELECTOR)
  if (!nodes) return []
  const seenLinks = new Set<Element>()
  const entries: TocEntry[] = []

  for (const node of Array.from(nodes)) {
    if (seenLinks.has(node)) continue
    seenLinks.add(node)
    const link = node as HTMLAnchorElement
    const href = link.getAttribute('href') ?? ''
    const target = resolveAnchorTarget(doc, href)
    if (!target) continue
    const id = target.id || decodeFragment(href.slice(1))
    if (!id) continue
    entries.push({ id, link, target })
  }

  return entries
}

/**
 * Attaches host-side anchor scrolling and scrollspy to a same-origin HTML doc
 * iframe without injecting inline scripts (safe under packaged Electron CSP).
 */
export function attachHtmlDocNavigation(doc: Document): () => void {
  const win = doc.defaultView ?? null
  injectNavigationStyles(doc)

  const entries = collectTocEntries(doc)
  const linksById = new Map<string, HTMLAnchorElement[]>()
  const orderedIds: string[] = []
  const targetById = new Map<string, HTMLElement>()
  const idByTarget = new WeakMap<Element, string>()

  for (const entry of entries) {
    const existing = linksById.get(entry.id)
    if (existing) {
      existing.push(entry.link)
    } else {
      linksById.set(entry.id, [entry.link])
      orderedIds.push(entry.id)
      targetById.set(entry.id, entry.target)
      idByTarget.set(entry.target, entry.id)
    }
  }

  let activeId: string | null = null
  let lockUntil = 0

  const setActive = (nextId: string | null, revealInToc: boolean) => {
    if (nextId === activeId) return
    if (activeId) {
      for (const prev of linksById.get(activeId) ?? []) {
        prev.removeAttribute('aria-current')
        prev.classList.remove('active')
      }
    }
    activeId = nextId
    if (!nextId) return
    const nextLinks = linksById.get(nextId) ?? []
    for (const next of nextLinks) {
      next.setAttribute('aria-current', 'location')
      next.classList.add('active')
    }
    if (revealInToc && nextLinks[0]) {
      nextLinks[0].scrollIntoView({ block: 'nearest' })
    }
  }

  const handleClick = (rawEvent: Event) => {
    const event = rawEvent as MouseEvent
    if (
      event.defaultPrevented ||
      (typeof event.button === 'number' && event.button !== 0) ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return
    }

    const anchor = findAnchorFromTarget(event.target)
    if (!anchor) return

    const href = anchor.getAttribute('href') ?? ''
    if (!href.startsWith('#')) return

    event.preventDefault()
    const behavior = resolveScrollBehavior(win)

    if (href === '#') {
      lockUntil = Date.now() + CLICK_LOCK_MS
      if (win?.scrollTo) {
        win.scrollTo({ top: 0, behavior })
      } else if (doc.documentElement) {
        doc.documentElement.scrollTop = 0
      }
      if (orderedIds.length > 0) {
        setActive(orderedIds[0], false)
      }
      return
    }

    const target = resolveAnchorTarget(doc, href)
    if (!target) return

    expandAncestorDetails(target)
    target.scrollIntoView({ behavior, block: 'start' })

    const targetId = target.id || decodeFragment(href.slice(1))
    if (linksById.has(targetId)) {
      lockUntil = Date.now() + CLICK_LOCK_MS
      setActive(targetId, false)
    }
  }

  doc.addEventListener('click', handleClick)

  let observer: IntersectionObserver | null = null
  let scrollHandler: (() => void) | null = null

  if (orderedIds.length > 0) {
    const visibleIds = new Set<string>()
    const ObserverCtor = win?.IntersectionObserver ?? globalThis.IntersectionObserver

    if (typeof ObserverCtor === 'function') {
      observer = new ObserverCtor(
        (observerEntries) => {
          for (const item of observerEntries) {
            const id = idByTarget.get(item.target)
            if (!id) continue
            if (item.isIntersecting) {
              visibleIds.add(id)
            } else {
              visibleIds.delete(id)
            }
          }
          if (Date.now() < lockUntil) return
          const firstVisible = orderedIds.find((id) => visibleIds.has(id))
          if (firstVisible) {
            setActive(firstVisible, true)
          }
        },
        { rootMargin: '-10% 0px -70% 0px', threshold: 0 },
      )

      for (const id of orderedIds) {
        const target = targetById.get(id)
        if (target) observer.observe(target)
      }
    }

    if (win) {
      scrollHandler = () => {
        if (Date.now() < lockUntil) return
        const root = doc.documentElement
        if (!root) return
        const atBottom =
          win.scrollY + win.innerHeight >= root.scrollHeight - BOTTOM_THRESHOLD_PX
        if (atBottom && root.scrollHeight > win.innerHeight) {
          setActive(orderedIds[orderedIds.length - 1], true)
        }
      }
      win.addEventListener('scroll', scrollHandler, { passive: true })
    }

    if ((win?.scrollY ?? 0) < 40) {
      setActive(orderedIds[0], false)
    }
  }

  return () => {
    doc.removeEventListener('click', handleClick)
    if (observer) {
      observer.disconnect()
      observer = null
    }
    if (win && scrollHandler) {
      win.removeEventListener('scroll', scrollHandler)
      scrollHandler = null
    }
  }
}
