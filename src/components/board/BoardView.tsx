// Раздел «Доска»: шапка доски и горизонтальная лента этапов с карточками.
// Колонки — этапы открытой доски: их можно добавлять, переименовывать,
// переставлять и удалять. Перетаскивание карточек — useBoardDnd.

import { useCallback, useMemo, useState } from 'react'
import { DndContext, DragOverlay, MeasuringStrategy } from '@dnd-kit/core'
import { useBoard, useViewActive } from '../../store'
import { useHotkeys } from '../../hotkeys'
import type { Card } from '../../types'
import type { ViewProps } from '../../viewProps'
import { SubHeader } from '../SubHeader'
import { BoardPicker } from '../BoardPicker'
import { BoardFilters } from './BoardFilters'
import { BoardColumn } from './BoardColumn'
import { CardContent, cardClassName, cardInfo } from './BoardCard'
import { useCommentsSeen } from '../commentsSeen'
import { AddColumn } from './Composers'
import { useBoardDnd } from './useBoardDnd'
import { ArchiveModal } from './ArchiveModal'
import { IcoArchive } from '../../icons'
import { IconButton } from '../../ui'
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
  const { seenAt } = useCommentsSeen()
  const [archiveOpen, setArchiveOpen] = useState(false)
  // Горячие клавиши доски: A — архив и корзина, F — фильтры
  useHotkeys(useViewActive(), {
    KeyA: boardId ? () => setArchiveOpen(true) : undefined,
    KeyF: () => document.querySelector<HTMLElement>('.subheader-board .board-filters-btn')?.click(),
  })
  // Участники — тот же массив, пока они не менялись (карточки мемоизированы по нему)
  const membersList = store.members
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const members = useMemo(() => membersList, [store.data.members])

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
        {boardId && <IconButton icon={IcoArchive} label="Архив и корзина (A)" className="board-archive-btn" onClick={() => setArchiveOpen(true)} />}
      </SubHeader>
      {archiveOpen && <ArchiveModal boardId={boardId} onOpenCard={onOpenCard} onClose={() => setArchiveOpen(false)} />}
      <DndContext measuring={MEASURING} {...dndProps}>
        <div className="board">
          {columns.map((col, i) => (
            <BoardColumn
              key={col.id}
              column={col}
              items={itemsFor(col)}
              members={members}
              cardDragActive={activeCardId !== null}
              suppressClickRef={suppressClickRef}
              onOpenCard={onOpenCard}
              index={i}
              total={columns.length}
              onOpenArchive={() => setArchiveOpen(true)}
            />
          ))}
          {boardId && <AddColumn boardId={boardId} />}
        </div>
        <DragOverlay>
          {activeItem ? (
            <div className={cardClassName(activeItem) + ' card-overlay'}>
              <CardContent item={activeItem} info={cardInfo(store, activeItem, seenAt(activeItem.card.id))} members={members} />
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
    </>
  )
}
