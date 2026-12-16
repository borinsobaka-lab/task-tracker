// Доступ участника к данным на сервере (воркер входа по почте, прокси /gh):
//  • viewForMember — что участник получает вместо board.json: только доски, которые
//    он видит (закрытую доску видят отмеченные участники и её создатель), их этапы,
//    задачи, серии, зеркала и заметки; блоки времени и личные заметки — только свои;
//    уведомления — только свои; отрезки фокуса — свои и по видимым задачам;
//    у других участников не видны почта и личные настройки;
//  • mergeFromMember — как сохранить присланную им копию: всё, чего он не видит,
//    остаётся как на сервере; изменения чужих досок, их задач и т. п. отбрасываются;
//    в списке участников он может менять только собственную запись (не почту и не архив).
// Правила видимости — те же, что в приложении (src/store/context.ts).

import type { BoardData, Card, Column, CustomBoard, ID, Member, Note, Series } from './types'
import { MAIN_BOARD_ID } from './merge'

interface Access {
  board: (id: ID | undefined) => boolean
  card: (c: Card) => boolean
  note: (n: Note) => boolean
}

function accessOf(data: BoardData, me: ID): Access {
  const visibleBoards = new Set(
    (data.boards ?? [])
      .filter((b) => !b.deleted && (!b.memberIds?.length || b.memberIds.includes(me) || b.createdBy === me))
      .map((b) => b.id),
  )
  const board = (id: ID | undefined) => !!id && visibleBoards.has(id)
  return {
    board,
    card: (c) => (c.kind === 'block' ? !c.createdBy || c.createdBy === me : board(c.boardId)),
    note: (n) => (n.boardId ? board(n.boardId) : !n.authorId || n.authorId === me),
  }
}

const filterRecord = <T>(rec: Record<ID, T> | undefined, keep: (v: T) => boolean): Record<ID, T> | undefined => {
  if (!rec) return undefined
  const out: Record<ID, T> = {}
  for (const [id, v] of Object.entries(rec)) if (keep(v)) out[id] = v
  return out
}

/** Копия данных, которую видит участник me */
export function viewForMember(data: BoardData, me: ID): BoardData {
  const a = accessOf(data, me)
  const cards = filterRecord(data.cards, a.card) ?? {}
  const mirrors = filterRecord(data.mirrors, (m) => a.board(m.boardId) && !!cards[m.cardId])
  const out: BoardData = {
    ...data,
    // Чужие записи — без почты и личных настроек
    members: data.members.map((m) => {
      if (m.id === me) return m
      const { email: _e, filters: _f, digest: _d, focus: _fo, ...rest } = m
      return rest as Member
    }),
    boards: (data.boards ?? []).filter((b) => a.board(b.id)),
    columns: data.columns.filter((c) => a.board(c.boardId)),
    cards,
    // Серия событий (kind 'block') личная, как и сами события
    series: filterRecord(data.series, (s) => (s.kind === 'block' ? !s.createdBy || s.createdBy === me : a.board(s.boardId))),
    notes: filterRecord(data.notes, a.note),
    mirrors,
    notifications: filterRecord(data.notifications, (n) => (n.recipientIds.includes(me) || n.actorId === me) && (!data.cards[n.cardId] || a.card(data.cards[n.cardId]))),
    focus: filterRecord(data.focus, (f) => f.memberId === me || (!!f.cardId && !!cards[f.cardId])),
  }
  // Таймер — только свой
  if (data.focusLive) out.focusLive = data.focusLive[me] ? { [me]: data.focusLive[me] } : {}
  if (data.boardBackgrounds) {
    out.boardBackgrounds = Object.fromEntries(Object.entries(data.boardBackgrounds).filter(([k]) => !/^[bp]:/.test(k) || a.board(k.slice(2))))
  }
  for (const k of ['series', 'notes', 'mirrors', 'notifications', 'focus', 'boardBackgrounds'] as const) {
    if (data[k] === undefined) delete out[k]
  }
  return out
}

