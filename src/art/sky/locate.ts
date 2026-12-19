import { type Coords } from '../../contract/site'
import { type Server } from '../../contract/bling'
import { ISO_COORDS, NAME_HINTS, type LatLng } from './places'
import { project } from './camera'

const keys = Object.keys(NAME_HINTS).sort((a, b) => b.length - a.length)
const city = (text: string) => keys.find((k) => text.toLowerCase().includes(k.toLowerCase()))
function coordinates(list: Coords, id: string): LatLng | null {
  const point = list[id]
  return Array.isArray(point) &&
    point.length === 2 &&
    point.every(Number.isFinite) &&
    Math.abs(point[0]) <= 90 &&
    Math.abs(point[1]) <= 180
    ? point
    : null
}
function regionPoint(text: string): LatLng | null {
  const key = text.toUpperCase().trim()
  if (Object.hasOwn(ISO_COORDS, key)) return ISO_COORDS[key]
  const hint = city(text)
  return hint ? NAME_HINTS[hint] : null
}
export function targetPoint(key: string, list: Coords) {
  const point = coordinates(list, key) ?? regionPoint(key.split(/\s+\/\s+/).at(-1)!)
  return point ? project(...point) : null
}
export function place(n: Server, coords: Coords, positions: Map<string, number>) {
  const explicit = coordinates(coords, n.id)
  if (explicit) return project(...explicit)
  const hint = city(n.metadata.name || '')
  const base = hint ? NAME_HINTS[hint] : regionPoint(n.metadata.region || '')
  if (!base) return null
  const pos = base.join(':'),
    i = positions.get(pos) ?? 0
  positions.set(pos, i + 1)
  const radius = (hint ? 0.35 : 0.5) * Math.ceil(i / 6) * 0.6,
    angle = (i - 1) * 2.399
  return project(base[0] + Math.sin(angle) * radius, base[1] + Math.cos(angle) * radius)
}
