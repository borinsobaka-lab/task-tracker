import { useEffect, useRef } from 'react'
import { useMaybeBoard } from '../store'
import { recompressIcon } from '../utils'

/**
 * Иконки досок лежат прямо в board.json и ездят с каждой загрузкой и каждым
 * сохранением. Прошлые версии сохраняли их в PNG (до 55 КБ на доску) — тяжёлые
 * один раз пережимаем в WebP (в разы легче, на вид то же самое).
 */
export function IconSlimmer() {
  const store = useMaybeBoard()
  const tried = useRef(new Set<string>())

  useEffect(() => {
    if (!store?.fresh) return // только поверх сверенных с сервером данных
    for (const b of store.data.boards ?? []) {
      if (b.deleted || !b.icon || tried.current.has(b.id + b.icon.length)) continue
      tried.current.add(b.id + b.icon.length)
      const before = b.icon
      void recompressIcon(before).then((icon) => {
        if (icon) store.updateBoard(b.id, { icon })
      })
    }
  }, [store])

  return null
}
