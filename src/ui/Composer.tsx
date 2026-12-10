import { useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { IcoClose } from '../icons'
import { Button, IconButton } from './Button'
import { useDismiss } from './useDismiss'

/**
 * Встроенная форма добавления (как «Добавить карточку» / «Добавить список» в Trello):
 * поле, синяя кнопка и крестик. Enter — добавить (форма остаётся открытой для
 * следующего), Escape или клик мимо — закрыть.
 */
export function Composer({
  className,
  placeholder,
  submitLabel,
  multiline,
  onSubmit,
  onClose,
}: {
  className: string
  placeholder: string
  submitLabel: string
  /** Многострочное поле (Shift+Enter — перенос строки) */
  multiline?: boolean
  /** Вызывается с непустым текстом */
  onSubmit: (text: string, field: HTMLElement) => void
  onClose: () => void
}) {
  const [text, setText] = useState('')
  const wrapRef = useRef<HTMLDivElement>(null)
  const fieldRef = useRef<HTMLTextAreaElement & HTMLInputElement>(null)
  useDismiss(true, [wrapRef], onClose)

  const submit = () => {
    const t = text.trim()
    if (t && fieldRef.current) {
      onSubmit(t, fieldRef.current)
      setText('')
    }
    fieldRef.current?.focus()
  }

  const fieldProps = {
    ref: fieldRef,
    className: 'input',
    autoFocus: true,
    placeholder,
    value: text,
    onChange: (e: { target: { value: string } }) => setText(e.target.value),
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
        e.preventDefault()
        submit()
      }
    },
  }

  return (
    <div className={className} ref={wrapRef}>
      {multiline ? <textarea rows={2} {...fieldProps} /> : <input {...fieldProps} />}
      <div className="composer-actions">
        <Button variant="primary" size="sm" onClick={submit}>
          {submitLabel}
        </Button>
        <IconButton icon={IcoClose} label="Отмена" onClick={onClose} />
      </div>
    </div>
  )
}
