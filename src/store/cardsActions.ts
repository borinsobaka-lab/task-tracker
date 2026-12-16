// Карточки: поля, чек-лист, комментарии, календарь, зависимости, вложения.

import type { BoardData, Card, Column, ID } from '../types'
import { produce } from 'immer'
import { nextOccurrence } from '../recurrence'
import { clamp, hasContent, nowISO, toDateKey, uid } from '../utils'
import { AUTO_ARCHIVE_DAYS, inTrash } from '../merge'
import { MAX_DONE_INSTANCES, makeInstance, applySharedToInstances, SERIES_SHARED_KEYS, isTaskSeries, isTimeSeries, syncTaskSeriesFromCard } from './seriesSync'
import { backTarget, settleMirror } from '../automation'
import { touch, pushComment, editComment, dropComment } from './helpers'
import type { StoreCtx } from './context'
import type { CardActions } from './types'

export function cardsActions(ctx: StoreCtx): CardActions {
  const { engine, snap, data, identity } = ctx
  return {
    addCard: (columnId, title) => {
      const id = uid()
      engine.update((d) => {
        const col = d.columns.find((c) => c.id === columnId && !c.deleted)
        if (!col) return
        const ts = nowISO()
        d.cards[id] = {
          id,
          title: title.trim() || 'Без названия',
          description: '',
          columnId,
          assigneeIds: [],
          checklist: [],
          attachments: [],
          boardId: col.boardId,
          ...(identity ? { createdBy: identity.id } : {}),
          createdAt: ts,
          updatedAt: ts,
        }
        col.cardIds.push(id)
        touch(col)
      })
      return id
    },
    copyCard: (id) => {
      const src = data.cards[id]
      if (!src || src.deleted) return undefined
      const copyId = uid()
      engine.update((d) => {
        const col = d.columns.find((c) => c.id === src.columnId && !c.deleted)
        const ts = nowISO()
        d.cards[copyId] = {
          id: copyId,
          title: src.title,
          ...(src.kind ? { kind: src.kind } : {}),
          ...(src.meetingUrl ? { meetingUrl: src.meetingUrl } : {}),
          ...(src.color ? { color: src.color } : {}),
          boardId: src.boardId,
          description: src.description,
          columnId: col ? col.id : src.columnId,
          assigneeIds: [...src.assigneeIds],
          ...(src.labelIds?.length ? { labelIds: [...src.labelIds] } : {}),
          checklist: src.checklist.map((i) => ({ ...i, id: uid() })),
          attachments: [],
          ...(src.date ? { date: src.date } : {}),
          ...(src.endDate ? { endDate: src.endDate } : {}),
          ...(src.start ? { start: src.start } : {}),
          ...(src.durationMin ? { durationMin: src.durationMin } : {}),
          ...(identity ? { createdBy: identity.id } : {}),
          createdAt: ts,
          updatedAt: ts,
        }
        if (col) {
          const at = col.cardIds.indexOf(id)
          col.cardIds.splice(at >= 0 ? at + 1 : col.cardIds.length, 0, copyId)
          touch(col)
        }
      })
      return copyId
    },
    updateCard: (id, patch) =>
      engine.update((d) => {
        const card = d.cards[id]
        if (!card || card.deleted) return
        Object.assign(card, patch)
        touch(card)
        // Повторяющаяся встреча или событие: название/описание/ответственные/ссылка
        // одинаковы у всех экземпляров серии — распространяем правку на серию и остальные.
        if ((card.kind === 'meeting' || card.kind === 'block') && card.seriesId && ('title' in patch || 'description' in patch || 'assigneeIds' in patch || 'meetingUrl' in patch || 'boardId' in patch)) {
          const s = d.series?.[card.seriesId]
          if (s && !s.deleted) {
            s.title = card.title
            s.description = card.description
            s.assigneeIds = [...card.assigneeIds]
            if (card.meetingUrl) s.meetingUrl = card.meetingUrl
            else delete s.meetingUrl
            s.boardId = card.boardId
            touch(s)
            applySharedToInstances(d, s)
          }
        }
        // Цвет повторяющейся задачи/встречи — общий у серии и всех её экземпляров
        if (card.seriesId && 'color' in patch) {
          const s = d.series?.[card.seriesId]
          if (s && !s.deleted) {
            if (card.color) s.color = card.color
            else delete s.color
            touch(s)
            for (const other of Object.values(d.cards)) {
              if (other.seriesId !== s.id || other.deleted || other.id === card.id || other.color === card.color) continue
              if (card.color) other.color = card.color
              else delete other.color
              touch(other)
            }
          }
        }
        // Регулярная задача: правка в календаре уходит в шаблон серии («Повтор»)
        if (card.seriesId && card.kind !== 'meeting' && card.kind !== 'block' && SERIES_SHARED_KEYS.some((k) => k in patch)) {
          syncTaskSeriesFromCard(d, card)
        }
      }),
    deleteCard: (id) =>
      engine.update((d) => {
        const card = d.cards[id]
        if (!card) return
        // Удаление одного экземпляра повторяющейся встречи: запоминаем дату как
        // исключение, иначе автопополнение серии создаст встречу на неё заново.
        const s = card.seriesId ? d.series?.[card.seriesId] : undefined
        if (s && isTimeSeries(s) && !s.deleted && card.date) {
          if (!s.exdates) s.exdates = []
          if (!s.exdates.includes(card.date)) {
            s.exdates.push(card.date)
            touch(s)
          }
        }
        card.deleted = true
        touch(card)
        // В корзину: содержимое хранится 30 дней, задачу можно восстановить.
        // Пустой черновик (ничего не заполнено) удаляем сразу насовсем.
        if (!isBlank(card)) {
          card.trashedAt = card.updatedAt
          if (identity) card.trashedBy = identity.id
        }
        const col = d.columns.find((c) => c.id === card.columnId)
        if (col) {
          col.cardIds = col.cardIds.filter((x) => x !== id)
          touch(col)
        }
        // Снимаем зависимости, ссылающиеся на удалённую задачу
        for (const other of Object.values(d.cards)) {
          if (other.blockedBy?.includes(id)) {
            other.blockedBy = other.blockedBy.filter((x) => x !== id)
            if (other.blockedBy.length === 0) delete other.blockedBy
            touch(other)
          }
        }
      }),
    restoreCard: (id) =>
      engine.update((d) => {
        const card = d.cards[id]
        if (!card || !inTrash(card)) return
        delete card.deleted
        delete card.trashedAt
        delete card.trashedBy
        touch(card)
        const s = card.seriesId ? d.series?.[card.seriesId] : undefined
        if (card.seriesId && (!s || s.deleted)) delete card.seriesId // серии больше нет — обычная задача
        else if (s && card.date && s.exdates?.includes(card.date)) {
          s.exdates = s.exdates.filter((x) => x !== card.date)
          touch(s)
        }
        if (!card.seriesId && !card.archivedAt) putOnBoard(d, card)
      }),
    purgeTrash: (ids) =>
      engine.update((d) => {
        const list = ids === 'all' ? Object.values(d.cards).filter((c) => inTrash(c) && ctx.cardVisible(c)) : ids.map((x) => d.cards[x])
        for (const card of list) {
          if (!card?.deleted || !card.trashedAt) continue
          // Без отметки корзины надгробие при нормализации урезается до каркаса
          delete card.trashedAt
          delete card.trashedBy
          touch(card)
        }
      }),
    archiveCard: (id) =>
      engine.update((d) => {
        const card = d.cards[id]
        if (card && !card.deleted) archive(d, card, nowISO())
      }),
    unarchiveCard: (id) =>
      engine.update((d) => {
        const card = d.cards[id]
        if (!card || card.deleted || !card.archivedAt) return
        delete card.archivedAt
        touch(card)
        if (!card.seriesId) putOnBoard(d, card)
      }),
    archiveDoneInColumn: (columnId) => {
      let n = 0
      engine.update((d) => {
        const col = d.columns.find((c) => c.id === columnId && !c.deleted)
        if (!col) return
        const ts = nowISO()
        for (const cardId of [...col.cardIds]) {
          const card = d.cards[cardId]
          if (card && !card.deleted && card.done && archive(d, card, ts)) n++
        }
      })
      return n
    },
    autoArchive: () =>
      engine.update((d) => {
        const now = Date.now()
        const ts = nowISO()
        for (const b of d.boards ?? []) {
          const days = b.autoArchiveDays ?? AUTO_ARCHIVE_DAYS
          if (b.deleted || !(days > 0)) continue
          const cols = d.columns.filter((c) => c.boardId === b.id && !c.deleted)
          if (cols.length < 2) continue
          const last = cols[cols.length - 1]
          for (const cardId of [...last.cardIds]) {
            const card = d.cards[cardId]
            if (!card || card.deleted || !card.done || card.archivedAt) continue
            if (now - Date.parse(doneAt(card)) > days * 864e5) archive(d, card, ts)
          }
        }
      }, { quiet: true }),
    moveCard: (id, toColumnId, toIndex) =>
      engine.update((d) => {
        const mirror = d.mirrors?.[id]
        if (mirror) {
          // Зеркало двигается только по этапам своей доски; сама задача не меняется
          const to = d.columns.find((c) => c.id === toColumnId && !c.deleted && c.boardId === mirror.boardId)
          if (mirror.deleted || !to) return
          for (const col of d.columns) {
            if (col.cardIds.includes(id)) {
              col.cardIds = col.cardIds.filter((x) => x !== id)
              touch(col)
            }
          }
          to.cardIds.splice(clamp(toIndex, 0, to.cardIds.length), 0, id)
          mirror.columnId = to.id
          touch(mirror)
          touch(to)
          const task = d.cards[mirror.cardId]
          if (task && !task.deleted) {
            const target = backTarget(d, mirror, to.id)
            if (target) {
              // Обратное соответствие правила: задача переезжает в указанный этап своей доски
              const from = d.columns.find((c) => c.id === task.columnId && c.cardIds.includes(task.id))
              if (from && from.id !== target.id) moveBetween(task, from, target)
              const done = isDoneColumn(d, target)
              if (done !== !!task.done) {
                task.done = done
                if (done) engine.requestCelebrate()
              }
              touch(task)
            } else if (!task.done && isDoneColumn(d, to)) {
              // Зеркало в «Готово» своей доски — задача выполнена и на исходной доске
              // переезжает в её последний этап; зеркало из «Готово» обратно — отметка снимается
              task.done = true
              moveToDone(d, task)
              touch(task)
              engine.requestCelebrate()
            } else if (task.done && !isDoneColumn(d, to)) {
              task.done = false
              moveOutOfDone(d, task)
              touch(task)
            }
            settleMirror(d, mirror)
          }
          return
        }
        const card = d.cards[id]
        const to = d.columns.find((c) => c.id === toColumnId && !c.deleted)
        if (!card || card.deleted || !to) return
        const from = d.columns.find((c) => c.id === card.columnId)
        if (from) {
          from.cardIds = from.cardIds.filter((x) => x !== id)
          if (from.id !== to.id) touch(from)
        }
        // На случай рассинхрона убираем дубликаты
        to.cardIds = to.cardIds.filter((x) => x !== id)
        to.cardIds.splice(clamp(toIndex, 0, to.cardIds.length), 0, id)
        card.columnId = toColumnId
        card.boardId = to.boardId
        // Крайний правый этап доски — всегда «Готово»: перенос туда отмечает задачу
        // выполненной (с конфетти), перенос обратно — снимает отметку
        if (from?.id !== to.id) {
          if (isDoneColumn(d, to)) {
            if (!card.done) {
              card.done = true
              engine.requestCelebrate()
            }
          } else if (card.done && from && isDoneColumn(d, from)) card.done = false
        }
        touch(card)
        touch(to)
      }),
    moveCardToBoard: (id, boardId) =>
      engine.update((d) => {
        const card = d.cards[id]
        if (!card || card.deleted || card.boardId === boardId) return
        const targetCols = d.columns.filter((c) => c.boardId === boardId && !c.deleted)
        if (targetCols.length === 0) return
        const from = d.columns.find((c) => c.id === card.columnId)
        card.boardId = boardId
        delete card.labelIds // метки у каждой доски свои
        if (from && from.cardIds.includes(id)) {
          // Задача лежит на доске — перекладываем в этап новой доски
          const title = from.title.trim().toLowerCase()
          const to = targetCols.find((c) => c.title.trim().toLowerCase() === title) ?? targetCols[0]
          from.cardIds = from.cardIds.filter((x) => x !== id)
          touch(from)
          to.cardIds.push(id)
          touch(to)
          card.columnId = to.id
        } else if (!card.seriesId) {
          card.columnId = targetCols[0].id
        }
        touch(card)
        // Экземпляр повторяющейся задачи/встречи: доска общая для всей серии
        const s = card.seriesId ? d.series?.[card.seriesId] : undefined
        if (s && !s.deleted) {
          s.boardId = boardId
          touch(s)
          for (const c of Object.values(d.cards)) {
            if (c.seriesId === s.id && !c.deleted && c.boardId !== boardId) {
              c.boardId = boardId
              touch(c)
            }
          }
        }
      }),
    setCardDone: (id, done) =>
      engine.update((d) => {
        const card = d.cards[id]
        if (!card || card.deleted) return
        const wasDone = !!card.done
        card.done = done
        if (done && !wasDone) engine.requestCelebrate() // задача выполнена → конфетти
        touch(card)
        if (!done) {
          // Отмена выполнения повторяющейся задачи — «шаг назад»: задача снова
          // становится активной, а автоматически созданный следующий экземпляр
          // (тот, что появился при отметке «выполнено») удаляется.
          if (card.seriesId) {
            for (const c of Object.values(d.cards)) {
              if (c.seriesId === card.seriesId && !c.deleted && !c.done && c.id !== id) {
                c.deleted = true
                touch(c)
              }
            }
          }
          // Сняли отметку с задачи в «Готово» — возвращаем в этап, откуда она пришла
          else if (wasDone) moveOutOfDone(d, card)
          return
        }
        // Выполненная задача переезжает в последний этап своей доски («Готово»)
        if (!card.seriesId) moveToDone(d, card)

        // Экземпляр повторяющейся задачи: не переносим на доску, а порождаем
        // следующий экземпляр и подчищаем старые выполненные.
        if (card.seriesId) {
          const s = d.series?.[card.seriesId]
          if (s && !s.deleted) {
            // Старая серия без шаблона чек-листа: актуальное содержимое — в экземпляре,
            // переносим его в серию, чтобы следующее повторение его унаследовало.
            if (isTaskSeries(s) && s.checklist === undefined) syncTaskSeriesFromCard(d, card)
            const hasActive = Object.values(d.cards).some(
              (c) => c.seriesId === card.seriesId && !c.deleted && !c.done && c.id !== id,
            )
            if (!hasActive) {
              const nextKey = nextOccurrence(card.date ?? toDateKey(new Date()), s.rule)
              if (nextKey) {
                const inst = makeInstance(card.seriesId, s, nextKey, nowISO())
                d.cards[inst.id] = inst
              }
            }
            const completed = Object.values(d.cards)
              .filter((c) => c.seriesId === card.seriesId && !c.deleted && c.done)
              .sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''))
            for (let i = 0; i < completed.length - MAX_DONE_INSTANCES; i++) {
              completed[i].deleted = true
              touch(completed[i])
            }
          }
          return
        }
      }),
    addChecklistItem: (cardId, text) =>
      engine.update((d) => {
        const card = d.cards[cardId]
        if (!card || card.deleted) return
        card.checklist.push({ id: uid(), text: text.trim(), done: false, updatedAt: nowISO() })
        touch(card)
        if (card.seriesId) syncTaskSeriesFromCard(d, card)
      }),
    updateChecklistItem: (cardId, itemId, patch) =>
      engine.update((d) => {
        const card = d.cards[cardId]
        if (!card || card.deleted) return
        const item = card.checklist.find((i) => i.id === itemId)
        if (!item) return
        if (patch.text !== undefined) item.text = patch.text
        if (patch.done !== undefined) item.done = patch.done
        if (patch.assigneeId !== undefined) {
          if (patch.assigneeId) item.assigneeId = patch.assigneeId
          else delete item.assigneeId
        }
        if (patch.date !== undefined) {
          if (patch.date) item.date = patch.date
          else delete item.date
        }
        item.updatedAt = nowISO()
        touch(card)
        // Текст пункта общий у регулярной задачи, галочка — своя у каждого повторения
        if (card.seriesId && 'text' in patch) syncTaskSeriesFromCard(d, card)
      }),
    removeChecklistItem: (cardId, itemId) =>
      engine.update((d) => {
        const card = d.cards[cardId]
        if (!card || card.deleted) return
        card.checklist = card.checklist.filter((i) => i.id !== itemId)
        touch(card)
        if (card.seriesId) syncTaskSeriesFromCard(d, card)
      }),
    addComment: (cardId, html, replyToId) =>
      engine.update((d) => {
        const card = d.cards[cardId]
        if (!card || card.deleted) return
        pushComment(card, html, identity, replyToId)
        touch(card)
      }),
    updateComment: (cardId, commentId, html) =>
      engine.update((d) => {
        const card = d.cards[cardId]
        if (card && !card.deleted && editComment(card, commentId, html, identity)) touch(card)
      }),
    removeComment: (cardId, commentId) =>
      engine.update((d) => {
        const card = d.cards[cardId]
        if (card && !card.deleted && dropComment(card, commentId, identity)) touch(card)
      }),
    scheduleCard: (id, date, start, durationMin) =>
      engine.update((d) => {
        const card = d.cards[id]
        if (!card || card.deleted) return
        if (date === null) {
          delete card.date
          delete card.endDate
          delete card.start
          delete card.durationMin
        } else {
          card.date = date
          delete card.endDate // однодневное расписание — снимаем многодневный диапазон
          if (start === null) {
            delete card.start
            delete card.durationMin
          } else if (start !== undefined) {
            card.start = start
            card.durationMin = durationMin ?? card.durationMin ?? 60
          } else if (durationMin !== undefined) {
            card.durationMin = durationMin
          }
        }
        touch(card)
      }),
    setCardSpan: (id, startKey, endKey) =>
      engine.update((d) => {
        const card = d.cards[id]
        if (!card || card.deleted) return
        // Нормализуем порядок дат на всякий случай
        const start = startKey <= endKey ? startKey : endKey
        const end = startKey <= endKey ? endKey : startKey
        card.date = start
        if (end > start) {
          card.endDate = end
          // Многодневная задача — «весь день», без конкретного времени
          delete card.start
          delete card.durationMin
        } else {
          delete card.endDate // однодневная — время (если было) сохраняем
        }
        touch(card)
      }),
    addDependency: (blockerId, blockedId) =>
      engine.update((d) => {
        if (blockerId === blockedId) return
        const blocker = d.cards[blockerId]
        const blocked = d.cards[blockedId]
        if (!blocker || blocker.deleted || !blocked || blocked.deleted) return
        if ((blocked.blockedBy ?? []).includes(blockerId)) return // уже есть
        // Защита от циклов: blocker не должен (транзитивно) зависеть от blocked.
        const stack = [blockerId]
        const seen = new Set<ID>()
        while (stack.length) {
          const cur = stack.pop() as ID
          const c = d.cards[cur]
          if (!c || c.deleted) continue
          for (const pred of c.blockedBy ?? []) {
            if (pred === blockedId) return // ребро замкнуло бы цикл
            if (!seen.has(pred)) {
              seen.add(pred)
              stack.push(pred)
            }
          }
        }
        blocked.blockedBy = [...(blocked.blockedBy ?? []), blockerId]
        touch(blocked)
      }),
    removeDependency: (blockerId, blockedId) =>
      engine.update((d) => {
        const blocked = d.cards[blockedId]
        if (!blocked || !blocked.blockedBy?.includes(blockerId)) return
        blocked.blockedBy = blocked.blockedBy.filter((x) => x !== blockerId)
        if (blocked.blockedBy.length === 0) delete blocked.blockedBy
        touch(blocked)
      }),
    uploadAttachment: async (cardId, file, meta) => {
      const att = { ...(await engine.adapter.uploadAttachment(cardId, file, snap.identityId ?? undefined, meta?.id)) }
      if (meta?.thumb) att.thumb = meta.thumb
      if (meta?.w && meta.h) {
        att.w = meta.w
        att.h = meta.h
      }
      engine.update((d) => {
        const card = d.cards[cardId]
        if (!card || card.deleted) return
        if (card.attachments.some((a) => a.id === att.id)) return
        card.attachments.push(att)
        touch(card)
      })
    },
    removeAttachment: async (cardId, attId) => {
      // Берём метаданные из текущего снапшота (обычный замороженный объект),
      // а НЕ из immer-черновика внутри update — тот отзывается после produce.
      const att = data.cards[cardId]?.attachments.find((a) => a.id === attId)
      engine.update((d) => {
        const card = d.cards[cardId]
        if (!card) return
        card.attachments = card.attachments.filter((a) => a.id !== attId)
        // Надгробие: иначе слияние с версией, где вложение ещё есть, вернёт его
        card.removedAttachmentIds = [...new Set([...(card.removedAttachmentIds ?? []), attId])]
        touch(card)
      })
      if (att) {
        try {
          await engine.adapter.deleteAttachment(att)
        } catch (e) {
          console.warn('Не удалось удалить файл вложения', e)
        }
      }
    },
    attachmentBlob: (att) => engine.adapter.downloadAttachment(att),
    downloadAttachment: async (att) => {
      const blob: Blob = await engine.adapter.downloadAttachment(att)
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = att.name
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 30_000)
    },
  }
}

