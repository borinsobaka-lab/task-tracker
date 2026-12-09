// Фильтр по приоритету (квадрантам матрицы Эйзенхауэра) во втором хедере — общий
// для всех разделов с задачами (доска, календарь, матрица, регулярное). Можно
// отметить несколько приоритетов и «Без приоритета»; ничего не отмечено — все задачи.

import type { PriorityKey } from '../priorityFilter'
import { NO_PRIORITY_COLOR, QUADRANTS } from '../eisenhower'
import { IcoChevronDown } from '../icons'
import { Popover, PopoverLabel, PopoverRow, useAnchoredPopover } from '../ui'

const OPTIONS: { key: PriorityKey; title: string; color: string }[] = [
  ...QUADRANTS.map((q) => ({ key: q.key as PriorityKey, title: q.title, color: q.color })),
  { key: 'none', title: 'Без приоритета', color: NO_PRIORITY_COLOR },
]

export function PriorityFilter({
  value,
  onChange,
}: {
  value: ReadonlySet<PriorityKey>
  onChange: (f: ReadonlySet<PriorityKey>) => void
}) {
  const pop = useAnchoredPopover()

  const toggle = (key: PriorityKey) => {
    const next = new Set(value)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    onChange(next)
  }

  const selected = OPTIONS.filter((o) => value.has(o.key))
  const label = selected.length === 0 ? 'Все приоритеты' : selected.length === 1 ? selected[0].title : `Приоритеты: ${selected.length}`

  return (
    <>
      <button
        ref={pop.anchorRef}
        type="button"
        className={'btn prio-filter-btn' + (value.size ? ' active' : '')}
        onClick={pop.toggle}
        aria-haspopup="menu"
        aria-expanded={pop.isOpen}
        title="Фильтр по приоритету"
      >
        <span className="prio-filter-dots" aria-hidden>
          {(selected.length ? selected : OPTIONS.slice(0, 4)).map((o) => (
            <span key={o.key} className="prio-dot" style={{ background: o.color }} />
          ))}
        </span>
        <span className="prio-filter-label">{label}</span>
        <IcoChevronDown size={14} />
      </button>
      {pop.pos && (
        <Popover ref={pop.panelRef} pos={pop.pos} className="prio-filter-pop">
          <PopoverLabel>Показывать приоритеты</PopoverLabel>
          {OPTIONS.map((o) => (
            <PopoverRow
              key={o.key}
              role="menuitemcheckbox"
              active={value.has(o.key)}
              onClick={() => toggle(o.key)}
              leading={<span className="prio-dot prio-dot-lg" style={{ background: o.color }} aria-hidden />}
            >
              {o.title}
            </PopoverRow>
          ))}
          {value.size > 0 && (
            <PopoverRow action onClick={() => onChange(new Set())}>
              Показать все
            </PopoverRow>
          )}
        </Popover>
      )}
    </>
  )
}
