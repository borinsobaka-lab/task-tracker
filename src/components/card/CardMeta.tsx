// Участники и срок задачи — верхний блок окна. Поповеры открываются и по кнопкам
// «Участники» / «Даты» в шапке, поэтому их состояние (open) задаёт родитель.

import { useRef, useState } from 'react'
import { useBoard } from '../../store'
import type { BoardStore } from '../../store'
import type { Card, ID, Member } from '../../types'
import { fmtDayMonth, parseDateKey, toDateKey } from '../../utils'
import { IcoCalendar, IcoCheck, IcoPlus } from '../../icons'
import { Button, FieldLabel, useDismiss, Select } from '../../ui'
import { Avatar } from '../Avatar'
import { DURATION_OPTIONS, durLabel } from './cardUtils'
import { cardLabels } from '../../labels'
import { LabelChip, LabelPicker } from './Labels'
import { CAL_COLORS, calColor } from '../../calendarColors'

type PopState = { open: boolean; setOpen: (open: boolean) => void }

export function MembersField({ card, open, setOpen }: { card: Card } & PopState) {
  const store = useBoard()
  const ref = useRef<HTMLDivElement>(null)
  useDismiss(open, [ref], () => setOpen(false))

  const assignees = card.assigneeIds.map((id) => store.members.find((m) => m.id === id)).filter((m): m is Member => !!m)
  // Блок появляется, только когда участники есть или их выбирают
  if (!assignees.length && !open) return null

  return (
    <div className="cm-meta-block" ref={ref}>
      <FieldLabel>Участники</FieldLabel>
      <div className="cm-members">
        {assignees.map((m) => (
          <Avatar key={m.id} member={m} />
        ))}
        <button type="button" className="cm-add-member" title="Назначить участников" aria-label="Назначить участников" onClick={() => setOpen(!open)}>
          <IcoPlus size={16} />
        </button>
      </div>
      {open && (
        <div className="cm-pop cm-pop-members">
          <MemberPicker card={card} />
        </div>
      )}
    </div>
  )
}

/** Кого можно поставить ответственным: участники доски задачи. Уже назначенные
 *  без доступа к доске тоже в списке — чтобы их можно было снять. */
export function assignableMembers(store: BoardStore, card: Card): Member[] {
  const people = store.membersOfBoard(card.boardId)
  const extra = store.members.filter((m) => card.assigneeIds.includes(m.id) && !people.includes(m))
  return extra.length ? [...people, ...extra] : people
}

/** Список участников с галочками — назначить/снять ответственного */
export function MemberPicker({ card }: { card: Card }) {
  const store = useBoard()
  const toggle = (memberId: ID) => {
    const has = card.assigneeIds.includes(memberId)
    store.updateCard(card.id, { assigneeIds: has ? card.assigneeIds.filter((x) => x !== memberId) : [...card.assigneeIds, memberId] })
  }
  const pickable = assignableMembers(store, card)
  if (pickable.length === 0) return <div className="muted cm-pop-empty">Участников пока нет — добавьте их в настройках</div>
  return (
    <>
      {pickable.map((m) => (
        <button type="button" key={m.id} className="cm-member-row" onClick={() => toggle(m.id)}>
          <Avatar member={m} size="sm" />
          <span className="cm-member-name">{m.name}</span>
          {card.assigneeIds.includes(m.id) && (
            <span className="cm-member-check">
              <IcoCheck size={15} />
            </span>
          )}
        </button>
      ))}
    </>
  )
}

/** Подпись чипа срока: «12 дек, 14:00 · 1 ч», «12 дек · весь день», «12 – 14 дек» */
function dateChipLabel(card: Card): string {
  if (!card.date) return 'Добавить дату'
  const from = fmtDayMonth(parseDateKey(card.date))
  if (card.endDate) return `${from} – ${fmtDayMonth(parseDateKey(card.endDate))}`
  return from + (card.start ? `, ${card.start} · ${durLabel(card.durationMin ?? 60)}` : ' · весь день')
}

/** Цвет задачи в календаре. Показывается только в окне, открытом из «Календаря»:
 *  на досках задачи не красятся. */
export function ColorField({ card }: { card: Card }) {
  const store = useBoard()
  const ref = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  useDismiss(open, [ref], () => setOpen(false))
  const cur = calColor(card.color)
  const pick = (key: string | undefined) => {
    store.updateCard(card.id, { color: key })
    setOpen(false)
  }
  return (
    <div className="cm-meta-block" ref={ref}>
      <FieldLabel>Цвет</FieldLabel>
      <button type="button" className={'chip cm-color-chip' + (cur ? ' active' : '')} onClick={() => setOpen(!open)} data-testid="card-color">
        <span className={'cm-color-dot' + (cur ? '' : ' none')} style={cur ? { background: cur.hex } : undefined} aria-hidden />
        {cur ? cur.name : 'По умолчанию'}
      </button>
      {open && (
        <div className="cm-pop cm-pop-color" role="listbox" aria-label="Цвет в календаре">
          <div className="cm-color-grid">
            {CAL_COLORS.map((c) => (
              <button
                key={c.key}
                type="button"
                role="option"
                aria-selected={card.color === c.key}
                aria-label={c.name}
                title={c.name}
                className={'cm-color-swatch' + (card.color === c.key ? ' on' : '')}
                style={{ background: c.hex }}
                onClick={() => pick(c.key)}
              >
                {card.color === c.key && <IcoCheck size={14} />}
              </button>
            ))}
          </div>
          <button type="button" role="option" aria-selected={!cur} className={'cm-color-default' + (cur ? '' : ' on')} onClick={() => pick(undefined)}>
            <span className="cm-color-dot none" aria-hidden />
            По умолчанию
          </button>
        </div>
      )}
    </div>
  )
}

