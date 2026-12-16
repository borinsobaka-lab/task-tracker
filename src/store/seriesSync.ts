// Повторяющиеся задачи и встречи: генерация экземпляров серии и
// синхронизация общих полей между шаблоном серии и экземплярами.

import type { BoardData, Card, ChecklistItem, ID, Series } from '../types'
import { dateMatchesRule, firstOccurrence, nextOccurrence } from '../recurrence'
import { nowISO, toDateKey } from '../utils'
import { touch } from './helpers'

export const MAX_DONE_INSTANCES = 8 // сколько выполненных экземпляров серии храним
export const MEETING_WINDOW = 8 // сколько ближайших экземпляров повторяющейся встречи держим готовыми
export const MEETING_MAX_PAST = 4 // сколько прошедших встреч серии храним

export function makeInstance(seriesId: ID, s: Series, dateKey: string, ts: string): Card {
  const c: Card = {
    // Детерминированный id (серия + дата): два устройства, независимо создавшие
    // экземпляр на одну и ту же дату, дадут ОДИН id и сольются в одну карточку при
    // синхронизации — без дублей.
    id: `${seriesId}:${dateKey}`,
    seriesId,
    title: s.title,
    description: s.description,
    columnId: '',
    assigneeIds: [...s.assigneeIds],
    checklist: [],
    attachments: [],
    date: dateKey,
    boardId: s.boardId,
    createdAt: ts,
    updatedAt: ts,
  }
  if (s.createdBy) c.createdBy = s.createdBy
  if (s.color) c.color = s.color
  if (s.kind === 'block') c.kind = 'block'
  if (!isTimeSeries(s)) {
    // Чек-лист регулярной задачи — из шаблона; галочки новое повторение
    // начинает со снятыми. id пунктов те же, что в шаблоне, — по ним сверяем правки.
    if (s.checklist) c.checklist = s.checklist.map((i) => ({ id: i.id, text: i.text, done: false, updatedAt: ts }))
  }
  if (s.kind === 'meeting') {
    c.kind = 'meeting'
    if (s.meetingUrl) c.meetingUrl = s.meetingUrl
  }
  if (s.start) {
    c.start = s.start
    c.durationMin = s.durationMin ?? 60
  }
  return c
}

/** Серия «по времени»: встречи и события (kind 'block') не выполняются — их
 *  ближайшие повторения заранее лежат в календаре. У задач следующее повторение
 *  появляется, когда выполнили текущее. */
export function isTimeSeries(s: Series | undefined): boolean {
  return !!s && (s.kind === 'meeting' || s.kind === 'block')
}

/**
 * Пополняет серию-встречу (или серию событий) будущими экземплярами до окна
 * MEETING_WINDOW и подчищает старые прошедшие. Работает по времени (не «выполняются»).
 */
export function topUpMeetingSeries(d: BoardData, s: Series): void {
  if (s.deleted || !isTimeSeries(s)) return
  const today = toDateKey(new Date())
  const own = () => Object.values(d.cards).filter((c) => c.seriesId === s.id && !c.deleted)
  // Правило могло измениться (например, поменяли дни недели) — удаляем будущие
  // экземпляры, которые больше не попадают под текущее правило, чтобы они не «зависали».
  for (const c of own()) {
    if (c.date && c.date >= today && !dateMatchesRule(c.date, s.rule)) {
      c.deleted = true
      touch(c)
    }
  }
  const dates = new Set(own().map((c) => c.date).filter(Boolean) as string[])
  const ex = new Set(s.exdates ?? []) // даты, удалённые пользователем по одной — не пересоздаём
  // Идём по ближайшим MEETING_WINDOW датам ПО ПОРЯДКУ (по всем дням правила —
  // и понедельникам, и четвергам, и всем числам месяца) и досоздаём недостающие.
  // Важно перебирать по порядку, а не «добивать до количества»: иначе при
  // добавлении дня недели окно уже занято старыми датами и новые не появляются.
  let key = firstOccurrence(today, s.rule)
  let count = 0
  let guard = 0
  while (key && count < MEETING_WINDOW && guard++ < 400) {
    if (!dates.has(key) && !ex.has(key)) {
      const inst = makeInstance(s.id, s, key, nowISO())
      d.cards[inst.id] = inst
      dates.add(key)
    }
    count++
    key = nextOccurrence(key, s.rule)
  }
  // Приводим «шапку» будущих экземпляров к шаблону серии (на случай, если они
  // разошлись — например, старые экземпляры остались без названия).
  applySharedToInstances(d, s, today)
  const past = own()
    .filter((c) => (c.date ?? '') < today)
    .sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''))
  for (let i = 0; i < past.length - MEETING_MAX_PAST; i++) {
    past[i].deleted = true
    touch(past[i])
  }
}

/**
 * Приводит общие поля (название, описание, ответственные, ссылка на созвон) всех
 * живых экземпляров серии-встречи к шаблону серии — у одной встречи «шапка»
 * одинакова везде. sinceKey — синхронизировать только начиная с этой даты.
 * Время и дату не трогаем: они у каждого экземпляра свои.
 */
