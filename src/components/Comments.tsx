// Комментарии и события задачи (как в Trello): одна лента, новые сверху —
// комментарии на белых плашках (ответить на чужой, изменить/удалить свой) и
// компактная история действий. Контекст «прочитанного» — в commentsSeen.tsx.

import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import { NoteAttachment, NoteAttContext, TrailingParagraph } from './NoteAttachmentNode'
import { ImageButton, imagePasteDrop, InlineImagesProvider } from './inlineImages'
import type { ImageHost } from './inlineImages'
import { attachmentUrl } from '../notes'
import { EditorContent, useEditor } from '@tiptap/react'
import { useBoard } from '../store'
import type { Card, CardEvent, Comment, ID, Member } from '../types'
import { fmtDateTime, initials } from '../utils'
import { renderMarkdown } from '../markdownRender'
import { AssistantAvatar, Avatar, actorName } from './Avatar'
import { IcoComment, IcoReply } from '../icons'
import { EditorToolbar, richTextExtensions } from './RichTextEditor'
import { liveComments, useCommentsSeen } from './commentsSeen'
import { Button, confirmDialog } from '../ui'
import { mentionExtension } from './mention'
import { editorMarkdown, markdownExtension, taskListExtensions, toMarkdownValue } from './markdownKit'

// ---------- Панель «Комментарии и события» ----------

/** Что умеет делать с комментариями хозяин списка (задача) */
interface CommentsApi {
  add: (md: string, replyToId?: ID) => void
  update: (commentId: ID, md: string) => void
  remove: (commentId: ID) => void
}

const DETAILS_KEY = 'tt.cardDetails'

/** Кого можно упомянуть в комментариях задачи (участники её доски) */
const MentionableContext = createContext<Member[] | null>(null)

export function CommentsPanel({ card, images }: { card: Card; images?: ImageHost }) {
  const store = useBoard()
  const { markSeen } = useCommentsSeen()
  const myId = store.identity?.id ?? null
  const [details, setDetails] = useState(() => localStorage.getItem(DETAILS_KEY) !== '0')
  const [replyTo, setReplyTo] = useState<Comment | null>(null)
  const composerRef = useRef<HTMLDivElement>(null)

  const api: CommentsApi = {
    add: (md, replyToId) => store.addComment(card.id, md, replyToId),
    update: (id, md) => store.updateComment(card.id, id, md),
    remove: (id) => store.removeComment(card.id, id),
  }

  // Комментарии и (если включено) история — одной лентой, новые сверху
  const feed = useMemo(() => {
    const items: FeedItem[] = liveComments(card).map((c) => ({ type: 'comment', at: c.createdAt, comment: c }))
    if (details) for (const e of card.history ?? []) items.push({ type: 'event', at: e.at, event: e })
    return items.sort((x, y) => y.at.localeCompare(x.at))
  }, [card, details])

  // Открыли панель / появились новые комментарии — считаем прочитанными здесь
  useEffect(() => {
    markSeen(card.id)
  }, [card.id, card.comments, markSeen])

  const toggleDetails = () => {
    localStorage.setItem(DETAILS_KEY, details ? '0' : '1')
    setDetails(!details)
  }

  const reply = (c: Comment) => {
    setReplyTo(c)
    composerRef.current?.scrollIntoView({ block: 'nearest' })
  }

  const panel = (
    <aside className="cm-comments">
      <div className="cm-comments-head">
        <span className="field-label">
          <span className="inline-ico" aria-hidden><IcoComment size={16} /></span>Комментарии и события
        </span>
        {/* Коротко — иначе кнопка съедала заголовок («Комментарии и событ…») */}
        <Button size="sm" onClick={toggleDetails} title={details ? 'Скрыть события задачи' : 'Показать события задачи'}>
          {details ? 'Скрыть события' : 'Показать события'}
        </Button>
      </div>
      <div ref={composerRef}>
        <NewComment
          images={images}
          replyTo={replyTo}
          members={store.members}
          onCancelReply={() => setReplyTo(null)}
          onSubmit={(md) => {
            api.add(md, replyTo?.id)
            setReplyTo(null)
          }}
        />
      </div>
      <div className="comment-list">
        {feed.length === 0 ? (
          <div className="muted comment-empty">Пока нет комментариев. Напишите первый.</div>
        ) : (
          feed.map((it) =>
            it.type === 'comment' ? (
              <CommentItem
                key={it.comment.id}
                comment={it.comment}
                api={api}
                members={store.members}
                isMine={!!myId && it.comment.authorId === myId}
                images={images}
                onReply={() => reply(it.comment)}
              />
            ) : (
              <EventItem key={it.event.id} event={it.event} card={card} members={store.members} />
            ),
          )
        )}
      </div>
    </aside>
  )
  const wrapped = images ? <InlineImagesProvider host={images}>{panel}</InlineImagesProvider> : panel
  return <MentionableContext.Provider value={store.membersOfBoard(card.boardId)}>{wrapped}</MentionableContext.Provider>
}