/** Задача без содержимого (незаполненный черновик) — в корзине ей делать нечего */
function isBlank(card: Card): boolean {
  const title = card.title.trim()
  return (
    (title === '' || title === 'Без названия') &&
    !hasContent(card.description) &&
    card.checklist.length === 0 &&
    card.attachments.length === 0 &&
    !card.comments?.some((c) => !c.deleted)
  )
}

/** Положить задачу в этап её доски: в свой, а если его уже нет — в «Готово» (выполненную) или в первый */
function putOnBoard(d: BoardData, card: Card): void {
  const cols = d.columns.filter((c) => c.boardId === card.boardId && !c.deleted)
  if (cols.length === 0) return // доски нет — задачу пристроит нормализация
  for (const c of cols) if (c.cardIds.includes(card.id)) return
  const to = cols.find((c) => c.id === card.columnId) ?? (card.done && cols.length > 1 ? cols[cols.length - 1] : cols[0])
  to.cardIds.push(card.id)
  card.columnId = to.id
  touch(to)
}

/** Убрать задачу в архив. true — убрана (зеркала и экземпляры повторов не архивируются) */
function archive(d: BoardData, card: Card, ts: string): boolean {
  if (card.archivedAt || card.seriesId || card.kind === 'block') return false
  card.archivedAt = ts
  card.updatedAt = ts
  for (const col of d.columns) {
    if (col.cardIds.includes(card.id)) {
      col.cardIds = col.cardIds.filter((x) => x !== card.id)
      col.updatedAt = ts
    }
  }
  return true
}

