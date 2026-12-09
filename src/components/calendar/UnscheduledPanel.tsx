// Панель «Без даты» слева от сетки: задачи без даты, сгруппированные по этапам.
// Сюда же можно бросить задачу с календаря, чтобы снять дату.

import React, { forwardRef } from 'react'
import type { Card, Column, CustomBoard } from '../../types'
import { IcoArrowLeft, IcoArrowRight } from '../../icons'
import { CalSideCard } from './CalendarItems'
import type { CalItemCtx } from './CalendarItems'

interface Props {
  open: boolean
  onToggle: (open: boolean) => void
  cards: Card[]
  columns: Column[]
  boards: CustomBoard[]
  dropHint: boolean
  listRef: React.RefObject<HTMLDivElement>
  ctx: CalItemCtx
}

export const UnscheduledPanel = forwardRef<HTMLElement, Props>(function UnscheduledPanel(
  { open, onToggle, cards, columns, boards, dropHint, listRef, ctx },
  ref,
) {
  if (!open) {
    return (
      <aside className="cal-sidebar collapsed">
        <button
          className="icon-btn cal-collapse"
          title="Развернуть панель «Без даты»"
          aria-label="Развернуть панель «Без даты»"
          onClick={() => onToggle(true)}
        >
          <IcoArrowRight size={18} />
        </button>
        <span className="cal-sidebar-vlabel">Без даты{cards.length > 0 ? ` · ${cards.length}` : ''}</span>
      </aside>
    )
  }

  // Группы по этапам — в порядке досок и этапов на них
  const groups = columns
    .map((col) => ({ col, cards: cards.filter((c) => c.columnId === col.id) }))
    .filter((g) => g.cards.length > 0)
  const other = cards.filter((c) => !columns.some((col) => col.id === c.columnId))
  const side = (c: Card) => <CalSideCard key={c.id} card={c} ctx={ctx} />

  return (
    <aside ref={ref} className={`cal-sidebar${dropHint ? ' drop-hint' : ''}`}>
      <div className="cal-sidebar-head">
        <span className="cal-sidebar-title">Без даты</span>
        {cards.length > 0 && <span className="cal-count">{cards.length}</span>}
        <button
          className="icon-btn cal-collapse"
          title="Свернуть панель"
          aria-label="Свернуть панель"
          onClick={() => onToggle(false)}
        >
          <IcoArrowLeft size={18} />
        </button>
      </div>
      <div className="cal-sidebar-list" ref={listRef}>
        {cards.length === 0 && <div className="cal-sidebar-empty muted">Все задачи запланированы</div>}
        {groups.map((g) => (
          <React.Fragment key={g.col.id}>
            <div className="cal-side-status">
              {boards.length > 1 && `${boards.find((b) => b.id === g.col.boardId)?.name ?? ''} · `}
              {g.col.title}
            </div>
            {g.cards.map(side)}
          </React.Fragment>
        ))}
        {other.length > 0 && (
          <>
            {groups.length > 0 && <div className="cal-side-status">Прочее</div>}
            {other.map(side)}
          </>
        )}
      </div>
      <div className="cal-sidebar-hint muted">Перетащите задачу на день или время</div>
    </aside>
  )
})
