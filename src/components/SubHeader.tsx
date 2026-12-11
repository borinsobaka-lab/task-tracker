import type { ReactNode } from 'react'
import { useBoard } from '../store'
import type { ID } from '../types'
import { Avatar } from './Avatar'
import './subheader.css'
import { Button } from '../ui'
import { BoardFilters } from './board/BoardFilters'

/**
 * Второй хедер (панель раздела): элементы конкретного раздела (children) и
 * аватарки-фильтры участников; на телефоне аватарки свёрнуты в кнопку с меню,
 * чтобы панель помещалась в ширину экрана. Поиск вынесен в верхний хедер.
 */
export function SubHeader({
  memberFilter,
  onMemberFilterChange,
  children,
  right,
  className,
  compact,
}: {
  memberFilter: ReadonlySet<ID>
  onMemberFilterChange: (f: ReadonlySet<ID>) => void
  children?: ReactNode
  right?: ReactNode
  /** Доп. класс: на доске панель полупрозрачная поверх фона доски (как в Trello) */
  className?: string
  /** Фильтры собраны в одну кнопку (в right) — аватарки не показываем */
  compact?: boolean
}) {
  const store = useBoard()

  const toggleMember = (id: ID) => {
    const next = new Set(memberFilter)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    onMemberFilterChange(next)
  }

  return (
    <div className={'subheader' + (compact ? ' subheader-compact' : '') + (className ? ' ' + className : '')}>
      {children && (
        <div className="subheader-controls">
          {children}
        </div>
      )}

      {!compact && (
      <div className="subheader-members" title="Фильтр по участникам">
        {store.visibleMembers.map((m) => (
          <button
            key={m.id}
            className={`member-filter-btn${memberFilter.has(m.id) ? ' active' : ''}`}
            style={{ ['--mc' as string]: m.color }}
            onClick={() => toggleMember(m.id)}
            title={`${m.name} — показать только его задачи`}
          >
            <Avatar member={m} size="sm" />
          </button>
        ))}
        {memberFilter.size > 0 && (
          <Button size="sm" className="member-filter-reset" onClick={() => onMemberFilterChange(new Set())}>
            Сбросить
          </Button>
        )}
      </div>
      )}

      {(right || !compact) && (
        <div className="subheader-right">
          {right}
          {/* Телефон: вместо ряда аватарок — кнопка фильтра с меню участников */}
          {!compact && (
            <BoardFilters
              iconOnly
              className="subheader-members-mobile"
              members={store.visibleMembers}
              memberFilter={memberFilter}
              onMemberFilterChange={onMemberFilterChange}
            />
          )}
        </div>
      )}
    </div>
  )
}
