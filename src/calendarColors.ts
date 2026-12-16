// Цвета задач в календаре (как у событий в Google Календаре). Хранится ключ
// (Card.color), а не hex: так палитру можно подправить, не переписывая данные.
// Красят задачи только в разделе «Календарь»; на досках цвета нет.

export interface CalColor {
  key: string
  name: string
  hex: string
}

export const CAL_COLORS: CalColor[] = [
  { key: 'radicchio', name: 'Радиккио', hex: '#AD1457' },
  { key: 'cherry', name: 'Цветущая вишня', hex: '#D81B60' },
  { key: 'flamingo', name: 'Фламинго', hex: '#E67C73' },
  { key: 'tomato', name: 'Помидор', hex: '#D50000' },
  { key: 'tangerine', name: 'Мандарин', hex: '#F4511E' },
  { key: 'pumpkin', name: 'Тыква', hex: '#EF6C00' },
  { key: 'mango', name: 'Манго', hex: '#F09300' },
  { key: 'banana', name: 'Банан', hex: '#F6BF26' },
  { key: 'citron', name: 'Лимон', hex: '#E4C441' },
  { key: 'avocado', name: 'Авокадо', hex: '#C0CA33' },
  { key: 'pistachio', name: 'Фисташка', hex: '#7CB342' },
  { key: 'basil', name: 'Базилик', hex: '#0B8043' },
  { key: 'sage', name: 'Шалфей', hex: '#33B679' },
  { key: 'eucalyptus', name: 'Эвкалипт', hex: '#009688' },
  { key: 'peacock', name: 'Павлин', hex: '#039BE5' },
  { key: 'cobalt', name: 'Кобальт', hex: '#4285F4' },
  { key: 'blueberry', name: 'Черника', hex: '#3F51B5' },
  { key: 'lavender', name: 'Лаванда', hex: '#7986CB' },
  { key: 'wisteria', name: 'Глициния', hex: '#B39DDB' },
  { key: 'grape', name: 'Виноград', hex: '#8E24AA' },
  { key: 'amethyst', name: 'Аметист', hex: '#9E69AF' },
  { key: 'graphite', name: 'Графит', hex: '#616161' },
  { key: 'birch', name: 'Берёза', hex: '#A79B8E' },
  { key: 'cocoa', name: 'Какао', hex: '#795548' },
]

const BY_KEY = new Map(CAL_COLORS.map((c) => [c.key, c]))

/** Цвет задачи без выбранного цвета: синий «Кобальт» (белая карточка терялась на белом
 *  календаре). Встречи по умолчанию — «Мандарин» (токен --meeting), события — серые. */
export const DEFAULT_TASK_COLOR = '#4285F4'
export const DEFAULT_MEETING_COLOR = '#F4511E'

/** Цвет по ключу; неизвестный ключ (или его нет) — undefined: задача без цвета */
export function calColor(key: string | undefined | null): CalColor | undefined {
  return key ? BY_KEY.get(key) : undefined
}

/** Текст на заливке цветом: тёмный на светлых (банан, лимон…), белый на остальных */
export function textOnColor(hex: string): string {
  const n = parseInt(hex.slice(1), 16)
  const r = (n >> 16) & 255
  const g = (n >> 8) & 255
  const b = n & 255
  // Относительная яркость (sRGB, упрощённо)
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255
  return lum > 0.62 ? '#1F2937' : '#FFFFFF'
}
