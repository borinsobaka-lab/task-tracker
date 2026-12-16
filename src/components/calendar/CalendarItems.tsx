// Элементы календаря: чип «весь день», блок на часовой сетке, карточка панели
// «Без даты» и призрак места броска. Общие данные приходят через CalItemCtx.

import React from 'react'
import type { Card, CustomBoard, ID, Member } from '../../types'
import { IcoCheck, IcoMeeting } from '../../icons'
import { AvatarStack, BoardAvatar } from '../Avatar'
import { HOUR_H, timeRange, yToMin } from './calendarLayout'
import type { LaidEvent } from './calendarLayout'
import type { CalendarDrag } from './useCalendarDrag'
import { PROVIDER_NAME } from '../../externalCalendar'
import { DEFAULT_TASK_COLOR, calColor, textOnColor } from '../../calendarColors'
import type { ExtEvent } from '../../externalCalendar'

export interface CalItemCtx {
  drag: CalendarDrag
  grid: React.RefObject<HTMLDivElement>
  assigneesOf: (c: Card) => Member[]
  boardOf: (c: Card) => CustomBoard | undefined
  isOverdue: (c: Card) => boolean
  /** Подсказка прогнозного повторения; undefined — карточка настоящая */
  projectedTitle: (c: Card, extra?: string) => string | undefined
  openProjected: (c: Card) => void
  onOpenCard: (id: ID) => void
  toggleDone: (c: Card) => void
  /** Встреча из внешнего календаря (Google, Яндекс); undefined — карточка «Задач» */
  externalOf: (c: Card) => ExtEvent | undefined
  openExternal: (ev: ExtEvent) => void
}

const isMeeting = (c: Card): boolean => c.kind === 'meeting'
// Блок — занятое личное время (сон, спорт…): серый, штрихованный, без галочки
const isBlock = (c: Card): boolean => c.kind === 'block'
const isTask = (c: Card): boolean => !isMeeting(c) && !isBlock(c)

/** Классы типа карточки: встреча — синяя, блок — штрихованный; покрашенная — заливка своим цветом */
const kindClass = (c: Card, ctx?: CalItemCtx): string =>
  (isMeeting(c) ? ' meeting' : isBlock(c) ? ' timeblock' : '') + (calFill(c, !!ctx?.isOverdue(c)) ? ' colored' : '')

/** Цвета карточки: встречи — синие, задачи — акцентные; полоса — цвет исходной доски */
const colorVars = (c: Card, ctx?: CalItemCtx): React.CSSProperties => calColorVars(c, !!ctx?.isOverdue(c))

/** Цвет задачи в календаре: заливка и цвет текста на ней (нет цвета — пусто) */
export function calColorVars(c: Card, overdue = false): React.CSSProperties {
  const hex = calFill(c, overdue)
  return (hex ? { '--ev-fill': hex, '--ev-on': textOnColor(hex) } : {}) as React.CSSProperties
}

/** Заливка карточки в календаре: выбранный цвет; задача без цвета — синяя.
 *  Без заливки (undefined): встречи (свой цвет --meeting), события (серые) и
 *  просроченные задачи без цвета (красные). */
export function calFill(c: Card, overdue = false): string | undefined {
  const col = calColor(c.color)
  if (col) return col.hex
  // Панель «Без даты» (даты нет) — белые карточки на сером, как раньше
  if (c.kind === 'meeting' || c.kind === 'block' || overdue || !c.date) return undefined
  return DEFAULT_TASK_COLOR
}

const cls = (base: string, flags: Record<string, boolean>): string =>
  base + Object.entries(flags).map(([k, on]) => (on ? ` ${k}` : '')).join('')

/** Аватарки доски и исполнителей */
function Avatars({ card, ctx, className, as: Tag = 'div', always }: {
  card: Card
  ctx: CalItemCtx
  className: string
  as?: 'div' | 'span'
  always?: boolean
}) {
  const board = ctx.boardOf(card)
  const members = ctx.assigneesOf(card)
  if (!always && !board && members.length === 0) return null
  return (
    <Tag className={className}>
      {board && <BoardAvatar board={board} size="xs" />}
      <AvatarStack members={members} size="xs" />
    </Tag>
  )
}

/** Кружок «выполнено» */
function DoneCheck({ card, ctx, className, size }: { card: Card; ctx: CalItemCtx; className: string; size: number }) {
  const label = card.done ? 'Снять отметку' : 'Отметить выполненной'
  return (
    <button
      type="button"
      className={className + (card.done ? ' on' : '')}
      title={label}
      aria-label={label}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation()
        ctx.toggleDone(card)
      }}
    >
      <IcoCheck size={size} color="currentColor" />
    </button>
  )
}

