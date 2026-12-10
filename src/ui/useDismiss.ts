import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import { useEscapeLayer } from './layers'

/**
 * Закрытие всплывающего элемента: клик/тап вне него и клавиша Escape.
 * Escape получает только верхний открытый слой (стек в layers.ts), поэтому
 * поповер внутри окна закрывается раньше окна.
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
  useEscapeLayer(active && escape, () => cb.current())
  useEffect(() => {
    if (!active) return
    const onDown = (e: Event) => {
      const t = e.target as Node
      if (refs.some((r) => r.current?.contains(t))) return
      // Нажатие во всплывшем поверх слое (подтверждение, просмотр картинки) — не «мимо»
      if (t instanceof Element && t.closest('.tt-dialog-layer, .note-viewer') && !refs.some((r) => r.current?.closest('.tt-dialog-layer, .note-viewer'))) return
      cb.current()
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
    // refs — стабильные объекты useRef
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active])
}

/** Escape закрывает окно (пока оно открыто) — только если это верхний слой */
export function useEscape(onEscape: () => void, active = true) {
  useEscapeLayer(active, onEscape)
}
