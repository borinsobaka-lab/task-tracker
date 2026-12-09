import type { ComponentType, ReactNode } from 'react'
import type { IconProps } from '../icons'

/** Подпись поля/раздела, опционально с иконкой слева */
export function FieldLabel({ icon: Icon, children, className }: { icon?: ComponentType<IconProps>; children: ReactNode; className?: string }) {
  return (
    <span className={'field-label' + (className ? ' ' + className : '')}>
      {Icon && (
        <span className="inline-ico" aria-hidden>
          <Icon size={14} />
        </span>
      )}
      {children}
    </span>
  )
}