/** Клик по прогнозу открывает текущий экземпляр серии; перетаскивать его нельзя */
const projectedHandlers = (c: Card, ctx: CalItemCtx) => ({
  onPointerDown: (e: React.PointerEvent) => e.stopPropagation(),
  onClick: (e: React.MouseEvent) => {
    e.stopPropagation()
    ctx.openProjected(c)
  },
})

// ---------- Встречи внешних календарей: только просмотр, по клику — подробности ----------

const extClass = (ev: ExtEvent): string =>
  ' external' + (ev.myStatus === 'declined' ? ' declined' : ev.myStatus === 'needsAction' ? ' invited' : ev.myStatus === 'tentative' ? ' tentative' : '')

const extProps = (ev: ExtEvent, ctx: CalItemCtx, title: string) => ({
  'data-testid': 'cal-external',
  style: { '--ext-color': 'var(--meeting)' } as React.CSSProperties,
  title: `${title}\n${PROVIDER_NAME[ev.provider]}${ev.myStatus === 'needsAction' ? ' · ждёт ответа' : ''}`,
  onPointerDown: (e: React.PointerEvent) => e.stopPropagation(),
  onClick: (e: React.MouseEvent) => {
    e.stopPropagation()
    ctx.openExternal(ev)
  },
})

const ExtMark = ({ ev }: { ev: ExtEvent }) => (
  <span className="cal-ext-mark" aria-label={PROVIDER_NAME[ev.provider]}>{ev.provider === 'google' ? 'G' : 'Я'}</span>
)

// ---------- Чип «весь день» ----------

export function CalChip({ card: c, ctx }: { card: Card; ctx: CalItemCtx }) {
  const ext = ctx.externalOf(c)
  if (ext) {
    return (
      <div className={'cal-chip' + extClass(ext)} {...extProps(ext, ctx, c.title)}>
        <ExtMark ev={ext} />
        <span className="cal-chip-title">{c.title}</span>
      </div>
    )
  }
  const projected = ctx.projectedTitle(c)
  if (projected !== undefined) {
    return (
      <div
        // Событие не выполняется — его будущие повторения выглядят как обычные
        className={'cal-chip ' + (isBlock(c) ? 'projected-event' : 'projected') + kindClass(c, ctx)}
        data-testid="cal-projected"
        style={colorVars(c, ctx)}
        title={projected}
        {...projectedHandlers(c, ctx)}
      >
        <span className="cal-chip-title">{c.title}</span>
        <Avatars card={c} ctx={ctx} as="span" className="cal-chip-avatars" />
      </div>
    )
  }
  const { dragging, armed } = ctx.drag.stateOf(c.id, ['allday'])
  // Многодневные не таскаем в календаре (диапазон меняется в Ганте/карточке) — открываем по клику
  const isRange = !!c.endDate
  return (
    <div
      className={
        cls('cal-chip', { done: !!c.done, overdue: ctx.isOverdue(c), 'is-dragging': dragging, armed }) +
        kindClass(c, ctx) +
        (isRange ? ' range' : '')
      }
      style={colorVars(c, ctx)}
      title={isRange ? `${c.title} (многодневная — правьте в Ганте)` : c.title}
      onPointerDown={(e) => {
        if (!isRange) ctx.drag.beginDrag(e, { kind: 'allday', cardId: c.id }, { durationMin: 60, origDate: c.date })
      }}
      onClick={isRange ? () => ctx.onOpenCard(c.id) : undefined}
      {...ctx.drag.dragEvents}
    >
      {isTask(c) && <DoneCheck card={c} ctx={ctx} className="cal-chip-check" size={12} />}
      <span className="cal-chip-title">{c.title}</span>
      <Avatars card={c} ctx={ctx} as="span" className="cal-chip-avatars" />
    </div>
  )
}

// ---------- Блок на часовой сетке ----------

