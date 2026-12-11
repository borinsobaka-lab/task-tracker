// Фоновая часть фокус-таймера: живёт в оболочке во всех разделах. Доводит таймер
// до конца отрезка, сигналит, пишет законченные отрезки в общие данные и
// показывает оставшееся время в заголовке вкладки. Ничего не рисует.

import { useEffect, useRef } from 'react'
import { useBoard } from '../store'
import type { BoardStore } from '../store'
import { getNotifyOn } from '../config'
import { notifyFocus, notifyPermission } from '../notify'
import { initAudioUnlock, playFocusDone, playTaskChime } from '../sound'
import { adoptFocus, advanceFocus, clearPending, fmtClock, getFocus, liveOf, remainingMs, elapsedMs, resolveSettings, subscribeFocus } from './timer'
import { focusEndText, focusEnds } from '../focusCore'
import { scheduleFocusNative } from '../nativeBridge'

/** Сигналим, только если отрезок кончился только что (а не пока вкладка спала) */
const FRESH_MS = 15_000

export function FocusRunner({ baseTitle }: { baseTitle: string }) {
  const store = useBoard()
  const storeRef = useRef<BoardStore>(store)
  storeRef.current = store
  const titleRef = useRef(baseTitle)
  titleRef.current = baseTitle

  useEffect(() => initAudioUnlock(), [])

  // Какие будильники уже переданы Android-оболочке (чтобы не ставить их каждую секунду)
  const nativeEnds = useRef('')

  useEffect(() => {
    const tick = () => {
      const s = storeRef.current
      const set = resolveSettings(s.identity?.focus)
      const now = Date.now()
      // Сверка с другими устройствами: побеждает состояние, изменённое позже
      if (s.identity) {
        const local = getFocus()
        const remote = s.focusLive
        const la = local.at ?? 0
        const ra = remote?.at ?? 0
        if (remote && ra > la) adoptFocus(remote)
        else if (la > ra) s.setFocusLive(liveOf(local))
      }
      for (const e of advanceFocus(set, now)) {
        if (now - e.at > FRESH_MS) continue
        const work = e.type === 'work-done'
        if (set.sound) (work ? playFocusDone : playTaskChime)()
        if (getNotifyOn() && notifyPermission() === 'granted' && document.visibilityState !== 'visible') {
          const task = e.cardId ? s.card(e.cardId)?.title.trim() : ''
          const t = focusEndText({ key: '', type: e.type, at: e.at, long: e.long, breakMin: e.long ? set.long : set.short }, task)
          notifyFocus(t.title, t.body)
        }
      }
      // Законченные отрезки — в общие данные (когда известен участник)
      const st = getFocus()
      if (st.pending.length && s.identity) {
        for (const p of st.pending) s.addFocusSession(p)
        clearPending(st.pending.map((p) => p.id))
      }
      // Android: системные сигналы на конец помидора и перерыва — сработают и в фоне
      const ends = focusEnds(liveOf(getFocus()), set)
        .filter((e) => e.at > now)
        .map((e) => ({ key: e.key, at: e.at, ...focusEndText(e, e.cardId ? s.card(e.cardId)?.title.trim() : undefined) }))
      const sig = JSON.stringify(ends)
      if (sig !== nativeEnds.current) {
        nativeEnds.current = sig
        scheduleFocusNative(ends)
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
    // Фоновую вкладку браузер «усыпляет»: её таймеры срабатывают раз в минуту, и
    // время в заголовке вкладки застывало бы. Таймер в отдельном потоке не
    // усыпляется — он и будит счёт каждую секунду.
    let worker: Worker | null = null
    try {
      const src = URL.createObjectURL(new Blob(['setInterval(function(){postMessage(0)},1000)'], { type: 'text/javascript' }))
      worker = new Worker(src)
      URL.revokeObjectURL(src)
      worker.onmessage = () => {
        if (document.visibilityState !== 'visible') tick()
      }
    } catch {
      /* нет фоновых потоков — остаётся обычный таймер */
    }
    const unsub = subscribeFocus(tick)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(t)
      worker?.terminate()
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
