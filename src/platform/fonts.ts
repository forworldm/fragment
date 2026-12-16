import silkscreen from '@fontsource/silkscreen/files/silkscreen-latin-400-normal.woff2?url'
import fusion from '@fontsource/fusion-pixel-12px-proportional-sc/files/fusion-pixel-12px-proportional-sc-latin-400-normal.woff2?url'

const registered = new Set<string>()

function add(family: string, url: string) {
  if (registered.has(family)) return
  registered.add(family)
  const face = new FontFace(family, `url(${url}) format('woff2')`, { display: 'swap' })
  document.fonts.add(face)
  void face.load().catch(() => { registered.delete(family) })
}

/**
 * Self-hosted woff2 fonts registered on demand so the ~590 KB CJK pixel font
 * is never fetched when `pixelFont` is disabled.
 */
export function loadFonts(pixelCjk: boolean): void {
  if (typeof document === 'undefined') return
  add('Silkscreen', silkscreen)
  if (pixelCjk) add('Fusion Pixel', fusion)
  document.documentElement.classList.toggle('system-font', !pixelCjk)
}
