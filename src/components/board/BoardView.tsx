// Раздел «Доска»: шапка доски и горизонтальная лента этапов с карточками.
// Колонки — этапы открытой доски: их можно добавлять, переименовывать,
// переставлять и удалять. Перетаскивание карточек — useBoardDnd.

import { useCallback } from 'react'
import { DndContext, DragOverlay, MeasuringStrategy } from '@dnd-kit/core'
import { useBoard } from '../../store'
import type { Card } from '../../types'
import type { ViewProps } from '../../viewProps'
import { SubHeader } from '../SubHeader'
import { BoardPicker } from '../BoardPicker'
import { BoardFilters } from './BoardFilters'
import { BoardColumn } from './BoardColumn'
import { CardContent, cardClassName } from './BoardCard'
import { AddColumn } from './Composers'
import { useBoardDnd } from './useBoardDnd'
import './board.css'

const MEASURING = { droppable: { strategy: MeasuringStrategy.Always } }

export function BoardView({
  memberFilter,
  onMemberFilterChange,
  onOpenCard,
  boardSel,
  onBoardSelChange,
}: ViewProps & { boardSel: string; onBoardSelChange: (sel: string) => void }) {
  const store = useBoard()
  // Открытая доска (App уже подставил доступную); её этапы — колонки
  const boardId = boardSel
  const columns = store.columnsOf(boardId)

  const matchesFilter = useCallback(
    // Встречи, блоки и экземпляры регулярных задач на доске не показываем
    (card: Card) =>
      card.kind !== 'meeting' &&
      card.kind !== 'block' &&
      !card.seriesId &&
      (memberFilter.size === 0 || card.assigneeIds.some((id) => memberFilter.has(id))),
    [memberFilter],
  )

  const { activeCardId, activeItem, suppressClickRef, itemsFor, dndProps } = useBoardDnd(columns, matchesFilter)

  return (
    <>
      <SubHeader
        className="subheader-board"
        memberFilter={memberFilter}
        onMemberFilterChange={onMemberFilterChange}
        compact
        right={
          <BoardFilters
            boardId={boardId}
            memberFilter={memberFilter}
            onMemberFilterChange={onMemberFilterChange}
          />
        }
      >
        <BoardPicker value={boardId} onChange={onBoardSelChange} />
      </SubHeader>
      <DndContext measuring={MEASURING} {...dndProps}>
        <div className="board">
          {columns.map((col, i) => (
            <BoardColumn
              key={col.id}
              column={col}
              items={itemsFor(col)}
              members={store.members}
              cardDragActive={activeCardId !== null}
              suppressClickRef={suppressClickRef}
              onOpenCard={onOpenCard}
              index={i}
              total={columns.length}
            />
          ))}
          {boardId && <AddColumn boardId={boardId} />}
        </div>
        <DragOverlay>
          {activeItem ? (
            <div className={cardClassName(activeItem) + ' card-overlay'}>
              <CardContent item={activeItem} members={store.members} />
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
    </>
  )
}
