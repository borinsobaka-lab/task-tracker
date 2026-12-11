import { useSyncExternalStore } from 'react'

/** Совпадает ли медиазапрос сейчас; обновляется при повороте и смене ширины окна */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia(query)
      mq.addEventListener('change', cb)
      return () => mq.removeEventListener('change', cb)
    },
    () => window.matchMedia(query).matches,
    () => false,
  )
}
