import type { CSSProperties, KeyboardEvent } from 'react'
import { Send, X } from 'lucide-react'
import { handleComposerReactKeyDown } from '../components/ChatPanel/composer/composerKeyboard'

interface Props {
  index: number
  color: string
  prompt: string
  disabled?: boolean
  submitting?: boolean
  style?: CSSProperties
  dimmed?: boolean
  onPromptChange: (value: string) => void
  onSubmit: () => void
  onFocus: () => void
  onDelete?: () => void
}

export function OverlayArrowPrompt({
  index,
  color,
  prompt,
  disabled,
  submitting,
  style,
  dimmed,
  onPromptChange,
  onSubmit,
  onFocus,
  onDelete,
}: Props) {
  const canSend = !disabled && !submitting && Boolean(prompt.trim())

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const textarea = event.currentTarget
    handleComposerReactKeyDown(event, {
      canSend,
      stopVisible: Boolean(submitting),
      onSend: onSubmit,
      getValue: () => prompt,
      setValue: (next, cursor) => {
        onPromptChange(next)
        requestAnimationFrame(() => {
          textarea.selectionStart = cursor
          textarea.selectionEnd = cursor
        })
      },
      getTextarea: () => textarea,
    })
  }

  return (
    <div
      className={`overlay-arrow-prompt${dimmed ? ' overlay-arrow-prompt-dimmed' : ''}`}
      style={style}
      onPointerDown={(event) => {
        event.stopPropagation()
        onFocus()
      }}
    >
      <span
        className="overlay-arrow-badge"
        style={{ background: color }}
        aria-hidden
      >
        {index}
      </span>
      <textarea
        className="overlay-arrow-prompt-input"
        rows={2}
        value={prompt}
        placeholder="Describe this callout…"
        onChange={(event) => onPromptChange(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <div className="overlay-arrow-prompt-actions">
        {onDelete ? (
          <button
            type="button"
            className="overlay-icon-btn"
            aria-label="Remove arrow"
            title="Remove"
            onClick={onDelete}
          >
            <X size={12} strokeWidth={1.75} aria-hidden />
          </button>
        ) : null}
        <button
          type="button"
          className="overlay-send"
          disabled={!canSend}
          aria-label={submitting ? 'Sending' : 'Submit arrow'}
          title="Submit (Enter)"
          onClick={onSubmit}
        >
          <Send size={14} strokeWidth={1.75} aria-hidden />
        </button>
      </div>
    </div>
  )
}
