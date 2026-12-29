// «Таймлайн» доски: дорожка на каждого ответственного, его задачи — полосами по
// дням, плотно друг под другом. Видно, кто чем занят и где перегруз. Задача с
// несколькими ответственными стоит у каждого. Полосу можно сдвинуть и растянуть.

import { forwardRef, useImperativeHandle, useMemo, useRef } from 'react'
import { DEFAULT_TASK_COLOR, calColor, textOnColor } from '../../calendarColors'
import { useBoard } from '../../store'
import type { Card, ID, Member } from '../../types'
import { toDateKey } from '../../utils'
import { Avatar } from '../Avatar'
import { DAY_W, DayGrid, DayHeader, OutOfRange, dragSpan, useDayScale, useDayScroll, useSpanDrag } from '../calendar/dayScale'
import type { DayScale, DayScaleHandle } from '../calendar/dayScale'

const ROW_H = 30
const LANE_PAD = 6
/** Подпись рядом с короткой полосой: примерная ширина знака и предел, px */
const CHAR_W = 7
const LABEL_MAX = 200

interface Placed {
  card: Card
  row: number
  /** Название не помещается в полосу — пишем справа от неё */
  outside: boolean
}
interface Lane {
  key: string
  member: Member | null
  placed: Placed[]
  rows: number
}

const titleOf = (c: Card) => c.title.trim() || 'Без названия'

/** Разложить задачи по строкам дорожки, чтобы полосы и подписи не накладывались */
function pack(cards: Card[], scale: DayScale): { placed: Placed[]; rows: number } {
  const last = scale.days.length - 1
  const ends: number[] = [] // правый край занятого в каждой строке, px
  const placed = [...cards]
    .sort((a, b) => a.date!.localeCompare(b.date!) || (a.start ?? '').localeCompare(b.start ?? '') || a.title.localeCompare(b.title, 'ru'))
    .map((card): Placed => {
      const from = Math.min(last, Math.max(0, scale.idx(card.date!)))
      const to = Math.max(0, Math.min(last, scale.idx(card.endDate ?? card.date!)))
      const label = Math.min(LABEL_MAX, titleOf(card).length * CHAR_W + 16)
      const out = scale.idx(card.endDate ?? card.date!) < 0 || scale.idx(card.date!) > last
      const barW = (to - from + 1) * DAY_W
      const outside = !out && to - from < 2 && label > barW
      const left = from * DAY_W
      // Метка задачи за краем шкалы держится у края экрана — отдаём ей строку целиком
      if (out) return { card, row: ends.push(Infinity) - 1, outside }
      const right = left + barW + (outside ? label + 8 : 0)
      let row = ends.findIndex((e) => e <= left)
      if (row < 0) row = ends.length
      ends[row] = right
      return { card, row, outside }
    })
  return { placed, rows: Math.max(1, ends.length) }
}

export const BoardTimeline = forwardRef<
  DayScaleHandle,
  { cards: Card[]; memberFilter: ReadonlySet<ID>; onOpenCard: (id: ID) => void }
