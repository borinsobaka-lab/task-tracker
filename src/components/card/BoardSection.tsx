// Доска задачи: перенос на другую доступную доску

import { useBoard } from '../../store'
import type { Card, ID } from '../../types'
import { FieldLabel } from '../../ui'

/** Доска задачи/встречи: можно перенести на другую доступную доску. */
export function BoardSection({ card }: { card: Card }) {
  const store = useBoard()
  const boards = store.boards
  if (boards.length < 2) return null // доска одна — выбирать не из чего
  return (
    <section className="cm-section">
      <FieldLabel>Доска</FieldLabel>
      <div className="cm-projects">
        {boards.map((b) => (
          <button
            key={b.id}
            type="button"
            className={'cm-project' + (card.boardId === b.id ? ' active' : '')}
            title={b.name}
            aria-pressed={card.boardId === b.id}
            onClick={() => store.moveCardToBoard(card.id, b.id)}
          >
            {b.icon ? (
              <img className="cm-project-icon" src={b.icon} alt="" />
            ) : (
              <span className="cm-project-ph" aria-hidden>
                {(b.name || 'Д').charAt(0).toUpperCase()}
              </span>
            )}
            <span className="cm-project-name">{b.name || 'Доска'}</span>
          </button>
        ))}
      </div>
    </section>
  )
}
