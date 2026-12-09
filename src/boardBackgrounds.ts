// Фоны досок (как «Фон доски» в Trello): мягкие градиенты и сплошные цвета.
// Выбор хранится в board.json (BoardData.boardBackgrounds) по ключу выбранной доски —
// фон общий для всех участников.

export interface BoardBackground {
  id: string
  name: string
  /** CSS-значение background */
  css: string
  /** Основной цвет (для theme-color и фолбэка) */
  solid: string
  /** Эмодзи в углу превью (у градиентов) */
  emoji?: string
  /** Светлый фон — шапка и панель доски с тёмным текстом */
  light?: boolean
}

const g = (a: string, b: string) => `linear-gradient(135deg, ${a} 0%, ${b} 100%)`

export const BOARD_GRADIENTS: BoardBackground[] = [
  { id: 'classic', name: 'Классика', css: 'linear-gradient(135deg, #0c66e4 0%, #3d7fe0 45%, #8270db 100%)', solid: '#1f6fdc', emoji: '💎' },
  { id: 'bubbles', name: 'Пузыри', css: g('#e9f2ff', '#cce0ff'), solid: '#dbe8fb', emoji: '🫧', light: true },
  { id: 'snow', name: 'Снег', css: g('#0c66e4', '#37b4c3'), solid: '#1e86d4', emoji: '❄️' },
  { id: 'ocean', name: 'Океан', css: g('#0c66e4', '#09326c'), solid: '#0a4aa6', emoji: '🌊' },
  { id: 'crystal', name: 'Кристалл', css: g('#09326c', '#c74c99'), solid: '#5a3d83', emoji: '🔮' },
  { id: 'rainbow', name: 'Радуга', css: g('#6e5dc6', '#e774bb'), solid: '#a868c0', emoji: '🌈' },
  { id: 'peach', name: 'Персик', css: g('#e34935', '#faa53d'), solid: '#ee7638', emoji: '🍑' },
  { id: 'flower', name: 'Цветок', css: g('#e774bb', '#f87462'), solid: '#ef748e', emoji: '🌸' },
  { id: 'earth', name: 'Земля', css: g('#1f845a', '#60c6d2'), solid: '#3fa596', emoji: '🌎' },
  { id: 'alien', name: 'Космос', css: g('#505f79', '#172b4d'), solid: '#344563', emoji: '👽' },
  { id: 'volcano', name: 'Вулкан', css: g('#42221f', '#a32d1e'), solid: '#722820', emoji: '🌋' },
  // Свои варианты
  { id: 'aurora', name: 'Северное сияние', css: g('#134e5e', '#71b280'), solid: '#42806f', emoji: '🌌' },
  { id: 'night', name: 'Ночь', css: g('#4b6cb7', '#182848'), solid: '#314a80', emoji: '🌙' },
  { id: 'lavender', name: 'Лаванда', css: g('#a18cd1', '#fbc2eb'), solid: '#c9a6de', emoji: '💜', light: true },
  { id: 'mint', name: 'Мята', css: g('#a8edea', '#fed6e3'), solid: '#d3e2e6', emoji: '🍬', light: true },
  { id: 'lemon', name: 'Лимонад', css: g('#f6d365', '#fda085'), solid: '#f9ba75', emoji: '🍋', light: true },
  { id: 'sky', name: 'Небо', css: g('#89f7fe', '#66a6ff'), solid: '#77cfff', emoji: '☁️', light: true },
  { id: 'forest', name: 'Лес', css: g('#134e3a', '#3a7d44'), solid: '#26663f', emoji: '🌲' },
  { id: 'grape', name: 'Виноград', css: g('#41295a', '#8e44ad'), solid: '#683782', emoji: '🍇' },
  { id: 'coffee', name: 'Кофе', css: g('#5d4037', '#b08968'), solid: '#87644f', emoji: '☕' },
  { id: 'lagoon', name: 'Лагуна', css: g('#0f9b8e', '#2c6fbb'), solid: '#1e85a4', emoji: '🐬' },
  { id: 'sunset', name: 'Закат', css: g('#355c7d', '#f67280'), solid: '#95677f', emoji: '🌅' },
]

const solid = (id: string, name: string, color: string): BoardBackground => ({ id, name, css: color, solid: color })

export const BOARD_COLORS: BoardBackground[] = [
  solid('c-blue', 'Синий', '#0079bf'),
  solid('c-orange', 'Оранжевый', '#d29034'),
  solid('c-green', 'Зелёный', '#519839'),
  solid('c-red', 'Красный', '#b04632'),
  solid('c-purple', 'Фиолетовый', '#89609e'),
  solid('c-pink', 'Розовый', '#cd5a91'),
  solid('c-lime', 'Салатовый', '#4bbf6b'),
  solid('c-sky', 'Голубой', '#00aecc'),
  solid('c-grey', 'Серый', '#838c91'),
]

export const DEFAULT_BOARD_BG = BOARD_GRADIENTS[0]

const ALL = [...BOARD_GRADIENTS, ...BOARD_COLORS]

export function findBoardBackground(id: string | undefined): BoardBackground {
  return (id && ALL.find((b) => b.id === id)) || DEFAULT_BOARD_BG
}

/** Ключ доски в boardBackgrounds. У досок, бывших проектами, фон мог быть
 *  сохранён под старым ключом 'p:<id>' — его читаем как запасной (legacyBgKey). */
export function boardBgKey(boardId: string): string {
  return 'b:' + boardId
}
export function legacyBgKey(boardId: string): string {
  return 'p:' + boardId
}

type BgLookup = (key: string) => string | undefined

/** Фон доски, как он показан на самой доске (не выбран — фон по умолчанию) */
export function boardBackgroundOf(lookup: BgLookup, boardId: string): BoardBackground {
  return findBoardBackground(lookup(boardBgKey(boardId)) ?? lookup(legacyBgKey(boardId)))
}

const ACCENTS = ['#579dff', '#4bce97', '#f5cd47', '#fea362', '#f87168', '#9f8fef', '#6cc3e0', '#94c748', '#e774bb']
const hash = (s: string): number => [...s].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7)

/** Цвет доски для меток (зеркала, уведомления): цвет фона, а если фон не выбран —
 *  свой цвет по id, чтобы доски различались */
export function boardAccentOf(lookup: BgLookup, boardId: string): { css: string; solid: string; light: boolean } {
  const id = lookup(boardBgKey(boardId)) ?? lookup(legacyBgKey(boardId))
  if (id) {
    const bg = findBoardBackground(id)
    return { css: bg.css, solid: bg.solid, light: !!bg.light }
  }
  const c = ACCENTS[hash(boardId) % ACCENTS.length]
  return { css: c, solid: c, light: true }
}
