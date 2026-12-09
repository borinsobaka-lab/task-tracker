// Низ окна задачи: дата создания и удаление (у повторяющейся — выбор «эту / все»)

import { useState } from 'react'
import { useBoard } from '../../store'
import type { Card } from '../../types'
import { fmtFullDate } from '../../utils'
import { Button } from '../../ui'

export function CardFooter({ card, onClose }: { card: Card; onClose: () => void }) {
  const store = useBoard()
  const [confirming, setConfirming] = useState(false)
  const series = card.seriesId ? store.seriesById(card.seriesId) : undefined
  const canDeleteSeries = !!series && !series.deleted
  const isMeeting = card.kind === 'meeting'
  const noun = isMeeting ? 'встречу' : card.kind === 'block' ? 'блок' : 'карточку'

  const deleteCard = () => {
    if (canDeleteSeries) return setConfirming(true)
    if (!confirm('Удалить карточку? Это действие нельзя отменить.')) return
    store.deleteCard(card.id)
    onClose()
  }
  const deleteThis = () => {
    store.deleteCard(card.id)
    onClose()
  }
  const deleteSeries = () => {
    if (series) store.deleteSeries(series.id)
    onClose()
  }

  return (
    <footer className="cm-footer">
      <span className="muted">Создано {fmtFullDate(new Date(card.createdAt))}</span>
      {confirming && canDeleteSeries ? (
        <div className="cm-del-choice">
          <span className="cm-del-q">Удалить {isMeeting ? 'встречу' : 'задачу'}:</span>
          <Button variant="danger" size="sm" onClick={deleteThis}>
            только эту
          </Button>
          <Button variant="danger" size="sm" onClick={deleteSeries}>
            все повторяющиеся
          </Button>
          <Button size="sm" onClick={() => setConfirming(false)}>
            Отмена
          </Button>
        </div>
      ) : (
        <Button variant="danger" size="sm" onClick={deleteCard}>
          Удалить {noun}
        </Button>
      )}
    </footer>
  )
}
