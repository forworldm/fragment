export interface Rect {
  x: number
  y: number
  w: number
  h: number
}
export interface Desk {
  x: number
  y: number
  size: number
  row: number
  screen: Rect
  chairFloor?: number
}
