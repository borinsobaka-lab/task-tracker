import { useRef } from 'react'
import type { ComponentType, ReactNode, RefObject } from 'react'
import type { IconProps } from '../icons'
import { IcoCheck } from '../icons'
import { IconButton } from './Button'
import { IcoX } from '../icons'
import { useDismiss } from './useDismiss'
import { useGhostExit, useMenuKeys } from './layers'

/**
 * Панель меню под кнопкой (класс .menu): закрывается кликом мимо и Escape,
 * стрелки ходят по пунктам, появляется из точки кнопки и уходит тем же
 * путём. Кнопку-якорь передают в anchorRef — клик по ней не считается «мимо»
 * (она сама переключает меню). Фокус по закрытию возвращается на неё.
 */
export function MenuPanel({
  anchorRef,
  onClose,
  label,
  className,
  base = 'menu',
  autoFocus = true,
  children,
}: {
  anchorRef: RefObject<HTMLElement | null>
  onClose: () => void
  label: string
  className?: string
  /** Базовый класс панели (своё оформление вместо .menu) */
  base?: string
  /** Фокус на первый пункт при открытии (у меню с полем ввода — нет) */
  autoFocus?: boolean
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const close = () => {
    if (ref.current?.contains(document.activeElement)) anchorRef.current?.focus({ preventScroll: true })
    onClose()
  }
  useDismiss(true, [ref, anchorRef], close)
  useMenuKeys(true, ref, { autoFocus })
  useGhostExit(ref, 'menu')
  return (
    <div ref={ref} className={[base, 'pop-in', className].filter(Boolean).join(' ')} role="menu" aria-label={label}>
      {children}
    </div>
  )
}

/** Шапка всплывающего меню в духе Trello: заголовок по центру и крестик */
export function MenuHeader({ title, onClose }: { title: string; onClose: () => void }) {
  return (
    <div className="menu-head">
      <span className="menu-title">{title}</span>
      <IconButton icon={IcoX} size={16} label="Закрыть" className="menu-close" onClick={onClose} />
    </div>
  )
}

export function MenuItem({
  onClick,
  icon: Icon,
  danger,
  checked,
  children,
}: {
  onClick: () => void
  icon?: ComponentType<IconProps>
  danger?: boolean
  /** Отметка выбранного пункта справа */
  checked?: boolean
  children: ReactNode
}) {
  return (
    <button type="button" role="menuitem" className={'menu-item' + (danger ? ' danger' : '') + (checked ? ' active' : '')} onClick={onClick}>
      {Icon && <span className="menu-item-ico"><Icon size={16} /></span>}
      <span className="menu-item-text">{children}</span>
      {checked && <span className="menu-item-check"><IcoCheck size={15} /></span>}
    </button>
  )
}

export const MenuSeparator = () => <div className="menu-sep" />
export const MenuLabel = ({ children }: { children: ReactNode }) => <div className="menu-label">{children}</div>