type FeedItem = { type: 'comment'; at: string; comment: Comment } | { type: 'event'; at: string; event: CardEvent }

/** «только что», «5 минут назад», «2 часа назад», дальше — дата и время */
export function relTime(iso: string, now = Date.now()): string {
  const diff = Math.max(0, now - Date.parse(iso))
  const min = Math.floor(diff / 60000)
  if (min < 1) return 'только что'
  if (min < 60) return `${min} ${plural(min, 'минуту', 'минуты', 'минут')} назад`
  const h = Math.floor(min / 60)
  if (h < 6) return `${h} ${plural(h, 'час', 'часа', 'часов')} назад`
  return fmtDateTime(new Date(iso))
}

function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10
  const m100 = n % 100
  if (m10 === 1 && m100 !== 11) return one
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few
  return many
}

function PersonAvatar({ member, name, size }: { member?: Member; name: string; size?: 'sm' }) {
  return member ? (
    <Avatar member={member} size={size} />
  ) : (
    <span className={'avatar' + (size ? ' ' + size : '')} style={{ background: 'var(--text-faint)' }}>
      {initials(name)}
    </span>
  )
}

// ---------- Запись истории ----------

function EventItem({ event, card, members }: { event: CardEvent; card: Card; members: Member[] }) {
  const actor = event.actorId ? members.find((m) => m.id === event.actorId) : undefined
  const who = event.memberId ? members.find((m) => m.id === event.memberId) : undefined
  return (
    <div className="card-event">
      <div className="card-event-avatar">
        {event.via ? <AssistantAvatar onBehalfOf={actor?.name} size="sm" /> : <PersonAvatar member={actor} name={actor?.name ?? '?'} size="sm" />}
      </div>
      <div className="card-event-body">
        <div className="card-event-text">
          <b title={event.via && actor ? `по поручению: ${actor.name}` : undefined}>{actorName(event.via, actor, 'Кто-то')}</b> {eventText(event, card, who?.name)}
        </div>
        <time className="card-event-time" dateTime={event.at} title={fmtDateTime(new Date(event.at))}>
          {relTime(event.at)}
        </time>
      </div>
    </div>
  )
}

function eventText(e: CardEvent, card: Card, memberName?: string): string {
  const meeting = card.kind === 'meeting'
  const t = e.text
  switch (e.kind) {
    case 'created':
      return meeting ? 'создал(а) встречу' : t ? `добавил(а) эту карточку в список «${t}»` : 'создал(а) эту карточку'
    case 'stage': {
      const [from, to] = (t ?? '').split(' → ')
      return `переместил(а) эту карточку из списка «${from}» в список «${to}»`
    }
    case 'board': {
      const [from, to] = (t ?? '').split(' → ')
      return `перенёс(ла) эту карточку с доски «${from}» на доску «${to}»`
    }
    case 'done':
      return 'отметил(а) эту карточку как выполненную'
    case 'undone':
      return 'снял(а) с карточки отметку «выполнено»'
    case 'joined':
      return 'присоединился(-лась) к этой карточке'
    case 'left':
      return 'покинул(а) эту карточку'
    case 'assigned':
      return `добавил(а) участника ${memberName ?? ''} к этой карточке`
    case 'unassigned':
      return `удалил(а) участника ${memberName ?? ''} из этой карточки`
    case 'date':
      return t ? `установил(а) этой карточке срок ${t}` : 'убрал(а) срок карточки'
    case 'title':
      return `переименовал(а) карточку в «${t ?? ''}»`
    case 'description':
      return 'изменил(а) описание карточки'
    case 'labels':
      return 'изменил(а) метки карточки'
    case 'attachment':
      return `прикрепил(а) к этой карточке вложение ${t ?? ''}`
    case 'archived':
      return 'убрал(а) карточку в архив'
    case 'unarchived':
      return 'вернул(а) карточку из архива'
    case 'restored':
      return 'восстановил(а) карточку из корзины'
    case 'kind':
      return t === 'meeting' ? 'сделал(а) карточку встречей' : t === 'block' ? 'сделал(а) карточку блоком времени' : 'сделал(а) карточку задачей'
  }
}

