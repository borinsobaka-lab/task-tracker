// Окно задачи (встречи, блока времени). Собирается из блоков этой папки:
// шапка (доска, этап, тип), название, участники, метки и срок, поля встречи, блокировки, описание, чек-лист,
// вложения и панель комментариев справа.
// Все изменения данных — только через методы store (useBoard()).

import { useEffect, useRef, useState } from 'react'
import { useBoard } from '../../store'
import type { Card, ID } from '../../types'
import { IcoArchive, IcoDescription, IcoRestore } from '../../icons'
import { Button, FieldLabel, Modal, alertDialog } from '../../ui'
import { RichTextEditor } from '../RichTextEditor'
import type { ImageHost } from '../inlineImages'
import { CommentsPanel } from '../Comments'
import { CardTitleBlock, CardTopBar } from './CardHeader'
import { ColorField, DateField, LabelsField, MembersField } from './CardMeta'
import { MeetingRecurrence, MeetingUrlSection } from './MeetingSections'
import { BlockersSection } from './BlockersSection'
import { CHECKLIST_INPUT_CLASS, ChecklistSection } from './ChecklistSection'
import { AttachmentsSection, useAttachmentUploads, useFileDrop } from './AttachmentsSection'
import { NotesSection } from './NotesSection'
import { CardFocusSection } from '../../focus/CardFocusSection'

type CardModalProps = {
  cardId: ID
  onClose: () => void
  onOpenCard?: (id: ID) => void
  /** Открыть заметку в разделе «Заметки» (на весь экран) */
  onOpenNote?: (id: ID) => void
  /** Окно открыто из раздела «Календарь» — там задачу можно покрасить */
  colorPicker?: boolean
}

export function CardModal({ cardId, onClose, onOpenCard, onOpenNote, colorPicker }: CardModalProps) {
  const store = useBoard()
  const card = store.card(cardId)

  // Карточку удалили (в т.ч. с другого устройства) — закрываемся
  useEffect(() => {
    if (!card) onClose()
  }, [card, onClose])

  if (!card) return null
  return <CardModalInner key={cardId} card={card} onClose={onClose} onOpenCard={onOpenCard} onOpenNote={onOpenNote} colorPicker={colorPicker} />
}

function CardModalInner({ card, onClose, onOpenCard, onOpenNote, colorPicker }: Omit<CardModalProps, 'cardId'> & { card: Card }) {
  const store = useBoard()
  const isMeeting = card.kind === 'meeting'
  const isBlock = card.kind === 'block'
  const isTask = !isMeeting && !isBlock

  const [membersOpen, setMembersOpen] = useState(false)
  const [dateOpen, setDateOpen] = useState(false)
  const [labelsOpen, setLabelsOpen] = useState(false)
  const bodyRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Файлы — только у задач: у встреч и блоков вложений нет
  const { uploads, upload } = useAttachmentUploads(card)
  const { dragActive, dropProps } = useFileDrop(isTask, (files) => void upload(files))

  // Фото в описании и комментариях — во вложениях задачи
  const images: ImageHost = {
    attachments: card.attachments,
    upload: (file, meta) => store.uploadAttachment(card.id, file, meta),
    load: store.attachmentBlob,
    download: (att) => store.downloadAttachment(att).catch((e) => alertDialog(`Не удалось скачать файл: ${e instanceof Error ? e.message : String(e)}`)),
  }

  // Задача открыта — её уведомления прочитаны (и те, что придут, пока она открыта)
  const unreadHere = store.unreadForCard(card.id)
  useEffect(() => {
    if (unreadHere) store.markCardNotificationsRead(card.id)
  }, [unreadHere, card.id, store])

  return (
    <Modal onClose={onClose} className={'cm' + (isTask ? ' cm-wide' : '') + (dragActive ? ' dragging' : '')} dialogProps={dropProps}>
      {dragActive && <div className="cm-drop-hint">Отпустите, чтобы прикрепить файлы</div>}

      {/* Шапка закреплена: доска, этап, тип, крестик */}
      <CardTopBar card={card} onClose={onClose} />

      {/* Слева — название и всё содержимое задачи, справа — комментарии и история */}
      <div className="cm-body">
        <div className="cm-main" ref={bodyRef}>
          {card.archivedAt && (
            <div className="cm-archived">
              <IcoArchive size={16} />
              <span>Задача в архиве — на доске и в календаре её не видно.</span>
              <Button size="sm" icon={IcoRestore} onClick={() => store.unarchiveCard(card.id)}>
                Вернуть
              </Button>
            </div>
          )}
          <CardTitleBlock
            card={card}
            actions={{
              onMembers: () => setMembersOpen(true),
              onLabels: () => setLabelsOpen(true),
              onDates: () => setDateOpen(true),
              onChecklist: () => bodyRef.current?.querySelector<HTMLInputElement>('.' + CHECKLIST_INPUT_CLASS)?.focus(),
              onAttach: () => fileInputRef.current?.click(),
            }}
          />
          <div className="cm-meta">
            {/* У блока участников нет — он личный */}
            {!isBlock && <MembersField card={card} open={membersOpen} setOpen={setMembersOpen} />}
            {isTask && <LabelsField card={card} open={labelsOpen} setOpen={setLabelsOpen} />}
            {/* Блоки показываются, когда в них что-то есть или их открыли кнопкой выше;
                у блока времени кнопок нет — время видно всегда */}
            <DateField card={card} open={dateOpen} setOpen={setDateOpen} always={isBlock} />
            {/* Цвет — в календаре; у события всегда: оно и живёт только в календаре */}
            {(colorPicker || isBlock) && <ColorField card={card} />}
          </div>

          {isMeeting && <MeetingUrlSection card={card} />}
          {isMeeting && <MeetingRecurrence card={card} />}
          {!isBlock && <BlockersSection card={card} onOpenCard={onOpenCard} />}

          {isTask && <CardFocusSection card={card} />}

          <section className="cm-section cm-desc">
            <FieldLabel icon={IcoDescription}>Описание</FieldLabel>
            <RichTextEditor value={card.description} onChange={(html) => store.updateCard(card.id, { description: html })} placeholder="Добавьте описание…" images={images} />
          </section>

          {/* Заметки — у задач и встреч (материалы к встрече, протокол…); идут перед чеклистом */}
          {!isBlock && <NotesSection card={card} onOpenNote={onOpenNote} />}
          {isTask && <ChecklistSection card={card} />}
          {isTask && <AttachmentsSection card={card} uploads={uploads} onFiles={(f) => void upload(f)} fileInputRef={fileInputRef} />}

        </div>
        {isTask && <CommentsPanel card={card} images={images} />}
      </div>
    </Modal>
  )
}
