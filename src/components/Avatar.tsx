import type { CSSProperties } from 'react'
import type { CustomBoard, Member } from '../types'
import { initials } from '../utils'
import { useMaybeBoard } from '../store'
import { boardAccentOf } from '../boardBackgrounds'

/** Заливка квадратика-заглушки доски (без картинки) цветом её фона:
 *  градиент/цвет доски и белая или тёмная буква в зависимости от яркости. */
export function useBoardTint(boardId: string | undefined): CSSProperties | undefined {
  const store = useMaybeBoard()
  if (!store || !boardId) return undefined
  const a = boardAccentOf((k) => store.boardBackground(k), boardId)
  return { background: a.css, color: a.light ? '#172b4d' : '#ffffff', borderColor: 'transparent' }
}

/** Буква-заглушка доски, закрашенная цветом доски */
export function BoardInitial({ board, className }: { board: Pick<CustomBoard, 'id' | 'name'>; className: string }) {
  const tint = useBoardTint(board.id)
  return (
    <span className={className} style={tint} aria-hidden>
      {(board.name || 'Д').trim().charAt(0).toUpperCase()}
    </span>
  )
}

/** Аватарка доски — логотип (или буква-заглушка) скруглённым квадратом,
 *  чтобы визуально отличаться от круглых аватарок участников. */
export function BoardAvatar({ board: project, size }: { board: Pick<CustomBoard, 'name' | 'icon'> & { id?: string }; size?: 'xs' | 'sm' | 'lg' }) {
  const tint = useBoardTint(project.icon ? undefined : project.id)
  return (
    <span className={`project-avatar${size ? ' ' + size : ''}`} title={project.name} style={tint}>
      {project.icon ? (
        <img className="project-avatar-img" src={project.icon} alt="" draggable={false} />
      ) : (
        (project.name || 'Д').trim().charAt(0).toUpperCase()
      )}
    </span>
  )
}

export function Avatar({ member, size, title }: { member: Member; size?: 'xs' | 'sm' | 'lg'; title?: string }) {
  return (
    <span
      className={`avatar${size ? ' ' + size : ''}`}
      style={{ background: member.color }}
      title={title ?? member.name}
    >
      {member.avatar ? <img className="avatar-img" src={member.avatar} alt="" draggable={false} /> : initials(member.name)}
    </span>
  )
}

export function AvatarStack({ members, size }: { members: Member[]; size?: 'xs' | 'sm' | 'lg' }) {
  if (members.length === 0) return null
  return (
    <span className="avatar-stack">
      {members.slice(0, 4).map((m) => (
        <Avatar key={m.id} member={m} size={size} />
      ))}
      {members.length > 4 && <span className={`avatar${size ? ' ' + size : ''}`} style={{ background: 'var(--text-faint)' }}>+{members.length - 4}</span>}
    </span>
  )
}