// ---------- Новый комментарий: свёрнутое поле, по клику — редактор ----------

function NewComment({
  images,
  replyTo,
  members,
  onSubmit,
  onCancelReply,
}: {
  images?: ImageHost
  replyTo: Comment | null
  members: Member[]
  onSubmit: (md: string) => void
  onCancelReply: () => void
}) {
  const [open, setOpen] = useState(false)
  const expanded = open || !!replyTo
  if (!expanded) {
    return (
      <button type="button" className="comment-placeholder" onClick={() => setOpen(true)}>
        <span className="placeholder">Напишите комментарий…</span>
      </button>
    )
  }
  const replyAuthor = replyTo?.authorId ? members.find((m) => m.id === replyTo.authorId)?.name : undefined
  return (
    <div className="comment-new">
      {replyTo && (
        <div className="comment-reply-to">
          <IcoReply size={14} />
          <span>
            Ответ для <b>{replyAuthor ?? replyTo.authorName}</b>
          </span>
          <button type="button" className="comment-action" onClick={onCancelReply}>
            Отмена
          </button>
        </div>
      )}
      <CommentComposer
        key={replyTo?.id ?? 'new'}
        images={images}
        autoFocus
        onSubmit={(md) => {
          onSubmit(md)
          setOpen(false)
        }}
        onCancel={() => {
          setOpen(false)
          onCancelReply()
        }}
      />
    </div>
  )
}

// ---------- Один комментарий ----------

