// Значок вкладки: скруглённый квадрат цвета открытой доски с тремя белыми
// столбиками разной высоты (высокий, короткий, средний). Те же столбики — в
// public/favicon.svg, PNG-иконках сайта и иконке APK.

/** SVG значка для цвета фона */
export function faviconSvg(color: string, light = false): string {
  // На светлом фоне белые столбики не видны — тогда тёмные
  const bar = light ? '#172b4d' : '#fff'
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">` +
    `<rect width="64" height="64" rx="14" fill="${color}"/>` +
    `<rect x="13" y="13" width="10" height="38" rx="3" fill="${bar}"/>` +
    `<rect x="27" y="13" width="10" height="24" rx="3" fill="${bar}"/>` +
    `<rect x="41" y="13" width="10" height="31" rx="3" fill="${bar}"/>` +
    `</svg>`
  )
}

export function setFavicon(color: string, light = false): void {
  const href = 'data:image/svg+xml,' + encodeURIComponent(faviconSvg(color, light))
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
  if (!link) {
    link = document.createElement('link')
    link.rel = 'icon'
    document.head.appendChild(link)
  }
  link.type = 'image/svg+xml'
  link.href = href
}
