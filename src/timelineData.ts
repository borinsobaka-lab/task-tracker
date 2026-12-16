// Таймлайн для виджета и страницы #timeline: запланированные задачи — только с
// досок, которые видит этот участник (как в приложении: закрытую доску видят
// отмеченные участники и её создатель), блоки времени — только свои.
// Собирает воркер (worker/auth: GET /timeline) из board.json по сессии участника,
// чтобы задачи закрытых досок не попадали к тем, кого на них нет.

import type { BoardData, Card, ID } from './types'
import type { TLBoard, TLItem } from './timelineShare'
import { boardAccentOf } from './boardBackgrounds'
import { calColor } from './calendarColors'

// Цвета приоритетов матрицы (как в src/eisenhower.ts)
const QUADRANT_COLOR: Record<string, string> = { q1: '#ef4444', q2: '#eab308', q3: '#3b82f6', q4: '#22c55e' }

export interface TimelinePayload {
  items: TLItem[]
  boards: Record<string, TLBoard>
}

/**
 * viewerId — кто смотрит (null — неизвестно: только открытые доски, без блоков);
 * allBoards — все доски (ключ владельца к данным и так даёт доступ ко всему).
 */
export function buildTimeline(board: BoardData, opts: { viewerId: ID | null; allBoards?: boolean }): TimelinePayload {
  const { viewerId, allBoards } = opts
  const visibleBoards = new Set(
    (board.boards ?? [])
      .filter((b) => !b.deleted && (allBoards || !b.memberIds?.length || (viewerId !== null && (b.memberIds.includes(viewerId) || b.createdBy === viewerId))))
      .map((b) => b.id),
  )
  const visible = (c: Card) =>
    c.kind === 'block' ? viewerId !== null && (!c.createdBy || c.createdBy === viewerId) : visibleBoards.has(c.boardId)

  const memberById = new Map(board.members.filter((m) => !m.archived).map((m) => [m.id, m]))
  const items: TLItem[] = Object.values(board.cards ?? {})
    .filter((c) => c && !c.deleted && !!c.date && visible(c))
    .map((c) => {
      const prio = (c as { priority?: string }).priority
      return {
        id: c.id,
        title: c.title || 'Без названия',
        date: c.date!,
        ...(c.start ? { start: c.start } : {}),
        ...(c.durationMin ? { durationMin: c.durationMin } : {}),
        ...(c.kind ? { kind: c.kind } : {}),
        ...(c.done ? { done: true } : {}),
        ...(prio && QUADRANT_COLOR[prio] ? { priorityColor: QUADRANT_COLOR[prio] } : {}),
        ...(calColor(c.color) ? { color: calColor(c.color)!.hex } : {}),
        ...(c.boardId ? { boardId: c.boardId } : {}),
        members: c.assigneeIds
          .map((id) => memberById.get(id))
          .filter((m): m is NonNullable<typeof m> => !!m)
          .map((m) => ({ id: m.id, name: m.name, color: m.color })),
      }
    })
    .sort((a, b) => (a.date + (a.start ?? '')).localeCompare(b.date + (b.start ?? '')))

  // Доски задач: цвет (как метка доски в календаре), буква-заглушка и иконка
  const used = new Set(items.map((i) => i.boardId).filter(Boolean))
  const lookup = (k: string) => board.boardBackgrounds?.[k]?.bg
  const boards: Record<string, TLBoard> = {}
  for (const b of board.boards ?? []) {
    if (b.deleted || !used.has(b.id)) continue
    boards[b.id] = {
      color: boardAccentOf(lookup, b.id).solid,
      letter: ((b.name ?? '').trim()[0] ?? 'Д').toUpperCase(),
      ...(b.icon ? { icon: b.icon } : {}),
    }
  }
  return { items, boards }
}
