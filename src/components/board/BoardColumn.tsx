// Колонка доски (этап): заголовок с переименованием, счётчик, меню этапа,
// карточки (сортируемый список) и «Добавить карточку»

import { useMemo, useRef, useState } from 'react'
import type { CSSProperties, MutableRefObject } from 'react'
import { useDroppable } from '@dnd-kit/core'
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { useBoard } from '../../store'
import type { BoardItem } from '../../store'
import type { Column, ID, Member } from '../../types'
import { BoardCard, cardInfo } from './BoardCard'
import { useCommentsSeen } from '../commentsSeen'
import { ColumnMenu } from './ColumnMenu'
import { AddCard } from './Composers'

export function BoardColumn({
  column,
  items,
  members,
  cardDragActive,
  suppressClickRef,
  onOpenCard,
  index,
  total,
  onOpenArchive,
}: {
  column: Column
  /** Задачи этапа и зеркала задач других досок */
  items: BoardItem[]
  members: Member[]
  cardDragActive: boolean
  suppressClickRef: MutableRefObject<boolean>
  onOpenCard: (id: ID) => void
  /** Приоритет для новых карточек (когда фильтр оставил ровно один) */
  /** Место этапа на доске — для пунктов «Сдвинуть влево/вправо» */
  index: number
  total: number
  onOpenArchive?: () => void
}) {
  const store = useBoard()
  const { seenAt } = useCommentsSeen()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const cancelledRef = useRef(false)

  // Колонка — только цель для карточек (сами колонки не перетаскиваются)
  const { setNodeRef } = useDroppable({ id: column.id, data: { type: 'column' } })

  const startEdit = () => {
    if (suppressClickRef.current) return
    cancelledRef.current = false
    setDraft(column.title)
    setEditing(true)
  }

  const commit = () => {
    if (!cancelledRef.current) {
      const t = draft.trim()
      if (t && t !== column.title) store.renameColumn(column.id, t)
    }
    setEditing(false)
  }

  // Тот же список id — тот же массив: иначе SortableContext на каждую перерисовку
  // менял бы контекст и перерисовывал все карточки этапа
  const idsKey = items.map((i) => i.id).join('\n')
  const ids = useMemo(() => (idsKey ? idsKey.split('\n') : []), [idsKey])

  return (
    <section
      ref={setNodeRef}
      className={'board-col' + (column.color ? ' tinted' : '')}
      style={column.color ? ({ ['--col-color' as string]: column.color } as CSSProperties) : undefined}
    >
      <div className="board-col-header">
        {editing ? (
          <input
            className="board-col-title-input"
            value={draft}
            autoFocus
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onPointerDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
              if (e.key === 'Escape') {
                cancelledRef.current = true
                setEditing(false)
              }
            }}
          />
        ) : (
          <h3 className="board-col-title" title="Нажмите, чтобы переименовать" onClick={startEdit}>
            {column.title}
          </h3>
        )}
        <span className="board-col-count" title="Карточек в колонке">
          {items.length}
        </span>
        <ColumnMenu column={column} count={items.length} index={index} total={total} onRename={startEdit} onOpenArchive={onOpenArchive} />
      </div>

      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <div className="board-col-cards">
          {items.map((item) => (
            <BoardCard
              key={item.id}
              item={item}
              info={cardInfo(store, item, seenAt(item.card.id))}
              members={members}
              suppressClickRef={suppressClickRef}
              onOpenCard={onOpenCard}
            />
          ))}
          {items.length === 0 && cardDragActive && <div className="board-drop-hint">Перетащите карточку сюда</div>}
        </div>
      </SortableContext>

      <div className="board-col-footer">
        <AddCard columnId={column.id} />
      </div>
    </section>
  )
}
