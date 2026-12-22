import { useEffect, useId, useRef } from 'react'
import { createPortal } from 'react-dom'
import { ClipboardPaste, X } from 'lucide-react'
import { useI18n } from '../../i18n'
import {
  handleTopmostOverlayEscape,
  registerOverlay,
} from '../overlays/overlayStack'
import Button from '../ui/Button'
import TextArea from '../ui/TextArea'
import styles from './MarketplacePackImportDialog.module.css'

interface Props {
  open: boolean
  value: string
  importing: boolean
  error: string | null
  onChange: (value: string) => void
  onImport: () => void
  onClose: () => void
}

export default function MarketplacePackImportDialog({
  open,
  value,
  importing,
  error,
  onChange,
  onImport,
  onClose,
}: Props) {
  const { ts } = useI18n()
  const titleId = useId()
  const hintId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const overlayTokenRef = useRef(Symbol('marketplace-pack-import'))
  const onCloseRef = useRef(onClose)
  const importingRef = useRef(importing)
  onCloseRef.current = onClose
  importingRef.current = importing

  useEffect(() => {
    if (!open) return
    const token = overlayTokenRef.current
    const unregister = registerOverlay(token)
    const focusTimer = window.setTimeout(() => {
      textareaRef.current?.focus()
    }, 0)
    const onKey = (event: KeyboardEvent) => {
      handleTopmostOverlayEscape(event, token, () => {
        if (importingRef.current) return
        onCloseRef.current()
      })
    }
    document.addEventListener('keydown', onKey)
    return () => {
      window.clearTimeout(focusTimer)
      document.removeEventListener('keydown', onKey)
      unregister()
    }
  }, [open])

  if (!open) return null

  const closeIfIdle = () => {
    if (importing) return
    onClose()
  }

  return createPortal(
    <div className={styles.overlay}>
      <button
        type="button"
        className={styles.backdrop}
        aria-label={ts('common.close')}
        disabled={importing}
        onClick={closeIfIdle}
      />
      <div
        ref={dialogRef}
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={hintId}
      >
        <div className={styles.header}>
          <div className={styles.titleRow}>
            <ClipboardPaste size={16} strokeWidth={1.75} aria-hidden />
            <h2 id={titleId} className={styles.title}>
              {ts('chat.marketplace.importPackDialogTitle')}
            </h2>
          </div>
          <button
            type="button"
            className={styles.closeButton}
            aria-label={ts('common.close')}
            disabled={importing}
            onClick={closeIfIdle}
          >
            <X size={16} aria-hidden />
          </button>
        </div>
        <p id={hintId} className={styles.hint}>
          {ts('chat.marketplace.importPackDialogHint')}
        </p>
        <TextArea
          ref={textareaRef}
          fieldClassName={styles.field}
          size="sm"
          mono
          rows={10}
          resize="vertical"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={ts('chat.marketplace.importPackPlaceholder')}
          aria-label={ts('chat.marketplace.importPackPlaceholder')}
          disabled={importing}
        />
        {error ? (
          <p className={styles.error} role="alert">
            {error}
          </p>
        ) : null}
        <div className={styles.actions}>
          <Button variant="secondary" size="sm" disabled={importing} onClick={closeIfIdle}>
            {ts('common.cancel')}
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={importing || !value.trim()}
            onClick={onImport}
          >
            {importing
              ? ts('chat.marketplace.importPackInstalling')
              : ts('chat.marketplace.importPackInstall')}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
