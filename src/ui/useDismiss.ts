import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'

/**
 * Закрытие всплывающего элемента: клик/тап вне него и клавиша Escape.
 * Escape не доходит до окна (Modal), поэтому закрывается сначала поповер.
 * `refs` — элементы, клик по которым не закрывает (сам поповер и его кнопка).
 */
export function useDismiss(
  active: boolean,
  refs: RefObject<HTMLElement | null>[],
  onDismiss: () => void,
  { escape = true }: { escape?: boolean } = {},
) {
  const cb = useRef(onDismiss)
  cb.current = onDismiss
  useEffect(() => {
    if (!active) return
    const onDown = (e: Event) => {
      const t = e.target as Node
      if (refs.some((r) => r.current?.contains(t))) return
      cb.current()
    }
    // Escape закрывает только этот поповер, а не окно под ним: окна слушают
    // keydown на window, а он срабатывает после document
    const onKey = (e: KeyboardEvent) => {
      if (!escape || e.key !== 'Escape') return
      e.stopPropagation()
      cb.current()
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
    // refs — стабильные объекты useRef
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, escape])
}

/** Escape закрывает окно (пока оно открыто) */
export function useEscape(onEscape: () => void, active = true) {
  const cb = useRef(onEscape)
  cb.current = onEscape
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && cb.current()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active])
}
