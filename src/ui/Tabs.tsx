import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

export type TabItem<T extends string | number> = {
  value: T
  label: ReactNode
  icon?: ReactNode
  title?: string
}

/**
 * Табы-переключатель «одно из нескольких» — единый на всё приложение.
 * «Вдавленная» дорожка и белая «выпуклая» плашка под выбранным, плашка плавно
 * переезжает между пунктами. Стили — .tabs в ui/components.css.
 */
export function Tabs<T extends string | number>({
  items,
  value,
  onChange,
  label,
  size = 'md',
  disabled,
  className,
}: {
  items: TabItem<T>[]
  value: T
  onChange: (v: T) => void
  /** Подпись для экранного диктора (aria-label) */
  label: string
  /** sm — компактные (шапка карточки, пресеты), md — обычные */
  size?: 'sm' | 'md'
  disabled?: boolean
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; width: number } | null>(null)
  const [animate, setAnimate] = useState(false)

  // Плашка — под выбранной кнопкой; пересчёт при смене выбора и размеров (подписи со счётчиками, шрифт)
  useLayoutEffect(() => {
    const root = ref.current
    if (!root) return
    const measure = () => {
      const btn = root.querySelector<HTMLElement>('.tab[aria-selected="true"]')
      setPos(btn ? { left: btn.offsetLeft, width: btn.offsetWidth } : null)
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(root)
    root.querySelectorAll('.tab').forEach((b) => ro.observe(b))
    return () => ro.disconnect()
  }, [value, items])

  // Первую раскладку не анимируем — плашка не «выезжает» из угла при открытии
  useLayoutEffect(() => {
    if (pos && !animate) {
      const id = requestAnimationFrame(() => setAnimate(true))
      return () => cancelAnimationFrame(id)
    }
  }, [pos, animate])

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
    e.preventDefault()
    const i = items.findIndex((it) => it.value === value)
    const next = items[(i + (e.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length]
    onChange(next.value)
    ref.current?.querySelectorAll<HTMLElement>('.tab')[items.indexOf(next)]?.focus()
  }

  return (
    <div
      ref={ref}
      className={'tabs tabs-' + size + (disabled ? ' tabs-disabled' : '') + (className ? ' ' + className : '')}
      role="tablist"
      aria-label={label}
      onKeyDown={onKeyDown}
    >
      {pos && (
        <span
          className={'tabs-indicator' + (animate ? ' tabs-indicator-anim' : '')}
          style={{ left: pos.left, width: pos.width }}
          aria-hidden
        />
      )}
      {items.map((it) => {
        const on = it.value === value
        return (
          <button
            key={String(it.value)}
            type="button"
            role="tab"
            aria-selected={on}
            tabIndex={on ? 0 : -1}
            className={'tab' + (on ? ' is-active' : '')}
            disabled={disabled}
            title={it.title}
            onClick={() => !on && onChange(it.value)}
          >
            {it.icon}
            {it.label}
          </button>
        )
      })}
    </div>
  )
}
