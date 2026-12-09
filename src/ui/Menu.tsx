import type { ComponentType, ReactNode } from 'react'
import type { IconProps } from '../icons'
import { IcoCheck } from '../icons'
import { IconButton } from './Button'
import { IcoX } from '../icons'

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
