import { useEffect, useRef } from 'react'
import { useMaybeBoard } from '../store'
import { buildTimelineItems, publishTimeline } from '../publicTimelinePublisher'
import type { TLItem } from '../timelineShare'

/** Публикует публичный timeline.json при изменениях (для виджета на телефоне). */
export function TimelinePublisher({ token, apiBase }: { token: string; apiBase?: string }) {
  const store = useMaybeBoard()
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const pending = useRef<TLItem[] | null>(null)
  const lastJson = useRef<string>('')

  useEffect(() => {
    // Пока показана копия с устройства (сервер ещё не ответил) — не публикуем,
    // иначе виджет мог бы на миг получить устаревший таймлайн.
    if (!store?.fresh) return
    // Публичный таймлайн — общий файл для всех: собираем из ПОЛНОГО списка задач,
    // без фильтра доступа по доскам (иначе устройство участника с ограниченным
    // доступом перезаписало бы общий таймлайн урезанной версией).
    const items = buildTimelineItems({ liveCards: store.allLiveCards, members: store.members })
    const json = JSON.stringify(items)
    if (json === lastJson.current) return
    lastJson.current = json
    pending.current = items
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      const it = pending.current
      pending.current = null
      if (it) void publishTimeline(token, it, apiBase)
    }, 4000)
  }, [store, token, apiBase])

  // Уходим в фон (например, назад к виджету) — публикуем сразу, не ждём дебаунс
  useEffect(() => {
    const flush = () => {
      if (document.visibilityState === 'hidden' && pending.current) {
        const it = pending.current
        pending.current = null
        clearTimeout(timer.current)
        void publishTimeline(token, it, apiBase)
      }
    }
    document.addEventListener('visibilitychange', flush)
    return () => document.removeEventListener('visibilitychange', flush)
  }, [token, apiBase])

  return null
}