export function DateField({ card, open, setOpen, always }: { card: Card; always?: boolean } & PopState) {
  const ref = useRef<HTMLDivElement>(null)
  useDismiss(open, [ref], () => setOpen(false))
  const isBlock = card.kind === 'block'
  if (!card.date && !open && !always) return null
  return (
    <div className="cm-meta-block" ref={ref}>
      <FieldLabel>{isBlock ? 'Время' : 'Срок'}</FieldLabel>
      <button type="button" className={'chip cm-date-chip' + (card.date ? ' active' : '')} onClick={() => setOpen(!open)}>
        <IcoCalendar size={14} aria-hidden />
        {dateChipLabel(card)}
      </button>
      {open && (
        <div className="cm-pop cm-pop-date">
          <DatePicker card={card} onDone={() => setOpen(false)} />
        </div>
      )}
    </div>
  )
}

/** Выбор даты, времени и длительности (или диапазона дней) задачи */
export function DatePicker({ card, onDone }: { card: Card; onDone: () => void }) {
  const store = useBoard()
  const [date, setDate] = useState(card.date ?? toDateKey(new Date()))
  const [endDate, setEndDate] = useState(card.endDate ?? '')
  const [range, setRange] = useState(!!card.endDate)
  const [time, setTime] = useState(card.start ?? '')
  const [dur, setDur] = useState(card.start ? String(card.durationMin ?? 60) : 'allday')

  const save = () => {
    if (!date) return
    if (range) store.setCardSpan(card.id, date, endDate && endDate >= date ? endDate : date)
    else if (dur === 'allday' || !time) store.scheduleCard(card.id, date, null)
    else store.scheduleCard(card.id, date, time, Number(dur))
    onDone()
  }
  const clear = () => {
    store.scheduleCard(card.id, null)
    onDone()
  }

  const durationOptions = DURATION_OPTIONS.some((o) => o.value === dur) ? DURATION_OPTIONS : [{ value: dur, label: durLabel(Number(dur)) }, ...DURATION_OPTIONS]

  return (
    <>
      <div>
        <FieldLabel>{range ? 'Дата начала' : 'Дата'}</FieldLabel>
        <input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} />
      </div>
      {range ? (
        <div>
          <FieldLabel>Дата окончания</FieldLabel>
          <input type="date" className="input" value={endDate} min={date} onChange={(e) => setEndDate(e.target.value)} />
        </div>
      ) : (
        <div className="cm-date-grid">
          <div>
            <FieldLabel>Время</FieldLabel>
            <input
              type="time"
              className="input"
              value={time}
              onChange={(e) => {
                const v = e.target.value
                setTime(v)
                if (v && dur === 'allday') setDur('60')
                if (!v) setDur('allday')
              }}
            />
          </div>
          <div>
            <FieldLabel>Длительность</FieldLabel>
            <Select
              value={dur}
              onChange={(e) => {
                setDur(e.target.value)
                if (e.target.value === 'allday') setTime('')
              }}
            >
              {durationOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </div>
        </div>
      )}
      <label className="cm-range-toggle">
        <input
          type="checkbox"
          checked={range}
          onChange={(e) => {
            const on = e.target.checked
            setRange(on)
            if (on) {
              setTime('')
              setDur('allday')
              if (!endDate || endDate < date) setEndDate(date)
            } else {
              setEndDate('')
            }
          }}
        />
        Несколько дней (диапазон)
      </label>
      <div className="cm-pop-actions">
        <Button variant="primary" size="sm" disabled={!date} onClick={save}>
          Сохранить
        </Button>
        <Button size="sm" disabled={!card.date} onClick={clear}>
          Убрать дату
        </Button>
      </div>
    </>
  )
}

/** Метки задачи: плашки и «+», выбор — в поповере (открывается и кнопкой «Метки» в шапке) */
export function LabelsField({ card, open, setOpen }: { card: Card } & PopState) {
  const store = useBoard()
  const ref = useRef<HTMLDivElement>(null)
  useDismiss(open, [ref], () => setOpen(false))
  const labels = cardLabels(card, store.allBoards.find((b) => b.id === card.boardId))
  if (!labels.length && !open) return null
  return (
    <div className="cm-meta-block" ref={ref}>
      <FieldLabel>Метки</FieldLabel>
      <div className="cm-labels">
        {labels.map((l) => (
          <button key={l.id} type="button" className="cm-label-btn" onClick={() => setOpen(!open)}>
            <LabelChip label={l} />
          </button>
        ))}
        <button type="button" className="cm-add-member" title="Добавить метку" aria-label="Добавить метку" onClick={() => setOpen(!open)}>
          <IcoPlus size={16} />
        </button>
      </div>
      {open && (
        <div className="cm-pop cm-pop-labels">
          <LabelPicker card={card} />
        </div>
      )}
    </div>
  )
}
