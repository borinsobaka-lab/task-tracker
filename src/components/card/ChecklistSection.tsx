// Чек-лист задачи: прогресс, пункты (переименование, удаление) и поле нового пункта.
// Пункт можно сделать подзадачей: назначить ответственного и срок — тогда он
// виден в календаре, а ответственному приходит уведомление.

import { useEffect, useRef, useState } from 'react'
import { useBoard } from '../../store'
import type { Card, ChecklistItem, Member } from '../../types'
import { IcoCheck, IcoClock, IcoClose, IcoUserPlus } from '../../icons'
import { FieldLabel, IconButton, Popover, PopoverLabel, PopoverRow, useAnchoredPopover } from '../../ui'
import { Avatar } from '../Avatar'
import { fmtDayMonth, parseDateKey, toDateKey } from '../../utils'
import { assignableMembers } from './CardMeta'

/** Поле нового пункта — по нему кнопка «Чек-лист» в шапке ставит курсор */
export const CHECKLIST_INPUT_CLASS = 'cm-check-add'

export function ChecklistSection({ card }: { card: Card }) {
  const store = useBoard()
  const [newItem, setNewItem] = useState('')
  const done = card.checklist.filter((i) => i.done).length
  const total = card.checklist.length

  // Ответственным за пункт можно поставить участника доски задачи
  const members = assignableMembers(store, card)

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
            members={members}
            onPatch={(patch) => store.updateChecklistItem(card.id, item.id, patch)}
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
  members,
  onPatch,
  onToggle,
  onRename,
  onRemove,
}: {
  item: ChecklistItem
  members: Member[]
  onPatch: (patch: { assigneeId?: string | null; date?: string | null }) => void
  onToggle: (done: boolean) => void
  onRename: (text: string) => void
  onRemove: () => void
}) {
  const [text, setText] = useState(item.text)
  const inputRef = useRef<HTMLInputElement>(null)
  const who = useAnchoredPopover(240)
  const due = useAnchoredPopover(220)
  const assignee = item.assigneeId ? members.find((m) => m.id === item.assigneeId) : undefined
  const overdue = !!item.date && !item.done && item.date < toDateKey(new Date())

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
      <button
        ref={due.anchorRef}
        type="button"
        className={'cm-check-due' + (item.date ? ' set' : '') + (overdue ? ' overdue' : '')}
        onClick={due.toggle}
        title={item.date ? 'Срок подзадачи' : 'Поставить срок'}
        aria-label={item.date ? `Срок: ${fmtDayMonth(parseDateKey(item.date))}` : 'Поставить срок'}
      >
        {item.date ? fmtDayMonth(parseDateKey(item.date)) : <IcoClock size={15} />}
      </button>
      <button
        ref={who.anchorRef}
        type="button"
        className={'cm-check-who' + (assignee ? ' set' : '')}
        onClick={who.toggle}
        title={assignee ? `Ответственный: ${assignee.name}` : 'Назначить ответственного'}
        aria-label={assignee ? `Ответственный: ${assignee.name}` : 'Назначить ответственного'}
      >
        {assignee ? <Avatar member={assignee} size="xs" /> : <IcoUserPlus size={15} />}
      </button>
      <IconButton icon={IcoClose} size={16} label="Удалить пункт" className="cm-check-del" onClick={onRemove} />
      {due.pos && (
        <Popover ref={due.panelRef} pos={due.pos} role="dialog" className="cm-check-pop">
          <PopoverLabel>Срок подзадачи</PopoverLabel>
          <input
            type="date"
            className="input"
            autoFocus
            value={item.date ?? ''}
            onChange={(e) => {
              onPatch({ date: e.target.value || null })
              if (e.target.value) due.close()
            }}
          />
          {item.date && (
            <PopoverRow
              action
              onClick={() => {
                onPatch({ date: null })
                due.close()
              }}
            >
              Убрать срок
            </PopoverRow>
          )}
        </Popover>
      )}
      {who.pos && (
        <Popover ref={who.panelRef} pos={who.pos} className="cm-check-pop">
          <PopoverLabel>Ответственный за пункт</PopoverLabel>
          {members.map((m) => (
            <PopoverRow
              key={m.id}
              role="menuitemradio"
              active={m.id === item.assigneeId}
              leading={<Avatar member={m} size="sm" />}
              onClick={() => {
                onPatch({ assigneeId: m.id === item.assigneeId ? null : m.id })
                who.close()
              }}
            >
              {m.name}
            </PopoverRow>
          ))}
          {members.length === 0 && <div className="muted cm-pop-empty">Участников пока нет</div>}
        </Popover>
      )}
    </div>
  )
}