export function applySharedToInstances(d: BoardData, s: Series, sinceKey = ''): void {
  for (const c of Object.values(d.cards)) {
    if (c.seriesId !== s.id || c.deleted) continue
    if (sinceKey && (c.date ?? '') < sinceKey) continue
    let ch = false
    if (c.title !== s.title) {
      c.title = s.title
      ch = true
    }
    if (c.description !== s.description) {
      c.description = s.description
      ch = true
    }
    if (c.assigneeIds.join(',') !== s.assigneeIds.join(',')) {
      c.assigneeIds = [...s.assigneeIds]
      ch = true
    }
    if ((s.meetingUrl ?? '') !== (c.meetingUrl ?? '')) {
      if (s.meetingUrl) c.meetingUrl = s.meetingUrl
      else delete c.meetingUrl
      ch = true
    }
    if (s.boardId && s.boardId !== c.boardId) {
      c.boardId = s.boardId
      ch = true
    }
    if ((s.color ?? '') !== (c.color ?? '')) {
      if (s.color) c.color = s.color
      else delete c.color
      ch = true
    }
    if (ch) touch(c)
  }
}

// ---------- Регулярные задачи: шаблон серии ⇄ экземпляры в календаре ----------
// Название, описание, ответственные, доска, приоритет и пункты чек-листа у серии
// и её невыполненных экземпляров одинаковы: правка в «Повторе» уходит в задачу в
// календаре, а правка задачи в календаре — в серию (и в остальные активные
// экземпляры). У каждого повторения свои только дата, время, отметка «выполнено»,
// галочки чек-листа, комментарии и вложения. Выполненные повторения — история,
// их не переписываем.

export const SERIES_SHARED_KEYS = ['title', 'description', 'assigneeIds', 'boardId', 'checklist'] as const

export function isTaskSeries(s: Series | undefined): s is Series {
  return !!s && !s.deleted && !isTimeSeries(s)
}

/** Чек-лист экземпляра → шаблон серии (без отметок). */
export function checklistTemplate(list: ChecklistItem[]): ChecklistItem[] {
  return list.map((i) => ({ id: i.id, text: i.text, done: false, updatedAt: i.updatedAt }))
}

/** Пункты шаблона с сохранением галочек экземпляра (по id пункта). */
export function mergeChecklist(tpl: ChecklistItem[], cur: ChecklistItem[], ts: string): ChecklistItem[] {
  const byId = new Map(cur.map((i) => [i.id, i]))
  return tpl.map((t) => {
    const c = byId.get(t.id)
    if (!c) return { id: t.id, text: t.text, done: false, updatedAt: ts }
    return c.text === t.text ? c : { ...c, text: t.text, updatedAt: ts }
  })
}

export const checklistKey = (list: ChecklistItem[]): string => JSON.stringify(list.map((i) => [i.id, i.text, !!i.done]))

/**
 * Старые серии не хранили чек-лист — они жили только в экземпляре.
 * Перед первой синхронизацией переносим их в шаблон из активного экземпляра,
 * чтобы правка в «Повторе» их не стёрла.
 */
export function adoptLegacyTemplate(d: BoardData, s: Series): void {
  if (isTimeSeries(s) || s.checklist !== undefined) return
  const insts = Object.values(d.cards)
    .filter((c) => c.seriesId === s.id && !c.deleted)
    .sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''))
  const src = insts.filter((c) => !c.done).pop() ?? insts.pop()
  s.checklist = src ? checklistTemplate(src.checklist) : []
  touch(s)
}

/** Общие поля серии → в её живые невыполненные экземпляры (кроме exceptId). */
export function applySeriesToTaskInstances(d: BoardData, s: Series, exceptId?: ID): void {
  const ts = nowISO()
  for (const c of Object.values(d.cards)) {
    if (c.seriesId !== s.id || c.deleted || c.done || c.id === exceptId) continue
    let ch = false
    if (c.title !== s.title) {
      c.title = s.title
      ch = true
    }
    if (c.description !== s.description) {
      c.description = s.description
      ch = true
    }
    if (c.assigneeIds.join(',') !== s.assigneeIds.join(',')) {
      c.assigneeIds = [...s.assigneeIds]
      ch = true
    }
    if (s.boardId && s.boardId !== c.boardId) {
      c.boardId = s.boardId
      ch = true
    }
    if (s.checklist) {
      const merged = mergeChecklist(s.checklist, c.checklist, ts)
      if (checklistKey(merged) !== checklistKey(c.checklist)) {
        c.checklist = merged
        ch = true
      }
    }
    if (ch) touch(c)
  }
}

/** Правка экземпляра регулярной задачи (в календаре) → в серию и её остальные активные экземпляры. */
export function syncTaskSeriesFromCard(d: BoardData, card: Card): void {
  const s = card.seriesId ? d.series?.[card.seriesId] : undefined
  if (!isTaskSeries(s) || (card.kind && card.kind !== 'task')) return
  s.title = card.title
  s.description = card.description
  s.assigneeIds = [...card.assigneeIds]
  s.boardId = card.boardId
  s.checklist = checklistTemplate(card.checklist)
  touch(s)
  applySeriesToTaskInstances(d, s, card.id)
}