/** Видит ли участник вложение по пути attachments/<id задачи или заметки>/… */
export function attachmentVisible(data: BoardData, me: ID, ownerId: ID): boolean {
  const a = accessOf(data, me)
  const card = data.cards[ownerId]
  if (card) return a.card(card)
  const note = data.notes?.[ownerId]
  if (note) return a.note(note)
  return true // ещё не сохранённый черновик — загрузка идёт раньше сохранения задачи
}

/** Поля своей записи участника, которые он может менять сам */
const SELF_FIELDS: (keyof Member)[] = ['name', 'color', 'avatar', 'sleepUntil', 'filters', 'starredBoards', 'digest', 'focus', 'activityZones', 'updatedAt']

/**
 * Сохранение копии участника me: client — то, что он прислал (его вид данных после
 * правок), real — текущий board.json. Возвращает новый board.json.
 */
export function mergeFromMember(real: BoardData, client: BoardData, me: ID): BoardData {
  const a = accessOf(real, me)
  // Новые доски участника (их ещё нет на сервере) — видны ему как создателю
  const realBoardIds = new Set((real.boards ?? []).map((b) => b.id))
  // «Моя доска», которую приложение заводит само, когда участнику не видно ни одной
  // доски, — не его доска: сохранять её (общей для всех) нельзя
  const newBoards = (client.boards ?? []).filter((b) => !realBoardIds.has(b.id) && b.id !== MAIN_BOARD_ID).map((b) => ({ ...b, createdBy: me }))
  const mine = new Set(newBoards.map((b) => b.id))
  const boardOk = (id: ID | undefined) => a.board(id) || (!!id && mine.has(id))
  const cardOk = (c: Card) => (c.kind === 'block' ? c.createdBy === me || !c.createdBy : boardOk(c.boardId))
  const noteOk = (n: Note) => (n.boardId ? boardOk(n.boardId) : n.authorId === me)

  // Доски: видимые — как у участника, скрытые — как на сервере
  const clientBoards = new Map((client.boards ?? []).map((b) => [b.id, b]))
  const boards: CustomBoard[] = (real.boards ?? []).map((b) => (a.board(b.id) ? clientBoards.get(b.id) ?? b : b))
  boards.push(...newBoards)

  // Записи по ключу: видимые на сервере (и новые допустимые) — от участника, остальное — с сервера
  const mergeRecord = <T>(r: Record<ID, T> | undefined, c: Record<ID, T> | undefined, visibleReal: (v: T) => boolean, okNew: (v: T) => boolean): Record<ID, T> | undefined => {
    if (!r && !c) return undefined
    const out: Record<ID, T> = { ...(r ?? {}) }
    for (const [id, v] of Object.entries(c ?? {})) {
      const was = r?.[id]
      if (was !== undefined ? visibleReal(was) && okNew(v) : okNew(v)) out[id] = v
    }
    // Удалённое участником из видимого (записи пропали из его копии) — оставляем как было:
    // удаление в приложении — надгробие (deleted), а не пропажа ключа
    return out
  }

  // Свой блок времени, привязанный к скрытой доске, приложение участника перекладывает
  // на видимую (оно не знает этой доски) — доску блока оставляем прежней
  const clientCards: Record<ID, Card> = { ...client.cards }
  for (const [id, c] of Object.entries(clientCards)) {
    const was = real.cards[id]
    if (was && c.kind === 'block' && c.boardId !== was.boardId && !a.board(was.boardId)) clientCards[id] = { ...c, boardId: was.boardId }
  }
  const cards = mergeRecord(real.cards, clientCards, a.card, cardOk) ?? {}
  const seriesOk = (s: Series, ok: (id: ID | undefined) => boolean) => (s.kind === 'block' ? !s.createdBy || s.createdBy === me : ok(s.boardId))
  const series = mergeRecord(real.series, client.series, (s) => seriesOk(s, a.board), (s) => seriesOk(s, boardOk))
  const notes = mergeRecord(real.notes, client.notes, a.note, noteOk)
  const mirrors = mergeRecord(real.mirrors, client.mirrors, (m) => a.board(m.boardId) && !!real.cards[m.cardId] && a.card(real.cards[m.cardId]), (m) => boardOk(m.boardId) && !!cards[m.cardId] && cardOk(cards[m.cardId]))
  const notifications = mergeRecord(
    real.notifications,
    client.notifications,
    (n) => n.recipientIds.includes(me) || n.actorId === me,
    (n) => !cards[n.cardId] || cardOk(cards[n.cardId]),
  )
  const focus = mergeRecord(real.focus, client.focus, (f) => f.memberId === me || (!!f.cardId && !!real.cards[f.cardId] && a.card(real.cards[f.cardId])), (f) => f.memberId === me)

  // Этапы: видимых досок — от участника, но с возвращёнными на место скрытыми
  // карточками и зеркалами (его приложение их не знает и выбросило бы из списка)
  const clientCols = new Map(client.columns.map((c) => [c.id, c]))
  const realColIds = new Set(real.columns.map((c) => c.id))
  const visibleId = (id: ID) => {
    const card = real.cards[id]
    if (card) return a.card(card)
    const m = real.mirrors?.[id]
    if (m) return a.board(m.boardId) && !!real.cards[m.cardId] && a.card(real.cards[m.cardId])
    return true
  }
  const columns: Column[] = real.columns.map((rc) => {
    if (!a.board(rc.boardId)) return rc
    const cc = clientCols.get(rc.id)
    if (!cc || !boardOk(cc.boardId)) return rc
    const cardIds = [...cc.cardIds]
    let prev: ID | null = null
    for (const id of rc.cardIds) {
      if (visibleId(id)) {
        prev = id
        continue
      }
      if (cardIds.includes(id)) continue
      const at = prev ? cardIds.indexOf(prev) + 1 : 0
      cardIds.splice(at, 0, id)
      prev = id
    }
    return { ...cc, cardIds }
  })
  for (const cc of client.columns) if (!realColIds.has(cc.id) && boardOk(cc.boardId)) columns.push(cc)

  // Участники: свою запись — только личные поля; остальных — как на сервере
  const clientMe = client.members.find((m) => m.id === me)
  const members = real.members.map((m) => {
    if (m.id !== me || !clientMe) return m
    const next: Member = { ...m }
    for (const k of SELF_FIELDS) {
      if (clientMe[k] === undefined) delete next[k]
      else (next as unknown as Record<string, unknown>)[k] = clientMe[k]
    }
    return next
  })

  // Фоны досок: видимых — от участника
  let boardBackgrounds = real.boardBackgrounds
  if (client.boardBackgrounds) {
    boardBackgrounds = { ...(real.boardBackgrounds ?? {}) }
    for (const [k, v] of Object.entries(client.boardBackgrounds)) if (/^[bp]:/.test(k) && boardOk(k.slice(2))) boardBackgrounds[k] = v
  }

  // Таймер: свой — от участника, чужие — как на сервере
  let focusLive = real.focusLive
  const myLive = client.focusLive?.[me]
  if (myLive) focusLive = { ...(real.focusLive ?? {}), [me]: myLive }
  else if (real.focusLive?.[me] && client.focusLive) {
    focusLive = { ...real.focusLive }
    delete focusLive[me]
  }

  const out: BoardData = {
    ...real,
    ...(focusLive ? { focusLive } : {}),
    members,
    boards,
    columns,
    cards,
    ...(series ? { series } : {}),
    ...(notes ? { notes } : {}),
    ...(mirrors ? { mirrors } : {}),
    ...(notifications ? { notifications } : {}),
    ...(focus ? { focus } : {}),
    ...(boardBackgrounds ? { boardBackgrounds } : {}),
    updatedAt: client.updatedAt > real.updatedAt ? client.updatedAt : real.updatedAt,
  }
  return out
}
