// Фокус-таймер: push в конце помидора и перерыва, когда приложение закрыто.
// Идущий таймер каждого участника лежит в board.json (focusLive). Раз в минуту
// смотрим, у кого отрезок кончается в ближайшую минуту, ждём до этого момента,
// перечитываем данные (таймер могли поставить на паузу) и шлём push.

import { pushToMember } from './push.js'
import { focusEnds, focusEndText, resolveSettings } from '../../src/focusCore.ts'

const KV_ENDS = 'focus:ends'
const KV_SENT = 'focus:sent'
/** Крон приходит раз в минуту — берём концы отрезков на минуту вперёд */
const WINDOW_MS = 60_000
/** Опоздали больше чем на столько (воркер не работал) — уже не шлём */
const LATE_MS = 90_000

/** Все сигналы впереди: [{ memberId, key, type, at, … }] */
export function endsOf(data, now) {
  const out = []
  const members = new Map((data.members || []).map((m) => [m.id, m]))
  for (const [memberId, live] of Object.entries(data.focusLive || {})) {
    const m = members.get(memberId)
    if (!m || m.archived) continue
    for (const e of focusEnds(live, resolveSettings(m.focus))) {
      if (e.at < now - LATE_MS) continue
      const title = e.cardId ? (data.cards?.[e.cardId]?.title || '').trim() : ''
      out.push({ memberId, ...e, ...focusEndText(e, title) })
    }
  }
  return out
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * Вызывается каждую минуту. fresh — board.json, если он изменился с прошлого
 * запуска (иначе берём сохранённый список концов); fetchBoard — перечитать данные.
 */
export async function runFocusPush(env, fresh, fetchBoard) {
  const now = Date.now()
  let ends
  if (fresh) {
    ends = endsOf(fresh, now)
    const json = JSON.stringify(ends)
    if (json !== ((await env.AUTH_KV.get(KV_ENDS)) || '[]')) await env.AUTH_KV.put(KV_ENDS, json)
  } else {
    ends = JSON.parse((await env.AUTH_KV.get(KV_ENDS)) || '[]')
  }
  const due = ends.filter((e) => e.at >= now - LATE_MS && e.at < now + WINDOW_MS)
  if (!due.length) return

  const sent = JSON.parse((await env.AUTH_KV.get(KV_SENT)) || '{}')
  const todo = due.filter((e) => !sent[`${e.memberId}|${e.key}`]).sort((a, b) => a.at - b.at)
  if (!todo.length) return
  // Отметку ставим до ожидания: следующий запуск крона не должен прислать то же самое
  for (const e of todo) sent[`${e.memberId}|${e.key}`] = e.at
  for (const [k, at] of Object.entries(sent)) if (at < now - 3600_000) delete sent[k]
  await env.AUTH_KV.put(KV_SENT, JSON.stringify(sent))

  const subsCache = new Map()
  for (const e of todo) {
    const wait = e.at - Date.now()
    if (wait > 0) await sleep(wait)
    // За минуту таймер могли остановить или поставить на паузу — сверяемся со свежими данными
    const data = await fetchBoard()
    if (!data) continue
    const still = endsOf(data, Date.now()).find((x) => x.memberId === e.memberId && x.key === e.key)
    // Конец помидора уже обработало открытое приложение: в данных теперь идёт перерыв —
    // сигнал всё равно нужен (вкладка может быть в фоне), его текст берём сохранённый
    const advanced = !still && e.type === 'work-done' && data.focusLive?.[e.memberId]?.run?.phase === 'break' && data.focusLive[e.memberId].run.startedAt === e.at
    if (!still && !advanced) continue
    const msg = still || e
    try {
      await pushToMember(env, e.memberId, { title: msg.title, body: msg.body, tag: 'tt-focus', ...(msg.cardId ? { cardId: msg.cardId } : {}) }, subsCache)
    } catch (err) {
      console.log('focus push failed', e.memberId, String(err && err.message ? err.message : err))
    }
  }
}
