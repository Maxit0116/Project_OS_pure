import { describe, expect, it, vi } from 'vitest'
import { attachHtmlDocNavigation } from './browserHtmlDocNavigation'

interface FakeClassList {
  add: (name: string) => void
  remove: (name: string) => void
  has: (name: string) => boolean
}

interface FakeElement {
  tagName: string
  id: string
  parentElement: FakeElement | null
  open?: boolean
  textContent: string
  attributes: Map<string, string>
  classList: FakeClassList
  scrollIntoView: ReturnType<typeof vi.fn>
  getAttribute: (name: string) => string | null
  setAttribute: (name: string, value: string) => void
  removeAttribute: (name: string) => void
  closest: (selector: string) => FakeElement | null
}

function createFakeClassList(): FakeClassList {
  const set = new Set<string>()
  return {
    add: (name) => set.add(name),
    remove: (name) => set.delete(name),
    has: (name) => set.has(name),
  }
}

function createFakeElement(
  tagName: string,
  opts: { id?: string; href?: string; parent?: FakeElement | null; open?: boolean } = {},
): FakeElement {
  const attributes = new Map<string, string>()
  if (opts.href !== undefined) {
    attributes.set('href', opts.href)
  }
  const el: FakeElement = {
    tagName: tagName.toUpperCase(),
    id: opts.id ?? '',
    parentElement: opts.parent ?? null,
    open: opts.open,
    textContent: '',
    attributes,
    classList: createFakeClassList(),
    scrollIntoView: vi.fn(),
    getAttribute: (name) => attributes.get(name) ?? null,
    setAttribute: (name, value) => attributes.set(name, value),
    removeAttribute: (name) => {
      attributes.delete(name)
    },
    closest: (selector) => {
      if (selector !== 'a[href^="#"]') return null
      let current: FakeElement | null = el
      while (current) {
        const href = current.getAttribute('href')
        if (current.tagName === 'A' && href?.startsWith('#')) {
          return current
        }
        current = current.parentElement
      }
      return null
    },
  }
  return el
}

interface FakeObserverInstance {
  callback: IntersectionObserverCallback
  observed: Set<Element>
  disconnected: boolean
  trigger: (entries: Array<{ target: FakeElement; isIntersecting: boolean }>) => void
}

function createFakeDocument(opts: {
  reducedMotion?: boolean
  links: FakeElement[]
  targets: FakeElement[]
  scrollY?: number
  innerHeight?: number
  scrollHeight?: number
}) {
  const styles: FakeElement[] = []
  const docListeners = new Map<string, Set<EventListener>>()
  const winListeners = new Map<string, Set<EventListener>>()
  const observers: FakeObserverInstance[] = []
  const scrollTo = vi.fn()

  const head = {
    querySelector: (selector: string) => {
      if (selector === 'style[data-projectos-html-doc-nav]') {
        return styles.find((s) => s.attributes.has('data-projectos-html-doc-nav')) ?? null
      }
      return null
    },
    appendChild: (node: FakeElement) => {
      styles.push(node)
      return node
    },
  }

  class FakeIntersectionObserver {
    private instance: FakeObserverInstance
    constructor(callback: IntersectionObserverCallback) {
      const observed = new Set<Element>()
      const instance: FakeObserverInstance = {
        callback,
        observed,
        disconnected: false,
        trigger: (entries) => {
          const formatted = entries.map(
            (e) =>
              ({
                target: e.target as unknown as Element,
                isIntersecting: e.isIntersecting,
              }) as IntersectionObserverEntry,
          )
          callback(formatted, this as unknown as IntersectionObserver)
        },
      }
      this.instance = instance
      observers.push(instance)
    }
    observe(target: Element) {
      this.instance.observed.add(target)
    }
    disconnect() {
      this.instance.disconnected = true
    }
  }

  const win = {
    scrollY: opts.scrollY ?? 0,
    innerHeight: opts.innerHeight ?? 600,
    scrollTo,
    IntersectionObserver: FakeIntersectionObserver,
    matchMedia: (query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)' ? Boolean(opts.reducedMotion) : false,
    }),
    addEventListener: (type: string, fn: EventListener) => {
      const set = winListeners.get(type) ?? new Set()
      set.add(fn)
      winListeners.set(type, set)
    },
    removeEventListener: (type: string, fn: EventListener) => {
      winListeners.get(type)?.delete(fn)
    },
  }

  const documentElement = {
    scrollTop: 0,
    scrollHeight: opts.scrollHeight ?? 2400,
    querySelector: head.querySelector,
    appendChild: head.appendChild,
  }

  const doc = {
    defaultView: win,
    head,
    documentElement,
    createElement: (tag: string) => createFakeElement(tag),
    getElementById: (id: string) => opts.targets.find((t) => t.id === id) ?? null,
    getElementsByName: () => [],
    querySelectorAll: () => opts.links,
    addEventListener: (type: string, fn: EventListener) => {
      const set = docListeners.get(type) ?? new Set()
      set.add(fn)
      docListeners.set(type, set)
    },
    removeEventListener: (type: string, fn: EventListener) => {
      docListeners.get(type)?.delete(fn)
    },
  }

  const dispatchClick = (target: FakeElement | { parentElement: FakeElement }, extra: Partial<MouseEvent> = {}) => {
    const preventDefault = vi.fn()
    const event = {
      target,
      button: 0,
      defaultPrevented: false,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      preventDefault,
      ...extra,
    } as unknown as Event
    for (const listener of docListeners.get('click') ?? []) {
      listener(event)
    }
    return { preventDefault }
  }

  const dispatchScroll = () => {
    const event = {} as Event
    for (const listener of winListeners.get('scroll') ?? []) {
      listener(event)
    }
  }

  return {
    doc: doc as unknown as Document,
    win,
    styles,
    observers,
    scrollTo,
    dispatchClick,
    dispatchScroll,
  }
}