/** Когда задачу отметили выполненной: по истории, иначе — по последней правке */
function doneAt(card: Card): string {
  const h = card.history
  if (h) for (let i = h.length - 1; i >= 0; i--) if (h[i].kind === 'done') return h[i].at
  return card.updatedAt
}

/** Этапы доски задачи, если задача лежит на доске */
function boardColumnsOf(d: BoardData, card: Card): { cols: Column[]; from: Column } | null {
  const from = d.columns.find((c) => c.id === card.columnId && !c.deleted && c.cardIds.includes(card.id))
  if (!from) return null
  const cols = d.columns.filter((c) => c.boardId === from.boardId && !c.deleted)
  return cols.length > 1 ? { cols, from } : null
}

function moveBetween(card: Card, from: Column, to: Column): void {
  from.cardIds = from.cardIds.filter((x) => x !== card.id)
  to.cardIds.push(card.id)
  card.columnId = to.id
  touch(from)
  touch(to)
}

function moveToDone(d: BoardData, card: Card): void {
  const b = boardColumnsOf(d, card)
  if (!b) return
  const last = b.cols[b.cols.length - 1]
  if (last.id !== b.from.id) moveBetween(card, b.from, last)
}

/** Из «Готово» — в этап, откуда задачу туда перенесли (по истории), иначе в первый */
function moveOutOfDone(d: BoardData, card: Card): void {
  const b = boardColumnsOf(d, card)
  if (!b || b.from.id !== b.cols[b.cols.length - 1].id) return
  const lastMove = [...(card.history ?? [])].reverse().find((e) => e.kind === 'stage' && e.text?.endsWith(' → ' + b.from.title))
  const prevTitle = lastMove?.text?.split(' → ')[0]?.trim().toLowerCase()
  const to = b.cols.find((c) => c.id !== b.from.id && c.title.trim().toLowerCase() === prevTitle) ?? b.cols[0]
  moveBetween(card, b.from, to)
}

/** Крайний правый этап доски — «Готово» */
function isDoneColumn(d: BoardData, col: Column): boolean {
  const cols = d.columns.filter((c) => c.boardId === col.boardId && !c.deleted)
  return cols.length > 1 && cols[cols.length - 1].id === col.id
}
