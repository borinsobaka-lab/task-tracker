// Слияние двух версий доски (локальной и удалённой) без общей базовой версии.
// Стратегия: для каждой сущности побеждает более поздний updatedAt (LWW),
// удаления — через надгробия (deleted: true). После слияния доска нормализуется:
// каждая живая карточка лежит ровно в одной живой колонке.

import type { Attachment, BoardData, Card, ChecklistItem, Column, Comment, CustomBoard, Member, ID, Mirror, Note, NoteCardLink, Series } from './types'
import { nowISO } from './utils'
import { mergeNotification, pruneNotifications } from './notifications'
import { mergeHistory } from './cardHistory'

const TOMBSTONE_TTL_MS = 45 * 24 * 60 * 60 * 1000
/** Сколько удалённая задача лежит в корзине (потом от неё остаётся каркас-надгробие) */
export const TRASH_TTL_MS = 30 * 24 * 60 * 60 * 1000
/** Через сколько дней выполненные задачи уходят в архив, если у доски не задано иное */
export const AUTO_ARCHIVE_DAYS = 30
/** Сколько хранится статистика фокуса */
const FOCUS_TTL_MS = 366 * 24 * 60 * 60 * 1000

/** Удалённая задача ещё лежит в корзине (её можно восстановить) */
export function inTrash(card: Card, nowMs = Date.now()): boolean {
  if (!card.deleted || !card.trashedAt) return false
  const t = Date.parse(card.trashedAt)
  return !Number.isNaN(t) && nowMs - t < TRASH_TTL_MS
}

function newer<T extends { updatedAt: string }>(a: T, b: T): T {
  return a.updatedAt >= b.updatedAt ? a : b
}

/**
 * Слияние двух версий одной карточки. Скалярные поля (название, описание,
 * дата, исполнители) берём по LWW у более свежей карточки, но вложения и
 * пункты чек-листа сливаем как keyed-коллекции — иначе одновременная правка
 * двумя людьми (один отметил пункт, другой прикрепил файл) молча теряла бы
 * изменения проигравшей стороны.
 */
function mergeCard(a: Card, b: Card): Card {
  let base = newer(a, b)
  // Два надгробия с одной отметкой времени: берём то, что с содержимым корзины
  // (старая версия приложения могла урезать его до каркаса)
  if (a.deleted && b.deleted && a.updatedAt === b.updatedAt && !a.trashedAt && b.trashedAt) base = b
  if (base.deleted) return base // надгробие — сливать нечего
  const other = base === a ? b : a
  return {
    ...base,
    checklist: mergeChecklist(base.checklist, other.checklist),
    ...mergeAttachments(base, other),
    comments: mergeComments(base.comments, other.comments),
    ...((base.history || other.history) ? { history: mergeHistory(base.history, other.history) } : {}),
  }
}

/**
 * Слияние комментариев двух версий карточки как keyed-коллекции: один и тот же
 * комментарий (по id) берём по более свежему updatedAt (правка/удаление-надгробие
 * побеждают старую версию), новые с любой из сторон — добавляем. Так одновременные
 * комментарии двух участников не теряются.
 */
function mergeComments(base: Comment[] | undefined, other: Comment[] | undefined): Comment[] | undefined {
  if (!base && !other) return undefined
  const b = base ?? []
  const o = other ?? []
  const otherById = new Map(o.map((c) => [c.id, c]))
  const result = b.map((bc) => {
    const oc = otherById.get(bc.id)
    if (!oc) return bc
    return oc.updatedAt > bc.updatedAt ? oc : bc
  })
  const baseIds = new Set(b.map((c) => c.id))
  for (const oc of o) if (!baseIds.has(oc.id)) result.push(oc)
  return result
}

function mergeChecklist(base: ChecklistItem[], other: ChecklistItem[]): ChecklistItem[] {
  const otherById = new Map(other.map((i) => [i.id, i]))
  const result = base.map((bi) => {
    const oi = otherById.get(bi.id)
    if (!oi) return bi
    // Один и тот же пункт правили с двух сторон — берём более свежий.
    return (oi.updatedAt ?? '') > (bi.updatedAt ?? '') ? oi : bi
  })
  const baseIds = new Set(base.map((i) => i.id))
  for (const oi of other) if (!baseIds.has(oi.id)) result.push(oi) // добавлен на другой стороне
  return result
}

