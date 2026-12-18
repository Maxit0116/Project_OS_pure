import { X } from 'lucide-react'
import { useI18n } from '../../i18n'
import { useTeamBoardStore } from '../../state/teamBoardStore'
import Button from '../ui/Button'
import Checkbox from '../ui/Checkbox'
import styles from './BoardDigestSettingsPopover.module.css'

export default function BoardDigestSettingsPopover() {
  const { ts } = useI18n()
  const open = useTeamBoardStore((s) => s.settingsOpen)
  const setSettingsOpen = useTeamBoardStore((s) => s.setSettingsOpen)
  const schedule = useTeamBoardStore((s) => s.document.schedule)
  const updateSchedule = useTeamBoardStore((s) => s.updateSchedule)

  if (!open) return null

  return (
    <div
      className={styles.backdrop}
      role="presentation"
      onClick={() => setSettingsOpen(false)}
    >
      <div
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-label={ts('teamBoard.settings.title')}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.header}>
          <h3 className={styles.title}>{ts('teamBoard.settings.title')}</h3>
          <button
            type="button"
            className={styles.closeBtn}
            aria-label={ts('teamBoard.action.close')}
            onClick={() => setSettingsOpen(false)}
          >
            <X size={14} aria-hidden />
          </button>
        </div>

        <label className={styles.checkRow}>
          <Checkbox
            checked={schedule.enabled}
            aria-label={ts('teamBoard.settings.enabled')}
            onCheckedChange={(checked) => void updateSchedule({ enabled: Boolean(checked) })}
          />
          <span>{ts('teamBoard.settings.enabled')}</span>
        </label>

        <label className={styles.field}>
          <span>{ts('teamBoard.settings.timeOfDay')}</span>
          <input
            type="time"
            className={styles.input}
            value={schedule.timeOfDay}
            onChange={(e) => {
              if (/^\d{2}:\d{2}$/.test(e.target.value)) {
                void updateSchedule({ timeOfDay: e.target.value })
              }
            }}
          />
        </label>

        <label className={styles.checkRow}>
          <Checkbox
            checked={schedule.weekdaysOnly}
            aria-label={ts('teamBoard.settings.weekdaysOnly')}
            onCheckedChange={(checked) => void updateSchedule({ weekdaysOnly: Boolean(checked) })}
          />
          <span>{ts('teamBoard.settings.weekdaysOnly')}</span>
        </label>

        <label className={styles.checkRow}>
          <Checkbox
            checked={schedule.dmEnabledByDefault}
            aria-label={ts('teamBoard.settings.dmEnabledByDefault')}
            onCheckedChange={(checked) =>
              void updateSchedule({ dmEnabledByDefault: Boolean(checked) })
            }
          />
          <span>{ts('teamBoard.settings.dmEnabledByDefault')}</span>
        </label>

        <label className={styles.checkRow}>
          <Checkbox
            checked={schedule.defaultHideExcerpts}
            aria-label={ts('teamBoard.settings.defaultHideExcerpts')}
            onCheckedChange={(checked) =>
              void updateSchedule({ defaultHideExcerpts: Boolean(checked) })
            }
          />
          <span>{ts('teamBoard.settings.defaultHideExcerpts')}</span>
        </label>

        <label className={styles.checkRow}>
          <Checkbox
            checked={schedule.defaultAnonymousDm}
            aria-label={ts('teamBoard.settings.defaultAnonymousDm')}
            onCheckedChange={(checked) =>
              void updateSchedule({ defaultAnonymousDm: Boolean(checked) })
            }
          />
          <span>{ts('teamBoard.settings.defaultAnonymousDm')}</span>
        </label>

        <label className={styles.field}>
          <span>{ts('teamBoard.settings.expireAfterDays')}</span>
          <input
            type="number"
            min={1}
            max={30}
            className={styles.input}
            value={schedule.expireAfterDays}
            onChange={(e) => {
              const val = Math.min(30, Math.max(1, Number(e.target.value) || 3))
              void updateSchedule({ expireAfterDays: val })
            }}
          />
        </label>

        <div className={styles.footer}>
          <Button type="button" size="sm" variant="primary" onClick={() => setSettingsOpen(false)}>
            {ts('teamBoard.action.done')}
          </Button>
        </div>
      </div>
    </div>
  )
}
