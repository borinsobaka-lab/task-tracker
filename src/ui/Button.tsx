import { forwardRef } from 'react'
import type { ButtonHTMLAttributes, ComponentType, ReactNode } from 'react'
import type { IconProps } from '../icons'
import { IcoX } from '../icons'

type Variant = 'default' | 'primary' | 'ghost' | 'danger'

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant
  size?: 'md' | 'sm'
  /** Иконка Lucide перед текстом */
  icon?: ComponentType<IconProps>
  children?: ReactNode
}

const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(' ')

/** Кнопка дизайн-системы (классы .btn в components.css) */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'default', size = 'md', icon: Icon, className, type = 'button', children, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cx('btn', variant !== 'default' && 'btn-' + variant, size === 'sm' && 'btn-sm', className)}
      {...rest}
    >
      {Icon && <Icon size={size === 'sm' ? 14 : 16} />}
      {children}
    </button>
  )
})

/** Квадратная кнопка-иконка; label — подсказка и подпись для скринридеров */
export const IconButton = forwardRef<
  HTMLButtonElement,
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & { icon: ComponentType<IconProps>; label: string; size?: number }
>(function IconButton({ icon: Icon, label, size = 18, className, type = 'button', ...rest }, ref) {
  return (
    <button ref={ref} type={type} className={cx('icon-btn', className)} title={label} aria-label={label} {...rest}>
      <Icon size={size} />
    </button>
  )
})

/** Крестик закрытия окна */
export function CloseButton({ onClick, className }: { onClick: () => void; className?: string }) {
  return (
    <button type="button" className={cx('modal-close', className)} onClick={onClick} title="Закрыть" aria-label="Закрыть">
      <IcoX size={22} />
    </button>
  )
}
