// Подписи уведомлений: время «5 мин назад» и текст для системных уведомлений.

import type { AppNotification, BoardData } from '../../types'
import { describeNotification } from '../../notifications'

export function fmtAgo(iso: string, nowMs = Date.now()): string {
  const diff = Math.max(0, nowMs - Date.parse(iso))
  const min = Math.floor(diff / 60000)
  if (min < 1) return 'только что'
  if (min < 60) return `${min} мин назад`
  const h = Math.floor(min / 60)
  if (h < 24) return `${h} ч назад`
  const d = new Date(iso)
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }) + ', ' + d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
}

/** Время события в списке: «только что», «5 мин назад», «сегодня в 17:47», «7 дек. 2026 г., 17:47» */
export function fmtEventTime(iso: string, nowMs = Date.now()): string {
  const diff = Math.max(0, nowMs - Date.parse(iso))
  const min = Math.floor(diff / 60000)
  if (min < 1) return 'только что'
  if (min < 60) return `${min} мин назад`
  const d = new Date(iso)
  const time = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
  if (d.toDateString() === new Date(nowMs).toDateString()) return `сегодня в ${time}`
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' }) + ', ' + time
}

/** Заголовок и текст системного уведомления: «Задача» / «Аня написал(а) комментарий: …» */
export function notificationMessage(n: AppNotification, data: BoardData): { title: string; body: string } {
  const card = data.cards[n.cardId]
  const actor = data.members.find((m) => m.id === n.actorId)
  const what = describeNotification(n, card?.kind === 'meeting')
  const who = n.via ? 'Claude' : actor?.name
  const line = who ? `${who} ${what}` : what
  return {
    title: (card?.title.trim() || n.cardTitle || 'Задача'),
    body: n.text ? `${line}: ${n.text}` : line,
  }
}
