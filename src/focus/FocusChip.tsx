// Кнопка-таймер в шапке: видна во всех разделах. Пока таймер идёт — показывает
// оставшееся время и задачу; нажатие открывает раздел «Фокус».

import { useBoard } from '../store'
import { IcoCoffee, IcoPause, IcoTimer, IcoTomato } from '../icons'
import { elapsedMs, fmtClock, remainingMs, useFocus, useNow } from './timer'
import './focusShared.css'

export function FocusChip({ active, onOpen }: { active: boolean; onOpen: () => void }) {
  const store = useBoard()
  const { run } = useFocus()
  const now = useNow(!!run && !run.pausedAt)
  if (!run) {
    // В самом разделе кнопка без таймера не нужна — она вела бы сюда же
    if (active) return null
    return (
      <button type="button" className="header-focus" onClick={onOpen} title="Фокус-таймер (5)" aria-label="Открыть фокус-таймер">
        <IcoTimer size={17} />
        <span className="header-focus-label">Фокус</span>
      </button>
    )
  }
  const work = run.phase === 'work'
  const time = run.duration ? fmtClock(remainingMs(run, now)) : fmtClock(elapsedMs(run, now))
  const task = work && run.cardId ? store.card(run.cardId)?.title.trim() : ''
  const state = run.pausedAt ? 'Пауза' : work ? 'Фокус' : 'Перерыв'
  return (
    <button
      type="button"
      className={'header-focus ' + (run.pausedAt ? 'paused' : run.phase) + (active ? ' in-view' : '')}
      onClick={onOpen}
      title={`${state}: ${time}${task ? ` · ${task}` : ''} — открыть таймер (5)`}
      aria-label={`${state}, осталось ${time}. Открыть таймер`}
    >
      {run.pausedAt ? <IcoPause size={15} fill="currentColor" /> : work ? <IcoTomato size={16} muted /> : <IcoCoffee size={16} />}
      <span>{time}</span>
    </button>
  )
}
