// Текст системного уведомления (браузер, Android, push с сервера): кто, что именно
// сделал и где. Один код для приложения и воркера (worker/auth/push.js), чтобы
// тексты не расходились; Android-оболочка (NotifyJobService.java) повторяет его.
//
//   Заголовок: название задачи
//   Текст:     «Катя перенесла задачу из «В работу» в «Проверка»»
//              «Доска BASE40 · этап «Проверка»»

import type { AppNotification, BoardData } from './types'

/** Кто сделал: имя участника; ИИ-ассистент — «Claude (по поручению: Вова)» */
export function notificationActor(n: Pick<AppNotification, 'actorId' | 'via'>, data: Pick<BoardData, 'members'>): string {
  const name = data.members.find((m) => m.id === n.actorId)?.name
  if (n.via) return name ? `Claude (по поручению: ${name})` : 'Claude'
  return name ?? ''
}

const q = (s: string) => `«${s}»`

/** Что сделано — со сказуемым, но без подлежащего: «перенёс(ла) задачу из «А» в «Б»» */
export function notificationAction(n: Pick<AppNotification, 'kind' | 'text' | 'from'>, meeting: boolean): string {
  const t = n.text?.trim()
  const item = meeting ? 'встречу' : 'задачу'
  switch (n.kind) {
    case 'assigned':
      return meeting ? 'пригласил(а) вас на встречу' : 'назначил(а) вас ответственным за задачу'
    case 'stage': {
      const [from, to] = (t ?? '').split(' → ')
      return to ? `перенёс(ла) ${item} из ${q(from)} в ${q(to)}` : `перенёс(ла) ${item} на другой этап`
    }
    case 'done':
      return t === 'Снова не выполнена' ? `снял(а) с ${meeting ? 'встречи' : 'задачи'} отметку «выполнено»` : `отметил(а) ${item} выполненной`
    case 'comment':
      return t ? `прокомментировал(а): ${q(t)}` : 'написал(а) комментарий'
    case 'mention':
      return t ? `упомянул(а) вас в комментарии: ${q(t)}` : 'упомянул(а) вас в комментарии'
    case 'reply':
      return t ? `ответил(а) на ваш комментарий: ${q(t)}` : 'ответил(а) на ваш комментарий'
    case 'description':
      return t ? `изменил(а) описание: ${q(t)}` : 'изменил(а) описание'
    case 'title':
      if (n.from && t) return `переименовал(а) ${item}: было ${q(n.from)}, стало ${q(t)}`
      return t ? `переименовал(а) ${item} в ${q(t)}` : `переименовал(а) ${item}`
    case 'date': {
      const was = n.from && n.from !== 'срок снят' ? ` (было ${n.from})` : ''
      if (!t || t === 'срок снят') return meeting ? `убрал(а) время встречи${was}` : `снял(а) срок${was}`
      return meeting ? `перенёс(ла) встречу на ${t}${was}` : `поставил(а) срок ${t}${was}`
    }
    case 'reminder':
      return meeting ? 'Встреча скоро начнётся' : 'Задача скоро начнётся'
    case 'subtask':
      return t ? `назначил(а) вам подзадачу: ${q(t)}` : 'назначил(а) вам подзадачу'
    default:
      return `изменил(а) ${item}`
  }
}

/** Где задача сейчас: «Доска BASE40 · этап «Проверка»» */
export function notificationWhere(n: Pick<AppNotification, 'cardId'>, data: Pick<BoardData, 'cards' | 'columns' | 'boards'>): string {
  const card = data.cards[n.cardId]
  if (!card || card.deleted) return 'Задача удалена'
  const board = data.boards?.find((b) => b.id === card.boardId)?.name
  const column = data.columns.find((c) => c.id === card.columnId)?.title
  const parts = [board ? `Доска ${board}` : '', column ? `этап ${q(column)}` : ''].filter(Boolean)
  return parts.join(' · ')
}

/** Заголовок (название задачи) и текст уведомления: что сделано и где */
export function notificationMessage(n: AppNotification, data: BoardData): { title: string; line: string; where: string; body: string } {
  const card = data.cards[n.cardId]
  const meeting = card?.kind === 'meeting'
  const who = notificationActor(n, data)
  const what = notificationAction(n, meeting)
  const line = n.kind === 'reminder' || !who ? capitalize(what) : `${who} ${what}`
  const where = notificationWhere(n, data)
  const name = card?.title.trim() || n.cardTitle || ''
  return {
    title: name ? (meeting ? `Встреча: ${name}` : name) : meeting ? 'Встреча' : 'Задача',
    line,
    where,
    body: where ? `${line}\n${where}` : line,
  }
}

/** Напоминание о встрече или задаче со временем: «Встреча: Планёрка» —
 *  «Начнётся через 10 минут, в 14:30» / «Доска BASE40» (в Android — ReminderReceiver.java) */
export function reminderMessage(r: { title: string; meeting: boolean; start: string; board?: string }, minutes: number): { title: string; body: string } {
  const when = minutes <= 0 ? (r.meeting ? 'Начинается прямо сейчас' : 'Начало прямо сейчас') : `${r.meeting ? 'Начнётся' : 'Начало'} через ${minutes} ${minutesWord(minutes)}`
  return {
    title: r.title ? (r.meeting ? `Встреча: ${r.title}` : r.title) : r.meeting ? 'Встреча' : 'Задача',
    body: `${when}, в ${r.start}${r.board ? `\nДоска ${r.board}` : ''}`,
  }
}

/** «1 минуту», «3 минуты», «10 минут» */
function minutesWord(n: number): string {
  const d = n % 10
  const h = n % 100
  if (d === 1 && h !== 11) return 'минуту'
  return d >= 2 && d <= 4 && (h < 12 || h > 14) ? 'минуты' : 'минут'
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
