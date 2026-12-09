// Показ Markdown (комментарии) в режиме «только чтение»: markdown-it без сырого
// HTML → санитайзер из richText.ts (белый список тегов). Упоминания
// [@Имя](mention:<id>) становятся подсвеченными метками.

import MarkdownIt from 'markdown-it'
import taskLists from 'markdown-it-task-lists'
import { sanitizeCommentHtml } from './richText'
import { isLegacyHtml } from './markdownText'

const md = new MarkdownIt({ html: false, linkify: true, breaks: true }).use(taskLists, { enabled: false })
// По умолчанию markdown-it пропускает не все схемы — упоминания нужны
const defaultValidate = md.validateLink.bind(md)
md.validateLink = (url) => url.startsWith('mention:') || url.startsWith('att:') || defaultValidate(url)

/** Markdown (или старый HTML) → безопасный HTML */
export function renderMarkdown(text: string): string {
  if (!text) return ''
  return sanitizeCommentHtml(isLegacyHtml(text) ? text : md.render(text))
}
