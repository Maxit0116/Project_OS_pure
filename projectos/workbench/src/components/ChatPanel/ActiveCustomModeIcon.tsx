import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useI18n } from '../../i18n'
import IconButton from '../ui/IconButton'
import { CustomModeIcon } from './customModeIcons'
import CustomModeIconPicker from './CustomModeIconPicker'
import styles from './ActiveCustomModeIcon.module.css'

interface Props {
  storageId: string
  icon?: string
  color?: string
  className?: string
}

function readOverride(key: string): string | undefined {
  try {
    return window.localStorage.getItem(key) || undefined
  } catch {
    return undefined
  }
}

export default function ActiveCustomModeIcon({ storageId, icon, color, className }: Props) {
  const { ts } = useI18n()
  const key = `projectos.customModeIcon.${storageId}`
  const [override, setOverride] = useState(() => readOverride(key))
  const [open, setOpen] = useState(false)
  const dialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    setOverride(readOverride(key))
    setOpen(false)
  }, [key])

  useEffect(() => {
    if (!open) return
    const dialog = dialogRef.current
    dialog?.showModal()
    dialog?.querySelector<HTMLInputElement>('input')?.focus()
    return () => dialog?.close()
  }, [open])

  const choose = (next?: string) => {
    setOverride(next)
    try {
      if (next) window.localStorage.setItem(key, next)
      else window.localStorage.removeItem(key)
    } catch {
      // The selection remains available for the current session.
    }
    setOpen(false)
  }

  return (
    <>
      <button
        type="button"
        className={styles.trigger}
        aria-label={ts('iconSystem.change')}
        title={ts('iconSystem.change')}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <CustomModeIcon icon={override || icon || 'puzzle'} className={className} color={color} />
      </button>
      {open
        ? createPortal(
            <dialog
              ref={dialogRef}
              className={styles.dialog}
              aria-label={ts('iconSystem.picker')}
              onCancel={(event) => {
                event.preventDefault()
                setOpen(false)
              }}
              onClick={(event) => {
                if (event.target === event.currentTarget) setOpen(false)
              }}
            >
              <div className={styles.content}>
                <div className={styles.header}>
                  <h2>{ts('iconSystem.picker')}</h2>
                  <IconButton
                    name="action.close"
                    label={ts('iconSystem.close')}
                    size="sm"
                    onClick={() => setOpen(false)}
                  />
                </div>
                <CustomModeIconPicker
                  value={override || icon}
                  onChange={choose}
                  onReset={() => choose(undefined)}
                />
              </div>
            </dialog>,
            document.body,
          )
        : null}
    </>
  )
}
