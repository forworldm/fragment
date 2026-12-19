export interface Rect {
  x: number
  y: number
  w: number
  h: number
}
export interface Point {
  x: number
  y: number
}

export const VIEW: Rect = { x: 0, y: 40, w: 1600, h: 760 }

export const MONITORS: Rect[] = [
  { x: 112, y: 298, w: 151, h: 76 },
  { x: 279, y: 297, w: 163, h: 77 },
  { x: 459, y: 299, w: 144, h: 75 },
]

export const LAMPS: Point[] = [219, 274, 329, 385, 441, 496].map((x) => ({ x, y: 193 }))
export const LAMP_R = 12

export const CALENDAR: Rect = { x: 1036, y: 128, w: 96, h: 137 }

export const TV: Point[] = [
  { x: 1388, y: 204 },
  { x: 1555, y: 178 },
  { x: 1555, y: 401 },
  { x: 1388, y: 366 },
]

export const PLANT_BASE: Point = { x: 655, y: 328 }
export const PHONE: Point = { x: 578, y: 410 }
export const SNACKS: Point = { x: 1478, y: 772 }

export const DESK: Point = { x: 330, y: 716 }
export const DESK_SEAT = { y: 572, headX: 360, scale: 1.05 }
export const KEYBOARD_HAND: Point = { x: 392, y: 402 }
export const CALL: Point = { x: 700, y: 650 }
export const SEATS: Point[] = [
  { x: 930, y: 462 },
  { x: 1150, y: 462 },
]
export const VISIT: Point = { x: 742, y: 690 }
export const DOOR: Point = { x: 1700, y: 690 }

export const TABLE: Rect = { x: 1040, y: 446, w: 308, h: 46 }

export const STAND = 330
export const SOFA_DEPTH = 0.86
export const depthAt = (y: number): number =>
  SOFA_DEPTH + ((y - SEATS[0].y) / (DESK.y - SEATS[0].y)) * (1 - SOFA_DEPTH)
