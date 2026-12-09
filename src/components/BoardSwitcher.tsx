// Окно выбора доски, как в Trello: поиск, «Отмеченные», «Недавние», «Все доски».
// Плитка доски — её фон сверху и название снизу; звёздочка отмечает доску.
// Открывается повторным нажатием на раздел «Доска» и кнопкой «Выбрать другую доску»
// в панели разделов (тогда — компактным окном прямо над панелью).

import { useMemo, useState } from 'react'
import { useBoard } from '../store'
import type { CustomBoard, ID } from '../types'
import { boardBackgroundOf } from '../boardBackgrounds'
import { getRecentBoards } from '../config'
import { IcoClock, IcoPlus, IcoSearch, IcoStar, IcoBoards } from '../icons'
import { CloseButton, Modal } from '../ui'
import { BoardAvatar } from './Avatar'
import { BoardEditor } from './BoardPicker'
import './boardSwitcher.css'

export function BoardSwitcher({
  value,
  onPick,
  onClose,
  docked = false,
}: {
  value: ID
  onPick: (id: ID) => void
  onClose: () => void
  /** Компактное окно над нижней панелью разделов (кнопка «Выбрать другую доску») */
  docked?: boolean
}) {
  const store = useBoard()
  const me = store.identity
  const [q, setQ] = useState('')
  const [creating, setCreating] = useState(false)
  const recent = useMemo(getRecentBoards, [])

  const starred = new Set(me?.starredBoards ?? [])
  const toggleStar = (id: ID) => {
    if (!me) return
    const next = starred.has(id) ? [...starred].filter((x) => x !== id) : [...starred, id]
    store.updateMember(me.id, { starredBoards: next })
  }
  const pick = (id: ID) => {
    onPick(id)
    onClose()
  }

  const boards = store.boards
  const byId = new Map(boards.map((b) => [b.id, b]))
  const query = q.trim().toLowerCase()
  const found = query ? boards.filter((b) => b.name.toLowerCase().includes(query)) : null
  const starredList = boards.filter((b) => starred.has(b.id))
  const recentList = recent.map((id) => byId.get(id)).filter((b): b is CustomBoard => !!b).slice(0, 4)

  const grid = (list: CustomBoard[], withCreate = false) => (
    <div className="bsw-grid">
      {list.map((b) => (
        <BoardTile key={b.id} board={b} current={b.id === value} starred={starred.has(b.id)} onPick={() => pick(b.id)} onStar={() => toggleStar(b.id)} />
      ))}
      {withCreate && (
        <button type="button" className="bsw-create" onClick={() => setCreating(true)}>
          <IcoPlus size={18} />
          Создать доску
        </button>
      )}
    </div>
  )

  if (creating) {
    return <BoardEditor onClose={() => setCreating(false)} onCreated={(id) => pick(id)} onDeleted={() => {}} />
  }

  return (
    <Modal onClose={onClose} className={'bsw' + (docked ? ' bsw-docked' : '')} overlayClassName={docked ? 'bsw-docked-overlay' : undefined} label="Выбор доски">
      <div className="bsw-head">
        <label className="bsw-search">
          <IcoSearch size={18} />
          <input autoFocus={!matchMedia('(pointer: coarse)').matches} placeholder="Поиск досок" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <CloseButton onClick={onClose} />
      </div>
      <div className="bsw-body">
        {found ? (
          found.length ? grid(found) : <p className="muted bsw-empty">Досок с таким названием нет</p>
        ) : (
          <>
            {starredList.length > 0 && (
              <section>
                <h4 className="bsw-title"><IcoStar size={18} /> Отмеченные</h4>
                {grid(starredList)}
              </section>
            )}
            {recentList.length > 0 && (
              <section>
                <h4 className="bsw-title"><IcoClock size={18} /> Недавние</h4>
                {grid(recentList)}
              </section>
            )}
            <section>
              <h4 className="bsw-title"><IcoBoards size={18} /> Все доски</h4>
              {grid(boards, true)}
            </section>
          </>
        )}
      </div>
    </Modal>
  )
}

function BoardTile({ board, current, starred, onPick, onStar }: { board: CustomBoard; current: boolean; starred: boolean; onPick: () => void; onStar: () => void }) {
  const store = useBoard()
  const bg = boardBackgroundOf((k) => store.boardBackground(k), board.id)
  return (
    <div className={'bsw-tile' + (current ? ' current' : '')}>
      <button type="button" className="bsw-tile-main" onClick={onPick} aria-current={current ? 'true' : undefined}>
        <span className="bsw-tile-bg" style={{ background: bg.css }}>
          <BoardAvatar board={board} size="sm" />
        </span>
        <span className="bsw-tile-name">{board.name}</span>
      </button>
      <button
        type="button"
        className={'bsw-star' + (starred ? ' on' : '')}
        onClick={onStar}
        aria-pressed={starred}
        aria-label={starred ? 'Убрать из отмеченных' : 'Отметить доску'}
        title={starred ? 'Убрать из отмеченных' : 'Отметить доску'}
      >
        <IcoStar size={16} fill={starred ? 'currentColor' : 'none'} />
      </button>
    </div>
  )
}
