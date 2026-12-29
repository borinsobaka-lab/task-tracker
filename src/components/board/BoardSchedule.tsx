// Виды «Гант» и «Таймлайн» раздела «Доска»: те же задачи, что на доске (с тем же
// фильтром), но по датам. Сбоку — панель «Без даты»: перетащите задачу на день.
// Выполненные задачи с прошедшим сроком не показываем — планировать там нечего.

import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { useBoard } from '../../store'
import type { Card, Column, ID, Member } from '../../types'
import { fmtDayMonth, parseDateKey, toDateKey } from '../../utils'
import { isMobileViewport } from '../../config'
import { AvatarStack } from '../Avatar'
import { IcoArrowLeft, IcoArrowRight } from '../../icons'
import { IconButton } from '../../ui'
import { GanttView } from '../calendar/GanttView'
import type { DayScaleHandle } from '../calendar/dayScale'
import { BoardTimeline } from './BoardTimeline'
import './schedule.css'

interface Group {
  column: Column
  cards: Card[]
}

interface Props {
  mode: 'gantt' | 'timeline'
  boardId: ID
  columns: Column[]
  matchesFilter: (c: Card) => boolean
  memberFilter: ReadonlySet<ID>
  onOpenCard: (id: ID) => void
}

export const BoardSchedule = forwardRef<DayScaleHandle, Props>(function BoardSchedule(
  { mode, boardId, columns, matchesFilter, memberFilter, onOpenCard },
  ref,
) {
  const store = useBoard()
  const viewRef = useRef<DayScaleHandle>(null)
  useImperativeHandle(ref, () => ({
    scrollToToday: () => viewRef.current?.scrollToToday(),
    dayAt: (x, y) => viewRef.current?.dayAt(x, y) ?? null,
  }))
  const today = toDateKey(new Date())

  const { dated, undated } = useMemo(() => {
    const dated: Card[] = []
    const undated: Group[] = []
    const seen = new Set<ID>() // задача и её зеркало на одной доске — один раз
    for (const column of columns) {
      const cards: Card[] = []
      for (const { card } of store.boardItems(column.id)) {
        if (seen.has(card.id) || !matchesFilter(card)) continue
        seen.add(card.id)
        if (!card.date) {
          if (!card.done) cards.push(card)
        } else if (!card.done || (card.endDate ?? card.date) >= today) dated.push(card)
      }
      if (cards.length) undated.push({ column, cards })
    }
    return { dated, undated }
    // columns — новый массив при каждой перерисовке, но меняется только вместе с данными
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.data, boardId, matchesFilter, today])

  return (
    <div className="bsch">
      {mode === 'gantt' ? (
        <GanttView ref={viewRef} cards={dated} boardId={boardId} onOpenCard={onOpenCard} />
      ) : (
        <BoardTimeline ref={viewRef} cards={dated} memberFilter={memberFilter} onOpenCard={onOpenCard} />
      )}
      <UndatedPanel
        groups={undated}
        dayAt={(x, y) => viewRef.current?.dayAt(x, y) ?? null}
        onSchedule={(id, day) => store.scheduleCard(id, day)}
        onOpenCard={onOpenCard}
      />
    </div>
  )
})

const LS_OPEN = 'tt.boardUndatedOpen'

interface Drag {
  card: Card
  pointerId: number
  x0: number
  y0: number
  x: number
  y: number
  day: string | null
  moved: boolean
}

function UndatedPanel({
  groups,
  dayAt,
  onSchedule,
  onOpenCard,
}: {
  groups: Group[]
  dayAt: (x: number, y: number) => string | null
  onSchedule: (id: ID, day: string) => void
  onOpenCard: (id: ID) => void
}) {
  const store = useBoard()
  const count = groups.reduce((n, g) => n + g.cards.length, 0)
  const [open, setOpen] = useState(() => (localStorage.getItem(LS_OPEN) ?? (isMobileViewport() ? '0' : '1')) === '1')
  const toggle = () => {
    localStorage.setItem(LS_OPEN, open ? '0' : '1')
    setOpen(!open)
  }
  const membersOf = (c: Card) => c.assigneeIds.map((id) => store.members.find((m) => m.id === id)).filter((m): m is Member => !!m)

  // Перетаскивание мышью; на телефоне касание прокручивает список, а нажатие открывает задачу
  const [drag, setDrag] = useState<Drag | null>(null)
  const live = useRef({ drag, dayAt, onSchedule })
  live.current = { drag, dayAt, onSchedule }
  const justDragged = useRef(false)
  const active = !!drag
  useEffect(() => {
    if (!active) return
    const move = (e: PointerEvent) => {
      const d = live.current.drag
      if (!d || e.pointerId !== d.pointerId) return
      const moved = d.moved || Math.hypot(e.clientX - d.x0, e.clientY - d.y0) > 5
      setDrag({ ...d, x: e.clientX, y: e.clientY, moved, day: moved ? live.current.dayAt(e.clientX, e.clientY) : null })
    }
    const end = (e: PointerEvent) => {
      const d = live.current.drag
      if (!d || e.pointerId !== d.pointerId) return
      setDrag(null)
      if (!d.moved) return
      justDragged.current = true
      setTimeout(() => (justDragged.current = false), 50)
      const day = e.type === 'pointerup' ? live.current.dayAt(e.clientX, e.clientY) : null
      if (day) live.current.onSchedule(d.card.id, day)
    }
    const cancel = (e: KeyboardEvent) => e.key === 'Escape' && setDrag(null)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
    window.addEventListener('keydown', cancel)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      window.removeEventListener('keydown', cancel)
    }
  }, [active])

  return (
    <aside className={'bsch-side' + (open ? '' : ' collapsed')} aria-label="Задачи без даты">
      <div className="bsch-side-head">
        <button type="button" className="bsch-side-title" onClick={toggle} aria-expanded={open}>
          Без даты{count ? ` · ${count}` : ''}
        </button>
        <IconButton icon={open ? IcoArrowRight : IcoArrowLeft} label={open ? 'Свернуть «Без даты»' : 'Развернуть «Без даты»'} className="bsch-side-toggle" onClick={toggle} />
      </div>
      {open && (
        <div className="bsch-side-list">
          {count === 0 && <div className="muted bsch-side-empty">У всех задач есть дата</div>}
          {count > 0 && <div className="muted bsch-side-hint">Перетащите задачу на день</div>}
          {groups.map((g) => (
            <div key={g.column.id}>
              <div className="bsch-side-stage">{g.column.title}</div>
              {g.cards.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={'bsch-side-card' + (drag?.moved && drag.card.id === c.id ? ' dragging' : '')}
                  onPointerDown={(e) => {
                    if (e.button !== 0 || e.pointerType === 'touch') return
                    e.preventDefault()
                    setDrag({ card: c, pointerId: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, day: null, moved: false })
                  }}
                  onClick={() => !justDragged.current && onOpenCard(c.id)}
                >
                  <span className="bsch-side-card-title">{c.title || 'Без названия'}</span>
                  <AvatarStack members={membersOf(c)} size="xs" />
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
      {drag?.moved && (
        <div className="bsch-ghost" style={{ left: drag.x + 12, top: drag.y + 12 }}>
          <b>{drag.day ? fmtDayMonth(parseDateKey(drag.day)) : 'Наведите на день'}</b>
          <span>{drag.card.title || 'Без названия'}</span>
        </div>
      )}
    </aside>
  )
}
