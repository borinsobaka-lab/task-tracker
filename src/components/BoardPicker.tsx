// Раздел «Доска»: выпадающий список досок во втором хедере и окно
// создания/настройки доски (название, аватарка, участники).

import { useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import { useBoard } from '../store'
import type { AutomationRule, CustomBoard, DueRule, ID } from '../types'
import { AutomationEditor } from './AutomationEditor'
import { BoardBackgroundGrid } from './BoardBackgroundPicker'
import { imageFileToIcon } from '../utils'
import { AUTO_ARCHIVE_DAYS } from '../merge'
import { IcoCamera, IcoCheck, IcoChevronDown, IcoClose, IcoMirror, IcoNone, IcoPlus, IcoMenu, IcoX, IcoZap } from '../icons'
import { Avatar, BoardAvatar, BoardInitial } from './Avatar'
import { Button, IconButton, Modal, ModalActions, ModalHeader, Popover, PopoverLabel, PopoverRow, useAnchoredPopover, alertDialog, confirmDialog } from '../ui'

/** value — id открытой доски */
export function BoardPicker({ value, onChange }: { value: string; onChange: (sel: string) => void }) {
  const store = useBoard()
  const pop = useAnchoredPopover()
  const [editor, setEditor] = useState<{ board?: CustomBoard } | null>(null)

  const pick = (next: string) => {
    onChange(next)
    pop.close()
  }

  const board = store.boards.find((b) => b.id === value)

  return (
    <>
      <Button ref={pop.anchorRef} className="board-pick-btn" onClick={pop.toggle} aria-haspopup="menu" aria-expanded={pop.isOpen} title="Выбрать доску">
        {board && <BoardAvatar board={board} size="sm" />}
        <span className="board-pick-label">{board?.name || 'Доски'}</span>
        <IcoChevronDown size={14} />
      </Button>
      {board && <IconButton icon={IcoMenu} label="Настроить доску" className="board-pick-settings" onClick={() => setEditor({ board })} />}
      {pop.pos && (
        <Popover ref={pop.panelRef} pos={pop.pos} className="board-pick-pop">
          <PopoverLabel>Доски</PopoverLabel>
          {store.boards.map((b) => (
            <PopoverRow key={b.id} role="menuitemradio" active={b.id === value} onClick={() => pick(b.id)} leading={<BoardAvatar board={b} size="sm" />}>
              {b.name}
            </PopoverRow>
          ))}
          <PopoverRow
            action
            onClick={() => {
              pop.close()
              setEditor({})
            }}
            leading={<span className="board-pick-ph" aria-hidden><IcoPlus size={14} /></span>}
          >
            Создать доску
          </PopoverRow>
        </Popover>
      )}
      {editor && (
        <BoardEditor
          board={editor.board}
          onClose={() => setEditor(null)}
          onCreated={(id) => onChange(id)}
          onDeleted={() => onChange('')}
        />
      )}
    </>
  )
}

/** Создание доски (название, аватарка, участники) и её настройка. Доступно любому участнику. */
export function BoardEditor({
  board,
  onClose,
  onCreated,
  onDeleted,
}: {
  board?: CustomBoard
  onClose: () => void
  onCreated: (id: ID) => void
  onDeleted: () => void
}) {
  const store = useBoard()
  const me = store.identity
  const [name, setName] = useState(board?.name ?? '')
  const [icon, setIcon] = useState<string | undefined>(board?.icon)
  // Новая доска — по умолчанию доступна создателю (остальных отмечают сами)
  const [memberIds, setMemberIds] = useState<ID[]>(board ? board.memberIds ?? [] : me ? [me.id] : [])
  const [error, setError] = useState<string | null>(null)
  const [automations, setAutomations] = useState<AutomationRule[]>(board?.automations ?? [])
  const [dueRules, setDueRules] = useState<DueRule[]>(board?.dueRules ?? [])
  const [tab, setTab] = useState<'main' | 'auto'>('main')
  const [archiveDays, setArchiveDays] = useState<number>(board?.autoArchiveDays ?? AUTO_ARCHIVE_DAYS)
  const fileRef = useRef<HTMLInputElement>(null)

  const pickIcon = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = '' // позволяем выбрать тот же файл снова
    if (!f) return
    try {
      setIcon(await imageFileToIcon(f))
    } catch {
      void alertDialog('Не удалось загрузить картинку. Попробуйте другой файл (SVG или PNG).')
    }
  }

  const save = () => {
    const nm = name.trim()
    if (!nm) {
      setError('Укажите название доски')
      return
    }
    // Себя оставляем в доступе, иначе доска пропадёт из списка сразу после сохранения
    const access = memberIds.length && me && !memberIds.includes(me.id) ? [...memberIds, me.id] : memberIds
    if (board) {
      // Соответствия без этапа ни на что не влияют — не храним их
      const rules = automations.map((r) => ({ ...r, stages: r.stages.filter((x) => x.from && x.to) }))
      const due = dueRules.map((r) => ({ ...r, fromColumnIds: r.fromColumnIds.filter(Boolean) })).filter((r) => r.to && r.fromColumnIds.length)
      store.updateBoard(board.id, { name: nm, icon, memberIds: access, automations: rules, dueRules: due, autoArchiveDays: archiveDays })
    } else {
      onCreated(store.addBoard({ name: nm, icon, memberIds: access }))
    }
    onClose()
  }

  const duplicate = () => {
    if (!board) return
    const id = store.duplicateBoard(board.id)
    if (id) onCreated(id)
    onClose()
  }

  const remove = async () => {
    if (!board) return
    const count = store.columnsOf(board.id).reduce((n, c) => n + store.cardsInColumn(c.id).length, 0)
    const ok = await confirmDialog({
      title: `Удалить доску «${board.name}»?`,
      text: `Вместе с ней удалятся все её задачи (${count}) — в корзину они не попадут. Это действие нельзя отменить.`,
      confirmLabel: 'Удалить доску',
      danger: true,
    })
    if (ok) {
      store.deleteBoard(board.id)
      onDeleted()
      onClose()
    }
  }

  return (
    <Modal onClose={onClose} className="dialog board-editor" label={board ? 'Настройки доски' : 'Новая доска'}>
        <ModalHeader title={board ? 'Настройки доски' : 'Новая доска'} onClose={onClose} />
        {board && (
          <div className="board-editor-tabs" role="tablist">
            <button type="button" role="tab" aria-selected={tab === 'main'} className={'board-editor-tab' + (tab === 'main' ? ' on' : '')} onClick={() => setTab('main')}>
              Основное
            </button>
            <button type="button" role="tab" aria-selected={tab === 'auto'} className={'board-editor-tab' + (tab === 'auto' ? ' on' : '')} onClick={() => setTab('auto')}>
              <IcoZap size={15} /> Автоматизация{automations.length + dueRules.length ? ` · ${automations.length + dueRules.length}` : ''}
            </button>
          </div>
        )}
        {tab === 'auto' && board ? (
          <AutomationEditor board={board} rules={automations} onChange={setAutomations} dueRules={dueRules} onDueChange={setDueRules} />
        ) : (
        <>
        <p className="muted board-editor-hint">
          Доска под отдельное направление задач: у неё свои этапы и участники. Задачи доски
          видны и в календаре, и в матрице.
        </p>

        <div className="board-editor-main">
          <span className="settings-avatar-wrap">
            <button
              type="button"
              className="settings-project-iconbtn"
              onClick={() => fileRef.current?.click()}
              title="Загрузить аватарку доски"
              aria-label="Загрузить аватарку доски"
            >
              {icon ? (
                <img className="settings-project-icon" src={icon} alt="" />
              ) : (
                <BoardInitial board={{ id: board?.id ?? '', name }} className="settings-project-ph" />
              )}
              <span className="settings-avatar-cam" aria-hidden>
                <IcoCamera size={16} />
              </span>
            </button>
            {icon && (
              <button type="button" className="settings-avatar-remove" onClick={() => setIcon(undefined)} title="Убрать аватарку" aria-label="Убрать аватарку">
                <IcoClose size={13} color="currentColor" />
              </button>
            )}
            <input ref={fileRef} type="file" accept=".svg,image/svg+xml,image/*" hidden onChange={pickIcon} />
          </span>
          <div className="board-editor-name">
            <label className="field-label">Название</label>
            <input
              className="input"
              placeholder="Например: Спринт 12"
              value={name}
              autoFocus={!board}
              onChange={(e) => {
                setName(e.target.value)
                setError(null)
              }}
              onKeyDown={(e) => e.key === 'Enter' && save()}
            />
          </div>
        </div>

        <label className="field-label" style={{ marginTop: 14 }}>
          Участники
        </label>
        <p className="muted board-editor-hint">Доску и её задачи видите вы и отмеченные участники. Никто не отмечен — видят все.</p>
        <div className="rec-members">
          {store.members.map((m) => {
            const on = memberIds.includes(m.id)
            const isCreator = board?.createdBy === m.id
            return (
              <button
                key={m.id}
                type="button"
                className={'rec-member' + (on ? ' on' : '')}
                aria-pressed={on}
                onClick={() => setMemberIds(on ? memberIds.filter((x) => x !== m.id) : [...memberIds, m.id])}
                title={isCreator ? 'Создатель доски — видит её всегда' : undefined}
              >
                <Avatar member={m} size="sm" />
                {m.name}
                {isCreator && <span className="muted"> · создатель</span>}
                {on && <span className="rec-member-check"><IcoCheck size={15} /></span>}
              </button>
            )
          })}
          {memberIds.length === 0 && (
            <span className="muted board-editor-all">
              <IcoNone size={16} /> Видят все
            </span>
          )}
        </div>

        {board && (
          <>
            <label className="field-label" style={{ marginTop: 14 }}>
              Фон доски
            </label>
            <p className="muted board-editor-hint">Применяется сразу и одинаков у всех участников.</p>
            <BoardBackgroundGrid boardId={board.id} />
          </>
        )}

        {board && (
          <>
            <label className="field-label" style={{ marginTop: 14 }} htmlFor="board-archive-days">
              Архив выполненных
            </label>
            <div className="board-editor-archive">
              <select id="board-archive-days" value={archiveDays} onChange={(e) => setArchiveDays(Number(e.target.value))}>
                <option value={7}>Через 7 дней в «Готово»</option>
                <option value={14}>Через 14 дней в «Готово»</option>
                <option value={30}>Через 30 дней в «Готово»</option>
                <option value={90}>Через 90 дней в «Готово»</option>
                <option value={0}>Не убирать в архив</option>
              </select>
              <span className="muted board-editor-hint" style={{ margin: 0 }}>Архив — кнопка-коробка на панели доски.</span>
            </div>
          </>
        )}

        {board && (
          <Button variant="ghost" size="sm" icon={IcoMirror} className="board-editor-dup" onClick={duplicate}>
            Дублировать доску
          </Button>
        )}
        </>
        )}

        {error && <div className="login-error" style={{ marginTop: 12 }}>{error}</div>}

        <ModalActions onDelete={board ? remove : undefined} onCancel={onClose} onSave={save} saveLabel={board ? 'Сохранить' : 'Создать доску'} />
    </Modal>
  )
}
