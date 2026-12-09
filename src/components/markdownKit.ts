// Единый Markdown-редактор TipTap: описание задачи и встречи, комментарии,
// заметки. В документе хранится только Markdown (GFM). Сырой HTML не
// поддерживается (html: false); старый HTML переводится в Markdown при загрузке.

import { Editor } from '@tiptap/core'
import type { AnyExtension, Extensions } from '@tiptap/core'
import Mention from '@tiptap/extension-mention'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import { Markdown } from 'tiptap-markdown'
import type { MarkdownStorage } from 'tiptap-markdown'
import StarterKit from '@tiptap/starter-kit'
import Link from '@tiptap/extension-link'
import Placeholder from '@tiptap/extension-placeholder'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import { isBareUrlText, shortenUrl } from '../richText'
import { isLegacyHtml } from '../markdownText'

/** Общий набор расширений редактора (всё — элементы Markdown; подчёркивания нет) */
export function richTextExtensions(placeholder?: string) {
  return [
    StarterKit.configure({ heading: { levels: [2, 3] } }),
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


export function markdownExtension(html = false): AnyExtension {
  return Markdown.configure({ html, tightLists: true, bulletListMarker: '-', linkify: true, breaks: false, transformPastedText: true })
}

/** Чек-листы (- [ ] / - [x]) */
export const taskListExtensions: Extensions = [TaskList, TaskItem.configure({ nested: true })]

/** Упоминание в Markdown — ссылка [@Имя](mention:<id>) */
export const MarkdownMention = Mention.extend({
  parseHTML() {
    return [
      ...(this.parent?.() ?? []),
      {
        tag: 'a[href^="mention:"]',
        priority: 100,
        getAttrs: (el) => {
          const a = el as HTMLElement
          return { id: (a.getAttribute('href') ?? '').slice('mention:'.length), label: (a.textContent ?? '').replace(/^@/, '') }
        },
      },
    ]
  },
  addStorage() {
    return {
      markdown: {
        serialize(state: { write: (s: string) => void; esc: (s: string) => string }, node: { attrs: Record<string, unknown> }) {
          const label = String(node.attrs.label ?? node.attrs.id ?? '')
          state.write(`[@${state.esc(label)}](mention:${String(node.attrs.id)})`)
        },
        parse: {},
      },
    }
  },
})

export function editorMarkdown(ed: Editor): string {
  return (ed.storage.markdown as MarkdownStorage).getMarkdown()
}

let converter: Editor | null = null
/** Старый HTML → Markdown (тем же редактором, без показа) */
export function htmlToMarkdown(html: string, extra: Extensions = []): string {
  if (!html.trim()) return ''
  // Один скрытый редактор на все переводы (вложения заметок, чек-листы, упоминания)
  if (!converter || extra.length) {
    const ed = new Editor({ extensions: [...baseForConvert(), ...extra, markdownExtension(true)], content: '' })
    if (extra.length) {
      ed.commands.setContent(html)
      const md = editorMarkdown(ed)
      ed.destroy()
      return md
    }
    converter = ed
  }
  converter.commands.setContent(html)
  return editorMarkdown(converter)
}

function baseForConvert(): Extensions {
  return [...richTextExtensions(''), ...taskListExtensions, MarkdownMention.configure({ HTMLAttributes: { class: 'mention' } })]
}

/** Значение для редактора: старый HTML сразу переводим в Markdown */
export function toMarkdownValue(value: string | undefined): string {
  return isLegacyHtml(value) ? htmlToMarkdown(value ?? '') : (value ?? '')
}
