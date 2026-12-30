import { useEffect, useState } from 'react'
import { useI18n } from '../../i18n'
import { usesCommandShortcutGlyph } from '../../appMenu/keyboardShortcutCatalog'
import {
  loadMainPromptPreferences,
  subscribeMainPromptPreferences,
  updateMainPromptPreferences,
  type MainPromptPreferences,
} from '../MainPrompt/mainPromptPreferences'
import type { MainPromptShortcutChord } from '@contracts/main-prompt'
import SettingsGroup from './SettingsGroup'
import SettingsRow from './SettingsRow'
import styles from './SettingsPanel.module.css'

function formatShortcut(chord: MainPromptShortcutChord, mac: boolean): string {
  const parts: string[] = []
  if (mac) {
    if (chord.ctrl && !chord.meta) parts.push('⌃')
    if (chord.alt) parts.push('⌥')
    if (chord.shift) parts.push('⇧')
    if (chord.meta || (!chord.ctrl && !chord.meta)) parts.push('⌘')
  } else {
    if (chord.ctrl || (!chord.ctrl && !chord.meta)) parts.push('Ctrl')
    if (chord.alt) parts.push('Alt')
    if (chord.shift) parts.push('Shift')
    if (chord.meta && !chord.ctrl) parts.push('Win')
  }
  parts.push(chord.key.toUpperCase())
  return mac ? parts.join('') : parts.join('+')
}

function chordFromKeyboardEvent(event: KeyboardEvent): MainPromptShortcutChord | null {
  if (event.key === 'Escape' || event.key === 'Shift' || event.key === 'Meta' || event.key === 'Control' || event.key === 'Alt') {
    return null
  }
  if (!event.metaKey && !event.ctrlKey) return null
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key.toLowerCase()
  if (!key || key === ' ') return null
  return {
    key,
    meta: event.metaKey,
    ctrl: event.ctrlKey,
    shift: event.shiftKey,
    alt: event.altKey,
  }
}

export default function MainPromptSettingsRows() {
  const { ts } = useI18n()
  const [prefs, setPrefs] = useState<MainPromptPreferences>(() => loadMainPromptPreferences())
  const [capturing, setCapturing] = useState(false)
  const mac = usesCommandShortcutGlyph()

  useEffect(() => subscribeMainPromptPreferences(setPrefs), [])

  useEffect(() => {
    if (!capturing) return
    const onKey = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'Escape') {
        setCapturing(false)
        return
      }
      const chord = chordFromKeyboardEvent(event)
      if (!chord) return
      updateMainPromptPreferences({ shortcut: chord })
      setCapturing(false)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [capturing])

  return (
    <SettingsGroup label={ts('settings.groups.mainPrompt')}>
      <SettingsRow
        title={ts('settings.mainPromptLongPress')}
        description={ts('settings.mainPromptLongPressDesc')}
      >
        <input
          type="checkbox"
          checked={prefs.longPressEnabled}
          aria-label={ts('settings.mainPromptLongPress')}
          onChange={(event) =>
            updateMainPromptPreferences({ longPressEnabled: event.target.checked })
          }
        />
      </SettingsRow>
      <SettingsRow
        title={ts('settings.mainPromptHoldMs')}
        description={ts('settings.mainPromptHoldMsDesc')}
      >
        <input
          className={styles.inlineSelect}
          type="number"
          min={250}
          max={800}
          step={50}
          value={prefs.holdMs}
          aria-label={ts('settings.mainPromptHoldMs')}
          onChange={(event) =>
            updateMainPromptPreferences({ holdMs: Number(event.target.value) })
          }
        />
      </SettingsRow>
      <SettingsRow
        title={ts('settings.mainPromptShortcut')}
        description={ts('settings.mainPromptShortcutDesc')}
      >
        <button
          type="button"
          className={styles.inlineSelect}
          aria-label={ts('settings.mainPromptShortcut')}
          onClick={() => setCapturing(true)}
        >
          {capturing ? ts('settings.mainPromptShortcutCapture') : formatShortcut(prefs.shortcut, mac)}
        </button>
      </SettingsRow>
    </SettingsGroup>
  )
}
