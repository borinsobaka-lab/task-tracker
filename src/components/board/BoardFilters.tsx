// Кнопка «Фильтры» справа на панели доски: ответственные и приоритеты в одном меню.

import { useBoard } from '../../store'
import type { ID } from '../../types'
import type { PriorityKey } from '../../priorityFilter'
import { NO_PRIORITY_COLOR, QUADRANTS } from '../../eisenhower'
import { IcoFilter } from '../../icons'
import { Avatar } from '../Avatar'
import { Button, Popover, PopoverLabel, PopoverRow, useAnchoredPopover } from '../../ui'

const PRIORITIES: { key: PriorityKey; title: string; color: string }[] = [
  ...QUADRANTS.map((q) => ({ key: q.key as PriorityKey, title: q.title, color: q.color })),
  { key: 'none', title: 'Без приоритета', color: NO_PRIORITY_COLOR },
]

function toggled<T>(set: ReadonlySet<T>, v: T): Set<T> {
  const next = new Set(set)
  if (next.has(v)) next.delete(v)
  else next.add(v)
  return next
}

export function BoardFilters({
  memberFilter,
  onMemberFilterChange,
  priorityFilter,
  onPriorityFilterChange,
}: {
  memberFilter: ReadonlySet<ID>
  onMemberFilterChange: (f: ReadonlySet<ID>) => void
  priorityFilter: ReadonlySet<PriorityKey>
  onPriorityFilterChange: (f: ReadonlySet<PriorityKey>) => void
}) {
  const store = useBoard()
  const pop = useAnchoredPopover(280)
  const count = memberFilter.size + priorityFilter.size

  return (
    <>
      <Button
        ref={pop.anchorRef}
        icon={IcoFilter}
        className={'board-filters-btn' + (count ? ' active' : '')}
        onClick={pop.toggle}
        aria-haspopup="menu"
        aria-expanded={pop.isOpen}
      >
        Фильтры{count ? <span className="board-filters-count">{count}</span> : null}
      </Button>
      {pop.pos && (
        <Popover ref={pop.panelRef} pos={pop.pos} className="board-filters-pop" style={{ width: 280 }}>
          <PopoverLabel>Ответственные</PopoverLabel>
          {store.members.map((m) => (
            <PopoverRow
              key={m.id}
              role="menuitemcheckbox"
              active={memberFilter.has(m.id)}
              onClick={() => onMemberFilterChange(toggled(memberFilter, m.id))}
              leading={<Avatar member={m} size="xs" />}
            >
              {m.name}
            </PopoverRow>
          ))}
          <PopoverLabel>Приоритет</PopoverLabel>
          {PRIORITIES.map((o) => (
            <PopoverRow
              key={o.key}
              role="menuitemcheckbox"
              active={priorityFilter.has(o.key)}
              onClick={() => onPriorityFilterChange(toggled(priorityFilter, o.key))}
              leading={<span className="prio-dot prio-dot-lg" style={{ background: o.color }} aria-hidden />}
            >
              {o.title}
            </PopoverRow>
          ))}
          {count > 0 && (
            <PopoverRow
              action
              onClick={() => {
                onMemberFilterChange(new Set())
                onPriorityFilterChange(new Set())
              }}
            >
              Сбросить фильтры
            </PopoverRow>
          )}
        </Popover>
      )}
    </>
  )
}
