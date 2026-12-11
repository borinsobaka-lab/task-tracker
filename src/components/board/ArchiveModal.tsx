// Окно «Архив и корзина». Архив — выполненные задачи, убранные с доски (вручную
// или автоматически через N дней в «Готово»); корзина — удалённые задачи, которые
// можно восстановить в течение 30 дней.

import { useMemo, useState } from 'react'
import { useBoard } from '../../store'
import type { Card, ID } from '../../types'
import { TRASH_TTL_MS } from '../../merge'
import { cardMatchesQuery, fmtDayMonth } from '../../utils'
import { IcoArchive, IcoRestore, IcoSearch, IcoTrash } from '../../icons'
import { Button, IconButton, Modal, ModalHeader, confirmDialog } from '../../ui'

type Tab = 'archive' | 'trash'

function plural(n: number, one: string, few: string, many: string): string {
  const a = n % 10
  const b = n % 100
  return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many
}

export function ArchiveModal({
  boardId,
  initialTab = 'archive',
  onOpenCard,
  onClose,
}: {
  /** Открытая доска: по умолчанию показываем её задачи */
  boardId: ID
  initialTab?: Tab
  onOpenCard: (id: ID) => void
  onClose: () => void
}) {
  const store = useBoard()
  const [tab, setTab] = useState<Tab>(initialTab)
  const [query, setQuery] = useState('')
  const [allBoards, setAllBoards] = useState(false)

  const archived = store.archivedCards()
  const trashed = store.trashedCards()
  const boardName = useMemo(() => new Map(store.boards.map((b) => [b.id, b.name])), [store.boards])
  const board = store.boards.find((b) => b.id === boardId)

  const scope = (list: Card[]) => list.filter((c) => (allBoards || c.boardId === boardId) && cardMatchesQuery(c, query))
  const shown = scope(tab === 'archive' ? archived : trashed)
  const countOf = (list: Card[]) => list.filter((c) => allBoards || c.boardId === boardId).length

  const member = (id?: ID) => store.data.members.find((m) => m.id === id)?.name

  const toTrash = async (c: Card) => {
    if (await confirmDialog({ title: 'Удалить задачу?', text: 'Она попадёт в корзину — оттуда её можно вернуть в течение 30 дней.', confirmLabel: 'Удалить', danger: true }))
      store.deleteCard(c.id)
  }
  const purge = async (c: Card) => {
    if (await confirmDialog({ title: 'Удалить навсегда?', text: `«${c.title.trim() || 'Без названия'}» нельзя будет восстановить.`, confirmLabel: 'Удалить навсегда', danger: true }))
      store.purgeTrash([c.id])
  }
  const purgeAll = async () => {
    if (await confirmDialog({ title: 'Очистить корзину?', text: `Задачи в корзине (${shown.length}) будут удалены навсегда.`, confirmLabel: 'Очистить', danger: true }))
      store.purgeTrash(shown.map((c) => c.id))
  }

  return (
    <Modal onClose={onClose} className="dialog archive-modal" label="Архив и корзина">
      <ModalHeader title="Архив и корзина" onClose={onClose} />
      <div className="board-editor-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'archive'} className={'board-editor-tab' + (tab === 'archive' ? ' on' : '')} onClick={() => setTab('archive')}>
          <IcoArchive size={15} /> Архив{countOf(archived) ? ` · ${countOf(archived)}` : ''}
        </button>
        <button type="button" role="tab" aria-selected={tab === 'trash'} className={'board-editor-tab' + (tab === 'trash' ? ' on' : '')} onClick={() => setTab('trash')}>
          <IcoTrash size={15} /> Корзина{countOf(trashed) ? ` · ${countOf(trashed)}` : ''}
        </button>
      </div>

      <div className="archive-tools">
        <label className="archive-search">
          <IcoSearch size={15} />
          <input type="search" placeholder="Поиск по названию и описанию" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Поиск" />
        </label>
        <label className="archive-all">
          <input type="checkbox" checked={allBoards} onChange={(e) => setAllBoards(e.target.checked)} />
          Все доски
        </label>
      </div>

      <p className="muted archive-hint">
        {tab === 'archive'
          ? 'Задачи из архива не видны на доске и в календаре, но остаются в поиске. Вернуть можно в любой момент.'
          : 'Удалённые задачи хранятся 30 дней, потом стираются насовсем.'}
      </p>

      <div className="archive-list">
        {shown.length === 0 && (
          <div className="archive-empty muted">
            {query.trim() ? 'Ничего не найдено' : tab === 'archive' ? `В архиве${allBoards ? '' : ` доски «${board?.name ?? ''}»`} пусто` : `Корзина${allBoards ? '' : ` доски «${board?.name ?? ''}»`} пуста`}
          </div>
        )}
        {shown.map((c) => {
          const title = c.title.trim() || 'Без названия'
          if (tab === 'archive') {
            return (
              <div key={c.id} className="archive-row">
                <button
                  type="button"
                  className="archive-row-main"
                  onClick={() => {
                    onClose()
                    onOpenCard(c.id)
                  }}
                  title="Открыть задачу"
                >
                  <span className="archive-row-title">{title}</span>
                  <span className="archive-row-sub">
                    {allBoards && `${boardName.get(c.boardId) ?? 'Доска'} · `}в архиве с {fmtDayMonth(new Date(c.archivedAt!))}
                  </span>
                </button>
                <Button size="sm" icon={IcoRestore} onClick={() => store.unarchiveCard(c.id)}>
                  Вернуть
                </Button>
                <IconButton icon={IcoTrash} size={17} label="Удалить в корзину" onClick={() => void toTrash(c)} />
              </div>
            )
          }
          const left = Math.max(1, Math.ceil((Date.parse(c.trashedAt!) + TRASH_TTL_MS - Date.now()) / 864e5))
          const who = member(c.trashedBy)
          return (
            <div key={c.id} className="archive-row">
              <div className="archive-row-main static">
                <span className="archive-row-title">{title}</span>
                <span className="archive-row-sub">
                  {allBoards && `${boardName.get(c.boardId) ?? 'Доска'} · `}
                  {who ? `удалил(а) ${who} ` : 'удалена '}
                  {fmtDayMonth(new Date(c.trashedAt!))} · ещё {left} {plural(left, 'день', 'дня', 'дней')}
                </span>
              </div>
              <Button size="sm" icon={IcoRestore} onClick={() => store.restoreCard(c.id)}>
                Восстановить
              </Button>
              <IconButton icon={IcoTrash} size={17} label="Удалить навсегда" onClick={() => void purge(c)} />
            </div>
          )
        })}
      </div>

      {tab === 'trash' && shown.length > 0 && (
        <div className="archive-foot">
          <Button variant="ghost" size="sm" onClick={() => void purgeAll()}>
            Очистить корзину
          </Button>
        </div>
      )}
    </Modal>
  )
}
