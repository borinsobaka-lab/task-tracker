// «Добавить карточку» под колонкой и «Добавить этап» справа от последней колонки

import { useState } from 'react'
import { useBoard } from '../../store'
import type { ID } from '../../types'
import { IcoPlus } from '../../icons'
import { Composer } from '../../ui'

export function AddCard({ columnId }: { columnId: ID }) {
  const store = useBoard()
  const [open, setOpen] = useState(false)

  if (!open) {
    return (
      <button className="board-add-card-btn" onClick={() => setOpen(true)}>
        <span className="board-add-plus" aria-hidden>
          <IcoPlus size={16} />
        </span>{' '}
        Добавить карточку
      </button>
    )
  }
  return (
    <Composer
      className="card-composer"
      multiline
      placeholder="Введите название карточки…"
      submitLabel="Добавить"
      onClose={() => setOpen(false)}
      onSubmit={(title, field) => {
        store.addCard(columnId, title)
        // Прокручиваем список к новой карточке
        const list = field.closest('.board-col')?.querySelector('.board-col-cards')
        if (list) requestAnimationFrame(() => list.scrollTo({ top: list.scrollHeight }))
      }}
    />
  )
}

export function AddColumn({ boardId }: { boardId: ID }) {
  const store = useBoard()
  const [open, setOpen] = useState(false)

  if (!open) {
    return (
      <button type="button" className="board-add-col-btn" onClick={() => setOpen(true)}>
        <IcoPlus size={16} /> Добавить этап
      </button>
    )
  }
  return (
    <Composer
      className="board-add-col"
      placeholder="Название этапа…"
      submitLabel="Добавить этап"
      onClose={() => setOpen(false)}
      onSubmit={(title, field) => {
        store.addColumn(boardId, title)
        // Прокручиваем доску к новому этапу
        const board = field.closest('.board')
        if (board) requestAnimationFrame(() => board.scrollTo({ left: board.scrollWidth, behavior: 'smooth' }))
      }}
    />
  )
}
