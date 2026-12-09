// Чек-лист задачи: прогресс, пункты (переименование, удаление) и поле нового пункта

import { useEffect, useRef, useState } from 'react'
import { useBoard } from '../../store'
import type { Card, ChecklistItem } from '../../types'
import { IcoCheck, IcoClose } from '../../icons'
import { FieldLabel } from '../../ui'

/** Поле нового пункта — по нему кнопка «Чек-лист» в шапке ставит курсор */
export const CHECKLIST_INPUT_CLASS = 'cm-check-add'

export function ChecklistSection({ card }: { card: Card }) {
  const store = useBoard()
  const [newItem, setNewItem] = useState('')
  const done = card.checklist.filter((i) => i.done).length
  const total = card.checklist.length

  const add = () => {
    const t = newItem.trim()
    if (!t) return
    store.addChecklistItem(card.id, t)
    setNewItem('')
  }

  return (
    <section className="cm-section">
      <div className="cm-check-head">
        <FieldLabel icon={IcoCheck}>Чек-лист</FieldLabel>
        {total > 0 && (
          <span className="cm-check-count">
            {done}/{total}
          </span>
        )}
      </div>
      {total > 0 && (
        <div className="cm-progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
          <div style={{ width: `${(done / total) * 100}%` }} />
        </div>
      )}
      <div className="cm-check-list">
        {card.checklist.map((item) => (
          <ChecklistRow
            key={item.id}
            item={item}
            onToggle={(d) => store.updateChecklistItem(card.id, item.id, { done: d })}
            onRename={(text) => store.updateChecklistItem(card.id, item.id, { text })}
            onRemove={() => store.removeChecklistItem(card.id, item.id)}
          />
        ))}
      </div>
      <input
        className={'input ' + CHECKLIST_INPUT_CLASS}
        placeholder="Добавить пункт…"
        value={newItem}
        onChange={(e) => setNewItem(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            add()
          }
          if (e.key === 'Escape' && newItem) {
            setNewItem('')
            e.stopPropagation()
          }
        }}
      />
    </section>
  )
}

function ChecklistRow({
  item,
  onToggle,
  onRename,
  onRemove,
}: {
  item: ChecklistItem
  onToggle: (done: boolean) => void
  onRename: (text: string) => void
  onRemove: () => void
}) {
  const [text, setText] = useState(item.text)
  const inputRef = useRef<HTMLInputElement>(null)

  // Внешнее изменение текста — подхватываем, если пункт сейчас не редактируется
  useEffect(() => {
    if (document.activeElement !== inputRef.current) setText(item.text)
  }, [item.text])

  const commit = () => {
    const t = text.trim()
    if (!t) {
      setText(item.text)
      return
    }
    if (t !== item.text) onRename(t)
  }

  return (
    <div className={'cm-check-row' + (item.done ? ' done' : '')}>
      <input
        type="checkbox"
        className="cm-checkbox"
        checked={item.done}
        onChange={(e) => onToggle(e.target.checked)}
        aria-label={item.done ? 'Снять отметку' : 'Отметить выполненным'}
      />
      <input
        ref={inputRef}
        className="cm-check-text"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            e.currentTarget.blur()
          }
          if (e.key === 'Escape') {
            setText(item.text)
            e.currentTarget.blur()
            e.stopPropagation()
          }
        }}
      />
      <button type="button" className="icon-btn cm-check-del" title="Удалить пункт" aria-label="Удалить пункт" onClick={onRemove}>
        <IcoClose size={16} />
      </button>
    </div>
  )
}
