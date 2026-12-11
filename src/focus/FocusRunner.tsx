// Фоновая часть фокус-таймера: живёт в оболочке во всех разделах. Доводит таймер
// до конца отрезка, сигналит, пишет законченные отрезки в общие данные и
// показывает оставшееся время в заголовке вкладки. Ничего не рисует.

import { useEffect, useRef } from 'react'
import { useBoard } from '../store'
import type { BoardStore } from '../store'
import { getNotifyOn } from '../config'
import { notifyFocus, notifyPermission } from '../notify'
import { initAudioUnlock, playFocusDone, playTaskChime } from '../sound'
import { advanceFocus, clearPending, fmtClock, getFocus, remainingMs, elapsedMs, resolveSettings, subscribeFocus } from './timer'

/** Сигналим, только если отрезок кончился только что (а не пока вкладка спала) */
const FRESH_MS = 15_000

export function FocusRunner({ baseTitle }: { baseTitle: string }) {
  const store = useBoard()
  const storeRef = useRef<BoardStore>(store)
  storeRef.current = store
  const titleRef = useRef(baseTitle)
  titleRef.current = baseTitle

  useEffect(() => initAudioUnlock(), [])

  useEffect(() => {
    const tick = () => {
      const s = storeRef.current
      const set = resolveSettings(s.identity?.focus)
      const now = Date.now()
      for (const e of advanceFocus(set, now)) {
        if (now - e.at > FRESH_MS) continue
        const work = e.type === 'work-done'
        if (set.sound) (work ? playFocusDone : playTaskChime)()
        if (getNotifyOn() && notifyPermission() === 'granted' && document.visibilityState !== 'visible') {
          const task = e.cardId ? s.card(e.cardId)?.title.trim() : ''
          if (work) notifyFocus('Помидор готов', [task, e.long ? `Длинный перерыв ${set.long} мин` : `Перерыв ${set.short} мин`].filter(Boolean).join(' · '))
          else notifyFocus('Перерыв окончен', 'Пора вернуться к делу')
        }
      }
      // Законченные отрезки — в общие данные (когда известен участник)
      const st = getFocus()
      if (st.pending.length && s.identity) {
        for (const p of st.pending) s.addFocusSession(p)
        clearPending(st.pending.map((p) => p.id))
      }
      // Заголовок вкладки: оставшееся время — видно, не переключаясь
      const run = getFocus().run
      const head = run
        ? `${run.duration ? fmtClock(remainingMs(run, now)) : fmtClock(elapsedMs(run, now))} ${run.pausedAt ? '⏸' : run.phase === 'work' ? '🍅' : '☕'} `
        : ''
      const title = head + titleRef.current
      if (document.title !== title) document.title = title
    }
    tick()
    const t = setInterval(tick, 1000)
    const unsub = subscribeFocus(tick)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(t)
      unsub()
      document.removeEventListener('visibilitychange', tick)
    }
  }, [])

  // Сменился раздел или доска — обновить заголовок сразу
  useEffect(() => {
    if (!getFocus().run) document.title = baseTitle
  }, [baseTitle])

  return null
}