export function CalEvent({ ev, dayIdx, past, ctx }: { ev: LaidEvent; dayIdx: number; past: boolean; ctx: CalItemCtx }) {
  const c = ev.card
  const dur = c.durationMin ?? 60
  const top = (ev.startMin / 60) * HOUR_H
  const height = Math.max(((ev.endMin - ev.startMin) / 60) * HOUR_H - 2, 18)
  const compact = height < 40
  const label = timeRange(ev.startMin, ev.startMin + dur)
  const style = {
    top,
    height,
    left: `calc(${(ev.col * 100) / ev.cols}% + 2px)`,
    width: `calc(${100 / ev.cols}% - 5px)`,
    ...colorVars(c, ctx),
  } as React.CSSProperties

  const ext = ctx.externalOf(c)
  if (ext) {
    const props = extProps(ext, ctx, `${c.title}\n${label}`)
    return (
      <div className={cls('cal-event', { compact, past }) + extClass(ext)} {...props} style={{ ...style, ...props.style }}>
        <div className="cal-event-toprow">
          <div className="cal-event-title">
            <ExtMark ev={ext} />
            {c.title}
          </div>
        </div>
        <div className="cal-event-time">{label}</div>
      </div>
    )
  }

  const projected = ctx.projectedTitle(c, `\n${label}`)
  if (projected !== undefined) {
    return (
      <div
        className={cls(isBlock(c) ? 'cal-event projected-event' : 'cal-event projected', { compact }) + (isBlock(c) ? kindClass(c, ctx) : '')}
        data-testid="cal-projected"
        style={style}
        title={projected}
        {...projectedHandlers(c, ctx)}
      >
        <div className="cal-event-toprow">
          <div className="cal-event-title">
            {c.title}
          </div>
        </div>
        <div className="cal-event-time">{label}</div>
        <Avatars card={c} ctx={ctx} className="cal-event-avatars" always />
      </div>
    )
  }

  const { dragging, armed } = ctx.drag.stateOf(c.id, ['block', 'resize'])
  const timing = { durationMin: dur, origDate: c.date, origStart: c.start, origDur: dur }
  return (
    <div
      className={
        cls('cal-event', {
          done: !!c.done,
          overdue: ctx.isOverdue(c),
          // Встречи не отмечают выполненными — они просто «проходят». Прошедшие зачёркиваем.
          past: isMeeting(c) && past,
          compact,
          'is-dragging': dragging,
          armed,
        }) + kindClass(c, ctx)
      }
      style={style}
      title={`${c.title}\n${label}`}
      onPointerDown={(e) => {
        const grid = ctx.grid.current
        if (!grid) return
        ctx.drag.beginDrag(e, { kind: 'block', cardId: c.id }, {
          ...timing,
          grabOffsetMin: yToMin(grid, e.clientY) - ev.startMin,
        })
      }}
      {...ctx.drag.dragEvents}
    >
      <div className="cal-event-toprow">
        {isTask(c) && (
          <div className="cal-event-left">
            <DoneCheck card={c} ctx={ctx} className="cal-event-check" size={13} />
          </div>
        )}
        <div className="cal-event-title">
          {isMeeting(c) && <span className="cal-meeting-ico inline-ico" aria-hidden><IcoMeeting size={16} /></span>}
          {c.title}
        </div>
      </div>
      <div className="cal-event-time">{label}</div>
      <Avatars card={c} ctx={ctx} className="cal-event-avatars" always />
      <div
        className="cal-event-resize"
        title="Изменить длительность"
        onPointerDown={(e) =>
          ctx.drag.beginDrag(e, { kind: 'resize', cardId: c.id }, {
            ...timing,
            fixedDayIdx: dayIdx,
            fixedStartMin: ev.startMin,
          })
        }
        {...ctx.drag.dragEvents}
      />
    </div>
  )
}

// ---------- Призрак места броска ----------

export function CalGhost({ startMin, durationMin, title }: { startMin: number; durationMin: number; title: string }) {
  const top = (startMin / 60) * HOUR_H
  const height = Math.max((durationMin / 60) * HOUR_H - 2, 18)
  return (
    <div className="cal-ghost" style={{ top, height }}>
      <div className={`cal-ghost-tip${top < 28 ? ' below' : ''}`}>{timeRange(startMin, startMin + durationMin)}</div>
      <div className="cal-ghost-title">{title}</div>
    </div>
  )
}

// ---------- Карточка панели «Без даты» ----------

export function CalSideCard({ card: c, ctx }: { card: Card; ctx: CalItemCtx }) {
  const { dragging, armed } = ctx.drag.stateOf(c.id, ['unscheduled'])
  return (
    <div
      className={cls('cal-side-card', { done: !!c.done, 'is-dragging': dragging, armed }) + kindClass(c, ctx)}
      style={colorVars(c, ctx)}
      onPointerDown={(e) => ctx.drag.beginDrag(e, { kind: 'unscheduled', cardId: c.id }, { durationMin: 60 })}
      {...ctx.drag.dragEvents}
    >
      <div className="cal-side-title">
        {isMeeting(c) && <span className="inline-ico" aria-hidden><IcoMeeting size={16} /></span>}
        {c.title}
      </div>
      <Avatars card={c} ctx={ctx} className="cal-side-meta" />
    </div>
  )
}
