import { useMemo, useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  Flame,
  Inbox,
  MessageCircle,
  MessageSquare,
  Settings,
  Sparkles,
  X,
} from 'lucide-react'
import {
  BOARD_CARD_STATUSES,
  BOARD_INSIGHT_CATEGORIES,
  BOARD_TOPIC_COLUMNS,
  topicColumnForCategory,
  type BoardCard,
  type BoardInsightCategory,
} from '@contracts/index'
import {
  computeCardImportanceScore,
  isCardFresh,
} from '../../../../services/reminder-graph/chat-digest.js'
import { currentLocalDateKey } from '../../../../services/reminder-graph/digest.js'
import { useI18n } from '../../i18n'
import {
  selectActiveBoardCards,
  selectPendingProposals,
  useTeamBoardStore,
  type BoardTimeRange,
} from '../../state/teamBoardStore'
import Button from '../ui/Button'
import BoardDigestSettingsPopover from './BoardDigestSettingsPopover'
import TeamBoardCardDetail from './TeamBoardCardDetail'
import styles from './ReminderTeamBoard.module.css'

export default function ReminderTeamBoard() {
  const { ts } = useI18n()
  const document = useTeamBoardStore((s) => s.document)
  const digesting = useTeamBoardStore((s) => s.digesting)
  const selectedCardId = useTeamBoardStore((s) => s.selectedCardId)
  const groupBy = useTeamBoardStore((s) => s.groupBy)
  const categoryFilter = useTeamBoardStore((s) => s.categoryFilter)
  const timeRange = useTeamBoardStore((s) => s.timeRange)
  const repoFilter = useTeamBoardStore((s) => s.repoFilter)
  const searchQuery = useTeamBoardStore((s) => s.searchQuery)
  const pendingDrawerOpen = useTeamBoardStore((s) => s.pendingDrawerOpen)

  const setSelectedCardId = useTeamBoardStore((s) => s.setSelectedCardId)
  const setGroupBy = useTeamBoardStore((s) => s.setGroupBy)
  const setCategoryFilter = useTeamBoardStore((s) => s.setCategoryFilter)
  const setTimeRange = useTeamBoardStore((s) => s.setTimeRange)
  const setRepoFilter = useTeamBoardStore((s) => s.setRepoFilter)
  const setSearchQuery = useTeamBoardStore((s) => s.setSearchQuery)
  const setSettingsOpen = useTeamBoardStore((s) => s.setSettingsOpen)
  const setPendingDrawerOpen = useTeamBoardStore((s) => s.setPendingDrawerOpen)
  const runDigestNow = useTeamBoardStore((s) => s.runDigestNow)
  const openProposalInChat = useTeamBoardStore((s) => s.openProposalInChat)

  const [briefingCollapsed, setBriefingCollapsed] = useState(false)
  const [expandedDoneCols, setExpandedDoneCols] = useState<Record<string, boolean>>({})

  const activeCards = useMemo(() => selectActiveBoardCards(document), [document])
  const pendingProposals = useMemo(() => selectPendingProposals(document), [document])

  const repos = useMemo(() => {
    const set = new Set<string>()
    for (const card of activeCards) {
      if (card.repoKey) set.add(card.repoKey)
    }
    return Array.from(set).sort()
  }, [activeCards])

  const filteredCards = useMemo(() => {
    const now = Date.now()
    const todayKey = currentLocalDateKey(now)
    const query = searchQuery.trim().toLowerCase()
    return activeCards
      .filter((card) => {
        if (categoryFilter !== 'all' && card.category !== categoryFilter) return false
        if (repoFilter !== 'all' && card.repoKey !== repoFilter) return false
        if (timeRange === 'today') {
          if (currentLocalDateKey(Date.parse(card.updatedAt) || now) !== todayKey) return false
        } else if (timeRange === '7d') {
          const tsMs = Date.parse(card.updatedAt)
          if (Number.isFinite(tsMs) && now - tsMs > 7 * 24 * 60 * 60 * 1000) return false
        }
        if (query) {
          const hay = `${card.title} ${card.summary} ${card.why ?? ''} ${card.impact ?? ''}`.toLowerCase()
          if (!hay.includes(query)) return false
        }
        return true
      })
      .sort((a, b) => computeCardImportanceScore(b, now) - computeCardImportanceScore(a, now))
  }, [activeCards, categoryFilter, repoFilter, timeRange, searchQuery])

  const topBriefingCards = useMemo(() => {
    return filteredCards.filter((card) => card.status !== 'done').slice(0, 3)
  }, [filteredCards])

  const todayKey = currentLocalDateKey()
  const showBanner =
    pendingProposals.length > 0 || document.lastRunSummary?.localDate === todayKey

  const openCard = (cardId: string) => {
    setPendingDrawerOpen(false)
    setSelectedCardId(cardId)
  }

  const renderCard = (card: BoardCard, isDone = false) => {
    const fresh = isCardFresh(card)
    const commentCount = card.comments?.length ?? 0
    const preview = card.impact?.trim() || card.summary
    return (
      <button
        key={card.id}
        type="button"
        className={`${styles.card} ${selectedCardId === card.id ? styles.cardSelected : ''} ${
          isDone ? styles.cardDone : ''
        }`}
        onClick={() => openCard(card.id)}
      >
        <div className={styles.cardTop}>
          <span className={styles.cardTopLeft}>
            <span className={styles.pill}>{ts(`teamBoard.category.${card.category}`)}</span>
            {fresh && !isDone ? <span className={styles.newBadge}>NEW</span> : null}
          </span>
          <span className={styles.priority}>{ts(`teamBoard.priority.${card.priority}`)}</span>
        </div>
        <p className={styles.cardTitle}>{card.title}</p>
        {preview ? <p className={styles.cardSummary}>{preview}</p> : null}
        <div className={styles.cardMeta}>
          <span className={styles.cardMetaLeft}>
            <span title={ts('teamBoard.card.mentionsTooltip')}>
              <MessageSquare size={10} aria-hidden /> {card.signals.length}
            </span>
            {commentCount > 0 ? (
              <span title={ts('teamBoard.card.commentsTooltip')}>
                <MessageCircle size={10} aria-hidden /> {commentCount}
              </span>
            ) : null}
            {groupBy === 'topic' && card.status !== 'proposed' ? (
              <span className={styles.stageTag}>{ts(`teamBoard.column.${card.status}`)}</span>
            ) : null}
          </span>
          {card.repoKey ? <span>{card.repoKey}</span> : null}
        </div>
      </button>
    )
  }

  const columns = useMemo(() => {
    if (groupBy === 'stage') {
      return BOARD_CARD_STATUSES.map((status) => ({
        key: status,
        title: ts(`teamBoard.column.${status}`),
        subtitle: null as string | null,
        openCards: filteredCards.filter((card) => card.status === status),
        doneCards: [] as BoardCard[],
      }))
    }
    return BOARD_TOPIC_COLUMNS.map((topic) => {
      const matched = filteredCards.filter(
        (card) => topicColumnForCategory(card.category) === topic,
      )
      return {
        key: topic,
        title: ts(`teamBoard.topic.${topic}`),
        subtitle: ts(`teamBoard.topicHint.${topic}`),
        openCards: matched.filter((card) => card.status !== 'done'),
        doneCards: matched.filter((card) => card.status === 'done'),
      }
    })
  }, [groupBy, filteredCards, ts])

  return (
    <div className={styles.root} data-team-board="">
      <div className={styles.toolbar}>
        <div className={styles.toolbarLeft}>
          <div
            className={styles.segment}
            role="tablist"
            aria-label={ts('teamBoard.view.label')}
          >
            <button
              type="button"
              role="tab"
              aria-selected={groupBy === 'topic'}
              className={`${styles.segmentBtn} ${
                groupBy === 'topic' ? styles.segmentBtnActive : ''
              }`}
              onClick={() => setGroupBy('topic')}
            >
              {ts('teamBoard.view.topic')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={groupBy === 'stage'}
              className={`${styles.segmentBtn} ${
                groupBy === 'stage' ? styles.segmentBtnActive : ''
              }`}
              onClick={() => setGroupBy('stage')}
            >
              {ts('teamBoard.view.stage')}
            </button>
          </div>

          <select
            className={styles.select}
            value={categoryFilter}
            aria-label={ts('teamBoard.filter.category')}
            onChange={(e) => setCategoryFilter(e.target.value as BoardInsightCategory | 'all')}
          >
            <option value="all">{ts('teamBoard.filter.allCategories')}</option>
            {BOARD_INSIGHT_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {ts(`teamBoard.category.${cat}`)}
              </option>
            ))}
          </select>

          <select
            className={styles.select}
            value={timeRange}
            aria-label={ts('teamBoard.filter.timeRange')}
            onChange={(e) => setTimeRange(e.target.value as BoardTimeRange)}
          >
            <option value="all">{ts('teamBoard.filter.allTime')}</option>
            <option value="7d">{ts('teamBoard.filter.last7Days')}</option>
            <option value="today">{ts('teamBoard.filter.today')}</option>
          </select>

          {repos.length > 0 ? (
            <select
              className={styles.select}
              value={repoFilter}
              aria-label={ts('teamBoard.filter.repo')}
              onChange={(e) => setRepoFilter(e.target.value)}
            >
              <option value="all">{ts('teamBoard.filter.allRepos')}</option>
              {repos.map((repo) => (
                <option key={repo} value={repo}>
                  {repo}
                </option>
              ))}
            </select>
          ) : null}

          <input
            type="search"
            className={styles.searchInput}
            value={searchQuery}
            placeholder={ts('teamBoard.filter.searchPlaceholder')}
            aria-label={ts('teamBoard.filter.searchPlaceholder')}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>

        <div className={styles.toolbarRight}>
          <Button
            type="button"
            size="sm"
            variant={pendingDrawerOpen ? 'primary' : 'secondary'}
            onClick={() => {
              setSelectedCardId(null)
              setPendingDrawerOpen(!pendingDrawerOpen)
            }}
          >
            <Inbox size={12} aria-hidden />
            {ts('teamBoard.action.pendingQueue', { count: String(pendingProposals.length) })}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="primary"
            disabled={digesting}
            onClick={() => void runDigestNow({ source: 'manual' })}
          >
            <Sparkles size={12} aria-hidden />
            {digesting ? ts('teamBoard.action.digesting') : ts('teamBoard.action.runDigest')}
          </Button>
          <button
            type="button"
            className={styles.iconBtn}
            aria-label={ts('teamBoard.settings.title')}
            title={ts('teamBoard.settings.title')}
            onClick={() => setSettingsOpen(true)}
          >
            <Settings size={13} aria-hidden />
          </button>
        </div>
      </div>

      {showBanner ? (
        <div className={styles.banner}>
          <span className={styles.bannerLeft}>
            <Sparkles size={12} aria-hidden />
            {pendingProposals.length > 0
              ? ts('teamBoard.banner.pending', {
                  count: String(pendingProposals.length),
                  time: document.schedule.timeOfDay,
                })
              : ts('teamBoard.banner.lastRun', {
                  scanned: String(document.lastRunSummary?.scannedThreads ?? 0),
                  created: String(document.lastRunSummary?.createdCandidates ?? 0),
                })}
          </span>
          {pendingProposals.length > 0 ? (
            <button
              type="button"
              className={styles.bannerLink}
              onClick={() => {
                setSelectedCardId(null)
                setPendingDrawerOpen(true)
              }}
            >
              {ts('teamBoard.banner.review')}
            </button>
          ) : null}
        </div>
      ) : null}

      {topBriefingCards.length > 0 ? (
        <section className={styles.briefing} aria-label={ts('teamBoard.briefing.title')}>
          <div className={styles.briefingHeader}>
            <span className={styles.briefingTitle}>
              <Flame size={12} aria-hidden />
              {ts('teamBoard.briefing.title')}
            </span>
            <button
              type="button"
              className={styles.bannerLink}
              onClick={() => setBriefingCollapsed((prev) => !prev)}
            >
              {briefingCollapsed
                ? ts('teamBoard.briefing.expand')
                : ts('teamBoard.briefing.collapse')}
            </button>
          </div>
          {!briefingCollapsed ? (
            <div className={styles.briefingGrid}>
              {topBriefingCards.map((card) => (
                <button
                  key={card.id}
                  type="button"
                  className={styles.briefingCard}
                  onClick={() => openCard(card.id)}
                >
                  <span className={styles.briefingCardTop}>
                    <span>{ts(`teamBoard.category.${card.category}`)}</span>
                    <span>·</span>
                    <span>
                      {ts('teamBoard.briefing.mentions', {
                        count: String(card.signals.length),
                      })}
                    </span>
                  </span>
                  <p className={styles.briefingCardTitle}>{card.title}</p>
                </button>
              ))}
            </div>
          ) : null}
        </section>
      ) : null}

      <div className={styles.content}>
        <div className={styles.columns}>
          {columns.map((col) => {
            const doneOpen = Boolean(expandedDoneCols[col.key])
            return (
              <section key={col.key} className={styles.column} aria-label={col.title}>
                <header className={styles.columnHeader}>
                  <div>
                    <h3 className={styles.columnTitle}>{col.title}</h3>
                    {col.subtitle ? <p className={styles.columnSubtitle}>{col.subtitle}</p> : null}
                  </div>
                  <span className={styles.columnCount}>{col.openCards.length}</span>
                </header>
                <div className={styles.columnBody}>
                  {col.openCards.length === 0 && col.doneCards.length === 0 ? (
                    <p className={styles.emptyCol}>{ts('teamBoard.emptyColumn')}</p>
                  ) : (
                    <>
                      {col.openCards.map((card) => renderCard(card, false))}
                      {col.doneCards.length > 0 ? (
                        <div>
                          <button
                            type="button"
                            className={styles.doneToggle}
                            onClick={() =>
                              setExpandedDoneCols((prev) => ({
                                ...prev,
                                [col.key]: !prev[col.key],
                              }))
                            }
                          >
                            <span>
                              {ts('teamBoard.doneSection', {
                                count: String(col.doneCards.length),
                              })}
                            </span>
                            {doneOpen ? (
                              <ChevronDown size={11} aria-hidden />
                            ) : (
                              <ChevronRight size={11} aria-hidden />
                            )}
                          </button>
                          {doneOpen ? col.doneCards.map((card) => renderCard(card, true)) : null}
                        </div>
                      ) : null}
                    </>
                  )}
                </div>
              </section>
            )
          })}
        </div>

        {pendingDrawerOpen ? (
          <aside className={styles.pendingDrawer} aria-label={ts('teamBoard.pending.title')}>
            <header className={styles.pendingHeader}>
              <span>{ts('teamBoard.pending.title')}</span>
              <button
                type="button"
                className={styles.iconBtn}
                aria-label={ts('teamBoard.action.close')}
                onClick={() => setPendingDrawerOpen(false)}
              >
                <X size={12} aria-hidden />
              </button>
            </header>
            <div className={styles.pendingList}>
              {pendingProposals.length === 0 ? (
                <p className={styles.emptyCol}>{ts('teamBoard.pending.empty')}</p>
              ) : (
                pendingProposals.map((proposal) => (
                  <div key={proposal.id} className={styles.pendingItem}>
                    <p className={styles.pendingTitle}>{proposal.threadTitle}</p>
                    <span className={styles.pendingMeta}>
                      {ts('teamBoard.proposal.title', {
                        count: String(proposal.candidates.length),
                      })}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => openProposalInChat(proposal.id)}
                    >
                      {ts('teamBoard.pending.openInChat')}
                    </Button>
                  </div>
                ))
              )}
            </div>
          </aside>
        ) : (
          <TeamBoardCardDetail />
        )}
      </div>

      <BoardDigestSettingsPopover />
    </div>
  )
}
