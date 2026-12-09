// Блокировки: зависимости задачи (создаются перетягиванием на Ганте)

import { useBoard } from '../../store'
import type { Card, ID } from '../../types'
import { IcoCheck, IcoClose, IcoLock } from '../../icons'
import { FieldLabel } from '../../ui'

/** Одна ссылка-чип на связанную задачу (перейти / убрать зависимость). */
function BlkChip({
  card,
  tone,
  onOpen,
  onRemove,
}: {
  card: Card
  tone: 'blocked' | 'blocks'
  onOpen: () => void
  onRemove: () => void
}) {
  return (
    <span className={'cm-blk-chip ' + tone + (card.done ? ' done' : '')}>
      <button type="button" className="cm-blk-open" onClick={onOpen} title="Перейти к задаче">
        {card.done && (
          <span className="inline-ico" aria-hidden>
            <IcoCheck size={12} />
          </span>
        )}
        {card.title.trim() || 'Без названия'}
      </button>
      <button
        type="button"
        className="cm-blk-x"
        onClick={onRemove}
        title="Убрать зависимость"
        aria-label="Убрать зависимость"
      >
        <IcoClose size={12} />
      </button>
    </span>
  )
}

/** Раздел «Блокировки»: чем заблокирована задача и какие задачи блокирует она сама.
 *  Показывается только если зависимости есть (создаются перетягиванием на Ганте). */
export function BlockersSection({ card, onOpenCard }: { card: Card; onOpenCard?: (id: ID) => void }) {
  const store = useBoard()
  const all = store.liveCards()
  const blockers = (card.blockedBy ?? [])
    .map((id) => all.find((c) => c.id === id))
    .filter((c): c is Card => !!c)
  const blocking = all.filter((c) => (c.blockedBy ?? []).includes(card.id))
  if (blockers.length === 0 && blocking.length === 0) return null

  return (
    <section className="cm-section cm-blockers">
      <FieldLabel icon={IcoLock}>Блокировки</FieldLabel>
      {blockers.length > 0 && (
        <div className="cm-blk-group">
          <span className="cm-blk-label blocked">Заблокирована задачей:</span>
          <div className="cm-blk-list">
            {blockers.map((b) => (
              <BlkChip
                key={b.id}
                card={b}
                tone="blocked"
                onOpen={() => onOpenCard?.(b.id)}
                onRemove={() => store.removeDependency(b.id, card.id)}
              />
            ))}
          </div>
        </div>
      )}
      {blocking.length > 0 && (
        <div className="cm-blk-group">
          <span className="cm-blk-label blocks">Блокирует задачи:</span>
          <div className="cm-blk-list">
            {blocking.map((b) => (
              <BlkChip
                key={b.id}
                card={b}
                tone="blocks"
                onOpen={() => onOpenCard?.(b.id)}
                onRemove={() => store.removeDependency(card.id, b.id)}
              />
            ))}
          </div>
        </div>
      )}
    </section>
  )
}
