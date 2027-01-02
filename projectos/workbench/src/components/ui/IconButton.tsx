import { forwardRef, type ButtonHTMLAttributes, type ComponentType, type ReactNode } from 'react'
import type { LucideProps } from 'lucide-react'
import Icon, { type IconSize } from './Icon'
import type { IconName } from './iconRegistry'
import styles from './IconButton.module.css'

type Source =
  | { name: IconName; icon?: never }
  | { icon: ComponentType<LucideProps>; name?: never }

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'aria-label'> &
  Source & {
    /** Required accessible name, also used as the tooltip. */
    label: string
    size?: 'sm' | 'md'
    iconSize?: IconSize
    selected?: boolean
    danger?: boolean
    children?: ReactNode
  }

const IconButton = forwardRef<HTMLButtonElement, Props>(function IconButton(
  {
    name,
    icon,
    label,
    size = 'md',
    iconSize,
    selected,
    danger = false,
    className = '',
    type = 'button',
    title,
    children,
    ...rest
  },
  ref,
) {
  const pixels = iconSize ?? (size === 'sm' ? 'sm' : 'md')
  return (
    <button
      {...rest}
      ref={ref}
      type={type}
      aria-label={label}
      aria-pressed={selected ?? rest['aria-pressed']}
      title={title ?? label}
      className={`${styles.button} ${styles[size]} ${selected ? styles.selected : ''} ${danger ? styles.danger : ''} ${className}`.trim()}
    >
      {name ? <Icon name={name} size={pixels} /> : <Icon icon={icon!} size={pixels} />}
      {children}
    </button>
  )
})

export default IconButton