/** Слияние двух версий заметки: текст — по LWW, вложения объединяем (как у карточек). */
function mergeNote(a: Note, b: Note): Note {
  const base = newer(a, b)
  if (base.deleted) return base
  const other = base === a ? b : a
  const links = mergeNoteLinks(base.cardLinks, other.cardLinks)
  const out: Note = { ...base, ...mergeAttachments(base, other) }
  if (links) out.cardLinks = links
  return out
}

/** Связи заметки с задачами: по каждой задаче побеждает более свежая отметка */
function mergeNoteLinks(a: NoteCardLink[] | undefined, b: NoteCardLink[] | undefined): NoteCardLink[] | undefined {
  if (!a && !b) return undefined
  const byCard = new Map<ID, NoteCardLink>()
  for (const l of [...(a ?? []), ...(b ?? [])]) {
    const cur = byCard.get(l.cardId)
    if (!cur || l.at > cur.at) byCard.set(l.cardId, l)
  }
  return [...byCard.values()]
}

type WithAttachments = { attachments: Attachment[]; removedAttachmentIds?: ID[] }

/** Вложения неизменяемы — объединяем обе стороны, кроме удалённых хоть на одной
 *  из них (надгробия removedAttachmentIds тоже объединяем). */
function mergeAttachments(a: WithAttachments, b: WithAttachments): WithAttachments {
  const removed = new Set([...(a.removedAttachmentIds ?? []), ...(b.removedAttachmentIds ?? [])])
  const byId = new Map<ID, Attachment>()
  for (const x of a.attachments) byId.set(x.id, x)
  for (const x of b.attachments) if (!byId.has(x.id)) byId.set(x.id, x)
  for (const id of removed) byId.delete(id)
  return {
    attachments: [...byId.values()],
    ...(removed.size ? { removedAttachmentIds: [...removed] } : {}),
  }
}

function mergeById<T extends { id: ID; updatedAt: string }>(local: T[], remote: T[]): T[] {
  const remoteMap = new Map(remote.map((e) => [e.id, e]))
  const seen = new Set<ID>()
  const out: T[] = []
  for (const l of local) {
    const r = remoteMap.get(l.id)
    out.push(r ? newer(l, r) : l)
    seen.add(l.id)
  }
  for (const r of remote) {
    if (!seen.has(r.id)) out.push(r)
  }
  return out
}

/** Слияние двух словарей сущностей по id: одна и та же — по более свежему updatedAt (LWW)
 *  или своей функцией слияния двух версий. */
function mergeRecords<T extends { updatedAt: string }>(
  a: Record<ID, T> | undefined,
  b: Record<ID, T> | undefined,
  merge: (l: T, r: T) => T = newer,
): Record<ID, T> {
  const out: Record<ID, T> = {}
  for (const id of new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])) {
    const l = a?.[id]
    const r = b?.[id]
    out[id] = l && r ? merge(l, r) : (l ?? r)!
  }
  return out
}

export function mergeBoards(local: BoardData, remote: BoardData): BoardData {
  const members: Member[] = mergeById(local.members, remote.members)
  const columns: Column[] = mergeById(local.columns, remote.columns)
  // Проекты старых версий: сливаем, чтобы миграция в normalizeBoard превратила их в доски
  type L = BoardData & { projects?: LegacyProject[] }
  const lp = (local as L).projects
  const rp = (remote as L).projects
  const projects = lp || rp ? mergeById(lp ?? [], rp ?? []) : undefined
  const boards: CustomBoard[] = mergeById(local.boards ?? [], remote.boards ?? [])

  const cards: Record<ID, Card> = {}
  const ids = new Set([...Object.keys(local.cards), ...Object.keys(remote.cards)])
  for (const id of ids) {
    const l = local.cards[id]
    const r = remote.cards[id]
    cards[id] = l && r ? mergeCard(l, r) : (l ?? r)
  }

  const series: Record<ID, Series> = {}
  const sids = new Set([...Object.keys(local.series ?? {}), ...Object.keys(remote.series ?? {})])
  for (const id of sids) {
    const l = local.series?.[id]
    const r = remote.series?.[id]
    series[id] = l && r ? newer(l, r) : (l ?? r)!
  }

  const notes: Record<ID, Note> = {}
  const nids = new Set([...Object.keys(local.notes ?? {}), ...Object.keys(remote.notes ?? {})])
  for (const id of nids) {
    const l = local.notes?.[id]
    const r = remote.notes?.[id]
    notes[id] = l && r ? mergeNote(l, r) : (l ?? r)!
  }

  const bgs = mergeRecords(local.boardBackgrounds, remote.boardBackgrounds)
  const mirrors = mergeRecords(local.mirrors, remote.mirrors)
  const notifications = mergeRecords(local.notifications, remote.notifications, mergeNotification)
  const focus = mergeRecords(local.focus, remote.focus)
  const focusLive = mergeRecords(local.focusLive, remote.focusLive)

  return normalizeBoard({
    schemaVersion: 1,
    members,
    columns,
    cards,
    series,
    ...(projects ? { projects } : {}),
    ...((local.boards || remote.boards) ? { boards } : {}),
    ...(Object.keys(bgs).length ? { boardBackgrounds: bgs } : {}),
    notes,
    ...(Object.keys(mirrors).length ? { mirrors } : {}),
    ...(Object.keys(notifications).length ? { notifications } : {}),
    ...(Object.keys(focus).length ? { focus } : {}),
    ...(Object.keys(focusLive).length ? { focusLive } : {}),
    updatedAt: local.updatedAt >= remote.updatedAt ? local.updatedAt : remote.updatedAt,
  })
}

