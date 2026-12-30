import { useI18n } from '../../i18n'
import { useMainPromptStore } from '../../state/mainPromptStore'
import { restoreMainPromptReturnPoint } from './adapters/captureReturnPoint'
import { PROMPT_TARGET_LABELS } from './adapters/targetCapabilities'
import styles from './MainPromptComposer.module.css'

export default function MainPromptReturnBar() {
  const { ts, locale } = useI18n()
  const returnPoint = useMainPromptStore((s) => s.returnPoint)
  const fillNotice = useMainPromptStore((s) => s.fillNotice)
  const setReturnPoint = useMainPromptStore((s) => s.setReturnPoint)
  const setFillNotice = useMainPromptStore((s) => s.setFillNotice)
  if (!returnPoint) return null

  const fillLabel = fillNotice
    ? PROMPT_TARGET_LABELS[fillNotice][locale === 'zh' ? 'zh' : 'en']
    : null

  return (
    <div className={styles.returnBar} data-main-prompt-return="">
      <span>
        {ts('mainPrompt.returnFrom', { title: returnPoint.title })}
        {fillLabel ? ` · ${ts('mainPrompt.filledTarget', { target: fillLabel })}` : ''}
      </span>
      <button
        type="button"
        className={styles.returnButton}
        onClick={() => {
          void restoreMainPromptReturnPoint(returnPoint).then(() => {
            setReturnPoint(null)
            setFillNotice(null)
          })
        }}
      >
        {ts('mainPrompt.returnAction')}
      </button>
    </div>
  )
}
