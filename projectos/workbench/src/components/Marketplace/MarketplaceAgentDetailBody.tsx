import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Star,
} from 'lucide-react'
import Button from '../ui/Button'
import type { MarketplaceDependencyLink } from './marketplaceDependencies'
import type {
  MarketplaceDetailModel,
  MarketplaceFact,
  MarketplaceProfileSection,
} from './marketplaceDetailModel'
import {
  getAgentSampleReviews,
  localizeSampleReview,
} from './agentDetailSamples'
import styles from './MarketplaceAgentDetailBody.module.css'
import detailStyles from './MarketplaceDetail.module.css'

export interface AgentDetailBodyLabels {
  overviewTitle: string
  keyFactsTitle: string
  aboutTitle: string
  collaborationTitle: string
  permissionsTitle: string
  setupTitle: string
  dependenciesTitle: string
  riskTitle: string
  trackRecordTitle: string
  trackRecordHint: string
  sampleBadge: string
  wouldHireAgain: string
  evidenceLink: string
  avgRating: string
  caseCount: string
  missingDeps: string
  allDepsOk: string
  goInstallLabel: string
  installedDepLabel: string
  expandSection: string
  collapseSection: string
  moreChips: string
  showReviewDetail: string
  hideReviewDetail: string
  prevReview: string
  nextReview: string
  reviewPosition: string
}

interface Props {
  listingId: string
  agentName: string
  locale: string
  community?: boolean
  model: MarketplaceDetailModel
  labels: AgentDetailBodyLabels
  disabled?: boolean
  busy?: boolean
  onNavigateDependency?: (link: MarketplaceDependencyLink) => void
}

type FoldId =
  | 'about'
  | 'collaboration'
  | 'permissions'
  | 'dependencies'
  | 'setup'
  | 'instructions'

type LocalizedSample = ReturnType<typeof localizeSampleReview>

function FactStrip({ items }: { items: MarketplaceFact[] }) {
  if (items.length === 0) return null
  return (
    <dl className={styles.factStrip}>
      {items.map((item) => (
        <div key={`${item.label}:${item.value}`} className={styles.factStripItem}>
          <dt className={styles.factStripLabel}>{item.label}</dt>
          <dd className={styles.factStripValue}>{item.value}</dd>
        </div>
      ))}
    </dl>
  )
}

function FactGrid({ items }: { items: MarketplaceFact[] }) {
  if (items.length === 0) return null
  return (
    <dl className={detailStyles.factGrid}>
      {items.map((item) => (
        <div key={`${item.label}:${item.value}`} className={detailStyles.fact}>
          <dt className={detailStyles.factLabel}>{item.label}</dt>
          <dd className={detailStyles.factValue}>{item.value}</dd>
        </div>
      ))}
    </dl>
  )
}