/**
 * Восстанавливает инварианты доски:
 * - в cardIds колонок только живые существующие карточки, без дублей;
 * - при дублях карточка остаётся в колонке из card.columnId (или в первой встреченной);
 * - живые карточки, потерявшие колонку, добавляются в конец своей columnId
 *   (или первой живой колонки);
 * - card.columnId соответствует фактическому расположению;
 * - старые надгробия вычищаются.
 */
export function normalizeBoard(input: BoardData): BoardData {
  const data = ensureBoards(migrateToBoards(input))
  const liveColumns = data.columns.filter((c) => !c.deleted)
  // Задача лежит на доске: живая и не в архиве (архивные в этапах не показываются)
  const isLiveCard = (id: ID) => {
    const c = data.cards[id]
    return !!c && !c.deleted && !c.archivedAt
  }

  const colBoard = new Map(liveColumns.map((c) => [c.id, c.boardId]))
  // Где карточка встречается в cardIds
  const occurrences = new Map<ID, ID[]>()
  for (const col of liveColumns) {
    for (const cardId of col.cardIds) {
      if (!isLiveCard(cardId)) continue
      const list = occurrences.get(cardId) ?? []
      list.push(col.id)
      occurrences.set(cardId, list)
    }
  }

  // Выбираем для каждой карточки одну колонку
  const homeOf = new Map<ID, ID>()
  for (const [cardId, cols] of occurrences) {
    const card = data.cards[cardId]
    const own = cols.filter((id) => colBoard.get(id) === card.boardId)
    if (own.length === 0) continue // лежит в колонке чужой доски — переложим ниже
    homeOf.set(cardId, own.includes(card.columnId) ? card.columnId : own[0])
  }

  // Зеркала задач (автоматизация): живое зеркало живой задачи лежит в своём этапе
  // своей доски; потерявшее этап — в первом этапе доски.
  const mirrorHome = new Map<ID, ID>()
  for (const m of Object.values(data.mirrors ?? {})) {
    if (m.deleted || !isLiveCard(m.cardId)) continue
    const own = liveColumns.filter((c) => c.boardId === m.boardId)
    const home = own.find((c) => c.id === m.columnId) ?? own[0]
    if (home) mirrorHome.set(m.id, home.id)
  }
  const mirrorPlaced = new Set<ID>()

  const columns: Column[] = data.columns.map((col) => {
    if (col.deleted) return { ...col, cardIds: [] }
    const cardIds = col.cardIds.filter((id) => {
      if (mirrorHome.has(id)) {
        if (mirrorHome.get(id) !== col.id || mirrorPlaced.has(id)) return false
        mirrorPlaced.add(id)
        return true
      }
      return isLiveCard(id) && homeOf.get(id) === col.id
    })
    return { ...col, cardIds }
  })
  for (const [id, colId] of mirrorHome) {
    if (mirrorPlaced.has(id)) continue
    const col = columns.find((c) => c.id === colId)!
    col.cardIds = [...col.cardIds, id]
  }

  // Потерянные живые карточки — возвращаем на доску.
  // Экземпляры повторяющихся задач (seriesId) на доске не живут — пропускаем.
  const placed = new Set(homeOf.keys())
  const liveColsAfter = columns.filter((c) => !c.deleted)
  for (const [id, card] of Object.entries(data.cards)) {
    if (card.deleted || card.archivedAt || card.seriesId || placed.has(id)) continue
    const own = liveColsAfter.filter((c) => c.boardId === card.boardId)
    if (own.length === 0) continue
    const target = own.find((c) => c.id === card.columnId) ?? own.find((c) => c.id === `${card.boardId}~${card.columnId}`) ?? own[0]
    target.cardIds = [...target.cardIds, id]
    homeOf.set(id, target.id)
  }

  // Чистка старых надгробий и выравнивание columnId
  const cutoff = Date.now() - TOMBSTONE_TTL_MS
  const cards: Record<ID, Card> = {}
  for (const [id, card] of Object.entries(data.cards)) {
    if (card.deleted) {
      const t = Date.parse(card.updatedAt)
      if (!Number.isNaN(t) && t < cutoff) continue // выкидываем окончательно
      cards[id] = slimTombstone(card)
      continue
    }
    const home = homeOf.get(id)
    cards[id] = home && home !== card.columnId ? { ...card, columnId: home } : card
  }

  const keptColumns = columns.filter((col) => {
    if (!col.deleted) return true
    const t = Date.parse(col.updatedAt)
    return Number.isNaN(t) || t >= cutoff
  })

  const series: Record<ID, Series> = {}
  for (const [id, s] of Object.entries(data.series ?? {})) {
    if (s.deleted) {
      const t = Date.parse(s.updatedAt)
      if (!Number.isNaN(t) && t < cutoff) continue // старое надгробие серии — выкидываем
    }
    series[id] = s.deleted ? slimSeriesTombstone(s) : s
  }

  const notes: Record<ID, Note> = {}
  for (const [id, n] of Object.entries(data.notes ?? {})) {
    if (n.deleted) {
      const t = Date.parse(n.updatedAt)
      if (!Number.isNaN(t) && t < cutoff) continue // старое надгробие заметки — выкидываем
    }
    notes[id] = n
  }

  let mirrors: Record<ID, Mirror> | undefined
  for (const [id, m] of Object.entries(data.mirrors ?? {})) {
    if (m.deleted) {
      const t = Date.parse(m.updatedAt)
      if (!Number.isNaN(t) && t < cutoff) continue
    }
    const home = mirrorHome.get(id)
    ;(mirrors ??= {})[id] = home && home !== m.columnId ? { ...m, columnId: home } : m
  }

  // Поле notes оставляем отсутствующими, если их не было: по их отсутствию SyncEngine
  // узнаёт данные, сохранённые старой версией приложения (та при слиянии теряла поля,
  // которых не знала).
  // Удалённые доски остаются надгробиями навсегда — без иконки (десятки КБ) и настроек
  let boards = data.boards
  if (boards?.some((b) => b.deleted && Object.keys(b).length > 5)) {
    boards = boards.map((b) =>
      b.deleted && Object.keys(b).length > 5 ? { id: b.id, name: b.name, createdAt: b.createdAt, updatedAt: b.updatedAt, deleted: true } : b,
    )
  }

  const result: BoardData = {
    ...data,
    ...(boards ? { boards } : {}),
    columns: keptColumns,
    cards,
    series,
    ...(data.notes ? { notes } : {}),
  }
  if (mirrors) result.mirrors = mirrors
  else delete result.mirrors
  const notifications = pruneNotifications(data.notifications)
  if (notifications && Object.keys(notifications).length) result.notifications = notifications
  else delete result.notifications
  // Отрезки фокуса: старые надгробия и записи старше года — выкидываем
  if (data.focus) {
    const old = Date.now() - FOCUS_TTL_MS
    const focus: BoardData['focus'] = {}
    for (const [id, f] of Object.entries(data.focus)) {
      const t = Date.parse(f.deleted ? f.updatedAt : f.end)
      if (!Number.isNaN(t) && t < (f.deleted ? cutoff : old)) continue
      focus[id] = f
    }
    if (Object.keys(focus).length) result.focus = focus
    else delete result.focus
  }
  // Журнал истории проекта убран из приложения — вычищаем его из старых данных,
  // чтобы не хранить и не тащить при загрузке.
  delete (result as { activity?: unknown }).activity
  // Раздел CRM удалён — его данные из старых версий больше не храним
  delete (result as { crm?: unknown }).crm
  // Приоритеты (матрица Эйзенхауэра) убраны — стираем поле из старых задач и серий
  result.cards = withoutPriority(result.cards)
  if (result.series) result.series = withoutPriority(result.series)
  return result
}

