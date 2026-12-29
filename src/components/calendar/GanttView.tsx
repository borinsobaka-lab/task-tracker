import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { DEFAULT_TASK_COLOR, calColor, textOnColor } from '../../calendarColors'
import { useBoard } from '../../store'
import type { Card, ID, Member } from '../../types'
import { parseDateKey, toDateKey } from '../../utils'
import { AvatarStack, BoardAvatar } from '../Avatar'
import { IcoCalendarDays, IcoMeeting } from '../../icons'
import { EmptyState } from '../../ui'
import { DAY_W, DayGrid, DayHeader, OutOfRange, dragSpan, useDayScale, useDayScroll, useSpanDrag } from './dayScale'
import type { DayScaleHandle } from './dayScale'

/** Диаграмма Ганта: строки-задачи слева (доска + ответственный + название),
 *  справа — временная шкала по дням с полосой от даты начала до даты окончания.
 *  Полосу можно двигать и растягивать на несколько дней (меняет date/endDate).
 *  А протянув от кружка на краю полосы к другой задаче — задать зависимость. */
const ROW_H = 40 // высота дорожки задачи, px (совпадает с .gantt-track height)
const ROW_PITCH = ROW_H // шаг между строками (у .gantt-row нет границ/отступов)
const BAR_CY = 20 // центр полосы по вертикали внутри дорожки (top 8 + высота 24 / 2)

// Протягивание зависимости: тянем от кружка на краю полосы к другой задаче.
interface Connect {
  fromId: ID
  fromEnd: 'start' | 'end' // за какой кружок взялись
  pointerId: number
  lx: number // текущая позиция курсора в координатах SVG-слоя
  ly: number
  overId: ID | null // задача под курсором (цель связи)
}

export const GanttView = forwardRef<
  DayScaleHandle,
  {
    cards: Card[]
    onOpenCard: (id: ID) => void
    /** Гант открытой доски: её значок в строках не нужен, а пустая шкала остаётся — на неё бросают задачи без даты */
    boardId?: ID
  }
