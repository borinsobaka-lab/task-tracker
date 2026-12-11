// Хранилище состояния доски: React-контекст и сборка API из модулей.
// Движок синхронизации — syncEngine, интерфейс — types, действия — *Actions.

import React, { createContext, memo, useContext, useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import type { Card } from '../types'
import { SyncEngine } from './syncEngine'
import type { SyncStatus, StoreSnapshot } from './syncEngine'
import type { BoardItem, BoardStore } from './types'
import type { StorageAdapter } from '../storage/adapter'
import { makeScope } from './context'
import { inTrash } from '../merge'
import { membersActions } from './membersActions'
import { boardsActions } from './boardsActions'
import { columnsActions } from './columnsActions'
import { cardsActions } from './cardsActions'
import { seriesActions } from './seriesActions'
import { notesActions } from './notesActions'
import { notificationsActions } from './notificationsActions'
import { focusActions } from './focusActions'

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
/** Всегда свежий store, но сам объект-ссылка не меняется: для обработчиков событий
 *  в мемоизированных компонентах (карточки доски), чтобы они не перерисовывались
 *  на каждое изменение данных */
const StoreRefContext = createContext<{ current: BoardStore | null }>({ current: null })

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
  const storeRef = useRef<{ current: BoardStore | null }>({ current: null }).current
  storeRef.current = store

  return (
    <EngineContext.Provider value={engine}>
      <StoreRefContext.Provider value={storeRef}>
        <StoreContext.Provider value={store}>{children}</StoreContext.Provider>
      </StoreRefContext.Provider>
    </EngineContext.Provider>
  )
}

/** Свежий store для обработчиков событий; сам хук не вызывает перерисовок */
export function useBoardRef(): () => BoardStore {
  const ref = useContext(StoreRefContext)
  return useMemo(
    () => () => {
      if (!ref.current) throw new Error('useBoardRef: данные ещё не загружены')
      return ref.current
    },
    [ref],
  )
}

/**
 * Раздел, открытый раньше, остаётся смонтированным (скрытым), чтобы возврат в него
 * был мгновенным. Пока он скрыт, его компоненты видят «замороженные» данные и не
 * перерисовываются на каждое изменение; при показе — получают свежие.
 */
export function KeepAlive({ active, children }: { active: boolean; children: React.ReactNode }) {
  return (
    <div className="view-pane" hidden={!active}>
      <ViewActiveContext.Provider value={active}>
        <Frozen active={active}>{children}</Frozen>
      </ViewActiveContext.Provider>
    </div>
  )
}

const ViewActiveContext = createContext(true)

/** Раздел сейчас показан (false — скрыт, но остаётся смонтированным) */
export function useViewActive(): boolean {
  return useContext(ViewActiveContext)
}

/** Скрытый раздел не перерисовывается: ни от новых пропсов, ни от новых данных */
const Frozen = memo(
  function Frozen({ active, children }: { active: boolean; children: React.ReactNode }) {
    const live = useContext(StoreContext)
    const frozen = useRef(live)
    if (active || !frozen.current) frozen.current = live
    return <StoreContext.Provider value={frozen.current}>{children}</StoreContext.Provider>
  },
  (_prev, next) => !next.active,
)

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
          if (!mirror.deleted && card && !card.deleted && !card.archivedAt) items.push({ id, card, mirror })
        } else {
          const card = getCard(id)
          if (card) items.push({ id, card })
        }
      }
      return items
    },
    liveCards: () => Object.values(data.cards).filter((c) => !c.deleted && !c.archivedAt && cardVisible(c)),
    allLiveCards: () => Object.values(data.cards).filter((c) => !c.deleted && !c.archivedAt),
    archivedCards: () =>
      Object.values(data.cards)
        .filter((c) => !c.deleted && !!c.archivedAt && cardVisible(c))
        .sort((a, b) => b.archivedAt!.localeCompare(a.archivedAt!)),
    trashedCards: () =>
      Object.values(data.cards)
        .filter((c) => inTrash(c) && cardVisible(c))
        .sort((a, b) => b.trashedAt!.localeCompare(a.trashedAt!)),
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
    ...focusActions(ctx),
  }
}