>(function BoardTimeline({ cards, memberFilter, onOpenCard }, ref) {
  const store = useBoard()
  const today = toDateKey(new Date())
  const scale = useDayScale(cards, today)
  const scrollRef = useRef<HTMLDivElement>(null)
  const scroll = useDayScroll(scrollRef, scale)
  useImperativeHandle(ref, () => scroll)
  const { drag, begin, isClick } = useSpanDrag(store.setCardSpan)
  const members = store.members

  const lanes = useMemo((): Lane[] => {
    const known = new Set(members.map((m) => m.id))
    const lane = (member: Member | null, list: Card[]): Lane[] =>
      list.length ? [{ key: member?.id ?? 'none', member, ...pack(list, scale) }] : []
    return [
      ...members
        .filter((m) => memberFilter.size === 0 || memberFilter.has(m.id))
        .flatMap((m) => lane(m, cards.filter((c) => c.assigneeIds.includes(m.id)))),
      ...lane(null, cards.filter((c) => !c.assigneeIds.some((id) => known.has(id)))),
    ]
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cards, scale, memberFilter, store.data.members])

  const last = scale.days.length - 1
  return (
    <div className={'gantt-root btl' + (drag ? ' dragging' : '')} ref={scrollRef} style={{ ['--gantt-day-w' as string]: `${DAY_W}px` }}>
      <div className="gantt-inner">
        <DayHeader scale={scale} corner="Ответственный" />
        <div className={'gantt-body' + (lanes.length ? '' : ' btl-empty')}>
          <DayGrid scale={scale} height="100%" />
          {lanes.map(({ key, member, placed, rows }) => {
            const overdue = placed.filter(({ card: c }) => !c.done && (c.endDate ?? c.date!) < today).length
            return (
              <div key={key} className="btl-lane" data-lane={member?.name ?? ''} style={{ height: Math.max(52, rows * ROW_H + LANE_PAD * 2) }}>
                <div className="gantt-left btl-who">
                  <div className="btl-who-in">
                    {member && <Avatar member={member} size="sm" />}
                    <span className="btl-who-text">
                      <span className="btl-who-name">{member?.name ?? 'Без ответственного'}</span>
                      <span className="btl-who-count">
                        {placed.length} {plural(placed.length)}
                        {overdue > 0 && <span className="btl-overdue"> · просрочено {overdue}</span>}
                      </span>
                    </span>
                  </div>
                </div>
                <div className="btl-track" style={{ width: scale.gridW }}>
                  {placed.map(({ card: c, row, outside }) => {
                    const top = LANE_PAD + row * ROW_H + 2
                    const dr = drag?.cardId === c.id ? drag : null
                    const span = dr ? dragSpan(dr) : { from: c.date!, to: c.endDate ?? c.date! }
                    const from = Math.max(0, scale.idx(span.from))
                    const to = Math.min(last, scale.idx(span.to))
                    if (from > to) return <OutOfRange key={c.id} card={c} scale={scale} onOpen={() => onOpenCard(c.id)} top={top} />
                    const color = calColor(c.color)?.hex ?? DEFAULT_TASK_COLOR
                    const late = !c.done && span.to < today
                    const text = (
                      <>
                        {c.start && <span className="btl-time">{c.start}</span>}
                        {titleOf(c)}
                      </>
                    )
                    // Касанием не таскаем: на телефоне дорожка занята полосами, и её было бы не прокрутить
                    const start = (mode: Parameters<typeof begin>[1]) => (e: React.PointerEvent) => {
                      if (e.pointerType !== 'touch') begin(c, mode)(e)
                    }
                    return (
                      <div key={c.id}>
                        <div
                          role="button"
                          tabIndex={0}
                          className={'gantt-bar btl-bar' + (c.done ? ' done' : '') + (late ? ' late' : '') + (dr ? ' active' : '')}
                          data-card-id={c.id}
                          style={{
                            top,
                            left: from * DAY_W + 2,
                            width: (to - from + 1) * DAY_W - 4,
                            backgroundColor: c.done ? '#16a34a' : color,
                            color: c.done ? '#fff' : textOnColor(color),
                          }}
                          title={titleOf(c) + (late ? ' — просрочена' : '')}
                          onPointerDown={start('move')}
                          onClick={() => isClick() && onOpenCard(c.id)}
                          onKeyDown={(e) => e.key === 'Enter' && onOpenCard(c.id)}
                        >
                          <span className="gantt-handle gantt-handle-l" onPointerDown={start('resize-l')} />
                          {!outside && <span className="btl-bar-text">{text}</span>}
                          <span className="gantt-handle gantt-handle-r" onPointerDown={start('resize-r')} />
                        </div>
                        {outside && (
                          <span className={'btl-label' + (c.done ? ' done' : '')} style={{ top, left: (to + 1) * DAY_W + 4, maxWidth: LABEL_MAX }}>
                            {text}
                          </span>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })}
          {lanes.length === 0 && <div className="btl-empty-text muted">Задач с датой пока нет — перетащите сюда задачу из «Без даты».</div>}
        </div>
      </div>
    </div>
  )
})

function plural(n: number): string {
  const d = n % 10
  const h = n % 100
  return d === 1 && h !== 11 ? 'задача' : d >= 2 && d <= 4 && (h < 12 || h > 14) ? 'задачи' : 'задач'
}
