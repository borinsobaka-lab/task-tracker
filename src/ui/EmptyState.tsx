import type { ReactNode } from 'react'

/**
 * Пустой экран раздела — один вид везде: значок в цвете раздела, заголовок,
 * пояснение и (если есть) кнопка действия. Раньше в «Заметках» была картинка
 * с кнопкой, а в «Повторе» и «Ганте» — одна серая строка.
 */
export function EmptyState({
  icon,
  title,
  children,
  action,
  className,
}: {
  icon?: ReactNode
  title: ReactNode
  /** Пояснение под заголовком */
  children?: ReactNode
  /** Кнопка действия */
  action?: ReactNode
  className?: string
}) {
  return (
    <div className={'empty-state' + (className ? ' ' + className : '')}>
      {icon && (
        <div className="empty-state-ico" aria-hidden>
          {icon}
        </div>
      )}
      <div className="empty-state-title">{title}</div>
      {children && <div className="empty-state-text">{children}</div>}
      {action && <div className="empty-state-action">{action}</div>}
    </div>
  )
}
