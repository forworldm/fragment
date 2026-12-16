export type ChartMode = 'step' | 'bar'

export interface ChartBand {
  min: (number | null)[]
  max: (number | null)[]
  color: string
  label?: string
}

export interface Series {
  name: string
  /** CSS custom property such as '--green', resolved at draw time. */
  color: string
  values: (number | null)[]
  /** Drawn faint and behind primary series. */
  dim?: boolean
  /** Optional extra per-point text shown in tooltip (e.g. min-max or σ). */
  notes?: (string | null)[]
}

export interface ChartDrawOptions {
  times: readonly number[]
  series: readonly Series[]
  bands?: readonly ChartBand[]
  from: number
  to: number
  maxGap: number
  top: number
  stepMs?: number
  mode: ChartMode
  stacked: boolean
  px: number
  axes: boolean
  fill: boolean
}

export interface YAxisLabel {
  f: number
  text: string
}

export interface XAxisLabel {
  left: number
  text: string
}

export interface BarSegment {
  value: number
  color: string
}
