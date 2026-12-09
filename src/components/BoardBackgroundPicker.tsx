// Кнопка «Фон» на панели доски и окно выбора фона (градиенты и цвета, как в Trello).

import { useState } from 'react'
import { useBoard } from '../store'
import { BOARD_COLORS, BOARD_GRADIENTS, boardBgKey, findBoardBackground, legacyBgKey } from '../boardBackgrounds'
import type { BoardBackground } from '../boardBackgrounds'
import { IcoCheck, IcoX } from '../icons'
import { Modal, ModalHeader } from '../ui'

export function BoardBackgroundButton({ boardId }: { boardId: string }) {
  const store = useBoard()
  const [open, setOpen] = useState(false)
  const key = boardBgKey(boardId)
  const current = findBoardBackground(store.boardBackground(key) ?? store.boardBackground(legacyBgKey(boardId)))

  return (
    <>
      <button type="button" className="btn board-bg-btn" onClick={() => setOpen(true)} title="Фон доски">
        <span className="board-bg-btn-swatch" style={{ background: current.css }} aria-hidden />
        <span className="board-bg-btn-label">Фон</span>
      </button>
      {open && (
        <BoardBackgroundDialog
          currentId={current.id}
          onPick={(bg) => store.setBoardBackground(key, bg.id)}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
}

function BoardBackgroundDialog({
  currentId,
  onPick,
  onClose,
}: {
  currentId: string
  onPick: (bg: BoardBackground) => void
  onClose: () => void
}) {
  const tile = (bg: BoardBackground) => {
    const active = bg.id === currentId
    return (
      <button
        key={bg.id}
        type="button"
        className={'bg-tile' + (active ? ' active' : '') + (bg.light ? ' light' : '')}
        style={{ background: bg.css }}
        onClick={() => onPick(bg)}
        title={bg.name}
        aria-label={bg.name}
        aria-pressed={active}
      >
        {bg.emoji && <span className="bg-tile-emoji" aria-hidden>{bg.emoji}</span>}
        {active && (
          <IcoCheck size={28} strokeWidth={2.4} className="bg-tile-check" />
        )}
      </button>
    )
  }

  return (
    <Modal onClose={onClose} className="dialog bg-dialog" label="Фон доски">
        <ModalHeader title="Фон доски" onClose={onClose} />
        <div className="bg-dialog-body">
          <div className="bg-dialog-label">Градиенты</div>
          <div className="bg-grid">{BOARD_GRADIENTS.map(tile)}</div>
          <div className="bg-dialog-label">Цвета</div>
          <div className="bg-grid">{BOARD_COLORS.map(tile)}</div>
        </div>
    </Modal>
  )
}
