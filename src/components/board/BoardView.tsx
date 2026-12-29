// Раздел «Доска»: шапка доски и горизонтальная лента этапов с карточками.
// Колонки — этапы открытой доски: их можно добавлять, переименовывать,
// переставлять и удалять. Перетаскивание карточек — useBoardDnd.
// Те же задачи можно показать по датам — «Гант» и «Таймлайн» (BoardSchedule).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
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
import { BoardSchedule } from './BoardSchedule'
import type { DayScaleHandle } from '../calendar/dayScale'
import { getBoardMode, setBoardMode } from '../../config'
import type { BoardMode } from '../../config'
import { IcoArchive, IcoCalendar } from '../../icons'
import { IconButton, Tabs } from '../../ui'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import './board.css'

const MODES: { value: BoardMode; label: string; title: string }[] = [
  { value: 'board', label: 'Доска', title: 'Этапы с карточками (D)' },
  { value: 'gantt', label: 'Гант', title: 'Задача в строке, сроки и зависимости (G)' },
  { value: 'timeline', label: 'Таймлайн', title: 'Кто чем занят по дням (L)' },
]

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
  const [mode, setModeState] = useState<BoardMode>(getBoardMode)
  const setMode = (m: BoardMode) => {
    setBoardMode(m)
    setModeState(m)
  }
  const scheduleRef = useRef<DayScaleHandle>(null)
  // Телефон: выбор доски — в шапке вместо слова «Доска» (раньше были два заголовка
  // подряд: «Доска» и под ним «Моя доска»). Место в шапке — .header-title-mobile.
  const phone = useMediaQuery('(max-width: 720px)')
  const active = useViewActive()
  const [titleSlot, setTitleSlot] = useState<HTMLElement | null>(null)
  useEffect(() => {
    setTitleSlot(phone && active ? document.querySelector<HTMLElement>('.app-header .header-board-slot') : null)
  }, [phone, active])
  const picker = <BoardPicker value={boardId} onChange={onBoardSelChange} />
  // Горячие клавиши доски: D/G/L — вид, T — сегодня, A — архив и корзина, F — фильтры
  useHotkeys(active, {
    KeyD: () => setMode('board'),
    KeyG: () => setMode('gantt'),
    KeyL: () => setMode('timeline'),
    KeyT: mode === 'board' ? undefined : () => scheduleRef.current?.scrollToToday(),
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
            className="subheader-filters"
            boardId={boardId}
            memberFilter={memberFilter}
            onMemberFilterChange={onMemberFilterChange}
          />
        }
      >
        {!titleSlot && picker}
        <Tabs className="board-modes" label="Вид доски" size="sm" items={MODES} value={mode} onChange={setMode} />
        {mode !== 'board' && <IconButton icon={IcoCalendar} label="Сегодня (T)" className="board-today-btn" onClick={() => scheduleRef.current?.scrollToToday()} />}
        {boardId && <IconButton icon={IcoArchive} label="Архив и корзина (A)" className="board-archive-btn" onClick={() => setArchiveOpen(true)} />}
      </SubHeader>
      {titleSlot && createPortal(picker, titleSlot)}
      {archiveOpen && <ArchiveModal boardId={boardId} onOpenCard={onOpenCard} onClose={() => setArchiveOpen(false)} />}
      {mode !== 'board' ? (
        <BoardSchedule key={mode + boardId} ref={scheduleRef} mode={mode} boardId={boardId} columns={columns} matchesFilter={matchesFilter} memberFilter={memberFilter} onOpenCard={onOpenCard} />
      ) : (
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
              <div className={cardClassName(activeItem, cardInfo(store, activeItem, seenAt(activeItem.card.id))) + ' card-overlay'}>
                <CardContent item={activeItem} info={cardInfo(store, activeItem, seenAt(activeItem.card.id))} members={members} />
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>
      )}
    </>
  )
}
