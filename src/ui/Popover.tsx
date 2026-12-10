import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { useDismiss } from './useDismiss'
import { useGhostExit, useMenuKeys } from './layers'
import { IcoCheck } from '../icons'

/** anchorTop — верх кнопки: у нижнего края экрана поповер открывается над ней */
type Pos = { left: number; top: number; anchorTop?: number }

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
    setPos({ left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)), top: r.bottom + 6, anchorTop: r.top })
  }
  const close = () => {
    // Фокус был в поповере — возвращаем на кнопку, а не в никуда
    if (panelRef.current?.contains(document.activeElement)) anchorRef.current?.focus({ preventScroll: true })
    setPos(null)
  }
  const toggle = () => (pos ? close() : open())
  useDismiss(!!pos, [anchorRef, panelRef], close)
  return { anchorRef, panelRef, pos, open, close, toggle, isOpen: !!pos }
}

/**
 * Не помещается под кнопкой — открывается над ней (если там места больше),
 * иначе высота урезается до края экрана. Растёт из точки кнопки, уходит
 * тем же путём; у role="menu" — стрелки клавиатуры и фокус на первом пункте.
 */
export const Popover = forwardRef<HTMLDivElement, { pos: Pos; className?: string; role?: string; children: ReactNode; style?: CSSProperties }>(
  function Popover({ pos, className, role = 'menu', children, style }, ref) {
    const el = useRef<HTMLDivElement>(null)
    useImperativeHandle(ref, () => el.current as HTMLDivElement)
    const [place, setPlace] = useState<{ top: number; above: boolean; maxHeight?: number }>({ top: pos.top, above: false })
    useLayoutEffect(() => {
      const node = el.current
      if (!node) return
      const vh = window.innerHeight
      const cssMax = parseFloat(getComputedStyle(node).maxHeight)
      const h = Math.min(node.scrollHeight + 2, Number.isFinite(cssMax) ? cssMax : Infinity)
      const below = vh - pos.top - 8
      const anchorTop = pos.anchorTop ?? pos.top
      const aboveRoom = anchorTop - 6 - 8
      if (h <= below || pos.anchorTop == null || below >= aboveRoom) {
        setPlace({ top: pos.top, above: false, maxHeight: h > below ? below : undefined })
      } else {
        const height = Math.min(h, aboveRoom)
        setPlace({ top: anchorTop - 6 - height, above: true, maxHeight: h > aboveRoom ? aboveRoom : undefined })
      }
    }, [pos.top, pos.anchorTop])
    useMenuKeys(role === 'menu', el)
    useGhostExit(el, 'menu')
    return (
      <div
        ref={el}
        role={role}
        className={'popover' + (place.above ? ' pop-above' : '') + (className ? ' ' + className : '')}
        style={{ left: pos.left, top: place.top, ...(place.maxHeight ? { maxHeight: place.maxHeight } : null), ...style }}
      >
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