describe('attachHtmlDocNavigation', () => {
  it('intercepts #hash clicks, scrolls smoothly, and supports repeated clicks', () => {
    const sec1 = createFakeElement('section', { id: 'overview' })
    const sec2 = createFakeElement('section', { id: 'architecture' })
    const link1 = createFakeElement('a', { href: '#overview' })
    const link2 = createFakeElement('a', { href: '#architecture' })
    const env = createFakeDocument({ links: [link1, link2], targets: [sec1, sec2] })

    const cleanup = attachHtmlDocNavigation(env.doc)

    // Initial active item at top of doc
    expect(link1.getAttribute('aria-current')).toBe('location')
    expect(link1.classList.has('active')).toBe(true)

    const first = env.dispatchClick(link2)
    expect(first.preventDefault).toHaveBeenCalledTimes(1)
    expect(sec2.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' })
    expect(link2.getAttribute('aria-current')).toBe('location')
    expect(link1.getAttribute('aria-current')).toBeNull()

    // Clicking the same TOC item again still scrolls
    const second = env.dispatchClick(link2)
    expect(second.preventDefault).toHaveBeenCalledTimes(1)
    expect(sec2.scrollIntoView).toHaveBeenCalledTimes(2)

    cleanup()
    env.dispatchClick(link1)
    expect(sec1.scrollIntoView).not.toHaveBeenCalled()
    expect(env.observers[0]?.disconnected).toBe(true)
  })

  it('respects prefers-reduced-motion: reduce', () => {
    const sec = createFakeElement('section', { id: 'goals' })
    const link = createFakeElement('a', { href: '#goals' })
    const env = createFakeDocument({ links: [link], targets: [sec], reducedMotion: true })

    attachHtmlDocNavigation(env.doc)
    env.dispatchClick(link)

    expect(sec.scrollIntoView).toHaveBeenCalledWith({ behavior: 'auto', block: 'start' })
  })

  it('expands closed ancestor <details> before scrolling', () => {
    const details = createFakeElement('details', { open: false })
    const heading = createFakeElement('h3', { id: 'nested', parent: details })
    const link = createFakeElement('a', { href: '#nested' })
    const env = createFakeDocument({ links: [link], targets: [heading] })

    attachHtmlDocNavigation(env.doc)
    env.dispatchClick(link)

    expect(details.open).toBe(true)
    expect(heading.scrollIntoView).toHaveBeenCalledTimes(1)
  })

  it('handles encoded Chinese, dotted IDs, text node clicks, and missing targets safely', () => {
    const secCn = createFakeElement('section', { id: '架构设计' })
    const secDot = createFakeElement('h3', { id: 'sec.1.2' })
    const linkCn = createFakeElement('a', { href: `#${encodeURIComponent('架构设计')}` })
    const linkDot = createFakeElement('a', { href: '#sec.1.2' })
    const linkMissing = createFakeElement('a', { href: '#does-not-exist' })
    const env = createFakeDocument({
      links: [linkCn, linkDot, linkMissing],
      targets: [secCn, secDot],
    })

    attachHtmlDocNavigation(env.doc)

    env.dispatchClick({ parentElement: linkCn })
    expect(secCn.scrollIntoView).toHaveBeenCalledTimes(1)

    env.dispatchClick(linkDot)
    expect(secDot.scrollIntoView).toHaveBeenCalledTimes(1)

    const missing = env.dispatchClick(linkMissing)
    expect(missing.preventDefault).toHaveBeenCalledTimes(1)
  })

  it('scrolls to top on href="#" and does not hijack modified clicks', () => {
    const sec = createFakeElement('section', { id: 'top-sec' })
    const linkTop = createFakeElement('a', { href: '#' })
    const linkSec = createFakeElement('a', { href: '#top-sec' })
    const env = createFakeDocument({ links: [linkSec], targets: [sec] })

    attachHtmlDocNavigation(env.doc)

    const modified = env.dispatchClick(linkSec, { metaKey: true })
    expect(modified.preventDefault).not.toHaveBeenCalled()
    expect(sec.scrollIntoView).not.toHaveBeenCalled()

    const topClick = env.dispatchClick(linkTop)
    expect(topClick.preventDefault).toHaveBeenCalledTimes(1)
    expect(env.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' })
  })

  it('updates active TOC item on IntersectionObserver and bottom scroll, and injects style once', () => {
    const sec1 = createFakeElement('section', { id: 's1' })
    const sec2 = createFakeElement('section', { id: 's2' })
    const link1 = createFakeElement('a', { href: '#s1' })
    const link2 = createFakeElement('a', { href: '#s2' })
    const env = createFakeDocument({
      links: [link1, link2],
      targets: [sec1, sec2],
      scrollY: 100,
      innerHeight: 600,
      scrollHeight: 1200,
    })

    const cleanup1 = attachHtmlDocNavigation(env.doc)
    cleanup1()
    attachHtmlDocNavigation(env.doc)
    expect(env.styles).toHaveLength(1)

    const activeObserver = env.observers[env.observers.length - 1]
    activeObserver.trigger([{ target: sec2, isIntersecting: true }])
    expect(link2.getAttribute('aria-current')).toBe('location')
    expect(link2.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' })

    activeObserver.trigger([{ target: sec1, isIntersecting: true }])
    expect(link1.getAttribute('aria-current')).toBe('location')

    env.win.scrollY = 600
    env.dispatchScroll()
    expect(link2.getAttribute('aria-current')).toBe('location')
  })
})
