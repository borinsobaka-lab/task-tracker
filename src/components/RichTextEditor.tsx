// Редактор описания на TipTap v2: тулбар с базовым форматированием,
// onChange с debounce 700 мс и аккуратная синхронизация внешнего value
// (содержимое не перезаписывается, пока пользователь печатает).

import { IcoBold, IcoBullets, IcoClearFormat, IcoCode, IcoCodeBlock, IcoHr, IcoHeading, IcoItalic, IcoLink, IcoNumbers, IcoQuote, IcoStrike, IcoUnderline } from '../icons'
import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import type { ChainedCommands, Editor, EditorOptions, Extensions } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Link from '@tiptap/extension-link'
import Underline from '@tiptap/extension-underline'
import Placeholder from '@tiptap/extension-placeholder'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import { isBareUrlText, shortenUrl } from '../richText'
import './card/card.css'

const CHANGE_DEBOUNCE_MS = 700

/** Общий набор расширений редактора — для описания и для комментариев. */
export function richTextExtensions(placeholder?: string, opts: { underline?: boolean } = {}) {
  return [
    StarterKit.configure({ heading: { levels: [2, 3] } }),
    // Подчёркивания нет в Markdown — в заметках его не включаем
    ...(opts.underline === false ? [] : [Underline]),
    ShortLink.configure({ openOnClick: false, autolink: true }),
    Placeholder.configure({ placeholder: placeholder ?? 'Добавьте описание…' }),
  ]
}

/**
 * Транзакция, заменяющая текст «голых» длинных ссылок (текст = адрес) на
 * короткую подпись. Адрес (href) не меняется. null — менять нечего.
 */
function shortenLinksTr(state: EditorState): Transaction | null {
  const linkType = state.schema.marks.link
  if (!linkType) return null
  const ranges: { from: number; to: number; text: string; node: import('@tiptap/pm/model').Node }[] = []
  state.doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return
    const mark = node.marks.find((m) => m.type === linkType)
    const href = mark?.attrs.href as string | undefined
    if (!href || !isBareUrlText(node.text, href)) return
    const short = shortenUrl(node.text.trim())
    if (short !== node.text) ranges.push({ from: pos, to: pos + node.nodeSize, text: short, node })
  })
  if (!ranges.length) return null
  const tr = state.tr
  // с конца — чтобы позиции ранних диапазонов не сдвигались
  for (const r of ranges.reverse()) {
    tr.replaceWith(r.from, r.to, state.schema.text(r.text, r.node.marks))
  }
  return tr
}

/**
 * Ссылка: длинные адреса показываются коротко (полный — во всплывающей
 * подсказке), клик сразу открывает ссылку в новой вкладке.
 */
const ShortLink = Link.extend({
  renderHTML(props) {
    const spec = this.parent?.(props)
    if (Array.isArray(spec) && spec[1] && typeof spec[1] === 'object') {
      const attrs = spec[1] as Record<string, unknown>
      if (typeof attrs.href === 'string' && attrs.href) attrs.title = attrs.href
    }
    return spec as ReturnType<NonNullable<typeof this.parent>>
  },

  onCreate() {
    // уже сохранённые длинные ссылки сокращаем при открытии, не считая это правкой
    const tr = shortenLinksTr(this.editor.state)
    if (tr) this.editor.view.dispatch(tr.setMeta('preventUpdate', true).setMeta('addToHistory', false))
  },

  addProseMirrorPlugins() {
    return [
      ...(this.parent?.() ?? []),
      new Plugin({
        key: new PluginKey('shortLinks'),
        appendTransaction: (trs, _old, state) =>
          trs.some((tr) => tr.docChanged) ? shortenLinksTr(state) : null,
        props: {
          handleClick: (_view, _pos, event) => {
            if (event.button !== 0) return false
            const a = (event.target as HTMLElement | null)?.closest?.('a')
            const href = a?.getAttribute('href')
            if (!a || !href) return false
            window.open(href, '_blank', 'noopener,noreferrer')
            return true
          },
        },
      }),
    ]
  },
})

export function RichTextEditor({
  value,
  onChange,
  placeholder,
}: {
  value: string
  onChange: (html: string) => void
  placeholder?: string
}) {
  const editor = useSyncedEditor({ value, onChange, extensions: richTextExtensions(placeholder) })
  return (
    <div className="rte">
      <EditorToolbar editor={editor} />
      <EditorContent editor={editor} />
    </div>
  )
}

/**
 * Редактор TipTap, связанный с внешним значением: onChange с debounce, досылка
 * изменений при потере фокуса и размонтировании, аккуратное применение внешних
 * правок (пришедших по синхронизации). Общий для описания задачи и заметок.
 * extensions и editorProps читаются один раз — при создании редактора.
 */