/**
 * Надгробие удалённой задачи нужно только слиянию: «задача id удалена в момент
 * updatedAt». Содержимое (описание, комментарии, история, чек-лист…) больше
 * никто не читает, а надгробия живут 45 дней и ездили бы целиком при каждой
 * загрузке и каждом сохранении доски — поэтому оставляем один каркас.
 */
function slimTombstone(card: Card): Card {
  if (inTrash(card)) return card // в корзине — содержимое нужно для восстановления
  const slim: Card = {
    id: card.id,
    title: '',
    description: '',
    columnId: '',
    boardId: card.boardId,
    assigneeIds: [],
    checklist: [],
    attachments: [],
    createdAt: card.createdAt,
    updatedAt: card.updatedAt,
    deleted: true,
  }
  // Уже каркас — возвращаем тот же объект (без лишних копий при каждой нормализации)
  const keys = Object.keys(card)
  const same =
    keys.length === Object.keys(slim).length &&
    keys.every((k) => {
      const v = (card as unknown as Record<string, unknown>)[k]
      return k in slim && (Array.isArray(v) ? v.length === 0 : v === (slim as unknown as Record<string, unknown>)[k])
    })
  return same ? card : slim
}

/** Надгробие удалённого повтора — тоже только каркас (см. slimTombstone) */
function slimSeriesTombstone(s: Series): Series {
  if (!s.title && !s.description && !s.assigneeIds.length && Object.keys(s).length <= 9) return s
  return {
    id: s.id,
    title: '',
    description: '',
    assigneeIds: [],
    rule: s.rule,
    boardId: s.boardId,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    deleted: true,
  }
}

