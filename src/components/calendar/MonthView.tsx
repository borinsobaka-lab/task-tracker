// Месячный вид календаря: сетка недель, в каждом дне — задачи, встречи и подзадачи
// со сроком. Клик по пустому месту дня — новая задача на этот день, по числу —
// открыть день; задачу можно перетащить мышью на другой день.

import { useState } from 'react'
import type { Card, ID } from '../../types'
import { IcoCheck, IcoChecklist } from '../../icons'
import { toDateKey } from '../../utils'
import { calColorVars } from './CalendarItems'
import type { CalItemCtx } from './CalendarItems'
import { calColor } from '../../calendarColors'
import { EXT_PREFIX } from '../../externalCalendar'

/** Подзадача (пункт чек-листа со сроком) в календаре */
export interface CalSubtask {
  cardId: ID
  itemId: ID
  text: string
  date: string
  done: boolean
  cardTitle: string
  assigneeName?: string
}

const WEEKDAYS = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс']
/** Сколько строк помещается в дне, прежде чем появится «ещё N» */
const MAX_ROWS = 4

export function MonthView({
  days,
  month,
  todayKey,
  cards,
  subtasks,
  ctx,
  onCreate,
  onPickDay,
  onMove,
  onToggleSubtask,
}: {
  /** Дни сетки (целые недели, с понедельника) */
  days: Date[]
  /** Показываемый месяц (0–11): дни соседних месяцев приглушены */
  month: number
  todayKey: string
  cards: Card[]
  subtasks: CalSubtask[]
  ctx: CalItemCtx
  onCreate: (dateKey: string) => void
  onPickDay: (day: Date) => void
  onMove: (cardId: ID, dateKey: string) => void
  onToggleSubtask: (s: CalSubtask) => void
}) {
  const [dropKey, setDropKey] = useState<string | null>(null)
  const keys = days.map(toDateKey)

  const byDay = new Map<string, Card[]>(keys.map((k) => [k, []]))
  for (const c of cards) {
    if (!c.date) continue
    const end = c.start ? c.date : c.endDate ?? c.date
    for (const k of keys) if (k >= c.date && k <= end) byDay.get(k)!.push(c)
  }
  // Сначала «на весь день», затем по времени начала
  for (const list of byDay.values()) list.sort((a, b) => (a.start ?? '').localeCompare(b.start ?? '') || a.title.localeCompare(b.title, 'ru'))
  const subsByDay = new Map<string, CalSubtask[]>()
  for (const s of subtasks) {
    const list = subsByDay.get(s.date)
    if (list) list.push(s)
    else subsByDay.set(s.date, [s])
  }

  const open = (c: Card) => {
    const ext = ctx.externalOf(c)
    if (ext) ctx.openExternal(ext)
    else if (ctx.projectedTitle(c) !== undefined) ctx.openProjected(c)
    else ctx.onOpenCard(c.id)
  }
  const real = (c: Card) => !c.id.startsWith('proj:') && !c.id.startsWith(EXT_PREFIX)

  return (
    <div className="cal-month" style={{ ['--cal-weeks' as string]: String(days.length / 7) }}>
      <div className="cal-month-head">
        {WEEKDAYS.map((w) => (
          <div key={w} className="cal-month-wd">
            {w}
          </div>
        ))}
      </div>
      <div className="cal-month-grid">
        {days.map((day, i) => {
          const key = keys[i]
          const list = byDay.get(key)!
          const subs = subsByDay.get(key) ?? []
          const total = list.length + subs.length
          const room = total > MAX_ROWS ? MAX_ROWS - 1 : MAX_ROWS
          const shownCards = list.slice(0, room)
          const shownSubs = subs.slice(0, Math.max(0, room - shownCards.length))
          const more = total - shownCards.length - shownSubs.length
          return (
            <div
              key={key}
              className={
                'cal-month-day' + (day.getMonth() !== month ? ' other' : '') + (key === todayKey ? ' today' : '') + (dropKey === key ? ' drop-hint' : '') + (i % 7 >= 5 ? ' weekend' : '')
              }
              data-date={key}
              onClick={(e) => {
                if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('cal-month-items')) onCreate(key)
              }}
              onDragOver={(e) => {
                if (!e.dataTransfer.types.includes('text/tt-card')) return
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
                if (dropKey !== key) setDropKey(key)
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropKey((k) => (k === key ? null : k))
              }}
              onDrop={(e) => {
                const id = e.dataTransfer.getData('text/tt-card')
                setDropKey(null)
                if (!id) return
                e.preventDefault()
                onMove(id, key)
              }}
              title="Нажмите, чтобы добавить задачу на этот день"
            >
              <button type="button" className="cal-month-num" onClick={() => onPickDay(day)} title="Открыть день" aria-label={`Открыть ${day.getDate()}-е число`}>
                {day.getDate()}
              </button>
              <div className="cal-month-items">
                {shownCards.map((c) => {
                  const meeting = c.kind === 'meeting'
                  const cls =
                    'cal-month-chip' +
                    (meeting ? ' meeting' : c.kind === 'block' ? ' timeblock' : '') +
                    (c.done ? ' done' : '') +
                    (ctx.isOverdue(c) ? ' overdue' : '') +
                    (ctx.projectedTitle(c) !== undefined && c.kind !== 'block' ? ' projected' : '') +
                    (ctx.externalOf(c) ? ' external' : '') +
                    (calColor(c.color) ? ' colored' : '')
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className={cls}
                      style={calColorVars(c)}
                      draggable={real(c)}
                      onDragStart={(e) => {
                        e.dataTransfer.setData('text/tt-card', c.id)
                        e.dataTransfer.effectAllowed = 'move'
                      }}
                      onClick={() => open(c)}
                      title={c.title}
                    >
                      {c.start && <span className="cal-month-time">{c.start}</span>}
                      <span className="cal-month-title">{c.title || 'Без названия'}</span>
                    </button>
                  )
                })}
                {shownSubs.map((s) => (
                  <SubtaskChip key={s.itemId} s={s} className="cal-month-chip" onOpen={() => ctx.onOpenCard(s.cardId)} onToggle={() => onToggleSubtask(s)} />
                ))}
                {more > 0 && (
                  <button type="button" className="cal-month-more" onClick={() => onPickDay(day)}>
                    ещё {more}
                  </button>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** Подзадача в календаре: галочка + текст пункта; клик открывает задачу */
export function SubtaskChip({ s, className, onOpen, onToggle }: { s: CalSubtask; className: string; onOpen: () => void; onToggle: () => void }) {
  return (
    <div
      className={className + ' subtask' + (s.done ? ' done' : '')}
      role="button"
      tabIndex={0}
      data-testid="cal-subtask"
      title={`Подзадача: ${s.text}\nЗадача: ${s.cardTitle}${s.assigneeName ? `\nОтветственный: ${s.assigneeName}` : ''}`}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation()
        onOpen()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onOpen()
      }}
    >
      <button
        type="button"
        className={'cal-subtask-check' + (s.done ? ' on' : '')}
        aria-label={s.done ? 'Снять отметку' : 'Отметить выполненной'}
        onClick={(e) => {
          e.stopPropagation()
          onToggle()
        }}
      >
        {s.done ? <IcoCheck size={10} color="currentColor" /> : <IcoChecklist size={10} color="currentColor" />}
      </button>
      <span className="cal-chip-title cal-month-title">{s.text}</span>
    </div>
  )
}
