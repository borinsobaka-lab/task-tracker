// Кнопка «Фильтры» справа на панели доски: показать задачи выбранных ответственных.
// Та же кнопка — в календаре и «Повторе» (SubHeader); на телефоне там только значок.

import type { ReactNode } from 'react'
import { useBoard } from '../../store'
import type { ID, Member } from '../../types'
import { IcoFilter } from '../../icons'
import { Avatar } from '../Avatar'
import { Button, Popover, PopoverLabel, PopoverRow, useAnchoredPopover } from '../../ui'

export function BoardFilters({
  boardId,
  members,
  memberFilter,
  onMemberFilterChange,
  iconOnly,
  className,
  sections,
  extraCount = 0,
  onResetExtra,
}: {
  boardId?: ID
  /** Кого показывать в списке; нет — участники доски boardId */
  members?: Member[]
  memberFilter: ReadonlySet<ID>
  onMemberFilterChange: (f: ReadonlySet<ID>) => void
  /** Только иконка фильтра (и число выбранных) — для узкой панели на телефоне */
  iconOnly?: boolean
  className?: string
  /** Доп. разделы меню раздела (в «Повторе» — частота и тип) — выше ответственных */
  sections?: ReactNode
  /** Сколько доп. фильтров выбрано — прибавляется к числу на кнопке */
  extraCount?: number
  /** Сброс доп. фильтров — вместе с ответственными по «Сбросить фильтры» */
  onResetExtra?: () => void
}) {
  const store = useBoard()
  const pop = useAnchoredPopover(260)
  const count = memberFilter.size + extraCount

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
        className={'board-filters-btn' + (count ? ' active' : '') + (iconOnly ? ' icon-only' : '') + (className ? ' ' + className : '')}
        onClick={pop.toggle}
        aria-haspopup="menu"
        aria-expanded={pop.isOpen}
        aria-label={iconOnly ? 'Фильтры' : undefined}
        title={sections ? 'Фильтры' : 'Фильтр по ответственным'}
      >
        {iconOnly ? null : <span className="board-filters-label">Фильтры</span>}
        {count ? <span className="board-filters-count">{count}</span> : null}
      </Button>
      {pop.pos && (
        <Popover ref={pop.panelRef} pos={pop.pos} className="board-filters-pop">
          {sections}
          <PopoverLabel>Ответственные</PopoverLabel>
          {(members ?? store.membersOfBoard(boardId)).map((m) => (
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
            <PopoverRow
              action
              onClick={() => {
                onMemberFilterChange(new Set())
                onResetExtra?.()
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