function withoutPriority<T extends object>(items: Record<string, T>): Record<string, T> {
  if (!Object.values(items).some((x) => 'priority' in x)) return items
  const out: Record<string, T> = {}
  for (const [id, x] of Object.entries(items)) {
    if ('priority' in x) {
      const { priority: _drop, ...rest } = x as T & { priority?: unknown }
      out[id] = rest as T
    } else out[id] = x
  }
  return out
}

/** Поля старых версий данных (проекты, статусы колонок, Telegram) — только для миграции */
interface LegacyProject {
  id: ID
  name: string
  icon?: string
  memberIds?: ID[]
  deleted?: boolean
  createdAt: string
  updatedAt: string
}
type Legacy = { projectId?: ID; role?: string; tgUsername?: string; boardId?: ID }

/** Доска для задач, которые раньше были «личными» (без проекта и без доски) */
export const PERSONAL_BOARD_ID = 'personal'
/** Доска по умолчанию в новой установке */
export const MAIN_BOARD_ID = 'main'

/** Колонки новой доски по умолчанию */
export function defaultColumns(boardId: ID, ts: string, idOf: (i: number) => ID): Column[] {
  return ['Нужно сделать', 'В работе', 'Готово'].map((title, i) => ({
    id: idOf(i),
    title,
    cardIds: [],
    boardId,
    createdAt: ts,
    updatedAt: ts,
  }))
}

/**
 * Переход на модель «только доски» (проектов больше нет, у каждой доски свои этапы):
 * - проект → доска с тем же id, названием, логотипом и участниками;
 * - задача без доски берёт доску своего проекта, иначе — «Личные задачи»
 *   (её видят авторы и исполнители таких задач);
 * - общие колонки копируются в каждую доску (id «<доска>~<колонка>»), задачи
 *   переезжают в копию своей колонки, сами общие колонки удаляются;
 * - статусы колонок (role) и ники Telegram вычищаются.
 * Детерминирована: два устройства, мигрирующие одновременно, получают одни и те же id.
 */
