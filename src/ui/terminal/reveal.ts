/** Bring the panel into view after the state that shows it was rendered. */
export function showTerminal() {
  requestAnimationFrame(() => {
    const calm = document.documentElement.dataset.motion === 'off'
    document.getElementById('tty')?.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'nearest' })
  })
}