function CommentItem({
  comment,
  api,
  members,
  isMine,
  images,
  onReply,
}: {
  comment: Comment
  api: CommentsApi
  members: Member[]
  isMine: boolean
  images?: ImageHost
  onReply: () => void
}) {
  const [editing, setEditing] = useState(false)
  const author = comment.authorId ? members.find((m) => m.id === comment.authorId) : undefined
  const text = commentText(comment)
  const html = useMemo(() => renderMarkdown(text), [text])
  const replyAuthor = comment.replyTo?.authorId ? members.find((m) => m.id === comment.replyTo!.authorId)?.name : undefined

  const remove = async () => {
    if (await confirmDialog({ title: 'Удалить комментарий?', confirmLabel: 'Удалить', danger: true })) api.remove(comment.id)
  }

  return (
    <div className="comment">
      <div className="comment-avatar">
        {comment.via ? <AssistantAvatar onBehalfOf={author?.name ?? comment.authorName} /> : <PersonAvatar member={author} name={comment.authorName} />}
      </div>
      <div className="comment-body">
        <div className="comment-head">
          <span className="comment-author" title={comment.via ? `по поручению: ${author?.name ?? comment.authorName}` : undefined}>
            {actorName(comment.via, author, comment.authorName)}
          </span>
          <time className="comment-time" dateTime={comment.createdAt} title={fmtDateTime(new Date(comment.createdAt))}>
            {relTime(comment.createdAt)}
            {comment.editedAt ? ' (изменён)' : ''}
          </time>
        </div>
        {editing ? (
          <CommentComposer
            initialMarkdown={text}
            images={images}
            submitLabel="Сохранить"
            autoFocus
            onSubmit={(h) => {
              api.update(comment.id, h)
              setEditing(false)
            }}
            onCancel={() => setEditing(false)}
          />
        ) : (
          <>
            <div className="comment-bubble">
              {comment.replyTo && (
                <div className="comment-quote">
                  <span className="comment-quote-author">
                    <IcoReply size={12} /> {replyAuthor ?? comment.replyTo.authorName}
                  </span>
                  <span className="comment-quote-text">{comment.replyTo.excerpt}</span>
                </div>
              )}
              <MarkdownContent html={html} />
            </div>
            <div className="comment-actions">
              {!isMine && (
                <button type="button" className="comment-action" onClick={onReply}>
                  Ответить
                </button>
              )}
              {isMine && (
                <>
                  <button type="button" className="comment-action" onClick={() => setEditing(true)}>
                    Изменить
                  </button>
                  <button type="button" className="comment-action danger" onClick={remove}>
                    Удалить
                  </button>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

/** Текст комментария: Markdown (у старых — HTML) */
function commentText(c: Comment): string {
  return c.md ?? c.html ?? ''
}

// ---------- Форма (создание/правка) ----------

function CommentComposer({
  images,
  initialMarkdown = '',
  submitLabel = 'Отправить',
  autoFocus = false,
  onSubmit,
  onCancel,
}: {
  images?: ImageHost
  initialMarkdown?: string
  submitLabel?: string
  autoFocus?: boolean
  onSubmit: (html: string) => void
  onCancel?: () => void
}) {
  const store = useBoard()
  // Упоминать можно только участников доски задачи
  const mentionable = useContext(MentionableContext) ?? store.members
  const membersRef = useRef(mentionable)
  membersRef.current = mentionable
  const imagesRef = useRef(images)
  imagesRef.current = images
  const editorRef = useRef<Editor | null>(null)
  const editor = useEditor({
    // Комментарий — Markdown: можно вставить Markdown с сохранением форматирования
    extensions: [
      ...richTextExtensions('Написать комментарий… @ — упомянуть'),
      ...taskListExtensions,
      mentionExtension(() => membersRef.current),
      NoteAttachment,
      TrailingParagraph,
      markdownExtension(),
    ],
    content: toMarkdownValue(initialMarkdown),
    autofocus: autoFocus ? 'end' : false,
    editorProps: { attributes: { class: 'rte-content comment-input' }, ...imagePasteDrop(() => editorRef.current, () => imagesRef.current) },
  })
  editorRef.current = editor

  const submit = () => {
    if (!editor || editor.isEmpty) return
    onSubmit(editorMarkdown(editor).trim())
    // Режим создания (нет «Отмены») — очищаем поле и оставляем фокус
    if (!onCancel) {
      editor.commands.clearContent()
      editor.commands.focus()
    }
  }

  return (
    <div
      className="rte comment-composer"
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
          e.preventDefault()
          submit()
        }
      }}
    >
      <EditorToolbar editor={editor} compact leading={images && <ImageButton editor={editor} host={images} />} />
      <EditorContent editor={editor} />
      <div className="comment-composer-actions">
        {onCancel && (
          <Button size="sm" onMouseDown={(e) => e.preventDefault()} onClick={onCancel}>
            Отмена
          </Button>
        )}
        <Button
          variant="primary"
          size="sm"
          onMouseDown={(e) => e.preventDefault()}
          onClick={submit}
        >
          {submitLabel}
        </Button>
      </div>
    </div>
  )
}

/** Текст комментария: HTML после санитайзера; фото из вложений подставляются по id */
function MarkdownContent({ html }: { html: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const ctx = useContext(NoteAttContext)
  useEffect(() => {
    const root = ref.current
    if (!root || !ctx) return
    let alive = true
    root.querySelectorAll<HTMLImageElement>('img[data-att]').forEach((img) => {
      const id = img.dataset.att!
      const att = ctx.attachments.find((a) => a.id === id)
      if (!att) return
      if (att.w && att.h) img.style.aspectRatio = `${att.w} / ${att.h}`
      img.onclick = () => ctx.openImage(id)
      void attachmentUrl(att, ctx.load).then((u) => alive && (img.src = u))
    })
    return () => {
      alive = false
    }
  }, [html, ctx])
  return <div ref={ref} className="comment-content rte-content" dangerouslySetInnerHTML={{ __html: html }} />
}