function migrateToBoards(input: BoardData): BoardData {
  const data = input as BoardData & { projects?: LegacyProject[] }
  const cardsAll = Object.values(data.cards) as (Card & Legacy)[]
  const colsAll = data.columns as (Column & Legacy)[]
  const legacy =
    data.projects !== undefined ||
    colsAll.some((c) => (!c.boardId && !c.deleted) || c.role !== undefined) ||
    cardsAll.some((c) => (!c.deleted && !c.boardId) || c.projectId !== undefined) ||
    Object.values(data.series ?? {}).some((x) => (!x.deleted && !x.boardId) || (x as Series & Legacy).projectId !== undefined) ||
    Object.values(data.notes ?? {}).some((n) => (n as Note & Legacy).projectId !== undefined) ||
    data.members.some((m) => (m as Member & Legacy).tgUsername !== undefined)
  if (!legacy) return data
  const ts = nowISO()

  // Доски: свои + из проектов
  const boards: CustomBoard[] = [...(data.boards ?? [])]
  const liveBoard = (id: ID | undefined) => !!id && boards.some((b) => b.id === id && !b.deleted)
  const liveProjects = (data.projects ?? []).filter((p) => !p.deleted)
  for (const p of liveProjects) {
    if (boards.some((b) => b.id === p.id)) continue
    boards.push({
      id: p.id,
      name: p.name?.trim() || 'Проект',
      ...(p.icon ? { icon: p.icon } : {}),
      ...(p.memberIds?.length ? { memberIds: [...p.memberIds] } : {}),
      createdAt: p.createdAt,
      updatedAt: ts,
    })
  }
  const boardFor = (x: { boardId?: ID; projectId?: ID }): ID | undefined =>
    liveBoard(x.boardId) ? x.boardId : liveBoard(x.projectId) ? x.projectId : undefined

  // «Личные задачи» — для задач и серий без доски
  const orphans = [
    ...cardsAll.filter((c) => !c.deleted && !boardFor(c)),
    ...Object.values(data.series ?? {}).filter((x) => !x.deleted && !boardFor(x as Series & Legacy)),
  ] as { assigneeIds: ID[]; createdBy?: ID }[]
  if (orphans.length && !liveBoard(PERSONAL_BOARD_ID)) {
    const active = new Set(data.members.filter((m) => !m.archived).map((m) => m.id))
    const people = new Set<ID>()
    for (const o of orphans) for (const id of [...o.assigneeIds, ...(o.createdBy ? [o.createdBy] : [])]) if (active.has(id)) people.add(id)
    const existing = boards.findIndex((b) => b.id === PERSONAL_BOARD_ID)
    const personal: CustomBoard = {
      id: PERSONAL_BOARD_ID,
      name: 'Личные задачи',
      ...(people.size ? { memberIds: [...people] } : {}),
      createdAt: ts,
      updatedAt: ts,
    }
    if (existing >= 0) boards[existing] = personal
    else boards.push(personal)
  }
  const fallback = liveBoard(PERSONAL_BOARD_ID) ? PERSONAL_BOARD_ID : boards.find((b) => !b.deleted)?.id
  const resolve = (x: { boardId?: ID; projectId?: ID }): ID => boardFor(x) ?? fallback ?? PERSONAL_BOARD_ID

  // Колонки: общие (без доски) копируются в каждую доску, у которой своих нет
  const global = colsAll.filter((c) => !c.boardId && !c.deleted)
  const columns: Column[] = colsAll.map((c) => {
    const { role: _role, ...rest } = c
    void _role
    if (!c.boardId && !c.deleted) return { ...rest, boardId: '', deleted: true, cardIds: [], updatedAt: ts } as Column
    return rest as Column
  })
  const cloneId = (boardId: ID, colId: ID) => `${boardId}~${colId}`
  if (global.length) {
    for (const b of boards) {
      if (b.deleted) continue
      if (columns.some((c) => c.boardId === b.id && !c.deleted)) continue
      for (const g of global) {
        const id = cloneId(b.id, g.id)
        const at = columns.findIndex((c) => c.id === id)
        const col: Column = { id, title: g.title, cardIds: [], boardId: b.id, ...(g.color ? { color: g.color } : {}), createdAt: ts, updatedAt: ts }
        if (at >= 0) columns[at] = col
        else columns.push(col)
      }
    }
  }

  // Задачи — на свою доску, в копию своей колонки (порядок — как в общей колонке)
  const cards: Record<ID, Card> = {}
  for (const [id, c] of Object.entries(data.cards) as [ID, Card & Legacy][]) {
    const { projectId: _p, ...rest } = c
    void _p
    if (c.deleted) {
      cards[id] = { ...rest, boardId: c.boardId ?? '' } as Card
      continue
    }
    const boardId = resolve(c)
    const moved = boardId !== c.boardId || _p !== undefined
    cards[id] = { ...rest, boardId, ...(moved ? { updatedAt: ts } : {}) } as Card
  }
  for (const g of global) {
    for (const cardId of g.cardIds) {
      const card = cards[cardId]
      if (!card || card.deleted) continue
      const target = columns.find((c) => c.id === cloneId(card.boardId, g.id) && !c.deleted)
      if (!target) continue
      if (!target.cardIds.includes(cardId)) target.cardIds = [...target.cardIds, cardId]
      cards[cardId] = { ...card, columnId: target.id, updatedAt: ts }
    }
  }
  // Задачи вне колонок (экземпляры серий) — тоже в копию своей колонки
  for (const [id, card] of Object.entries(cards)) {
    if (card.deleted || !global.some((g) => g.id === card.columnId)) continue
    const target = columns.find((c) => c.id === cloneId(card.boardId, card.columnId))
    if (target) cards[id] = { ...card, columnId: target.id }
  }

  const series: Record<ID, Series> = {}
  for (const [id, x] of Object.entries(data.series ?? {}) as [ID, Series & Legacy][]) {
    const { projectId: _p, ...rest } = x
    void _p
    series[id] = { ...rest, boardId: x.deleted ? x.boardId ?? '' : resolve(x) } as Series
  }

  const notes: Record<ID, Note> = {}
  for (const [id, n] of Object.entries(data.notes ?? {}) as [ID, Note & Legacy][]) {
    const { projectId: _p, ...rest } = n
    void _p
    const boardId = n.boardId ?? (liveBoard(_p) ? _p : undefined)
    notes[id] = { ...rest, ...(boardId ? { boardId } : {}) } as Note
  }

  const members = data.members.map((m) => {
    const { tgUsername: _t, ...rest } = m as Member & Legacy
    void _t
    const f = rest.filters as { members?: ID[]; projects?: ID[]; boards?: ID[] } | undefined
    if (f && f.projects) {
      const { projects, ...keep } = f
      return { ...rest, filters: { ...keep, ...(projects.length ? { boards: projects.filter(liveBoard) } : {}) } }
    }
    return rest
  })

  const out: BoardData & { projects?: unknown } = {
    ...data,
    members,
    boards,
    columns,
    cards,
    series,
    ...(data.notes ? { notes } : {}),
  }
  delete out.projects
  return out
}

