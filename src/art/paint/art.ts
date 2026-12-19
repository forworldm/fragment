type Sprite = { img: HTMLImageElement; ready: boolean; failed: boolean }
const assets = new Map<string, Sprite>()
export function art(key: string) {
  const loaded = assets.get(key)
  if (loaded) return loaded
  const img = new Image()
  const slot: Sprite = { img, ready: false, failed: false }
  assets.set(key, slot)
  img.decoding = 'async'
  img.onload = () => {
    slot.ready = true
  }
  img.onerror = () => {
    slot.failed = true
  }
  img.src = './scene-art/' + key + '.webp'
  return slot
}
