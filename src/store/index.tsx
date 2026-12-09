// Хранилище состояния доски: React-контекст и сборка API из модулей.
// Движок синхронизации — syncEngine, интерфейс — types, действия — *Actions.

import React, { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from 'react'
import type { Card } from '../types'
import { SyncEngine } from './syncEngine'
import type { SyncStatus, StoreSnapshot } from './syncEngine'
import type { BoardItem, BoardStore } from './types'
import type { StorageAdapter } from '../storage/adapter'
import { makeScope } from './context'
import { membersActions } from './membersActions'
import { boardsActions } from './boardsActions'
import { columnsActions } from './columnsActions'
import { cardsActions } from './cardsActions'
import { seriesActions } from './seriesActions'
import { notesActions } from './notesActions'
import { notificationsActions } from './notificationsActions'

export type { BoardItem, BoardStore, SeriesInput } from './types'
export type { SyncStatus, StoreSnapshot } from './syncEngine'
export { SyncEngine } from './syncEngine'

let activeEngine: SyncEngine | null = null

/** Есть несохранённые правки (например, перед тихой перезагрузкой для обновления) */
export function hasUnsavedChanges(): boolean {
  return !!activeEngine?.busy
}

const StoreContext = createContext<BoardStore | null>(null)
const EngineContext = createContext<SyncEngine | null>(null)

export function BoardProvider({ adapter, children }: { adapter: StorageAdapter; children: React.ReactNode }) {
  const engine = useMemo(() => new SyncEngine(adapter), [adapter])

  useEffect(() => {
    activeEngine = engine
    void engine.start()
    return () => {
      engine.stop()
      if (activeEngine === engine) activeEngine = null
    }
  }, [engine])

  const snap = useSyncExternalStore(engine.subscribe, engine.getSnapshot)

  const store = useMemo<BoardStore | null>(() => {
    if (!snap.data) return null
    return buildStore(engine, snap)
  }, [engine, snap])

  return (
    <EngineContext.Provider value={engine}>
      <StoreContext.Provider value={store}>{children}</StoreContext.Provider>
    </EngineContext.Provider>
  )
}

/** Статус синхронизации до того, как данные загрузились */
export function useSyncMeta(): { status: SyncStatus; lastError: string | null } {
  const engine = useContext(EngineContext)
  if (!engine) throw new Error('useSyncMeta вне BoardProvider')
  const snap = useSyncExternalStore(engine.subscribe, engine.getSnapshot)
  return { status: snap.status, lastError: snap.lastError }
}

export function useBoard(): BoardStore {
  const store = useContext(StoreContext)
  if (!store) throw new Error('useBoard вызван до загрузки данных или вне BoardProvider')
  return store
}

/** Как useBoard, но возвращает null, пока данные не загрузились */
export function useMaybeBoard(): BoardStore | null {
  return useContext(StoreContext)
}

function buildStore(engine: SyncEngine, snap: StoreSnapshot): BoardStore {
  const ctx = makeScope(engine, snap)
  const { data, activeMembers, identity, cardVisible, liveColumns, getCard } = ctx
  return {
    data,
    fresh: snap.fresh,
    status: snap.status,
    lastSyncAt: snap.lastSyncAt,
    lastError: snap.lastError,
    members: activeMembers,
    membersOfBoard: ctx.membersOfBoard,
    visibleMembers: ctx.visibleMembers,
    columns: liveColumns,
    card: getCard,
    cardsInColumn: (columnId) => {
      const col = liveColumns.find((c) => c.id === columnId)
      if (!col) return []
      return col.cardIds.map((id) => getCard(id)).filter((c): c is Card => !!c)
    },
    boardItems: (columnId) => {
      const col = liveColumns.find((c) => c.id === columnId)
      if (!col) return []
      const items: BoardItem[] = []
      for (const id of col.cardIds) {
        const mirror = data.mirrors?.[id]
        if (mirror) {
          const card = data.cards[mirror.cardId]
          if (!mirror.deleted && card && !card.deleted) items.push({ id, card, mirror })
        } else {
          const card = getCard(id)
          if (card) items.push({ id, card })
        }
      }
      return items
    },
    liveCards: () => Object.values(data.cards).filter((c) => !c.deleted && cardVisible(c)),
    allLiveCards: () => Object.values(data.cards).filter((c) => !c.deleted),
    identity,
    setIdentity: (id) => engine.setIdentity(id),
    flush: () => engine.flush(),
    refresh: () => engine.poll(),

    ...membersActions(ctx),
    ...boardsActions(ctx),
    ...columnsActions(ctx),
    ...cardsActions(ctx),
    ...seriesActions(ctx),
    ...notesActions(ctx),
    ...notificationsActions(ctx),
  }
}
