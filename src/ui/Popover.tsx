import { forwardRef, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { useDismiss } from './useDismiss'
import { IcoCheck } from '../icons'

type Pos = { left: number; top: number }

/**
 * Поповер, привязанный к кнопке: открывается под ней (position: fixed, чтобы не
 * обрезался прокручиваемыми панелями), закрывается кликом вне и по Escape.
 *
 *   const pop = useAnchoredPopover()
 *   <button ref={pop.anchorRef} onClick={pop.toggle} />
 *   {pop.pos && <Popover ref={pop.panelRef} pos={pop.pos}>…</Popover>}
 */
export function useAnchoredPopover(width = 260) {
  const anchorRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<Pos | null>(null)
  const open = () => {
    const r = anchorRef.current?.getBoundingClientRect()
    if (!r) return
    setPos({ left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)), top: r.bottom + 6 })
  }
  const close = () => setPos(null)
  const toggle = () => (pos ? close() : open())
  useDismiss(!!pos, [anchorRef, panelRef], close)
  return { anchorRef, panelRef, pos, open, close, toggle, isOpen: !!pos }
}

export const Popover = forwardRef<HTMLDivElement, { pos: Pos; className?: string; role?: string; children: ReactNode; style?: CSSProperties }>(
  function Popover({ pos, className, role = 'menu', children, style }, ref) {
    return (
      <div ref={ref} role={role} className={'popover' + (className ? ' ' + className : '')} style={{ left: pos.left, top: pos.top, ...style }}>
        {children}
      </div>
    )
  },
)

export const PopoverLabel = ({ children }: { children: ReactNode }) => <div className="popover-label">{children}</div>

/** Строка поповера: слева значок (leading), текст, справа галочка у выбранной */
export function PopoverRow({
  active,
  onClick,
  leading,
  action,
  role,
  children,
}: {
  active?: boolean
  onClick: () => void
  leading?: ReactNode
  /** Строка-действие в конце списка (синяя, жирная) */
  action?: boolean
  role?: 'menuitem' | 'menuitemradio' | 'menuitemcheckbox'
  children: ReactNode
}) {
  return (
    <button
      type="button"
      role={role}
      aria-checked={role === 'menuitemradio' || role === 'menuitemcheckbox' ? !!active : undefined}
      className={'popover-row' + (active ? ' active' : '') + (action ? ' action' : '')}
      onClick={onClick}
    >
      {leading}
      <span className="popover-row-text">{children}</span>
      {active && (
        <span className="popover-row-check">
          <IcoCheck size={15} />
        </span>
      )}
    </button>
  )
}
