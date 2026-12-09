// Область видимости для действий хранилища: данные, текущий участник и
// фильтры доступа (закрытые доски, личные блоки и заметки).

import type { Card, ID, Note } from '../types'
import { SyncEngine } from './syncEngine'
import type { StoreSnapshot } from './syncEngine'

/** Снимок данных и то, что из него видно текущему участнику */
export function makeScope(engine: SyncEngine, snap: StoreSnapshot) {
  const data = snap.data!
  const activeMembers = data.members.filter((m) => !m.archived)
  const identity = snap.identityId ? data.members.find((m) => m.id === snap.identityId && !m.archived) ?? null : null

  // Доступ к доскам: доску с непустым memberIds видят только отмеченные и её создатель.
  // Задачи, серии и заметки доски видны тем, кому видна доска.
  const visibleBoards = (data.boards ?? []).filter(
    (b) =>
      !b.deleted &&
      (!b.memberIds?.length || (identity !== null && (b.memberIds.includes(identity.id) || b.createdBy === identity.id))),
  )
  const visibleBoardIds = new Set(visibleBoards.map((b) => b.id))
  // Блок времени (сон, спорт…) — личный: виден только автору
  const cardVisible = (c: Card): boolean =>
    c.kind === 'block' ? !c.createdBy || (identity !== null && c.createdBy === identity.id) : visibleBoardIds.has(c.boardId)
  // Заметки: с доской — кому видна доска; без доски — личная заметка, её видит
  // только автор (у старых заметок без автора владельца не определить — видят все)
  const noteVisible = (n: Note): boolean =>
    n.boardId ? visibleBoardIds.has(n.boardId) : !n.authorId || (identity !== null && n.authorId === identity.id)
  // Участники доски: у закрытой доски — отмеченные и создатель, у открытой — все.
  // Ответственными на доске можно ставить только их: люди разных проектов не видят друг друга.
  const membersOfBoard = (boardId: ID | undefined) => {
    const b = boardId ? (data.boards ?? []).find((x) => x.id === boardId && !x.deleted) : undefined
    if (!b?.memberIds?.length) return activeMembers
    const ids = new Set([...b.memberIds, ...(b.createdBy ? [b.createdBy] : [])])
    return activeMembers.filter((m) => ids.has(m.id))
  }
  // Участники всех видимых досок (для общих фильтров календаря и «Повтора»)
  const visibleMemberIds = new Set<ID>(identity ? [identity.id] : [])
  for (const b of visibleBoards) for (const m of membersOfBoard(b.id)) visibleMemberIds.add(m.id)
  const visibleMembers = activeMembers.filter((m) => visibleMemberIds.has(m.id))
  const liveColumns = data.columns.filter((c) => !c.deleted && visibleBoardIds.has(c.boardId))

  const getCard = (id: ID): Card | undefined => {
    const c = data.cards[id]
    return c && !c.deleted && cardVisible(c) ? c : undefined
  }

  return { engine, snap, data, activeMembers, membersOfBoard, visibleMembers, identity, visibleBoards, visibleBoardIds, cardVisible, noteVisible, liveColumns, getCard }
}

export type StoreCtx = ReturnType<typeof makeScope>
