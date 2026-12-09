// Кнопка «Фильтры» справа на панели доски: показать задачи выбранных ответственных.

import { useBoard } from '../../store'
import type { ID } from '../../types'
import { IcoFilter } from '../../icons'
import { Avatar } from '../Avatar'
import { Button, Popover, PopoverLabel, PopoverRow, useAnchoredPopover } from '../../ui'

export function BoardFilters({
  boardId,
  memberFilter,
  onMemberFilterChange,
}: {
  boardId: ID | undefined
  memberFilter: ReadonlySet<ID>
  onMemberFilterChange: (f: ReadonlySet<ID>) => void
}) {
  const store = useBoard()
  const pop = useAnchoredPopover(260)
  const count = memberFilter.size

  const toggle = (id: ID) => {
    const next = new Set(memberFilter)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    onMemberFilterChange(next)
  }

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
        <Popover ref={pop.panelRef} pos={pop.pos} className="board-filters-pop">
          <PopoverLabel>Ответственные</PopoverLabel>
          {store.membersOfBoard(boardId).map((m) => (
            <PopoverRow
              key={m.id}
              role="menuitemcheckbox"
              active={memberFilter.has(m.id)}
              onClick={() => toggle(m.id)}
              leading={<Avatar member={m} size="xs" />}
            >
              {m.name}
            </PopoverRow>
          ))}
          {count > 0 && (
            <PopoverRow action onClick={() => onMemberFilterChange(new Set())}>
              Сбросить фильтры
            </PopoverRow>
          )}
        </Popover>
      )}
    </>
  )
}
