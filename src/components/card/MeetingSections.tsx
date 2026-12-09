// Поля встречи: ссылка на созвон и повторение

import { useEffect, useRef, useState } from 'react'
import { useBoard } from '../../store'
import type { Card, RecurFreq, RecurrenceRule } from '../../types'
import { parseDateKey } from '../../utils'
import { describeRule, ruleIsValid } from '../../recurrence'
import { RecurrenceFields } from '../RecurrenceFields'
import { FieldLabel } from '../../ui'
import { useDebouncedValue } from '../../hooks/useDebouncedValue'

/** Ссылка на созвон: сохраняется с задержкой, пока поле в фокусе — не перезаписывается */
export function MeetingUrlSection({ card }: { card: Card }) {
  const store = useBoard()
  const [meetingUrl, setMeetingUrl] = useState(card.meetingUrl ?? '')
  const urlFocused = useRef(false)
  const { run, flush } = useDebouncedValue((v: string) => {
    store.updateCard(card.id, { meetingUrl: v.trim() || undefined })
  }, 600)
  useEffect(() => {
    if (!urlFocused.current) setMeetingUrl(card.meetingUrl ?? '')
  }, [card.meetingUrl])

  return (
    <section className="cm-section">
      <FieldLabel>Ссылка на созвон</FieldLabel>
      <div className="cm-meeting-url">
        <input
          className="input"
          type="url"
          inputMode="url"
          placeholder="https://meet.google.com/…  ·  https://zoom.us/…"
          value={meetingUrl}
          onFocus={() => (urlFocused.current = true)}
          onChange={(e) => {
            setMeetingUrl(e.target.value)
            run(e.target.value)
          }}
          onBlur={() => {
            urlFocused.current = false
            flush()
          }}
        />
        {meetingUrl.trim() && (
          <a className="btn btn-sm" href={meetingUrl.trim()} target="_blank" rel="noreferrer">
            Открыть
          </a>
        )}
      </div>
    </section>
  )
}

/** Повторение встречи: включить/выключить и настроить (неделя/месяц + дни). */
export function MeetingRecurrence({ card }: { card: Card }) {
  const store = useBoard()
  const series = card.seriesId ? store.seriesById(card.seriesId) : undefined
  const isRec = !!series && series.kind === 'meeting' && !series.deleted
  const [on, setOn] = useState(isRec)
  const [freq, setFreq] = useState<RecurFreq>(series?.rule.freq ?? 'weekly')
  const [weekdays, setWeekdays] = useState<number[]>(
    series?.rule.weekdays ?? [card.date ? parseDateKey(card.date).getDay() : new Date().getDay()],
  )
  const [monthdays, setMonthdays] = useState<number[]>(
    series?.rule.monthdays ?? [card.date ? parseDateKey(card.date).getDate() : new Date().getDate()],
  )
  const [month, setMonth] = useState<number>(
    series?.rule.month ?? (card.date ? parseDateKey(card.date).getMonth() + 1 : new Date().getMonth() + 1),
  )
  const [day, setDay] = useState<number>(
    series?.rule.day ?? (card.date ? parseDateKey(card.date).getDate() : new Date().getDate()),
  )
  const first = useRef(true)

  const buildRule = (): RecurrenceRule =>
    freq === 'weekly'
      ? { freq, weekdays }
      : freq === 'monthly'
        ? { freq, monthdays }
        : freq === 'yearly'
          ? { freq, month, day }
          : { freq: 'daily' }

  // Применяем изменения частоты/дней, когда повтор включён (первый рендер пропускаем)
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    if (!on) return
    const rule = buildRule()
    if (ruleIsValid(rule)) store.applyMeetingRecurrence(card.id, rule)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [freq, weekdays, monthdays, month, day])

  const toggle = (checked: boolean) => {
    setOn(checked)
    if (checked) {
      const rule = buildRule()
      if (ruleIsValid(rule)) store.applyMeetingRecurrence(card.id, rule)
    } else {
      store.stopMeetingRecurrence(card.id)
    }
  }

  const rule = buildRule()
  return (
    <section className="cm-section">
      <label className="rec-time-toggle">
        <input type="checkbox" checked={on} onChange={(e) => toggle(e.target.checked)} />
        Повторяющаяся встреча
      </label>
      {on && (
        <div className="cm-recur-fields">
          <RecurrenceFields
            freq={freq}
            setFreq={setFreq}
            weekdays={weekdays}
            setWeekdays={setWeekdays}
            monthdays={monthdays}
            setMonthdays={setMonthdays}
            month={month}
            setMonth={setMonth}
            day={day}
            setDay={setDay}
          />
          {!ruleIsValid(rule) && (
            <div className="login-error" style={{ marginTop: 8 }}>
              {freq === 'weekly' ? 'Выберите хотя бы один день недели.' : 'Выберите хотя бы одно число месяца.'}
            </div>
          )}
          {ruleIsValid(rule) && <div className="cm-subline muted" style={{ marginTop: 6 }}>{describeRule(rule)}</div>}
        </div>
      )}
    </section>
  )
}
