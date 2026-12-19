import type { ChairWorker } from '../paint/chair'
import { KEYBOARD_HAND, type Point } from './layout'

export const HOME_CHAIR = {
  art: { day: 'home-chair-day', night: 'home-chair-night' },
  scale: 0.4,
  size: 1254,
  seat: [668, 612],
  floor: 1179,
  front: [
    [
      [157, 219],
      [188, 149],
      [212, 129],
      [314, 133],
      [533, 185],
      [627, 235],
      [677, 314],
      [690, 423],
      [690, 588],
      [666, 616],
      [470, 619],
      [282, 580],
      [235, 533],
      [169, 470],
      [157, 392],
    ],
    [
      [749, 470],
      [771, 442],
      [878, 408],
      [1016, 382],
      [1082, 392],
      [1104, 423],
      [1097, 467],
      [1063, 498],
      [1044, 505],
      [1047, 658],
      [1019, 718],
      [980, 718],
      [964, 690],
      [1003, 517],
      [940, 530],
      [859, 549],
      [784, 545],
      [756, 517],
    ],
  ],
}

export const CHAIR_PER_WORKER = 0.34

export interface ChairPlace {
  hip: Point
  k: number
}

export function chairFloor(p: ChairPlace): number {
  return p.hip.y + (HOME_CHAIR.floor - HOME_CHAIR.seat[1]) * p.k
}

export function homeDeskSeat(s: ChairWorker, k: number): Point & { k: number; hip: Point; chair: ChairPlace } {
  const hip = {
      x: KEYBOARD_HAND.x - (s.hand[0] - s.hip[0]) * k,
      y: KEYBOARD_HAND.y - (s.hand[1] - s.hip[1]) * k,
    },
    chair = { hip, k: k * CHAIR_PER_WORKER }
  return { x: hip.x, y: chairFloor(chair), k, hip, chair }
}

function place(ctx: CanvasRenderingContext2D, img: CanvasImageSource, p: ChairPlace) {
  const s = HOME_CHAIR.size * p.k
  ctx.drawImage(img, p.hip.x - HOME_CHAIR.seat[0] * p.k, p.hip.y - HOME_CHAIR.seat[1] * p.k, s, s)
}

export function drawHomeChair(ctx: CanvasRenderingContext2D, img: CanvasImageSource, p: ChairPlace) {
  place(ctx, img, p)
}

export function drawHomeChairBack(ctx: CanvasRenderingContext2D, img: CanvasImageSource, p: ChairPlace) {
  const ox = p.hip.x - HOME_CHAIR.seat[0] * p.k,
    oy = p.hip.y - HOME_CHAIR.seat[1] * p.k
  ctx.save()
  ctx.beginPath()
  for (const part of HOME_CHAIR.front) {
    part.forEach(([x, y], i) =>
      i ? ctx.lineTo(ox + x * p.k, oy + y * p.k) : ctx.moveTo(ox + x * p.k, oy + y * p.k),
    )
    ctx.closePath()
  }
  ctx.clip()
  place(ctx, img, p)
  ctx.restore()
}
