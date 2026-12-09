// Участники и срок задачи — верхний блок окна. Поповеры открываются и по кнопкам
// «Участники» / «Даты» в шапке, поэтому их состояние (open) задаёт родитель.

import { useEffect, useRef, useState } from 'react'
import { useBoard } from '../../store'
import type { Card, ID, Member } from '../../types'
import { fmtDayMonth, parseDateKey, toDateKey } from '../../utils'
import { IcoCalendar, IcoCheck, IcoPlus } from '../../icons'
import { Button, FieldLabel, useDismiss } from '../../ui'
import { Avatar } from '../Avatar'
import { DURATION_OPTIONS, durLabel } from './cardUtils'

type PopState = { open: boolean; setOpen: (open: boolean) => void }

export function MembersField({ card, open, setOpen }: { card: Card } & PopState) {
  const store = useBoard()
  const ref = useRef<HTMLDivElement>(null)
  useDismiss(open, [ref], () => setOpen(false))

  const assignees = card.assigneeIds.map((id) => store.members.find((m) => m.id === id)).filter((m): m is Member => !!m)
  const toggle = (memberId: ID) => {
    const has = card.assigneeIds.includes(memberId)
    store.updateCard(card.id, { assigneeIds: has ? card.assigneeIds.filter((x) => x !== memberId) : [...card.assigneeIds, memberId] })
  }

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
          {store.members.length === 0 ? (
            <div className="muted cm-pop-empty">Участников пока нет — добавьте их в настройках</div>
          ) : (
            store.members.map((m) => (
              <button type="button" key={m.id} className="cm-member-row" onClick={() => toggle(m.id)}>
                <Avatar member={m} size="sm" />
                <span className="cm-member-name">{m.name}</span>
                {card.assigneeIds.includes(m.id) && (
                  <span className="cm-member-check">
                    <IcoCheck size={15} />
                  </span>
                )}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  )
}

/** Подпись чипа срока: «12 дек, 14:00 · 1 ч», «12 дек · весь день», «12 – 14 дек» */
function dateChipLabel(card: Card): string {
  if (!card.date) return 'Добавить дату'
  const from = fmtDayMonth(parseDateKey(card.date))
  if (card.endDate) return `${from} – ${fmtDayMonth(parseDateKey(card.endDate))}`
  return from + (card.start ? `, ${card.start} · ${durLabel(card.durationMin ?? 60)}` : ' · весь день')
}

export function DateField({ card, open, setOpen }: { card: Card } & PopState) {
  const store = useBoard()
  const ref = useRef<HTMLDivElement>(null)
  useDismiss(open, [ref], () => setOpen(false))
  const isBlock = card.kind === 'block'

  const [date, setDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [range, setRange] = useState(false)
  const [time, setTime] = useState('')
  const [dur, setDur] = useState('allday')

  // При открытии — значения из карточки
  useEffect(() => {
    if (!open) return
    setDate(card.date ?? toDateKey(new Date()))
    setEndDate(card.endDate ?? '')
    setRange(!!card.endDate)
    setTime(card.start ?? '')
    setDur(card.start ? String(card.durationMin ?? 60) : 'allday')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const save = () => {
    if (!date) return
    if (range) store.setCardSpan(card.id, date, endDate && endDate >= date ? endDate : date)
    else if (dur === 'allday' || !time) store.scheduleCard(card.id, date, null)
    else store.scheduleCard(card.id, date, time, Number(dur))
    setOpen(false)
  }
  const clear = () => {
    store.scheduleCard(card.id, null)
    setOpen(false)
  }

  const durationOptions = DURATION_OPTIONS.some((o) => o.value === dur) ? DURATION_OPTIONS : [{ value: dur, label: durLabel(Number(dur)) }, ...DURATION_OPTIONS]

  return (
    <div className="cm-meta-block" ref={ref}>
      <FieldLabel>{isBlock ? 'Время' : 'Срок'}</FieldLabel>
      <button type="button" className={'chip cm-date-chip' + (card.date ? ' active' : '')} onClick={() => setOpen(!open)}>
        <IcoCalendar size={14} aria-hidden />
        {dateChipLabel(card)}
      </button>
      {open && (
        <div className="cm-pop cm-pop-date">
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
                <select
                  className="input"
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
                </select>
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
        </div>
      )}
    </div>
  )
}
