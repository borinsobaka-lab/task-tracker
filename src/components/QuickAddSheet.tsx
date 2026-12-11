// Быстрое добавление задачи на мобильном: компактный лист над клавиатурой.
// Поля: заголовок, описание, статус (колонка), дата, ответственный.
import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { useBoard } from '../store'
import type { Card, ID } from '../types'
import { fmtDayMonth, parseDateKey } from '../utils'
import { IcoCheck, IcoPlus } from '../icons'
import { Avatar } from './Avatar'
import { confirmDialog, useBodyScrollLock, useEscape, useFocusTrap, useGhostExit } from '../ui'

/** Высота клавиатуры снизу — чтобы лист стоял ровно над ней (visualViewport). */
function useKeyboardOffset(): number {
  const [offset, setOffset] = useState(0)
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const update = () => setOffset(Math.max(0, window.innerHeight - vv.height - vv.offsetTop))
    update()
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    return () => {
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
    }
  }, [])
  return offset
}

type Pop = null | 'status' | 'date' | 'who'

/** boardId — доска, на которую попадёт задача; выбирается этап этой доски */
export function QuickAddSheet({ boardId, onClose }: { boardId: ID; onClose: () => void }) {
  const store = useBoard()
  const columns = store.columnsOf(boardId)
  const todoCol = columns[0]
  const members = store.membersOfBoard(boardId)

  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [columnId, setColumnId] = useState<ID>(todoCol?.id ?? '')
  const [date, setDate] = useState('')
  const [assigneeIds, setAssigneeIds] = useState<ID[]>([])
  const [pop, setPop] = useState<Pop>(null)
  const titleRef = useRef<HTMLTextAreaElement>(null)
  const overlayRef = useRef<HTMLDivElement>(null)
  const sheetRef = useRef<HTMLDivElement>(null)
  const offset = useKeyboardOffset()
  useFocusTrap(true, sheetRef)
  useBodyScrollLock(true)
  useGhostExit(overlayRef, 'sheet', '.qa-sheet')

  useEffect(() => {
    titleRef.current?.focus()
  }, [])

  const canSubmit = title.trim() !== '' || description.trim() !== ''
  const column = columns.find((c) => c.id === columnId)
  const chosen = assigneeIds.map((id) => members.find((m) => m.id === id)).filter((m): m is NonNullable<typeof m> => !!m)

  const submit = () => {
    if (!canSubmit || !columnId) return
    const id = store.addCard(columnId, title.trim())
    const patch: Partial<Card> = {}
    // Описание — Markdown (вставленный Markdown сохраняет форматирование)
    const md = description.trim()
    if (md) patch.description = md
    if (date) patch.date = date
    if (assigneeIds.length) patch.assigneeIds = assigneeIds
    if (Object.keys(patch).length) store.updateCard(id, patch)
    onClose()
  }

  // Тап мимо и Escape с набранным текстом не стирают его молча (правило
  // EVENTBASE: промах мимо не теряет введённое) — сначала спрашиваем.
  const dirty = title.trim() !== '' || description.trim() !== '' || !!date || assigneeIds.length > 0
  const asking = useRef(false)
  const requestClose = async () => {
    if (pop) return setPop(null)
    if (!dirty) return onClose()
    if (asking.current) return
    asking.current = true
    const drop = await confirmDialog({ title: 'Не сохранять новую задачу?', text: 'Набранное пропадёт.', confirmLabel: 'Не сохранять', cancelLabel: 'Продолжить', danger: true })
    asking.current = false
    if (drop) onClose()
    else titleRef.current?.focus()
  }
  useEscape(() => void requestClose())

  const autogrow = (el: HTMLTextAreaElement) => {
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, 140) + 'px'
  }

  return (
    <div ref={overlayRef} className="qa-overlay" onClick={(e) => e.target === e.currentTarget && void requestClose()}>
      <div ref={sheetRef} className="qa-sheet" style={{ bottom: offset } as CSSProperties} role="dialog" aria-modal="true" aria-label="Новая задача">
        <textarea
          ref={titleRef}
          className="qa-title"
          placeholder="Что нужно сделать?"
          aria-label="Название задачи"
          value={title}
          rows={1}
          onChange={(e) => {
            setTitle(e.target.value)
            autogrow(e.target)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              submit()
            }
          }}
        />
        <textarea
          className="qa-desc"
          placeholder="Описание"
          aria-label="Описание"
          value={description}
          rows={1}
          onChange={(e) => {
            setDescription(e.target.value)
            autogrow(e.target)
          }}
        />

        <div className="qa-controls">
          <button type="button" className="btn-soft qa-chip" aria-haspopup="listbox" aria-expanded={pop === 'status'} onClick={() => setPop(pop === 'status' ? null : 'status')}>
            {column?.color && <span className="qa-dot" style={{ background: column.color }} />}
            {column?.title ?? 'Статус'}
          </button>
          <button type="button" className={'btn-soft qa-chip' + (date ? ' on' : '')} aria-expanded={pop === 'date'} onClick={() => setPop(pop === 'date' ? null : 'date')}>
            {date ? fmtDayMonth(parseDateKey(date)) : 'Дата'}
          </button>
          <div className="qa-who">
            {chosen.map((m) => (
              <Avatar key={m.id} member={m} size="sm" />
            ))}
            <button type="button" className="qa-add-avatar" aria-expanded={pop === 'who'} onClick={() => setPop(pop === 'who' ? null : 'who')} aria-label="Ответственный">
              <IcoPlus size={18} />
            </button>
          </div>
          <span className="qa-spacer" />
          <button type="button" className="qa-send" disabled={!canSubmit} onClick={submit} aria-label="Создать задачу">
            <IcoCheck size={20} color="currentColor" />
          </button>
        </div>
        {pop === 'status' && (
          <div className="qa-pop pop-in">
            {columns.map((c) => (
              <button key={c.id} type="button" className={'qa-pop-item' + (columnId === c.id ? ' on' : '')} onClick={() => { setColumnId(c.id); setPop(null) }}>
                {c.color ? <span className="qa-dot" style={{ background: c.color }} /> : <span className="qa-dot none" />}
                {c.title}
              </button>
            ))}
          </div>
        )}
        {pop === 'date' && (
          <div className="qa-pop qa-pop-pad pop-in">
            <input type="date" className="input" aria-label="Дата" value={date} onChange={(e) => setDate(e.target.value)} />
            {date && (
              <button type="button" className="qa-pop-clear" onClick={() => { setDate(''); setPop(null) }}>
                Убрать дату
              </button>
            )}
          </div>
        )}
        {pop === 'who' && (
          <div className="qa-pop pop-in">
            {members.length === 0 && <div className="qa-pop-empty">Сначала добавьте участников в настройках</div>}
            {members.map((m) => {
              const on = assigneeIds.includes(m.id)
              return (
                <button
                  key={m.id}
                  type="button"
                  className={'qa-pop-item' + (on ? ' on' : '')}
                  onClick={() => setAssigneeIds(on ? assigneeIds.filter((x) => x !== m.id) : [...assigneeIds, m.id])}
                >
                  <Avatar member={m} size="sm" />
                  {m.name}
                  {on && <span className="qa-pop-check"><IcoCheck size={14} /></span>}
                </button>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
