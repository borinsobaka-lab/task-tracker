// Окна подтверждения, сообщения и ввода — вместо системных confirm(), alert()
// и prompt() браузера. Системные окна чужие приложению по виду, блокируют
// страницу целиком, на iPhone в режиме «на экран Домой» ведут себя по-своему,
// а prompt() показывает набранный пароль открытым текстом.
//
//   if (!(await confirmDialog({ title: 'Удалить карточку?', danger: true }))) return
//   await alertDialog('Не удалось загрузить файл.')
//   const url = await promptDialog({ title: 'Ссылка', label: 'Адрес ссылки' })
//
// Окна живут в <DialogHost/> (подключён в main.tsx), очередью: следующее
// открывается, когда закрыто предыдущее. Слой — выше всех окон и просмотра
// картинки (--z-dialog), Escape и «Отмена» — отказ.

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { Modal } from './Modal'
import { Button } from './Button'

type ConfirmOpts = {
  title: string
  text?: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  /** Опасное действие: красная кнопка, фокус — на «Отмене» */
  danger?: boolean
}
type PromptOpts = {
  title: string
  text?: ReactNode
  /** Подпись поля (видимая) */
  label: string
  type?: 'text' | 'password' | 'url'
  defaultValue?: string
  placeholder?: string
  confirmLabel?: string
  autoComplete?: string
}

type Req =
  | { id: number; kind: 'confirm'; opts: ConfirmOpts; resolve: (v: boolean) => void }
  | { id: number; kind: 'alert'; opts: { title: string; text?: ReactNode }; resolve: () => void }
  | { id: number; kind: 'prompt'; opts: PromptOpts; resolve: (v: string | null) => void }

let queue: Req[] = []
let seq = 0
let hosts = 0
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
const push = (r: Req) => {
  queue = [...queue, r]
  emit()
}
const done = (id: number) => {
  queue = queue.filter((r) => r.id !== id)
  emit()
}
const plain = (t: ReactNode) => (typeof t === 'string' ? t : '')

export function confirmDialog(opts: ConfirmOpts): Promise<boolean> {
  if (!hosts) return Promise.resolve(window.confirm([opts.title, plain(opts.text)].filter(Boolean).join('\n\n')))
  return new Promise((resolve) => push({ id: ++seq, kind: 'confirm', opts, resolve }))
}

export function alertDialog(arg: string | { title: string; text?: ReactNode }): Promise<void> {
  const opts = typeof arg === 'string' ? { title: arg } : arg
  if (!hosts) {
    window.alert([opts.title, plain(opts.text)].filter(Boolean).join('\n\n'))
    return Promise.resolve()
  }
  return new Promise((resolve) => push({ id: ++seq, kind: 'alert', opts, resolve }))
}

export function promptDialog(opts: PromptOpts): Promise<string | null> {
  if (!hosts) return Promise.resolve(window.prompt(opts.title, opts.defaultValue ?? ''))
  return new Promise((resolve) => push({ id: ++seq, kind: 'prompt', opts, resolve }))
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** Место, где рисуются окна. Один на приложение — в main.tsx. */
export function DialogHost() {
  const q = useSyncExternalStore(subscribe, () => queue)
  useEffect(() => {
    hosts += 1
    return () => {
      hosts -= 1
    }
  }, [])
  const top = q[0]
  if (!top) return null
  return <DialogView key={top.id} req={top} />
}

function DialogView({ req }: { req: Req }) {
  const [value, setValue] = useState(req.kind === 'prompt' ? (req.opts.defaultValue ?? '') : '')
  const okRef = useRef<HTMLButtonElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const finish = (ok: boolean) => {
    done(req.id)
    if (req.kind === 'confirm') req.resolve(ok)
    else if (req.kind === 'alert') req.resolve()
    else req.resolve(ok ? value : null)
  }

  // Начальный фокус: поле ввода; у опасного подтверждения — «Отмена»
  // (случайный Enter не должен удалять); иначе — главная кнопка.
  useEffect(() => {
    const el =
      req.kind === 'prompt' ? inputRef.current : req.kind === 'confirm' && req.opts.danger ? cancelRef.current : okRef.current
    el?.focus({ preventScroll: true })
    if (req.kind === 'prompt') inputRef.current?.select()
  }, [req])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    finish(true)
  }

  const title = req.opts.title
  const text = req.opts.text
  const danger = req.kind === 'confirm' && req.opts.danger
  const okLabel =
    req.kind === 'confirm' ? (req.opts.confirmLabel ?? 'OK') : req.kind === 'prompt' ? (req.opts.confirmLabel ?? 'Готово') : 'Понятно'

  return (
    <Modal
      onClose={() => finish(false)}
      closeOnBackdrop={req.kind !== 'prompt'}
      className="dialog tt-dialog"
      overlayClassName="tt-dialog-layer"
      label={title}
      dialogProps={{ role: req.kind === 'alert' ? 'alertdialog' : 'dialog' }}
    >
      <form onSubmit={submit}>
        <h3 className="tt-dialog-title">{title}</h3>
        {text && <div className="tt-dialog-text">{text}</div>}
        {req.kind === 'prompt' && (
          <label className="tt-dialog-field">
            <span className="field-label">{req.opts.label}</span>
            <input
              ref={inputRef}
              className="input"
              type={req.opts.type ?? 'text'}
              inputMode={req.opts.type === 'url' ? 'url' : undefined}
              autoComplete={req.opts.autoComplete ?? (req.opts.type === 'password' ? 'current-password' : 'off')}
              placeholder={req.opts.placeholder}
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </label>
        )}
        <div className="tt-dialog-actions">
          {req.kind !== 'alert' && (
            <Button ref={cancelRef} onClick={() => finish(false)}>
              {(req.kind === 'confirm' && req.opts.cancelLabel) || 'Отмена'}
            </Button>
          )}
          <Button ref={okRef} type="submit" variant={danger ? 'danger-solid' : 'primary'}>
            {okLabel}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
