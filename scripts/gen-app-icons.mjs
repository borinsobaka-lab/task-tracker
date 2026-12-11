// Рисует PNG-иконки сайта (PWA и apple-touch) в public/: фон — градиент доски
// «Космос» 👽 (#505f79 → #172b4d), три белых столбика — как в public/favicon.svg
// и в иконке APK (android/app/src/main/res/drawable/ic_launcher_*.xml).
// Запуск: PW_CHROMIUM_PATH=/opt/pw-browsers/chromium node scripts/gen-app-icons.mjs

import { chromium } from '@playwright/test'

// Столбики в координатах 64×64 (занимают 13…51): высокий, короткий, средний
const BARS = [[13, 38], [27, 24], [41, 31]]

/** rx — скругление фона (0 — квадрат во весь размер); scale — размер столбиков вокруг центра */
function svg(size, { rx, scale }) {
  const bars = BARS.map(([x, h]) => `<rect x="${x}" y="13" width="10" height="${h}" rx="3" fill="#fff"/>`).join('')
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0" stop-color="#505f79"/><stop offset="1" stop-color="#172b4d"/></linearGradient></defs>` +
    `<rect width="64" height="64" rx="${rx}" fill="url(#g)"/>` +
    `<g transform="translate(32 32) scale(${scale}) translate(-32 -32)">${bars}</g></svg>`
  )
}

const ICONS = [
  // «any» — скруглённый квадрат, как фавикон
  { file: 'icon-192.png', size: 192, rx: 14, scale: 1, transparent: true },
  { file: 'icon-512.png', size: 512, rx: 14, scale: 1, transparent: true },
  // maskable и apple-touch — фон во весь квадрат (скругляет система); у maskable
  // столбики меньше, чтобы влезали в безопасный круг (80%)
  { file: 'icon-512-maskable.png', size: 512, rx: 0, scale: 0.8 },
  { file: 'apple-touch-icon.png', size: 180, rx: 0, scale: 1 },
]

const browser = await chromium.launch(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {})
for (const ic of ICONS) {
  const page = await browser.newPage({ viewport: { width: ic.size, height: ic.size } })
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg(ic.size, ic)}</body></html>`)
  await page.locator('svg').screenshot({ path: `public/${ic.file}`, omitBackground: !!ic.transparent })
  await page.close()
  console.log(`public/${ic.file}`)
}
await browser.close()
