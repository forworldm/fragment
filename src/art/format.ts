import type { Accounting, Issue, Period, Reading, Text } from '../contract/bling'
import { TAG_COLORS } from './colors'

export const blank = '--'
export const pad = (v: number) => String(v).padStart(2, '0')
export function num(v: Reading | undefined, digits = 1, suffix = '') {
  if (v == null || !Number.isFinite(v)) return blank
  if (v > 0 && v < 10 ** -digits) return '<' + 10 ** -digits + suffix
  return (+v.toFixed(digits)).toString() + suffix
}
export const pct = (v: Reading, d = 1) => num(v, d, '%')
export const ms = (v: Reading) => num(v, 2, ' ms')
export function bytes(v: Reading, digits?: number) {
  if (v == null || !Number.isFinite(v)) return blank
  const i = Math.min(5, Math.floor(Math.log2(Math.max(1, Math.abs(v))) / 10)),
    value = v / 1024 ** i
  return num(value, digits ?? (value >= 100 && i ? 0 : 1)) + ' ' + ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'][i]
}
export const speed = (v: Reading) => (v == null ? blank : bytes(v, v >= 1073741824 ? 2 : 1) + '/s')
export function runtime(seconds: Reading) {
  if (seconds == null) return blank
  const min = Math.floor(seconds / 60),
    h = Math.floor(min / 60),
    d = Math.floor(h / 24)
  return d ? `${d}d ${h % 24}h` : h ? `${h}h ${min % 60}m` : `${min}m`
}
export const clock = (d: Date) => [d.getHours(), d.getMinutes(), d.getSeconds()].map(pad).join(':')
export const day = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export function time(v: Reading, precise = false) {
  if (v == null) return blank
  const d = new Date(v)
  return day(d) + ' ' + clock(d) + (precise ? '.' + String(d.getMilliseconds()).padStart(3, '0') : '')
}
export const utc = (v: Reading) =>
  v == null ? blank : new Date(v).toISOString().replace('T', ' ').replace('Z', ' UTC')
export function zone(offset: Reading) {
  if (offset == null) return blank
  if (offset % 60000) return `UTC ${offset > 0 ? '+' : ''}${offset} ms`
  const minutes = Math.abs(offset / 60000)
  return `UTC${offset >= 0 ? '+' : '-'}${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`
}
export function windowLabel(period: number) {
  return period % 60000 === 0
    ? period / 60000 + ' 分钟'
    : period % 1000 === 0
      ? period / 1000 + ' 秒'
      : period + ' ms'
}
export const rangeLabel = (hours: number) =>
  hours === 8760 ? '1Y' : hours >= 24 && hours % 24 === 0 && hours !== 24 ? hours / 24 + 'D' : hours + 'H'
export const modeNames: Record<Accounting, string> = {
  sum: '收发合计',
  max: '收发较大值',
  tx: '仅发送',
  rx: '仅接收',
}
export const periodNames: Record<Period, string> = {
  monthly: '月付',
  quarterly: '季付',
  semi_annual: '半年付',
  annual: '年付',
  one_time: '一次性',
}
export const resetNames: Record<Period, string> = {
  monthly: '每月',
  quarterly: '每季',
  semi_annual: '每半年',
  annual: '每年',
  one_time: '一次性',
}
export const due = (days: Reading) =>
  days == null ? blank : days < 0 ? '已到期' : days === 0 ? '今日到期' : `${days} 天后到期`
export const money = (currency: string, amount: Reading, places = 2) =>
  amount == null ? blank : `${currency} ${amount.toFixed(places)}`.trim()
export const price = (currency: string, amount: number) => `${currency} ${+amount.toFixed(6)}`.trim()
export const statusName = (v: boolean | null) => (v == null ? '未知' : v ? '在线' : '离线')
export function parseTags(tags: string[]) {
  return tags.map((raw) => {
    const match = raw.match(/^(.+)<(\w+)>$/),
      k = match?.[2].toLowerCase()
    if (!k || !Object.hasOwn(TAG_COLORS, k)) return { text: raw, colors: null }
    return { text: match![1], colors: TAG_COLORS[k] }
  })
}
export const osShort = (v: Text) => v?.split(' ').slice(0, 2).join(' ') || ''
export function problem(error?: Issue, probe = false) {
  if (!error) return '所选时段暂无数据'
  switch (error.status) {
    case 401:
      return '登录后可查看历史记录'
    case 404:
      return probe ? '该目标尚无历史' : '节点已移除或暂无历史'
    case 503:
      return '历史存储暂不可用'
    case 403:
      return '暂时无法访问历史记录'
    case 400:
      return error.code === 'range_too_large' ? '所选时段过长' : '无法查询所选时段'
    case 500:
      return '历史服务异常'
    default:
      return '暂时无法读取历史记录'
  }
}
