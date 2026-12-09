// Фильтры разделов: по участникам и доскам (пустой набор — «все») запоминаются
// за участником в board.json; по приоритету — на устройстве.

import { useCallback, useEffect, useRef, useState } from 'react'
import type { BoardStore } from '../store'
import type { ID } from '../types'
import { loadPriorityFilter, savePriorityFilter } from '../priorityFilter'
import type { PriorityKey } from '../priorityFilter'

export function useViewFilters(store: BoardStore | null) {
  const [memberFilter, setMemberFilterState] = useState<ReadonlySet<ID>>(new Set())
  const [boardFilter, setBoardFilterState] = useState<ReadonlySet<ID>>(new Set())
  const [priorityFilter, setPriorityFilterState] = useState<ReadonlySet<PriorityKey>>(loadPriorityFilter)
  const setPriorityFilter = useCallback((f: ReadonlySet<PriorityKey>) => {
    setPriorityFilterState(f)
    savePriorityFilter(f)
  }, [])

  // Вход (или смена участника): восстанавливаем его сохранённые фильтры. Участников,
  // которых уже нет (в архиве), отбрасываем; доски проверяет BoardTabs.
  const loadedFor = useRef<ID | null>(null)
  useEffect(() => {
    const me = store?.identity
    if (!store || !me || loadedFor.current === me.id) return
    loadedFor.current = me.id
    const alive = new Set(store.members.map((m) => m.id))
    setMemberFilterState(new Set((me.filters?.members ?? []).filter((id) => alive.has(id))))
    setBoardFilterState(new Set(me.filters?.boards ?? []))
  }, [store])

  // Сохраняем фильтры за текущим участником (если что-то изменилось)
  const save = (members: ReadonlySet<ID>, boards: ReadonlySet<ID>) => {
    const me = store?.identity
    if (!store || !me) return
    const next = { members: [...members].sort(), boards: [...boards].sort() }
    const prev = { members: [...(me.filters?.members ?? [])].sort(), boards: [...(me.filters?.boards ?? [])].sort() }
    if (JSON.stringify(next) === JSON.stringify(prev)) return
    store.updateMember(me.id, { filters: next })
  }

  return {
    memberFilter,
    setMemberFilter: (f: ReadonlySet<ID>) => {
      setMemberFilterState(f)
      save(f, boardFilter)
    },
    boardFilter,
    setBoardFilter: (f: ReadonlySet<ID>) => {
      setBoardFilterState(f)
      save(memberFilter, f)
    },
    priorityFilter,
    setPriorityFilter,
  }
}
