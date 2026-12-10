import { useRef } from 'react'
import { createPortal } from 'react-dom'
import type { HTMLAttributes, ReactNode } from 'react'
import { SheetGrabber } from './SheetGrabber'
import { Button, CloseButton } from './Button'
import { useBodyScrollLock, useEscapeLayer, useFocusTrap, useGhostExit } from './layers'

/**
 * Модальное окно: затемнённая подложка, белое окно, на телефоне — «лист» снизу
 * с полоской-грабером. Закрывается кликом по подложке и (по умолчанию) Escape.
 *
 * Закрытие по подложке — на pointer-, а не mouse-событиях: на телефоне тап,
 * открывший окно, порождает «фантомные» mouse-события, которые сразу закрыли бы его.
 * Окна с формой, где промах мимо стёр бы набранное, передают closeOnBackdrop={false}.
 *
 * Механика слоя (layers.ts): Escape — только верхнему окну, ловушка фокуса с
 * возвратом на кнопку, запертая прокрутка страницы, появление (CSS) и уход
 * тем же путём («призрак» после снятия окна).
 */
export function Modal({
  onClose,
  className,
  overlayClassName,
  label,
  closeOnEscape = true,
  closeOnBackdrop = true,
  dialogProps,
  children,
}: {
  onClose: () => void
  /** Доп. классы окна (.modal) */
  className?: string
  /** Доп. классы подложки (.modal-overlay) — например, другое положение окна */
  overlayClassName?: string
  /** aria-label окна */
  label?: string
  closeOnEscape?: boolean
  /** Закрывать нажатием по затемнению (по умолчанию да) */
  closeOnBackdrop?: boolean
  /** Прочие атрибуты окна (например, обработчики drag-and-drop файлов) */
  dialogProps?: HTMLAttributes<HTMLDivElement>
  children: ReactNode
}) {
  const overlayDown = useRef(false)
  const overlayRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  // Слой занимает место в стеке и без закрытия по Escape: иначе Escape закрыл бы окно под ним
  useEscapeLayer(true, () => closeOnEscape && onClose())
  useFocusTrap(true, panelRef)
  useBodyScrollLock(true)
  useGhostExit(overlayRef, 'modal', '.modal')
  // В портале: стили места, где окно открыли (например, светлые кнопки шапки доски), на него не влияют
  return createPortal(
    <div
      ref={overlayRef}
      className={'modal-overlay' + (overlayClassName ? ' ' + overlayClassName : '')}
      onPointerDown={(e) => {
        overlayDown.current = e.target === e.currentTarget
      }}
      onPointerUp={(e) => {
        if (closeOnBackdrop && overlayDown.current && e.target === e.currentTarget) onClose()
        overlayDown.current = false
      }}
    >
      <div ref={panelRef} className={'modal' + (className ? ' ' + className : '')} role="dialog" aria-modal="true" aria-label={label} {...dialogProps}>
        <SheetGrabber onClose={onClose} />
        {children}
      </div>
    </div>,
    document.body,
  )
}

/** Шапка небольшого окна: заголовок и крестик */
export function ModalHeader({ title, onClose, className }: { title: ReactNode; onClose: () => void; className?: string }) {
  return (
    <header className={'modal-head' + (className ? ' ' + className : '')}>
      <h3>{title}</h3>
      <CloseButton onClick={onClose} />
    </header>
  )
}

/** Кнопки внизу окна: «Удалить» слева (если есть onDelete), «Отмена» и главное действие справа */
export function ModalActions({
  onDelete,
  onCancel,
  onSave,
  saveLabel = 'Сохранить',
}: {
  onDelete?: () => void
  onCancel: () => void
  onSave: () => void
  saveLabel?: string
}) {
  return (
    <div className="modal-actions">
      {onDelete && (
        <Button variant="danger" onClick={onDelete}>
          Удалить
        </Button>
      )}
      <div className="modal-actions-end">
        <Button onClick={onCancel}>Отмена</Button>
        <Button variant="primary" onClick={onSave}>
          {saveLabel}
        </Button>
      </div>
    </div>
  )
}
