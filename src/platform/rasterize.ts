export interface RasterOptions {
  width: number
  height: number
}

/**
 * Shared promise-cached image-to-pixel-canvas rasterizer (used by flags and OS logos).
 * Failed loads are evicted from the cache so subsequent attempts may retry.
 */
export function createRasterCache(
  urls: ReadonlyMap<string, string>,
  options: RasterOptions,
): (key: string) => Promise<string> | undefined {
  const cache = new Map<string, Promise<string>>()
  const { width, height } = options

  function rasterize(url: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const img = new Image()
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas')
          canvas.width = width
          canvas.height = height
          const ctx = canvas.getContext('2d')
          if (!ctx) throw new Error('Canvas 2D context unavailable')
          ctx.drawImage(img, 0, 0, width, height)
          resolve(canvas.toDataURL())
        }
        catch (err) {
          reject(err)
        }
      }
      img.onerror = () => reject(new Error('Image asset unavailable'))
      img.src = url
    })
  }

  return function get(key: string): Promise<string> | undefined {
    const url = urls.get(key)
    if (!url) return undefined
    let promise = cache.get(key)
    if (!promise) {
      promise = rasterize(url).catch((err) => {
        cache.delete(key)
        throw err
      })
      cache.set(key, promise)
    }
    return promise
  }
}
