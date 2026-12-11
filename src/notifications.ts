// Уведомления о событиях в задачах. recordNotifications сравнивает данные до и
// после изменения (SyncEngine.update) и записывает события в BoardData.notifications:
//  • назначили ответственным (или пригласили на встречу) — назначенному;
//  • сменили этап, отметили выполненной, изменили описание, название или срок,
//    написали комментарий — всем ответственным задачи;
//  • упомянули в комментарии (@имя) — упомянутому, даже если он не ответственный;
//  • ответили на комментарий — его автору, даже если он уже не в задаче.
// Автору изменения уведомление не приходит. Частые правки одного поля одним
// человеком (описание, название, срок) склеиваются в одно уведомление.

import type { AppNotification, BoardData, Card, Comment, ID, NotifKind, Via } from './types'
import { fmtDayMonth, parseDateKey, uid } from './utils'
import { mdToPlain, mentionIdsIn } from './markdownText'

/** Сколько минут правки одного поля склеиваются в одно уведомление */
const COALESCE_MS = 15 * 60 * 1000
/** Сколько хранить уведомления */
export const NOTIF_TTL_MS = 30 * 24 * 60 * 60 * 1000
const MAX_NOTIFICATIONS = 1500
const COALESCED: NotifKind[] = ['description', 'title', 'date']

function colTitle(d: BoardData, id: ID): string {
  return d.columns.find((c) => c.id === id)?.title ?? '—'
}

function dateLabel(c: Card): string {
  if (!c.date) return 'срок снят'
  let s = fmtDayMonth(parseDateKey(c.date))
  if (c.endDate) s += ` – ${fmtDayMonth(parseDateKey(c.endDate))}`
  if (c.start) s += `, ${c.start}`
  return s
}

const liveComments = (c: Card | undefined): Comment[] => (c?.comments ?? []).filter((x) => !x.deleted)

export function recordNotifications(prev: BoardData, next: BoardData, draft: BoardData, actorId: ID | null, ts: string, via?: Via): void {
  if (!actorId) return
  const events: Omit<AppNotification, 'id' | 'createdAt' | 'updatedAt'>[] = []
  const add = (card: Card, kind: NotifKind, recipients: Iterable<ID>, text?: string) => {
    const ids = [...new Set(recipients)].filter((id) => id !== actorId)
    if (ids.length) events.push({ cardId: card.id, kind, actorId, recipientIds: ids, cardTitle: card.title.trim(), ...(via ? { via } : {}), ...(text ? { text } : {}) })
  }

  for (const [id, n] of Object.entries(next.cards)) {
    const p = prev.cards[id]
    if (n === p || n.deleted || n.kind === 'block') continue
    if (!p || p.deleted) {
      // Новая задача: экземпляры серий создаются автоматически — о них не сообщаем
      if (!n.seriesId) add(n, 'assigned', n.assigneeIds)
      continue
    }
    const added = n.assigneeIds.filter((x) => !p.assigneeIds.includes(x))
    const watchers = n.assigneeIds.filter((x) => !added.includes(x))
    // Экземпляры серий меняются и автоматически (синхронизация с шаблоном) —
    // по ним сообщаем только о комментариях
    const auto = !!n.seriesId
    if (!auto) add(n, 'assigned', added)

    // Комментарии и упоминания
    const before = new Set(liveComments(p).map((c) => c.id))
    for (const c of liveComments(n)) {
      if (before.has(c.id) || c.authorId !== actorId) continue
      const body = c.md ?? c.html ?? ''
      const mentioned = mentionIdsIn(body)
      const text = mdToPlain(body, 140)
      // Ответ — автору исходного комментария, даже если он уже не в задаче
      const replied = c.replyTo?.authorId && !mentioned.includes(c.replyTo.authorId) ? [c.replyTo.authorId] : []
      add(n, 'mention', mentioned, text)
      add(n, 'reply', replied, text)
      add(n, 'comment', n.assigneeIds.filter((x) => !mentioned.includes(x) && !replied.includes(x)), text)
    }
    if (auto) continue

    if (p.columnId !== n.columnId) add(n, 'stage', watchers, `${colTitle(prev, p.columnId)} → ${colTitle(next, n.columnId)}`)
    if (!!p.done !== !!n.done) add(n, 'done', watchers, n.done ? 'Выполнена' : 'Снова не выполнена')
    if (p.description !== n.description) add(n, 'description', watchers)
    // Название черновика задаётся сразу после создания — это не переименование
    if (p.title !== n.title && p.title.trim()) add(n, 'title', watchers, n.title.trim())
    if (p.date !== n.date || p.start !== n.start || p.endDate !== n.endDate) add(n, 'date', watchers, dateLabel(n))
  }
  if (events.length === 0) return

  const list = (draft.notifications ??= {})
  const now = Date.parse(ts)
  for (const e of events) {
    // Частые правки одного поля одним человеком — обновляем недавнее уведомление
    if (COALESCED.includes(e.kind)) {
      const recent = Object.values(list).find(
        (x) => x.cardId === e.cardId && x.kind === e.kind && x.actorId === e.actorId && x.via === e.via && !x.readBy?.length && now - Date.parse(x.createdAt) < COALESCE_MS,
      )
      if (recent) {
        recent.recipientIds = [...new Set([...recent.recipientIds, ...e.recipientIds])]
        recent.cardTitle = e.cardTitle
        if (e.text) recent.text = e.text
        recent.updatedAt = ts
        continue
      }
    }
    const id = uid()
    list[id] = { id, ...e, createdAt: ts, updatedAt: ts }
  }
}

