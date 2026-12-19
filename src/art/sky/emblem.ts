const TITLE_GLYPHS = new Set('纳米核心缪斯')
export function needsSystemTitle(title: string): boolean {
  return Array.from(title).some(
    (char) => char.codePointAt(0)! > 127 && /\p{Letter}/u.test(char) && !TITLE_GLYPHS.has(char),
  )
}

export function brandEmblem(scope: 'header' | 'hero'): string {
  const id = `nm-${scope}`
  return `<svg class="muse-emblem" viewBox="0 0 80 80" fill="none" aria-hidden="true" focusable="false">
    <defs><linearGradient id="${id}" x1="14" y1="14" x2="62" y2="65" gradientUnits="userSpaceOnUse">
      <stop stop-color="var(--identity-violet)"/><stop offset=".6" stop-color="var(--identity-violet)"/><stop offset="1" stop-color="var(--identity-ice)"/>
    </linearGradient></defs>
    <path d="M15 61 29 19h9L24 61Z" fill="url(#${id})"/>
    <path d="m29 19 8 0 15 35-8 7Z" fill="url(#${id})"/>
    <path d="m44 61 14-42h8L52 61Z" fill="url(#${id})"/>
    <path d="M9 57c8 8 43-1 60-19" stroke="var(--identity-ice)" stroke-width="1.2"/>
    <path d="m64 7 1.8 7.2L73 16l-7.2 1.8L64 25l-1.8-7.2L55 16l7.2-1.8Z" fill="var(--identity-ice)"/>
  </svg>`
}