/**
 * Инварианты «каждая задача — на живой доске, каждая доска — со своими колонками».
 * Задача с пропавшей доской переезжает на запасную; доска без колонок получает
 * колонки по умолчанию (иначе в неё некуда положить задачу).
 */
function ensureBoards(data: BoardData): BoardData {
  let boards = data.boards ?? []
  let columns = data.columns
  const ts = nowISO()
  if (!boards.some((b) => !b.deleted)) {
    boards = [...boards.filter((b) => b.id !== MAIN_BOARD_ID), { id: MAIN_BOARD_ID, name: 'Моя доска', createdAt: ts, updatedAt: ts }]
  }
  const live = boards.filter((b) => !b.deleted)
  const liveIds = new Set(live.map((b) => b.id))
  const fallback = liveIds.has(PERSONAL_BOARD_ID) ? PERSONAL_BOARD_ID : live[0].id
  let cards = data.cards
  const needCols = new Set<ID>()
  for (const [id, c] of Object.entries(data.cards)) {
    if (c.deleted || liveIds.has(c.boardId)) continue
    if (cards === data.cards) cards = { ...data.cards }
    cards[id] = { ...c, boardId: fallback, updatedAt: ts }
  }
  for (const c of Object.values(cards)) if (!c.deleted) needCols.add(c.boardId)
  for (const b of live) {
    if (!needCols.has(b.id) && b.id !== MAIN_BOARD_ID) continue
    if (columns.some((c) => c.boardId === b.id && !c.deleted)) continue
    columns = [...columns, ...defaultColumns(b.id, ts, (i) => `${b.id}~default-${i}`)]
  }
  if (boards === data.boards && columns === data.columns && cards === data.cards) return data
  return { ...data, boards, columns, cards }
}

export function emptyBoard(): BoardData {
  const ts = nowISO()
  return {
    schemaVersion: 1,
    members: [],
    boards: [{ id: MAIN_BOARD_ID, name: 'Моя доска', createdAt: ts, updatedAt: ts }],
    columns: defaultColumns(MAIN_BOARD_ID, ts, (i) => `${MAIN_BOARD_ID}~default-${i}`),
    cards: {},
    series: {},
    notes: {},
    updatedAt: ts,
  }
}
