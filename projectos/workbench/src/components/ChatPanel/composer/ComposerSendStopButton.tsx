import { ArrowUp, Square } from 'lucide-react'
import { useI18n } from '../../../i18n'
import styles from './ComposerSendStopButton.module.css'

export interface ComposerSendStopButtonProps {
  /** When true, show Stop/Cancel instead of Send in the same slot. */
  stopVisible?: boolean
  onStop?: () => void
  /** Disable the Send button (ignored while stop is visible). */
  sendDisabled?: boolean
  /** Optional form submit (Send only). Defaults to type="button" when onSend is set. */
  onSend?: () => void
  /** Use type="submit" for Send when embedded in a <form> without onSend. */
  submitType?: 'submit' | 'button'
  className?: string
  sendLabel?: string
  stopLabel?: string
}

/**
 * Shared Send ↔ Stop control for prompt composers.
 * Same footprint: after send / while running, the slot becomes Stop.
 */
export default function ComposerSendStopButton({
  stopVisible = false,
  onStop,
  sendDisabled = false,
  onSend,
  submitType = 'button',
  className = '',
  sendLabel,
  stopLabel,
}: ComposerSendStopButtonProps) {
  const { ts } = useI18n()
  const resolvedSend = sendLabel ?? ts('common.send')
  const resolvedStop = stopLabel ?? ts('chat.stop')

  if (stopVisible) {
    return (
      <button
        type="button"
        className={`${styles.iconAction} ${styles.stopAction} ${className}`.trim()}
        onClick={() => onStop?.()}
        aria-label={resolvedStop}
        title={resolvedStop}
      >
        <Square size={14} fill="currentColor" aria-hidden />
      </button>
    )
  }

  return (
    <button
      type={onSend ? 'button' : submitType}
      className={`${styles.iconAction} ${styles.sendAction} ${className}`.trim()}
      disabled={sendDisabled}
      aria-label={resolvedSend}
      title={resolvedSend}
      onClick={onSend}
    >
      <ArrowUp size={16} strokeWidth={1.75} aria-hidden />
    </button>
  )
}