function ProfileBlocks({
  sections,
  paired = false,
}: {
  sections: MarketplaceProfileSection[]
  paired?: boolean
}) {
  if (sections.length === 0) return null
  return (
    <div className={paired ? styles.profilePair : styles.profileStack}>
      {sections.map((section) => (
        <div key={section.title} className={styles.profileBlock}>
          <h5 className={styles.profileBlockTitle}>{section.title}</h5>
          {section.paragraphs?.map((paragraph) => (
            <p key={paragraph.slice(0, 48)} className={detailStyles.description}>
              {paragraph}
            </p>
          ))}
          {section.bullets && section.bullets.length > 0 ? (
            <ul className={detailStyles.steps}>
              {section.bullets.map((bullet) => (
                <li key={bullet}>{bullet}</li>
              ))}
            </ul>
          ) : null}
          {section.chips && section.chips.length > 0 ? (
            <ul className={detailStyles.chipList}>
              {section.chips.map((chip) => (
                <li key={chip} className={detailStyles.chip}>
                  {chip}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ))}
    </div>
  )
}

/** Pair consecutive short sections into a 2-col grid when possible. */
function pairableSections(sections: MarketplaceProfileSection[]): {
  paired: MarketplaceProfileSection[]
  rest: MarketplaceProfileSection[]
} {
  const short = (s: MarketplaceProfileSection) =>
    Boolean(s.bullets?.length || s.chips?.length) && !s.paragraphs?.length
  const paired: MarketplaceProfileSection[] = []
  const rest: MarketplaceProfileSection[] = []
  let i = 0
  while (i < sections.length) {
    const a = sections[i]!
    const b = sections[i + 1]
    if (short(a) && b && short(b)) {
      paired.push(a, b)
      i += 2
      continue
    }
    if (a.paragraphs?.length && b?.paragraphs?.length && !a.bullets && !b.bullets) {
      paired.push(a, b)
      i += 2
      continue
    }
    rest.push(a)
    i += 1
  }
  return { paired, rest }
}

function Fold({
  id,
  title,
  open,
  onToggle,
  expandLabel,
  collapseLabel,
  badge,
  children,
}: {
  id: FoldId
  title: string
  open: boolean
  onToggle: (id: FoldId) => void
  expandLabel: string
  collapseLabel: string
  badge?: string
  children: ReactNode
}) {
  return (
    <section className={styles.fold} data-fold={id}>
      <button
        type="button"
        className={styles.foldHeader}
        aria-expanded={open}
        aria-controls={`agent-fold-${id}`}
        onClick={() => onToggle(id)}
      >
        <span className={styles.foldTitleRow}>
          <span className={styles.foldTitle}>{title}</span>
          {badge ? <span className={styles.foldBadge}>{badge}</span> : null}
        </span>
        <span className={styles.foldMeta}>
          <span className={styles.foldHint}>
            {open ? collapseLabel : expandLabel}
          </span>
          <ChevronDown
            size={14}
            aria-hidden
            className={`${styles.foldChevron} ${open ? styles.foldChevronOpen : ''}`}
          />
        </span>
      </button>
      {open ? (
        <div id={`agent-fold-${id}`} className={styles.foldBody}>
          {children}
        </div>
      ) : null}
    </section>
  )
}

function ReviewCarousel({
  samples,
  labels,
}: {
  samples: LocalizedSample[]
  labels: AgentDetailBodyLabels
}) {
  const trackRef = useRef<HTMLUListElement>(null)
  const [activeIndex, setActiveIndex] = useState(0)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const multi = samples.length > 1

  const syncActiveFromScroll = useCallback(() => {
    const track = trackRef.current
    if (!track || samples.length === 0) return
    const cards = Array.from(track.querySelectorAll<HTMLElement>('[data-review-card]'))
    if (cards.length === 0) return
    const mid = track.scrollLeft + track.clientWidth / 2
    let best = 0
    let bestDist = Number.POSITIVE_INFINITY
    cards.forEach((card, index) => {
      const center = card.offsetLeft + card.offsetWidth / 2
      const dist = Math.abs(center - mid)
      if (dist < bestDist) {
        bestDist = dist
        best = index
      }
    })
    setActiveIndex(best)
  }, [samples.length])

  useEffect(() => {
    const track = trackRef.current
    if (!track) return
    syncActiveFromScroll()
    track.addEventListener('scroll', syncActiveFromScroll, { passive: true })
    return () => track.removeEventListener('scroll', syncActiveFromScroll)
  }, [syncActiveFromScroll])

  const scrollToIndex = (index: number) => {
    const track = trackRef.current
    if (!track) return
    const card = track.querySelectorAll<HTMLElement>('[data-review-card]')[index]
    const reduce =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    card?.scrollIntoView({
      behavior: reduce ? 'auto' : 'smooth',
      inline: 'start',
      block: 'nearest',
    })
    setActiveIndex(index)
  }

  const go = (delta: number) => {
    const next = Math.max(0, Math.min(samples.length - 1, activeIndex + delta))
    scrollToIndex(next)
  }

  return (
    <div className={styles.carousel}>
      <div className={styles.carouselToolbar}>
        <span className={styles.carouselPosition}>
          {labels.reviewPosition
            .replace('{current}', String(activeIndex + 1))
            .replace('{total}', String(samples.length))}
        </span>
        {multi ? (
          <div className={styles.carouselNav}>
            <button
              type="button"
              className={styles.carouselNavBtn}
              aria-label={labels.prevReview}
              disabled={activeIndex <= 0}
              onClick={() => go(-1)}
            >
              <ChevronLeft size={14} aria-hidden />
            </button>
            <button
              type="button"
              className={styles.carouselNavBtn}
              aria-label={labels.nextReview}
              disabled={activeIndex >= samples.length - 1}
              onClick={() => go(1)}
            >
              <ChevronRight size={14} aria-hidden />
            </button>
          </div>
        ) : null}
      </div>

      <ul
        ref={trackRef}
        className={`${styles.carouselTrack} ${multi ? styles.carouselTrackMulti : styles.carouselTrackSingle}`}
        tabIndex={multi ? 0 : undefined}
        aria-label={labels.trackRecordTitle}
        onKeyDown={(event) => {
          if (!multi) return
          if (event.key === 'ArrowRight') {
            event.preventDefault()
            go(1)
          } else if (event.key === 'ArrowLeft') {
            event.preventDefault()
            go(-1)
          }
        }}
      >
        {samples.map((sample) => {
          const expanded = expandedId === sample.id
          return (
            <li
              key={sample.id}
              data-review-card
              className={`${styles.sampleCard} ${expanded ? styles.sampleCardExpanded : ''}`}
            >
              <div className={styles.sampleTop}>
                <span className={styles.sampleBadge}>{labels.sampleBadge}</span>
                <span
                  className={styles.sampleRating}
                  aria-label={`${sample.rating}/5`}
                >
                  {Array.from({ length: 5 }, (_, i) => (
                    <Star
                      key={i}
                      size={11}
                      aria-hidden
                      className={i < sample.rating ? styles.starOn : styles.starOff}
                      fill={i < sample.rating ? 'currentColor' : 'none'}
                    />
                  ))}
                </span>
              </div>
              <h5 className={styles.sampleTitle}>{sample.title}</h5>
              <p className={styles.sampleOutcome}>{sample.outcome}</p>
              {expanded ? (
                <p className={styles.sampleComment}>{sample.comment}</p>
              ) : (
                <p className={styles.sampleCommentClamp}>{sample.comment}</p>
              )}
              <div className={styles.sampleMeta}>
                <span>{sample.author}</span>
                <span aria-hidden>·</span>
                <span>{sample.projectType}</span>
                {sample.wouldHireAgain ? (
                  <>
                    <span aria-hidden>·</span>
                    <span className={styles.hireAgain}>{labels.wouldHireAgain}</span>
                  </>
                ) : null}
              </div>
              <div className={styles.sampleActions}>
                <button
                  type="button"
                  className={styles.sampleToggle}
                  aria-expanded={expanded}
                  onClick={() =>
                    setExpandedId((prev) => (prev === sample.id ? null : sample.id))
                  }
                >
                  {expanded ? labels.hideReviewDetail : labels.showReviewDetail}
                </button>
                <a
                  className={styles.evidenceLink}
                  href={sample.evidenceUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  <ExternalLink size={12} aria-hidden />
                  {sample.evidenceLabel || labels.evidenceLink}
                </a>
              </div>
            </li>
          )
        })}
      </ul>

      {multi ? (
        <div className={styles.carouselDots} role="tablist" aria-label={labels.trackRecordTitle}>
          {samples.map((sample, index) => (
            <button
              key={sample.id}
              type="button"
              role="tab"
              aria-selected={index === activeIndex}
              aria-label={labels.reviewPosition
                .replace('{current}', String(index + 1))
                .replace('{total}', String(samples.length))}
              className={`${styles.carouselDot} ${
                index === activeIndex ? styles.carouselDotActive : ''
              }`}
              onClick={() => scrollToIndex(index)}
            />
          ))}
        </div>
      ) : null}
    </div>
  )
}

export default function MarketplaceAgentDetailBody({
  listingId,
  agentName,
  locale,
  community = false,
  model,
  labels,
  disabled = false,
  busy = false,
  onNavigateDependency,
}: Props) {
  const dependencyLinks = model.dependencyLinks ?? []
  const missingCount = dependencyLinks.filter((d) => d.missing).length
  const depsFoldRef = useRef<HTMLDivElement>(null)

  const samples = useMemo(() => {
    return getAgentSampleReviews(listingId, agentName).map((sample) =>
      localizeSampleReview(sample, locale),
    )
  }, [agentName, listingId, locale])

  const avgRating =
    samples.length > 0
      ? samples.reduce((sum, s) => sum + s.rating, 0) / samples.length
      : 0

  const [openFolds, setOpenFolds] = useState<Set<FoldId>>(() => {
    const initial = new Set<FoldId>()
    if (missingCount > 0) initial.add('dependencies')
    if (community) initial.add('permissions')
    return initial
  })

  const toggleFold = (id: FoldId) => {
    setOpenFolds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const openDependencies = () => {
    setOpenFolds((prev) => new Set(prev).add('dependencies'))
    requestAnimationFrame(() => {
      const reduce =
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
      depsFoldRef.current?.scrollIntoView({
        behavior: reduce ? 'auto' : 'smooth',
        block: 'nearest',
      })
    })
  }

  const overviewText = model.tagline ?? model.longDescription ?? model.overview
  const aboutHasExtraDescription = Boolean(
    model.tagline && model.longDescription?.trim(),
  )
  const previewChips = model.previewChips ?? []
  const chipLimit = 6
  const visibleChips = previewChips.slice(0, chipLimit)
  const hiddenChipCount = Math.max(0, previewChips.length - chipLimit)
  const keyFacts = model.keyFacts ?? []
  const technicalFacts = model.technicalFacts ?? model.facts
  const aboutSections = model.aboutSections ?? []
  const collaborationSections = model.collaborationSections ?? []
  const aboutPaired = pairableSections(aboutSections)
  const collabPaired = pairableSections(collaborationSections)

  return (
    <div className={`${detailStyles.sections} ${styles.body}`}>
      {overviewText ? (
        <section className={styles.decisionBlock}>
          <h4 className={detailStyles.sectionTitle}>{labels.overviewTitle}</h4>
          <p className={styles.tagline}>{overviewText}</p>
          {visibleChips.length > 0 ? (
            <ul className={detailStyles.chipList}>
              {visibleChips.map((chip) => (
                <li key={chip} className={detailStyles.chip}>
                  {chip}
                </li>
              ))}
              {hiddenChipCount > 0 ? (
                <li className={styles.moreChip}>
                  {labels.moreChips.replace('{count}', String(hiddenChipCount))}
                </li>
              ) : null}
            </ul>
          ) : null}
        </section>
      ) : null}

      <section className={styles.decisionStrip} aria-label={labels.keyFactsTitle}>
        {keyFacts.length > 0 ? <FactStrip items={keyFacts} /> : null}
        <div className={styles.summaryRow}>
          <button
            type="button"
            className={`${styles.summaryPill} ${styles.summaryPillButton} ${
              missingCount > 0 ? styles.summaryWarn : styles.summaryOk
            }`}
            onClick={openDependencies}
          >
            {missingCount > 0
              ? labels.missingDeps.replace('{count}', String(missingCount))
              : labels.allDepsOk}
          </button>
          <div className={styles.summaryPill}>
            {labels.caseCount.replace('{count}', String(samples.length))}
            {avgRating > 0
              ? ` · ${labels.avgRating.replace('{rating}', avgRating.toFixed(1))}`
              : ''}
          </div>
        </div>
      </section>

      <section className={styles.trackRecord}>
        <div className={styles.trackHeader}>
          <h4 className={detailStyles.sectionTitle}>{labels.trackRecordTitle}</h4>
          <p className={styles.trackHint}>{labels.trackRecordHint}</p>
        </div>
        <ReviewCarousel samples={samples} labels={labels} />
      </section>

      {(aboutSections.length > 0 || aboutHasExtraDescription) && (
        <Fold
          id="about"
          title={labels.aboutTitle}
          open={openFolds.has('about')}
          onToggle={toggleFold}
          expandLabel={labels.expandSection}
          collapseLabel={labels.collapseSection}
        >
          {aboutHasExtraDescription ? (
            <p className={detailStyles.description}>{model.longDescription}</p>
          ) : null}
          {aboutPaired.paired.length > 0 ? (
            <ProfileBlocks sections={aboutPaired.paired} paired />
          ) : null}
          {aboutPaired.rest.length > 0 ? (
            <ProfileBlocks sections={aboutPaired.rest} />
          ) : null}
        </Fold>
      )}

      {collaborationSections.length > 0 ? (
        <Fold
          id="collaboration"
          title={labels.collaborationTitle}
          open={openFolds.has('collaboration')}
          onToggle={toggleFold}
          expandLabel={labels.expandSection}
          collapseLabel={labels.collapseSection}
        >
          {collabPaired.paired.length > 0 ? (
            <ProfileBlocks sections={collabPaired.paired} paired />
          ) : null}
          {collabPaired.rest.length > 0 ? (
            <ProfileBlocks sections={collabPaired.rest} />
          ) : null}
        </Fold>
      ) : null}

      {(model.permissionSection || model.riskNote) && (
        <Fold
          id="permissions"
          title={labels.permissionsTitle}
          open={openFolds.has('permissions')}
          onToggle={toggleFold}
          expandLabel={labels.expandSection}
          collapseLabel={labels.collapseSection}
          badge={community ? labels.riskTitle : undefined}
        >
          {model.permissionSection ? (
            <ProfileBlocks sections={[model.permissionSection]} />
          ) : null}
          {model.riskNote ? (
            <p className={detailStyles.risk} role="note">
              {model.riskNote}
            </p>
          ) : null}
        </Fold>
      )}

      {dependencyLinks.length > 0 ? (
        <div ref={depsFoldRef}>
          <Fold
            id="dependencies"
            title={labels.dependenciesTitle}
            open={openFolds.has('dependencies')}
            onToggle={toggleFold}
            expandLabel={labels.expandSection}
            collapseLabel={labels.collapseSection}
            badge={
              missingCount > 0
                ? labels.missingDeps.replace('{count}', String(missingCount))
                : undefined
            }
          >
            <ul className={styles.depTrack}>
              {dependencyLinks.map((dep) => (
                <li
                  key={`${dep.kind}:${dep.listingId}`}
                  className={`${styles.depPill} ${
                    dep.missing ? styles.depPillMissing : styles.depPillOk
                  }`}
                >
                  <span className={styles.depKind}>{dep.kind}</span>
                  <span className={styles.depId}>{dep.listingId}</span>
                  {!dep.missing && labels.installedDepLabel ? (
                    <span className={styles.depStatus}>{labels.installedDepLabel}</span>
                  ) : null}
                  {dep.missing && onNavigateDependency && labels.goInstallLabel ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={disabled || busy}
                      onClick={() => onNavigateDependency(dep)}
                    >
                      {labels.goInstallLabel}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
            {model.dependencyNotes?.length ? (
              <ul className={detailStyles.steps}>
                {model.dependencyNotes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            ) : null}
          </Fold>
        </div>
      ) : null}

      <Fold
        id="setup"
        title={labels.setupTitle}
        open={openFolds.has('setup')}
        onToggle={toggleFold}
        expandLabel={labels.expandSection}
        collapseLabel={labels.collapseSection}
      >
        {model.setupNotes.length > 0 ? (
          <ol className={detailStyles.steps}>
            {model.setupNotes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ol>
        ) : null}
        {model.installConfig ? (
          <pre className={detailStyles.code}>{model.installConfig}</pre>
        ) : null}
        <FactGrid items={technicalFacts} />
      </Fold>

      {model.documentation ? (
        <Fold
          id="instructions"
          title={model.documentationTitle}
          open={openFolds.has('instructions')}
          onToggle={toggleFold}
          expandLabel={labels.expandSection}
          collapseLabel={labels.collapseSection}
        >
          <pre className={detailStyles.docs}>{model.documentation}</pre>
        </Fold>
      ) : null}
    </div>
  )
}
