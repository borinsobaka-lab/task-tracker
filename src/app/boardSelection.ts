import type { BoardStore } from '../store'
import type { ID } from '../types'

/** Открытая доска: сохранённая, если она ещё видна, иначе первая доступная */
export function resolveBoardSel(store: BoardStore, sel: string): ID {
  return store.boards.some((b) => b.id === sel) ? sel : (store.boards[0]?.id ?? '')
}

/** Доска для новой задачи вне раздела «Доска»: единственная в фильтре, иначе открытая */
export function boardForNewTask(store: BoardStore, sel: string, filter: ReadonlySet<ID>): ID {
  const only = filter.size === 1 ? [...filter][0] : undefined
  return only && store.boards.some((b) => b.id === only) ? only : resolveBoardSel(store, sel)
}
