// Текст в Markdown (описания задач и встреч, комментарии, заметки): лёгкие
// функции без редактора — распознать старый HTML, получить простой текст.
// Упоминание участника в Markdown: [@Имя](mention:<id>).

/** Значение из старых версий — HTML (до перехода на Markdown) */
export function isLegacyHtml(s: string | undefined): boolean {
  return !!s && /^\s*<(p|h[1-6]|ul|ol|blockquote|pre|div)[\s>]/i.test(s)
}

const ENTITIES: Record<string, string> = { '&nbsp;': ' ', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" }

/** Markdown (или старый HTML) → простой текст одной строкой */
export function mdToPlain(s: string | undefined, max = Infinity): string {
  if (!s) return ''
  let text: string
  if (isLegacyHtml(s)) {
    text = s
      .replace(/<\/(p|h[1-6]|li|blockquote|div)>/gi, ' ')
      .replace(/<[^>]*>/g, '')
      .replace(/&[a-z]+;|&#\d+;/gi, (e) => ENTITIES[e] ?? ' ')
  } else {
    text = s
      .split('\n')
      .filter((l) => !/^\s*(```|---+|\*\*\*+)\s*$/.test(l))
      .map((line) =>
        line
          .replace(/!\[[^\]]*\]\(att:[^)]*\)/g, ' ')
          .replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+)/, '')
          .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
          .replace(/(\*\*|__|~~|`)/g, '')
          .replace(/(^|[^\w*])[*_]([^*_]+)[*_]/g, '$1$2')
          .replace(/\\([\\`*_{}[\]()#+\-.!>~|])/g, '$1'),
      )
      .join(' ')
  }
  text = text.replace(/\s+/g, ' ').trim()
  return text.length > max ? text.slice(0, max - 1).trimEnd() + '…' : text
}

/** Есть ли в тексте что-то, кроме пробелов и пустой разметки */
export function hasText(s: string | undefined): boolean {
  return mdToPlain(s).length > 0 || /\(att:[^)]+\)|data-note-att/.test(s ?? '')
}

/** id упомянутых участников: [@Имя](mention:<id>) (и старый HTML-формат) */
export function mentionIdsIn(s: string): string[] {
  const ids = new Set<string>()
  for (const m of s.matchAll(/\]\(mention:([^)\s]+)\)/g)) ids.add(m[1])
  for (const m of s.matchAll(/<span[^>]*data-type="mention"[^>]*>/g)) {
    const id = /data-id="([^"]+)"/.exec(m[0])?.[1]
    if (id) ids.add(id)
  }
  return [...ids]
}

/** Простой текст (например, из быстрого добавления) как Markdown: экранируем разметку в начале строк */
export function plainToMarkdown(text: string): string {
  return text
    .trim()
    .split('\n')
    .map((l) => l.replace(/^(\s*)([#>*+-]|\d+[.)])(\s)/, '$1\\$2$3'))
    .join('\n')
}
