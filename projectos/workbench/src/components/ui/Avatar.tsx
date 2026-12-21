import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import styles from './Avatar.module.css'

export type AvatarStatus = 'online' | 'busy' | 'offline'

interface Props {
  /** Display name; used for the initials fallback and the accessible label. */
  name: string
  /** Remote image. Load failures fall back to the initials / icon tile. */
  src?: string | null
  /** Replaces initials when there is no image (e.g. a bot or channel glyph). */
  icon?: ReactNode
  /** 0–359; tints the fallback tile so people stay visually distinct. */
  hue?: number
  size?: number
  shape?: 'circle' | 'square'
  status?: AvatarStatus
  /** Two-letter text shown when there is no image and no icon. */
  initials?: string
  /** Decorative avatars (next to a visible name) are hidden from assistive tech. */
  decorative?: boolean
  className?: string
}

/**
 * Presentational avatar: image with graceful fallback, optional presence dot.
 * Carries no chat/business logic — callers resolve identity and pass plain props.
 */
export default function Avatar({
  name,
  src,
  icon,
  hue = 210,
  size = 28,
  shape = 'circle',
  status,
  initials,
  decorative = true,
  className = '',
}: Props) {
  const [failed, setFailed] = useState(false)
  const showImage = Boolean(src) && !failed

  useEffect(() => {
    setFailed(false)
  }, [src])

  const style = {
    '--avatar-size': `${size}px`,
    '--avatar-hue': hue,
  } as CSSProperties

  return (
    <span
      className={`${styles.root} ${shape === 'square' ? styles.square : ''} ${className}`}
      style={style}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : name}
      aria-hidden={decorative ? true : undefined}
    >
      {showImage ? (
        <img
          className={styles.img}
          src={src!}
          alt=""
          width={size}
          height={size}
          referrerPolicy="no-referrer"
          decoding="async"
          loading="lazy"
          draggable={false}
          onError={() => setFailed(true)}
        />
      ) : (
        <span className={styles.fallback}>{icon ?? initials ?? name.slice(0, 2).toUpperCase()}</span>
      )}
      {status ? <span className={`${styles.status} ${styles[status]}`} /> : null}
    </span>
  )
}
