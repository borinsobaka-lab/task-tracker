import { forwardRef } from 'react'
import type { SelectHTMLAttributes } from 'react'

export type SelectProps = Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> & {
  /** sm — 28 px (чип в шапке задачи, строка настроек), md — 32 px */
  size?: 'md' | 'sm'
  /** По ширине выбранного пункта, а не на всю строку */
  inline?: boolean
}

const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(' ')

/** Выпадающий список дизайн-системы (класс .select в components.css) —
 *  один вид у всех: этап в окне задачи, вид календаря, формы настроек.
 *  Системный <select>: на телефоне открывается родной список. */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { size = 'md', inline, className, children, ...rest },
  ref,
) {
  return (
    <select ref={ref} className={cx('select', size === 'sm' && 'select-sm', inline && 'select-inline', className)} {...rest}>
      {children}
    </select>
  )
})
