// Перетаскивание карточек на доске (@dnd-kit): во время drag порядок видимых
// карточек живёт в локальном состоянии (optimistic), в конце — один store.moveCard.

import { useCallback, useRef, useState } from 'react'
import { closestCorners, MouseSensor, pointerWithin, TouchSensor, useSensor, useSensors } from '@dnd-kit/core'
import type { CollisionDetection, DragEndEvent, DragOverEvent, DragStartEvent } from '@dnd-kit/core'
import { useBoard } from '../../store'
import type { BoardItem } from '../../store'
import type { Card, Column, ID } from '../../types'

type CardsByCol = Record<ID, ID[]>

const MOUSE_SENSOR = { activationConstraint: { distance: 5 } }
const TOUCH_SENSOR = { activationConstraint: { delay: 220, tolerance: 6 } }

function findColumnOf(map: CardsByCol, cardId: ID): ID | undefined {
  for (const colId of Object.keys(map)) {
    if (map[colId].includes(cardId)) return colId
  }
  return undefined
}

/** columns — этапы открытой доски, matchesFilter — какие карточки видны */
export function useBoardDnd(columns: Column[], matchesFilter: (card: Card) => boolean) {
  const store = useBoard()
  const [activeCardId, setActiveCardId] = useState<ID | null>(null)
  // Порядок видимых карточек по колонкам на время перетаскивания (optimistic)
  const [localCards, setLocalCards] = useState<CardsByCol | null>(null)
  // Гасим click, который браузер шлёт сразу после завершения drag
  const suppressClickRef = useRef(false)

  // Мышь — тащим почти сразу; палец — только после удержания (~220 мс), иначе
  // при вертикальной прокрутке списка карточки случайно переносились бы.
  // Настройки — константы: новый объект на каждую перерисовку менял бы контекст
  // перетаскивания и заставлял перерисовываться все карточки доски.
  const sensors = useSensors(useSensor(MouseSensor, MOUSE_SENSOR), useSensor(TouchSensor, TOUCH_SENSOR))

  const isColumnId = useCallback((id: string) => columns.some((c) => c.id === id), [columns])

  // Элементы этапов (задачи и зеркала) открытой доски, видимые по фильтру
  const visibleItems = (columnId: ID): BoardItem[] => store.boardItems(columnId).filter((i) => matchesFilter(i.card))
  const visibleIdsFromStore = (columnId: ID): ID[] => visibleItems(columnId).map((i) => i.id)
  const itemById = (id: ID): BoardItem | undefined => {
    for (const col of columns) {
      const it = store.boardItems(col.id).find((i) => i.id === id)
      if (it) return it
    }
    return undefined
  }

  const itemsFor = (col: Column): BoardItem[] => {
    if (!localCards) return visibleItems(col.id)
    return (localCards[col.id] ?? []).map(itemById).filter((i): i is BoardItem => !!i)
  }

  // Карточки: сначала точное попадание указателем в карточку, потом в колонку,
  // иначе ближайший угол.
  const collisionDetection: CollisionDetection = useCallback((args) => {
    const cardContainers = args.droppableContainers.filter((c) => c.data.current?.type === 'card')
    const withinCards = pointerWithin({ ...args, droppableContainers: cardContainers })
    if (withinCards.length > 0) return withinCards
    const columnContainers = args.droppableContainers.filter((c) => c.data.current?.type === 'column')
    const withinColumns = pointerWithin({ ...args, droppableContainers: columnContainers })
    if (withinColumns.length > 0) return withinColumns
    return closestCorners({
      ...args,
      droppableContainers: args.droppableContainers.filter(
        (c) => c.data.current?.type === 'card' || c.data.current?.type === 'column',
      ),
    })
  }, [])

  const handleDragStart = ({ active }: DragStartEvent) => {
    if (active.data.current?.type === 'card') {
      setActiveCardId(String(active.id))
      const snapshot: CardsByCol = {}
      for (const col of columns) snapshot[col.id] = visibleIdsFromStore(col.id)
      setLocalCards(snapshot)
    }
  }

  // Перенос карточки между колонками — только в локальном состоянии
  const handleDragOver = ({ active, over }: DragOverEvent) => {
    if (active.data.current?.type !== 'card' || !over) return
    const activeId = String(active.id)
    const overId = String(over.id)
    if (activeId === overId) return
    setLocalCards((prev) => {
      if (!prev) return prev
      const fromCol = findColumnOf(prev, activeId)
      const toCol = isColumnId(overId) ? overId : findColumnOf(prev, overId)
      if (!fromCol || !toCol || fromCol === toCol) return prev
      const fromList = prev[fromCol].filter((id) => id !== activeId)
      const toList = [...(prev[toCol] ?? [])]
      let insertAt = toList.length
      if (!isColumnId(overId)) {
        const overIndex = toList.indexOf(overId)
        if (overIndex >= 0) {
          const activeRect = active.rect.current.translated
          const below = activeRect ? activeRect.top > over.rect.top + over.rect.height : false
          insertAt = overIndex + (below ? 1 : 0)
        }
      }
      toList.splice(insertAt, 0, activeId)
      return { ...prev, [fromCol]: fromList, [toCol]: toList }
    })
  }

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    suppressClickRef.current = true
    window.setTimeout(() => {
      suppressClickRef.current = false
    }, 0)

    if (active.data.current?.type !== 'card') return
    const local = localCards
    setActiveCardId(null)
    setLocalCards(null)
    if (!local || !over) return

    const activeId = String(active.id)
    const overId = String(over.id)
    const destColId = isColumnId(overId) ? overId : findColumnOf(local, overId)
    if (!destColId) return
    const destCol = columns.find((c) => c.id === destColId)
    const item = itemById(activeId)
    if (!destCol || !item) return
    const fromColId = item.mirror ? item.mirror.columnId : item.card.columnId

    // Целевая позиция среди ВИДИМЫХ карточек (семантика arrayMove)
    const list = local[destColId] ?? []
    let visIndex: number
    if (!isColumnId(overId) && overId !== activeId) {
      visIndex = list.indexOf(overId)
      if (visIndex < 0) visIndex = list.length
    } else {
      visIndex = list.includes(activeId) ? list.indexOf(activeId) : list.length
    }
    const without = list.filter((id) => id !== activeId)
    const finalVisible = [...without]
    finalVisible.splice(Math.max(0, Math.min(visIndex, without.length)), 0, activeId)

    // Перевод видимого индекса в индекс полного списка колонки
    // (фильтр по участникам может скрывать часть карточек): вставляем
    // перед ближайшей видимой карточкой, следующей за перетащенной.
    const fullWithout = destCol.cardIds.filter((id) => id !== activeId)
    const pos = finalVisible.indexOf(activeId)
    const nextVisible = finalVisible.slice(pos + 1).find((id) => fullWithout.includes(id))
    let toIndex = nextVisible !== undefined ? fullWithout.indexOf(nextVisible) : fullWithout.length
    if (toIndex < 0) toIndex = fullWithout.length

    // Ничего не изменилось — не трогаем store
    if (fromColId === destColId) {
      const after = [...fullWithout]
      after.splice(toIndex, 0, activeId)
      const before = destCol.cardIds
      if (after.length === before.length && after.every((id, i) => id === before[i])) return
    }

    store.moveCard(activeId, destColId, toIndex)
  }


  const handleDragCancel = () => {
    setActiveCardId(null)
    setLocalCards(null)
  }

  return {
    activeCardId,
    activeItem: activeCardId ? itemById(activeCardId) : undefined,
    suppressClickRef,
    itemsFor,
    dndProps: {
      sensors,
      collisionDetection,
      onDragStart: handleDragStart,
      onDragOver: handleDragOver,
      onDragEnd: handleDragEnd,
      onDragCancel: handleDragCancel,
    },
  }
}
