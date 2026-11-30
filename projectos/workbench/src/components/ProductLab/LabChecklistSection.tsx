import { useEffect, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import type { LabSession } from '@contracts/index'
import { useI18n } from '../../i18n'
import Button from '../ui/Button'
import TextInput from '../ui/TextInput'
import {
  labAcceptanceChecksVisible,
  labAcceptanceItemShowsCheckbox,
  normalizeAcceptanceItemText,
} from './labAcceptanceChecklist'
import styles from './ProductLabCard.module.css'

export interface LabChecklistSectionProps {
  session: LabSession
  onToggleItem: (itemId: string, done: boolean) => void
  onAddItem: (text?: string) => void
  onUpdateItemText: (itemId: string, text: string) => void
  onRemoveItem: (itemId: string) => void
}

/**
 * Editable Lab checklist shared by Chat card and desktop right-edge panel.
 * Checkboxes appear only when acceptance / review is needed.
 */
export default function LabChecklistSection({
  session,
  onToggleItem,
  onAddItem,
  onUpdateItemText,
  onRemoveItem,
}: LabChecklistSectionProps) {
  const { ts } = useI18n()
  const acceptance = session.acceptanceChecklist ?? []
  const showChecks = labAcceptanceChecksVisible(session)
  const [drafts, setDrafts] = useState<Record<string, string>>({})

  useEffect(() => {
    setDrafts((prev) => {
      const next = { ...prev }
      let changed = false
      for (const id of Object.keys(next)) {
        const item = acceptance.find((row) => row.id === id)
        if (!item || item.text === next[id]) {
          delete next[id]
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [acceptance])

  return (
    <div className={styles.section} data-testid="product-lab-acceptance">
      <h4 className={styles.sectionTitle}>
        {showChecks
          ? ts('productLab.card.acceptanceTitle')
          : ts('productLab.card.checklistTitle')}
      </h4>
      <p className={styles.muted}>
        {showChecks
          ? ts('productLab.card.acceptanceHint')
          : ts('productLab.card.checklistHint')}
      </p>

      {acceptance.length === 0 ? (
        <p className={styles.muted} data-testid="product-lab-checklist-empty">
          {ts('productLab.card.checklistEmpty')}
        </p>
      ) : (
        <ul className={styles.checklist} data-testid="product-lab-checklist">
          {acceptance.map((item) => {
            const showCheckbox = labAcceptanceItemShowsCheckbox(session, item)
            const value = drafts[item.id] ?? item.text
            return (
              <li key={item.id} className={styles.checklistRow}>
                {showCheckbox ? (
                  <label className={styles.check}>
                    <input
                      type="checkbox"
                      checked={Boolean(item.done)}
                      aria-label={ts('productLab.card.acceptanceCheck', {
                        text: item.text,
                      })}
                      onChange={(event) =>
                        onToggleItem(item.id, event.target.checked)
                      }
                    />
                  </label>
                ) : null}
                <TextInput
                  fieldClassName={styles.checklistField}
                  size="sm"
                  value={value}
                  onChange={(event) => {
                    const next = event.target.value
                    setDrafts((prev) => ({ ...prev, [item.id]: next }))
                  }}
                  onBlur={() => {
                    const draft = drafts[item.id]
                    if (draft === undefined) return
                    const normalized = normalizeAcceptanceItemText(draft)
                    setDrafts((prev) => {
                      const next = { ...prev }
                      delete next[item.id]
                      return next
                    })
                    if (!normalized) {
                      onRemoveItem(item.id)
                      return
                    }
                    if (normalized !== item.text) {
                      onUpdateItemText(item.id, normalized)
                    }
                  }}
                  placeholder={ts('productLab.card.itemPlaceholder')}
                  aria-label={ts('productLab.card.itemPlaceholder')}
                />
                {item.required !== false && showCheckbox ? (
                  <span className={styles.muted} aria-hidden>
                    *
                  </span>
                ) : null}
                <button
                  type="button"
                  className={styles.iconBtn}
                  aria-label={ts('productLab.card.deleteItem')}
                  title={ts('productLab.card.deleteItem')}
                  onClick={() => onRemoveItem(item.id)}
                >
                  <Trash2 size={14} strokeWidth={1.75} aria-hidden />
                </button>
              </li>
            )
          })}
        </ul>
      )}

      <div className={styles.rowActions}>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          data-testid="product-lab-add-checklist-item"
          onClick={() => onAddItem()}
        >
          <Plus size={14} strokeWidth={1.75} aria-hidden />
          {ts('productLab.card.addItem')}
        </Button>
      </div>
    </div>
  )
}
