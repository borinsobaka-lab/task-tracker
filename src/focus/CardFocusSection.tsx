// Блок «Фокус» в окне задачи: оценка в помидорах, сколько уже сделано и кнопка
// «Начать фокус» (запускает таймер на этой задаче и открывает раздел «Фокус»).

import { useBoard } from '../store'
import type { Card } from '../types'
import { Button, IconButton } from '../ui'
import { IcoMinus, IcoPlay, IcoPlus, IcoTimer, IcoTomato } from '../icons'
import { openFocusView, resolveSettings, setFocusCard, startWork, useFocus } from './timer'
import { fmtMinutes } from './stats'
import './focusShared.css'

export function CardFocusSection({ card }: { card: Card }) {
  const store = useBoard()
  const { run } = useFocus()
  const spent = store.focusOfCard(card.id)
  const est = card.estPomos ?? 0
  const setEst = (n: number) => store.updateCard(card.id, { estPomos: n > 0 ? Math.min(n, 99) : undefined })
  const here = run?.phase === 'work' && run.cardId === card.id
  const busy = run?.phase === 'work' && !here
  const go = () => {
    if (here) return openFocusView()
    if (busy) setFocusCard(card.id) // отрезок переходит на эту задачу
    else startWork(resolveSettings(store.identity?.focus), card.id)
    openFocusView()
  }
  return (
    <div className="cm-focus">
      <span className="cm-focus-title">
        <IcoTomato size={17} /> Фокус
      </span>
      <span className="fx-est" title="Оценка: сколько помидоров (отрезков по 25 минут) нужно на задачу">
        <span className="fx-est-label">Оценка</span>
        <IconButton icon={IcoMinus} size={14} label="Меньше помидоров" disabled={est <= 0} onClick={() => setEst(est - 1)} />
        <span className="fx-est-val">{est || '—'}</span>
        <IconButton icon={IcoPlus} size={14} label="Больше помидоров" onClick={() => setEst(est + 1)} />
      </span>
      {(spent.minutes > 0 || est > 0) && (
        <span>
          Сделано: <b>{spent.pomos}</b>
          {est ? ` из ${est}` : ''}
          {spent.minutes ? ` · ${fmtMinutes(spent.minutes)}` : ''}
        </span>
      )}
      {!card.done && !card.archivedAt && (
        <Button size="sm" variant={here ? 'default' : 'primary'} icon={here ? IcoTimer : IcoPlay} onClick={go}>
          {here ? 'Идёт фокус — открыть' : busy ? 'Переключить фокус сюда' : 'Начать фокус'}
        </Button>
      )}
    </div>
  )
}
