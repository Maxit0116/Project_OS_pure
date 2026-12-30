import type { ComponentType } from 'react'
import type { LucideProps } from 'lucide-react'
import { ICON_SIZES, ICON_STROKE_WIDTH, iconFor, type IconName } from './iconRegistry'
import styles from './Icon.module.css'

export type IconSize = keyof typeof ICON_SIZES

type Source =
  | { name: IconName; icon?: never }
  | { icon: ComponentType<LucideProps>; name?: never }

type Props = Omit<LucideProps, 'size'> &
  Source & {
    size?: IconSize | number | string
    /** Accessible name for a standalone meaningful icon. */
    label?: string
  }

export default function Icon({
  icon,
  name,
  className = '',
  size = ICON_SIZES.md,
  strokeWidth = ICON_STROKE_WIDTH,
  label,
  ...rest
}: Props) {
  const IconComponent: ComponentType<LucideProps> = name ? iconFor(name) : icon!
  const pixels = typeof size === 'string' && size in ICON_SIZES
    ? ICON_SIZES[size as IconSize]
    : size
  const accessible = rest['aria-label'] || rest['aria-labelledby']
  return (
    <IconComponent
      {...(label
        ? { role: 'img', 'aria-label': label, 'aria-hidden': false }
        : accessible
          ? {}
          : { 'aria-hidden': true })}
      {...rest}
      className={`${styles.icon} ${className}`.trim()}
      size={pixels}
      strokeWidth={strokeWidth}
      {...(name ? { 'data-icon-name': name } : {})}
    />
  )
}