export function useSyncedEditor({
  value,
  onChange,
  extensions,
  editorProps,
  className = 'rte-content',
  onLocalUpdate,
  serialize = (ed) => ed.getHTML(),
}: {
  value: string
  onChange: (html: string) => void
  extensions: Extensions
  editorProps?: EditorOptions['editorProps']
  className?: string
  /** Каждое изменение текста (без debounce) — например, чтобы помнить свежий HTML */
  onLocalUpdate?: (html: string) => void
  /** Во что сохранять текст: по умолчанию HTML (заметки — Markdown) */
  serialize?: (ed: Editor) => string
}): Editor | null {
  const serializeRef = useRef(serialize)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const onLocalUpdateRef = useRef(onLocalUpdate)
  onLocalUpdateRef.current = onLocalUpdate

  // Последний HTML, порождённый самим редактором, — чтобы отличать
  // «своё» значение (round-trip через store) от внешних изменений.
  const localHtmlRef = useRef(value)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingRef = useRef<string | null>(null)

  // Использует только ref'ы, поэтому её можно безопасно захватывать в замыканиях
  const flush = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    if (pendingRef.current !== null) {
      const html = pendingRef.current
      pendingRef.current = null
      onChangeRef.current(html)
    }
  }

  const editor = useEditor({
    extensions,
    content: value,
    editorProps: {
      ...editorProps,
      attributes: { class: className },
    },
    onUpdate: ({ editor: ed }) => {
      const html = serializeRef.current(ed)
      localHtmlRef.current = html
      pendingRef.current = html
      onLocalUpdateRef.current?.(html)
      if (timerRef.current) clearTimeout(timerRef.current)
      timerRef.current = setTimeout(flush, CHANGE_DEBOUNCE_MS)
    },
    onBlur: () => flush(),
  })

  // Внешние изменения value (например, пришли по синхронизации):
  // применяем, только если редактор не в фокусе и это не наш же HTML.
  useEffect(() => {
    if (!editor || editor.isDestroyed || editor.isFocused) return
    if (value === localHtmlRef.current) return
    if (value === serializeRef.current(editor)) {
      localHtmlRef.current = value
      return
    }
    editor.commands.setContent(value || '', false)
    localHtmlRef.current = value
  }, [value, editor])

  // При размонтировании досылаем несохранённые изменения
  useEffect(() => {
    return () => flush()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return editor
}

/** Тулбар форматирования — переиспользуется в описании и в комментариях. */
export function EditorToolbar({
  editor,
  compact,
  markdown,
  leading,
  children,
}: {
  editor: Editor | null
  /** Только элементы Markdown (заметки): без подчёркивания, с кодом и разделителем */
  markdown?: boolean
  /** Короткий набор (для узкой панели над клавиатурой на телефоне) — без «убрать форматирование» */
  compact?: boolean
  /** Дополнительные кнопки в начале панели */
  leading?: ReactNode
  /** Дополнительные кнопки в конце панели */
  children?: ReactNode
}) {
  const run = (fn: (chain: ChainedCommands) => ChainedCommands) => {
    if (editor) fn(editor.chain().focus()).run()
  }

  const active = (name: string, attrs?: Record<string, unknown>) => !!editor?.isActive(name, attrs)

  const editLink = () => {
    if (!editor) return
    const prev = (editor.getAttributes('link').href as string | undefined) ?? ''
    const input = window.prompt('Адрес ссылки:', prev || 'https://')
    if (input === null) return
    const url = input.trim()
    if (!url || url === 'https://') {
      editor.chain().focus().extendMarkRange('link').unsetLink().run()
      return
    }
    const href = /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`
    editor.chain().focus().extendMarkRange('link').setLink({ href }).run()
  }

  return (
    <div className="rte-toolbar" role="toolbar" aria-label="Форматирование">
      {leading}
      <RteButton title="Полужирный" active={active('bold')} onClick={() => run((c) => c.toggleBold())}>
        <IcoBold />
      </RteButton>
      <RteButton title="Курсив" active={active('italic')} onClick={() => run((c) => c.toggleItalic())}>
        <IcoItalic />
      </RteButton>
      {!markdown && (
        <RteButton title="Подчёркнутый" active={active('underline')} onClick={() => run((c) => c.toggleUnderline())}>
          <IcoUnderline />
        </RteButton>
      )}
      <RteButton title="Зачёркнутый" active={active('strike')} onClick={() => run((c) => c.toggleStrike())}>
        <IcoStrike />
      </RteButton>
      {markdown && (
        <RteButton title="Код" active={active('code')} onClick={() => run((c) => c.toggleCode())}>
          <IcoCode />
        </RteButton>
      )}
      <span className="rte-sep" />
      <RteButton
        title="Заголовок"
        active={active('heading', { level: 2 })}
        onClick={() => run((c) => c.toggleHeading({ level: 2 }))}
      >
        <IcoHeading />
      </RteButton>
      <span className="rte-sep" />
      <RteButton
        title="Маркированный список"
        active={active('bulletList')}
        onClick={() => run((c) => c.toggleBulletList())}
      >
        <IcoBullets />
      </RteButton>
      <RteButton
        title="Нумерованный список"
        active={active('orderedList')}
        onClick={() => run((c) => c.toggleOrderedList())}
      >
        <IcoNumbers />
      </RteButton>
      <RteButton title="Цитата" active={active('blockquote')} onClick={() => run((c) => c.toggleBlockquote())}>
        <IcoQuote />
      </RteButton>
      {markdown && (
        <>
          <RteButton title="Блок кода" active={active('codeBlock')} onClick={() => run((c) => c.toggleCodeBlock())}>
            <IcoCodeBlock />
          </RteButton>
          <RteButton title="Разделитель" onClick={() => run((c) => c.setHorizontalRule())}>
            <IcoHr />
          </RteButton>
        </>
      )}
      <span className="rte-sep" />
      <RteButton title="Ссылка" active={active('link')} onClick={editLink}>
        <IcoLink size={16} />
      </RteButton>
      {!compact && !markdown && (
        <RteButton title="Убрать форматирование" onClick={() => run((c) => c.clearNodes().unsetAllMarks())}>
          <IcoClearFormat />
        </RteButton>
      )}
      {children}
    </div>
  )
}

export function RteButton({
  title,
  active,
  onClick,
  children,
}: {
  title: string
  active?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      className={'rte-btn' + (active ? ' active' : '')}
      title={title}
      aria-pressed={active ?? false}
      // preventDefault на mousedown — чтобы кнопка не отбирала фокус у редактора
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

