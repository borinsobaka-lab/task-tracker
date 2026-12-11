// Цвет строки состояния телефона — как верх шапки: фон доски (градиент берём у верхнего
// края, ~15% пути) под полупрозрачной полосой шапки (тёмной или, на светлых фонах, белой).

type RGB = [number, number, number]

const hex = (h: string): RGB | null => {
  const m = /^#?([0-9a-f]{6})$/i.exec(h.trim())
  if (!m) return null
  const n = parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
const mix = (a: RGB, b: RGB, t: number): RGB => [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * t) as RGB
const toHex = (c: RGB) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')

/** Цвет фона у верхнего края: для градиента — точка на ~15% (верх по центру при 135°) */
function topColor(css: string, solid: string): RGB {
  const stops = [...css.matchAll(/(#[0-9a-f]{6})(?:\s+(\d+(?:\.\d+)?)%)?/gi)].map((m, i, all) => ({
    c: hex(m[1])!,
    p: m[2] != null ? Number(m[2]) / 100 : all.length > 1 ? i / (all.length - 1) : 0,
  }))
  if (stops.length < 2) return hex(solid) ?? [0, 0, 0]
  const t = 0.15
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i].p) {
      const a = stops[i - 1], b = stops[i]
      return mix(a.c, b.c, b.p > a.p ? (t - a.p) / (b.p - a.p) : 0)
    }
  }
  return stops[stops.length - 1].c
}

/** Цвет верха шапки (как в .app-header: rgba(0,0,0,.14) или rgba(255,255,255,.55)) */
export function headerTopColor(bg: { css: string; solid: string; light?: boolean }): string {
  const base = topColor(bg.css, bg.solid)
  return toHex(bg.light ? mix(base, [255, 255, 255], 0.55) : mix(base, [0, 0, 0], 0.14))
}
