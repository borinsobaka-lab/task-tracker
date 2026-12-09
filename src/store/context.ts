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
  const liveColumns = data.columns.filter((c) => !c.deleted && visibleBoardIds.has(c.boardId))

  const getCard = (id: ID): Card | undefined => {
    const c = data.cards[id]
    return c && !c.deleted && cardVisible(c) ? c : undefined
  }

  return { engine, snap, data, activeMembers, identity, visibleBoards, visibleBoardIds, cardVisible, noteVisible, liveColumns, getCard }
}

export type StoreCtx = ReturnType<typeof makeScope>