/** Слияние двух версий уведомления: прочитавшие — объединение */
export function mergeNotification(a: AppNotification, b: AppNotification): AppNotification {
  const base = a.updatedAt >= b.updatedAt ? a : b
  const readBy = [...new Set([...(a.readBy ?? []), ...(b.readBy ?? [])])]
  return { ...base, ...(readBy.length ? { readBy } : {}) }
}

/** Убрать старые уведомления и ограничить их число */
export function pruneNotifications(list: Record<ID, AppNotification> | undefined, nowMs = Date.now()): Record<ID, AppNotification> | undefined {
  if (!list) return undefined
  const live = Object.values(list)
    .filter((n) => nowMs - Date.parse(n.createdAt) < NOTIF_TTL_MS)
    .sort((x, y) => y.createdAt.localeCompare(x.createdAt))
    .slice(0, MAX_NOTIFICATIONS)
  if (live.length === Object.keys(list).length) return list
  return Object.fromEntries(live.map((n) => [n.id, n]))
}

/** Что сделал автор: «Аня назначил(а) вас ответственным» */
export function describeNotification(n: Pick<AppNotification, 'kind'>, meeting: boolean): string {
  switch (n.kind) {
    case 'assigned':
      return meeting ? 'пригласил(а) вас на встречу' : 'назначил(а) вас ответственным'
    case 'stage':
      return 'сменил(а) этап'
    case 'done':
      return 'изменил(а) отметку «выполнено»'
    case 'comment':
      return 'написал(а) комментарий'
    case 'mention':
      return 'упомянул(а) вас в комментарии'
    case 'reply':
      return 'ответил(а) на ваш комментарий'
    case 'description':
      return 'изменил(а) описание'
    case 'title':
      return 'переименовал(а) задачу'
    case 'date':
      return meeting ? 'перенёс(ла) встречу' : 'изменил(а) срок'
    case 'reminder':
      return 'Скоро начало'
  }
}

/** Строка события в списке уведомлений, как в Trello: «Карточка перемещена в колонку «Готово»» */
export function eventLine(n: Pick<AppNotification, 'kind' | 'text'>, meeting: boolean): { line: string; quote?: string } {
  const t = n.text
  switch (n.kind) {
    case 'assigned':
      return { line: meeting ? 'Вас пригласили на встречу' : 'Вы добавлены в карточку' }
    case 'stage': {
      const to = t?.split(' → ')[1]
      return { line: to ? `Карточка перемещена в колонку «${to}»` : 'Карточка перемещена в другую колонку' }
    }
    case 'done':
      return { line: t === 'Снова не выполнена' ? 'С карточки снята отметка «выполнено»' : 'Карточка отмечена как выполненная' }
    case 'comment':
      return { line: 'Новый комментарий', quote: t }
    case 'mention':
      return { line: 'Упомянул(а) вас в комментарии', quote: t }
    case 'reply':
      return { line: 'Ответил(а) на ваш комментарий', quote: t }
    case 'description':
      return { line: 'Изменено описание' }
    case 'title':
      return { line: t ? `Карточка переименована в «${t}»` : 'Карточка переименована' }
    case 'date':
      if (!t || t === 'срок снят') return { line: meeting ? 'Время встречи снято' : 'Срок снят' }
      return { line: meeting ? `Встреча перенесена на ${t}` : `Установлен срок ${t}` }
    case 'reminder':
      return { line: meeting ? 'Встреча скоро начнётся' : 'Задача скоро начнётся' }
  }
}
