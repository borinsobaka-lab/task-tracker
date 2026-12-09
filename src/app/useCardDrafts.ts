// Открытая карточка и черновики: задача, созданная кнопкой «+» или кликом по
// календарю, открывается с пустым заголовком; если её так и не заполнили —
// удаляем при закрытии.

import { useRef, useState } from 'react'
import type { BoardStore } from '../store'
import type { Card, EisenhowerQuadrant, ID } from '../types'
import { hasContent } from '../utils'

/** Пустой черновик задачи (ничего не заполнено) — такой при закрытии удаляем. */
export function isEmptyDraft(card: Card): boolean {
  const title = card.title.trim()
  const titleEmpty = title === '' || title === 'Без названия'
  const liveComments = card.comments ? card.comments.filter((c) => !c.deleted).length : 0
  return (
    titleEmpty &&
    !hasContent(card.description) &&
    card.checklist.length === 0 &&
    card.attachments.length === 0 &&
    liveComments === 0 &&
    card.assigneeIds.length === 0 &&
    // Дату не проверяем: черновик, созданный кликом по календарю, получает дату
    // автоматически — без названия и прочего содержимого он всё равно «пустой».
    !card.priority &&
    // Пустой черновик встречи тоже удаляем (тип задача/встреча не важен). Но если
    // встречу успели сделать повторяющейся (появился seriesId) — это уже не черновик.
    !card.seriesId &&
    !card.meetingUrl
  )
}

export interface DraftOptions {
  priority?: EisenhowerQuadrant
  /** Сразу поставить дату/время (клик по календарю) */
  schedule?: { date: string; start: string | null }
}

export function useCardDrafts(store: BoardStore | null) {
  const [selectedCardId, setSelectedCardId] = useState<ID | null>(null)
  const draftIdRef = useRef<ID | null>(null)
  // Свежий store — чтобы после закрытия увидеть досохранённые название/описание
  const storeRef = useRef(store)
  storeRef.current = store

  /** Новая задача-черновик в первом этапе доски; открывается сразу. false — у доски нет этапов */
  const createDraft = (boardId: ID, opts: DraftOptions = {}): boolean => {
    if (!store) return false
    const col = store.columnsOf(boardId)[0]
    if (!col) return false
    const id = store.addCard(col.id, '')
    if (opts.priority) store.updateCard(id, { priority: opts.priority })
    const s = opts.schedule
    if (s) {
      if (s.start) store.scheduleCard(id, s.date, s.start, 60)
      else store.scheduleCard(id, s.date, null)
    }
    draftIdRef.current = id
    setSelectedCardId(id)
    return true
  }

  // Закрытие карточки. Если это был пустой черновик — не оставляем его.
  const closeCard = () => {
    const id = selectedCardId
    setSelectedCardId(null)
    if (id && id === draftIdRef.current) {
      draftIdRef.current = null
      // Небольшая задержка — чтобы модалка успела досохранить название/описание при закрытии.
      setTimeout(() => {
        const s = storeRef.current
        const card = s?.card(id)
        if (s && card && isEmptyDraft(card)) s.deleteCard(id)
      }, 60)
    }
  }

  return { selectedCardId, openCard: setSelectedCardId, createDraft, closeCard }
}
