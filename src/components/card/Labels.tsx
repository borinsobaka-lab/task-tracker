// Метки задачи (как в Trello): цветные плашки и выбор меток доски.
// LabelPicker — содержимое поповера: список меток с галочками, правка и создание.

import { useState } from 'react'
import { useBoard } from '../../store'
import type { BoardLabel, Card, CustomBoard } from '../../types'
import { boardLabels, cardLabels, LABEL_COLORS, labelColor } from '../../labels'
import { uid } from '../../utils'
import { IcoCheck, IcoChevronLeft, IcoPencil } from '../../icons'
import { Button } from '../../ui'

/** Плашка метки. compact — узкая полоска без текста (на доске, если у метки нет названия) */
export function LabelChip({ label, compact }: { label: BoardLabel; compact?: boolean }) {
  const c = labelColor(label.color)
  return (
    <span
      className={'label-chip' + (label.name ? '' : ' empty') + (compact ? ' compact' : '')}
      style={{ background: c.bg, color: c.fg }}
      title={label.name || c.name}
    >
      {label.name}
    </span>
  )
}

/** Метки задачи на карточке доски */
export function CardLabels({ card }: { card: Card }) {
  const store = useBoard()
  return <CardLabelsView card={card} board={store.allBoards.find((b) => b.id === card.boardId)} />
}

/** Метки задачи по уже найденной доске (без подписки на хранилище) */
export function CardLabelsView({ card, board }: { card: Card; board: CustomBoard | undefined }) {
  const labels = cardLabels(card, board)
  if (!labels.length) return null
  return (
    <div className="card-labels">
      {labels.map((l) => (
        <LabelChip key={l.id} label={l} compact />
      ))}
    </div>
  )
}

/** Выбор меток задачи: поставить/снять, изменить, создать */
export function LabelPicker({ card }: { card: Card }) {
  const store = useBoard()
  const board = store.allBoards.find((b) => b.id === card.boardId)
  const labels = boardLabels(board)
  const [editing, setEditing] = useState<BoardLabel | null>(null)

  if (editing) {
    const isNew = !labels.some((l) => l.id === editing.id)
    return (
      <LabelEditor
        label={editing}
        isNew={isNew}
        onBack={() => setEditing(null)}
        onSave={(l) => {
          store.saveBoardLabel(card.boardId, l)
          if (isNew && !card.labelIds?.includes(l.id)) store.toggleCardLabel(card.id, l.id)
          setEditing(null)
        }}
        onDelete={() => {
          store.removeBoardLabel(card.boardId, editing.id)
          setEditing(null)
        }}
      />
    )
  }

  return (
    <div className="label-picker">
      <div className="label-picker-title">Метки</div>
      <div className="label-picker-list">
        {labels.map((l) => {
          const on = !!card.labelIds?.includes(l.id)
          const c = labelColor(l.color)
          return (
            <div key={l.id} className="label-picker-row">
              <button
                type="button"
                className={'label-picker-check' + (on ? ' on' : '')}
                role="checkbox"
                aria-checked={on}
                aria-label={l.name || c.name}
                onClick={() => store.toggleCardLabel(card.id, l.id)}
              >
                {on && <IcoCheck size={13} strokeWidth={3} />}
              </button>
              <button
                type="button"
                className="label-picker-bar"
                style={{ background: c.bg, color: c.fg }}
                onClick={() => store.toggleCardLabel(card.id, l.id)}
              >
                {l.name}
              </button>
              <button type="button" className="label-picker-edit" title="Изменить метку" aria-label="Изменить метку" onClick={() => setEditing(l)}>
                <IcoPencil size={14} />
              </button>
            </div>
          )
        })}
      </div>
      <Button className="label-picker-create" onClick={() => setEditing({ id: uid(), name: '', color: LABEL_COLORS[labels.length % LABEL_COLORS.length].key })}>
        Создать новую метку
      </Button>
    </div>
  )
}

function LabelEditor({
  label,
  isNew,
  onBack,
  onSave,
  onDelete,
}: {
  label: BoardLabel
  isNew: boolean
  onBack: () => void
  onSave: (l: BoardLabel) => void
  onDelete: () => void
}) {
  const [name, setName] = useState(label.name)
  const [color, setColor] = useState(label.color)
  const c = labelColor(color)
  return (
    <div className="label-picker">
      <div className="label-picker-head">
        <button type="button" className="label-picker-back" aria-label="Назад" onClick={onBack}>
          <IcoChevronLeft size={16} />
        </button>
        <span className="label-picker-title">{isNew ? 'Создание метки' : 'Изменение метки'}</span>
      </div>
      <div className="label-picker-preview">
        <span className="label-picker-bar" style={{ background: c.bg, color: c.fg }}>
          {name}
        </span>
      </div>
      <label className="label-picker-field">
        <span>Название</span>
        <input
          className="input"
          value={name}
          autoFocus
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onSave({ ...label, name: name.trim(), color })
          }}
        />
      </label>
      <div className="label-picker-field">
        <span>Цвет</span>
        <div className="label-colors">
          {LABEL_COLORS.map((x) => (
            <button
              key={x.key}
              type="button"
              className={'label-color' + (x.key === color ? ' on' : '')}
              style={{ background: x.bg }}
              title={x.name}
              aria-label={x.name}
              aria-pressed={x.key === color}
              onClick={() => setColor(x.key)}
            />
          ))}
        </div>
      </div>
      <div className="label-picker-actions">
        <Button variant="primary" onClick={() => onSave({ ...label, name: name.trim(), color })}>
          {isNew ? 'Создать' : 'Сохранить'}
        </Button>
        {!isNew && (
          <Button variant="danger" onClick={onDelete}>
            Удалить
          </Button>
        )}
      </div>
    </div>
  )
}
