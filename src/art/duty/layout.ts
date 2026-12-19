import { groupOf } from '../../domain/signal'
import type { Server } from '../../contract/bling'
import type { Desk, Rect } from '../paint/deskGeometry'
export type { Desk, Rect }

export type RoomSize = 'small' | 'medium' | 'large'

export interface RoomType {
  key: RoomSize
  name: string
  capacity: number
  w: number
  h: number
  day: string
  night: string
  front?: { art: string; dest: Rect }
  desks: Desk[]
}

export interface Room {
  id: string
  title: string
  part: string
  nodes: Server[]
  type: RoomType
}

export const MAX_DESKS = 16

type Quad = [number, number, number, number]
const rect = ([x, y, w, h]: Quad, sx: number, sy: number): Rect => ({
  x: x * sx,
  y: y * sy,
  w: w * sx,
  h: h * sy,
})

function desks(
  xs: number[][],
  ys: number[],
  sizes: number[],
  screens: Quad[][],
  sx: number,
  sy: number,
): Desk[] {
  return xs.flatMap((row, r) =>
    row.map((x, c) => ({
      x: x * sx,
      y: ys[r] * sy,
      size: sizes[r],
      row: r,
      screen: rect(screens[r][c], sx, sy),
    })),
  )
}

const SMALL = desks(
  [[450, 820, 1190]],
  [658],
  [196],
  [
    [
      [394, 314, 135, 72],
      [760, 314, 137, 72],
      [1123, 314, 137, 72],
    ],
  ],
  1100 / 1620,
  660 / 972,
)

const MEDIUM = desks(
  [
    [368, 654, 936, 1215],
    [331, 657, 949, 1260],
  ],
  [525, 780],
  [190, 210],
  [
    [
      [310, 292, 116, 54],
      [595, 293, 117, 53],
      [878, 293, 116, 54],
      [1161, 293, 108, 54],
    ],
    [
      [264, 496, 136, 64],
      [589, 496, 135, 64],
      [881, 496, 135, 64],
      [1192, 496, 136, 64],
    ],
  ],
  1600 / 1586,
  1000 / 992,
)

const LARGE = desks(
  [
    [345, 596, 818, 1057],
    [308, 580, 837, 1099],
    [242, 560, 856, 1157],
  ],
  [434, 607, 839],
  [158, 170, 184],
  [
    [
      [296, 264, 98, 44],
      [549, 264, 97, 44],
      [768, 264, 100, 44],
      [1008, 264, 99, 44],
    ],
    [
      [253, 419, 109, 51],
      [527, 418, 108, 51],
      [783, 419, 109, 51],
      [1045, 418, 108, 51],
    ],
    [
      [178, 614, 129, 60],
      [499, 613, 125, 60],
      [793, 614, 126, 60],
      [1094, 614, 124, 60],
    ],
  ],
  1600 / 1402,
  1280 / 1122,
)

const STRIP: Rect = { x: 65, y: 978, w: 1470, h: 252 }
const STRIP_SRC = { x: 28, y: 188, w: 2118 }
const stripScale = STRIP.w / STRIP_SRC.w
const FRONT_SCREENS: Quad[] = [
  [174, 193, 232, 110],
  [717, 193, 228, 109],
  [1237, 193, 229, 110],
  [1788, 193, 215, 109],
]
FRONT_SCREENS.forEach(([x, y, w, h]) => {
  const screen = {
    x: STRIP.x + (x - STRIP_SRC.x) * stripScale,
    y: STRIP.y + (y - STRIP_SRC.y) * stripScale,
    w: w * stripScale,
    h: h * stripScale,
  }
  LARGE.push({ x: screen.x + screen.w / 2, y: 1244, size: 196, row: 3, screen })
})

SMALL.forEach((d) => (d.chairFloor = 378))
MEDIUM.forEach((d) => (d.chairFloor = [478, 715][d.row]))
LARGE.forEach((d) => (d.chairFloor = [469, 670, 933, 1222][d.row]))

export const ROOM_TYPES: Record<RoomSize, RoomType> = {
  small: {
    key: 'small',
    name: '小值班室',
    capacity: 3,
    w: 1100,
    h: 660,
    day: 'room-small-day',
    night: 'room-small-night',
    desks: SMALL,
  },
  medium: {
    key: 'medium',
    name: '中值班室',
    capacity: 8,
    w: 1600,
    h: 1000,
    day: 'room-medium-day',
    night: 'room-medium-night',
    desks: MEDIUM,
  },
  large: {
    key: 'large',
    name: '大值班室',
    capacity: 16,
    w: 1600,
    h: 1280,
    day: 'room-large-day',
    night: 'room-large-night',
    front: { art: 'room-large-front', dest: STRIP },
    desks: LARGE,
  },
}

export function roomTypeFor(count: number): RoomType {
  if (!Number.isInteger(count) || count < 0 || count > MAX_DESKS) throw new RangeError('room count ' + count)
  return Object.values(ROOM_TYPES).find((t) => t.capacity >= count)!
}

const chunk = <T>(xs: T[], n: number): T[][] =>
  xs.length ? Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n)) : [[]]

export function buildRooms(nodes: Server[]): Room[] {
  const groups = new Map<string, Server[]>()
  nodes.forEach((n) => {
    const g = groupOf(n)
    if (!groups.has(g)) groups.set(g, [])
    groups.get(g)!.push(n)
  })
  const rooms: Room[] = []
  const add = (id: string, title: string, list: Server[]) =>
    chunk(list, MAX_DESKS).forEach((part, i, all) =>
      rooms.push({
        id: all.length > 1 ? id + '#' + (i + 1) : id,
        title,
        part: all.length > 1 ? i + 1 + '/' + all.length : '',
        nodes: part,
        type: roomTypeFor(part.length),
      }),
    )
  if (groups.size <= 1) add('all', [...groups.keys()][0] || '值班室', nodes)
  else {
    if (nodes.length <= MAX_DESKS) add('all', '全员', nodes)
    groups.forEach((list, g) => add('g:' + g, g || '未分组', list))
  }
  return rooms
}