>(
  function GanttView({ cards, onOpenCard, boardId }, ref) {
    const store = useBoard()
    const memberById = useMemo(() => new Map(store.members.map((m) => [m.id, m])), [store.members])
    const assigneesOf = (c: Card): Member[] =>
      c.assigneeIds.map((id) => memberById.get(id)).filter((m): m is Member => !!m)
    const projectOf = (c: Card) => (c.kind === 'block' || (boardId && c.boardId === boardId) ? undefined : store.tagOf(c)) // доска задачи (у личного события — нет)
    const isMeeting = (c: Card) => c.kind === 'meeting'
    // Задачи — белые (как карточки во всех разделах), встречи — чёрные,
    // готовые — тёмно-зелёные со штриховкой
    // Покрашенная в календаре задача — своим цветом; выполненная — зелёная
    const colorOf = (c: Card): string => (c.done ? '#16a34a' : calColor(c.color)?.hex ?? (isMeeting(c) ? 'var(--meeting)' : DEFAULT_TASK_COLOR))
    // Прошедшая по времени встреча (у встреч нет отметки «выполнено» — гасим по времени)
    const nowMs = Date.now()
    const isPastMeeting = (c: Card): boolean => {
      if (c.kind !== 'meeting' || !c.date) return false
      if (c.date < today) return true
      if (c.date > today) return false
      if (!c.start) return false // встреча «на весь день» сегодня — ещё не прошла
      const [h, m] = c.start.split(':').map(Number)
      const dt = parseDateKey(c.date)
      dt.setHours(h, m + (c.durationMin ?? 0), 0, 0)
      return dt.getTime() <= nowMs
    }
    // Гасим заголовок (светлее + зачёркнут), как у выполненной задачи
    const dim = (c: Card): boolean => !!c.done || isPastMeeting(c)

    const scrollRef = useRef<HTMLDivElement>(null)
    const svgRef = useRef<SVGSVGElement>(null)
    const today = toDateKey(new Date())
    const { drag, begin: beginDrag, isClick } = useSpanDrag(store.setCardSpan)
    const [connect, setConnect] = useState<Connect | null>(null)
    const connectRef = useRef<Connect | null>(null)
    connectRef.current = connect
    // Строки — только задачи/встречи с датой (без блоков), по возрастанию даты и времени
    const rows = useMemo(
      () =>
        cards
          .filter((c) => !!c.date && c.kind !== 'block')
          .sort((a, b) =>
            a.date! < b.date! ? -1 : a.date! > b.date! ? 1 : (a.start ?? '').localeCompare(b.start ?? ''),
          ),
      [cards],
    )
    const rowIndex = useMemo(() => new Map(rows.map((c, i) => [c.id, i])), [rows])

    const scale = useDayScale(rows, today)
    const { gridW } = scale
    const idxOf = scale.idx
    const lastIdx = scale.days.length - 1
    const scroll = useDayScroll(scrollRef, scale)
    useImperativeHandle(ref, () => scroll)

    // Связи-зависимости: рисуем, только если обе задачи есть на диаграмме
    const connectors = useMemo(() => {
      const out: { key: string; from: ID; to: ID; x1: number; y1: number; x2: number; y2: number; done: boolean }[] = []
      for (const blocked of rows) {
        const ri = rowIndex.get(blocked.id)
        if (ri === undefined) continue
        for (const blockerId of blocked.blockedBy ?? []) {
          const bi = rowIndex.get(blockerId)
          if (bi === undefined) continue
          const blocker = rows[bi]
          const bEnd = idxOf(blocker.endDate ?? blocker.date!)
          const kStart = idxOf(blocked.date!)
          if (bEnd < 0 || kStart < 0 || bEnd > lastIdx || kStart > lastIdx) continue
          out.push({
            key: blockerId + '>' + blocked.id,
            from: blockerId,
            to: blocked.id,
            x1: (bEnd + 1) * DAY_W, // правый край (финиш) предшественника
            y1: bi * ROW_PITCH + BAR_CY,
            x2: kStart * DAY_W, // левый край (старт) зависимой задачи
            y2: ri * ROW_PITCH + BAR_CY,
            done: !!blocker.done,
          })
        }
      }
      return out
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [rows, rowIndex, scale])

    // ---------- Протягивание зависимости ----------
    const beginConnect = (c: Card, fromEnd: 'start' | 'end') => (e: React.PointerEvent) => {
      if (e.button !== 0) return
      e.preventDefault()
      e.stopPropagation()
      if (rowIndex.get(c.id) === undefined) return
      let lx = 0
      let ly = 0
      const svg = svgRef.current
      if (svg) {
        const r = svg.getBoundingClientRect()
        lx = e.clientX - r.left
        ly = e.clientY - r.top
      }
      setConnect({ fromId: c.id, fromEnd, pointerId: e.pointerId, lx, ly, overId: null })
    }
    useEffect(() => {
      const move = (e: PointerEvent) => {
        const cn = connectRef.current
        if (!cn || e.pointerId !== cn.pointerId) return
        const svg = svgRef.current
        if (!svg) return
        const r = svg.getBoundingClientRect()
        const lx = e.clientX - r.left
        const ly = e.clientY - r.top
        let overId: ID | null = null
        const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null
        const holder = el && el.closest ? (el.closest('[data-card-id]') as HTMLElement | null) : null
        const id = holder?.getAttribute('data-card-id')
        if (id && id !== cn.fromId) overId = id
        setConnect({ ...cn, lx, ly, overId })
      }
      const up = (e: PointerEvent) => {
        const cn = connectRef.current
        if (!cn || e.pointerId !== cn.pointerId) return
        if (cn.overId && cn.overId !== cn.fromId) {
          // конец полосы → «эта блокирует ту»; начало полосы → «та блокирует эту»
          if (cn.fromEnd === 'end') store.addDependency(cn.fromId, cn.overId)
          else store.addDependency(cn.overId, cn.fromId)
        }
        // Клик по полосе после протягивания не возникает (pointerdown был на кружке,
        // а не на полосе), поэтому гасить click тут не нужно — иначе «съедался» бы
        // следующий честный клик по любой задаче.
        setConnect(null)
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', up)
      window.addEventListener('pointercancel', up)
      return () => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
        window.removeEventListener('pointercancel', up)
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [rows, rowIndex])

    // Начальная точка протягиваемой связи (в координатах SVG-слоя)
    const connectSrc = useMemo(() => {
      if (!connect) return null
      const i = rowIndex.get(connect.fromId)
      if (i === undefined) return null
      const c = rows[i]
      const x = connect.fromEnd === 'end' ? (idxOf(c.endDate ?? c.date!) + 1) * DAY_W : idxOf(c.date!) * DAY_W
      return { x, y: i * ROW_PITCH + BAR_CY }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [connect, rows, rowIndex, scale])

    const totalH = rows.length * ROW_PITCH

    if (rows.length === 0 && !boardId) {
      return (
        <EmptyState className="gantt-empty" icon={<IcoCalendarDays size={40} color="#f97316" />} title="Нет запланированных задач">
          Добавьте задачам даты — и они появятся на диаграмме.
        </EmptyState>
      )
    }

    // Ортогональный маршрут «финиш → старт»: короткий выступ вправо от финиша
    // предшественника, спуск в промежуток между строками, горизонталь в этом
    // промежутке (не пересекает полосы) и заход в задачу СЛЕВА (по хронологии).
    const GAP = 10
    const connGeom = (c: { x1: number; y1: number; x2: number; y2: number }) => {
      // Горизонтальный участок ведём в промежутке рядом с предшественником —
      // он всегда попадает между строками (не под полосой), поэтому крестик
      // удаления там кликабелен, даже если задачи не соседние.
      const midY = c.y1 + (c.y2 >= c.y1 ? ROW_PITCH / 2 : -ROW_PITCH / 2)
      const ax = c.x1 + GAP
      const bx = c.x2 - GAP
      const d = `M${c.x1},${c.y1} L${ax},${c.y1} L${ax},${midY} L${bx},${midY} L${bx},${c.y2} L${c.x2},${c.y2}`
      return { d, mx: (ax + bx) / 2, my: midY }
    }

    return (
      <div
        className={'gantt-root' + (drag ? ' dragging' : '') + (connect ? ' connecting' : '')}
        ref={scrollRef}
        style={{ ['--gantt-day-w' as string]: `${DAY_W}px` }}
      >
        <div className="gantt-inner">
          <DayHeader scale={scale} corner="Задача" />

          {/* Строки-задачи */}
          <div className="gantt-body">
            {/* Подложка — под связями */}
            <DayGrid scale={scale} height={rows.length ? totalH : '60vh'} />

            {/* Слой связей — под дорожками (стрелки проходят ПОД задачами и их названиями) */}
            <svg
              className="gantt-connectors"
              ref={svgRef}
              width={gridW}
              height={totalH}
              viewBox={`0 0 ${gridW} ${totalH}`}
            >
              <defs>
                <marker id="gantt-arrow" markerWidth="7" markerHeight="7" refX="5.5" refY="3" orient="auto">
                  <path d="M0,0 L6,3 L0,6 Z" fill="#f59e0b" />
                </marker>
                <marker id="gantt-arrow-done" markerWidth="7" markerHeight="7" refX="5.5" refY="3" orient="auto">
                  <path d="M0,0 L6,3 L0,6 Z" fill="#16a34a" />
                </marker>
              </defs>
              {/* Только видимые стрелки — под задачами */}
              {connectors.map((c) => (
                <path
                  key={c.key}
                  d={connGeom(c).d}
                  className={'gantt-conn' + (c.done ? ' done' : '')}
                  markerEnd={`url(#${c.done ? 'gantt-arrow-done' : 'gantt-arrow'})`}
                />
              ))}
            </svg>

            {rows.map((c) => {
              const project = projectOf(c)
              const assignees = assigneesOf(c)
              const dr = drag && drag.cardId === c.id ? drag : null
              const span = dr ? dragSpan(dr) : { from: c.date!, to: c.endDate ?? c.date! }
              // Начало или конец за краем шкалы — полоса обрезана по краю
              const startIdx = Math.max(0, idxOf(span.from))
              const endIdx = Math.min(lastIdx, idxOf(span.to))
              const has = startIdx <= endIdx
              const isTarget = connect?.overId === c.id
              return (
                <div key={c.id} className="gantt-row">
                  <div className="gantt-left">
                    {project && <BoardAvatar board={project} size="xs" />}
                    {assignees.length > 0 && <AvatarStack members={assignees} size="xs" />}
                    <button type="button" className={'gantt-task-title' + (dim(c) ? ' done' : '')} title={c.title} onClick={() => onOpenCard(c.id)}>
                      {isMeeting(c) && (
                        <span className="inline-ico" aria-hidden>
                          <IcoMeeting size={13} />
                        </span>
                      )}
                      {c.title}
                    </button>
                  </div>
                  <div className="gantt-track" style={{ width: gridW }}>
                    {!has && <OutOfRange card={c} scale={scale} onOpen={() => onOpenCard(c.id)} top={8} />}
                    {has && (
                      <>
                        <div
                          className={
                            'gantt-bar' +
                            (c.done ? ' done' : '') +
                            (!c.done && !isMeeting(c) ? ' task' : '') +
                            (isMeeting(c) ? ' meeting' : '') +
                            (isPastMeeting(c) ? ' past' : '') +
                            (dr ? ' active' : '') +
                            (isTarget ? ' dep-target' : '')
                          }
                          data-card-id={c.id}
                          style={{
                            left: startIdx * DAY_W + 2,
                            width: (endIdx - startIdx + 1) * DAY_W - 4,
                            backgroundColor: colorOf(c),
                            ...(!c.done && !isMeeting(c) ? { color: textOnColor(calColor(c.color)?.hex ?? DEFAULT_TASK_COLOR), boxShadow: 'var(--shadow-sm)' } : {}),
                          }}
                          title={c.title}
                          onPointerDown={beginDrag(c, 'move')}
                          onClick={() => isClick() && !connectRef.current && onOpenCard(c.id)}
                        >
                          <span
                            className="gantt-handle gantt-handle-l"
                            onPointerDown={beginDrag(c, 'resize-l')}
                            onClick={(e) => e.stopPropagation()}
                          />
                          {c.start && !c.endDate && <span className="gantt-bar-label">{c.start}</span>}
                          <span
                            className="gantt-handle gantt-handle-r"
                            onPointerDown={beginDrag(c, 'resize-r')}
                            onClick={(e) => e.stopPropagation()}
                          />
                        </div>
                        {/* Название задачи справа от полосы */}
                        <span
                          className={'gantt-bar-name' + (dim(c) ? ' done' : '')}
                          style={{ left: (endIdx + 1) * DAY_W + 8 }}
                        >
                          {c.title}
                        </span>
                        {/* Кружки-порты для протягивания зависимости */}
                        <span
                          className="gantt-dot gantt-dot-l"
                          data-card-id={c.id}
                          style={{ left: startIdx * DAY_W + 2 }}
                          onPointerDown={beginConnect(c, 'start')}
                          title="Протяните к другой задаче, чтобы задать зависимость"
                        />
                        <span
                          className="gantt-dot gantt-dot-r"
                          data-card-id={c.id}
                          style={{ left: (endIdx + 1) * DAY_W - 2 }}
                          onPointerDown={beginConnect(c, 'end')}
                          title="Протяните к другой задаче, чтобы задать зависимость"
                        />
                      </>
                    )}
                  </div>
                </div>
              )
            })}

            {/* Верхний слой: невидимые «дорожки» для наведения + крестик удаления и
                линия протягивания. Над строками, поэтому связь ловит наведение (полоса
                её не перехватывает) и при этом не поднимает точки-порты у задачи. */}
            <svg
              className="gantt-connectors gantt-connectors-hit"
              width={gridW}
              height={totalH}
              viewBox={`0 0 ${gridW} ${totalH}`}
            >
              {connectors.map((c) => {
                const g = connGeom(c)
                return (
                  <g className="gantt-conn-g" key={c.key}>
                    {/* Подсветка стрелки при наведении (поверх задач, только на hover) */}
                    <path d={g.d} className="gantt-conn-hilite" />
                    {/* Широкая невидимая дорожка — по ней ловим наведение/клик */}
                    <path d={g.d} className="gantt-conn-hit" onClick={() => store.removeDependency(c.from, c.to)} />
                    {/* Красный крестик при наведении — клик удаляет зависимость */}
                    <g
                      className="gantt-conn-x"
                      transform={`translate(${g.mx},${g.my})`}
                      onClick={() => store.removeDependency(c.from, c.to)}
                    >
                      <circle r="8" />
                      <line x1="-3.2" y1="-3.2" x2="3.2" y2="3.2" />
                      <line x1="3.2" y1="-3.2" x2="-3.2" y2="3.2" />
                    </g>
                  </g>
                )
              })}
              {connect && connectSrc && (
                <line
                  className="gantt-conn-drag"
                  x1={connectSrc.x}
                  y1={connectSrc.y}
                  x2={connect.lx}
                  y2={connect.ly}
                />
              )}
            </svg>
          </div>
        </div>
      </div>
    )
  },
)
