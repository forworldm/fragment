import { nextCycleTime, paymentStatus } from '../domain/cycle.ts'
import type { CpuBreakdown } from '../domain/resources.ts'
import type { BlingNode } from '../types/api.ts'
import { formatDateTime, formatUtcExact } from '../utils/datetime.ts'
import { ago, bytes, cpuName, formatTzOffset, money, osName, uptime } from '../utils/format.ts'
import {
  formatIpProbe,
  modeLabel,
  paymentPeriodLabel,
  paymentReminderLabel,
  trafficPeriodLabel,
} from './labels.ts'

export interface CpuPart {
  key: 'user' | 'system' | 'iowait' | 'steal'
  label: string
  value: number
  color: string
}

export function buildCpuParts(cpu: CpuBreakdown | null): CpuPart[] {
  if (!cpu) return []
  return [
    { key: 'user' as const, label: '用户', value: cpu.user, color: 'var(--green)' },
    { key: 'system' as const, label: '系统', value: cpu.system, color: 'var(--blue)' },
    { key: 'iowait' as const, label: 'IO等待', value: cpu.iowait, color: 'var(--yellow)' },
    { key: 'steal' as const, label: '被抢占', value: cpu.steal, color: 'var(--red)' },
  ].filter((p): p is CpuPart => p.value !== null)
}

export interface NodeFact {
  k: string
  v: string
  title?: string
}

export function buildNodeFacts(
  node: BlingNode,
  options: { online: boolean, uptimeMs: number | null, nowMs: number, showPrice: boolean },
): NodeFact[] {
  const { online, uptimeMs, nowMs, showPrice } = options
  const pay = node.service_plan?.payment
  const tr = node.service_plan?.traffic
  const exp = paymentStatus(node, nowMs)
  const nextReset = tr ? nextCycleTime(tr.cycle, nowMs) : null
  const cpuModel = cpuName(node.host?.cpu?.model)
  const cores = node.host?.cpu?.logical_cores
  const cpuText = cpuModel && cores != null ? `${cpuModel} × ${cores}` : cpuModel || (cores != null ? `${cores} 核` : '—')

  const items: NodeFact[] = [
    { k: '节点 ID', v: node.id },
    { k: '服务商', v: node.metadata?.provider || '—' },
    { k: '配置地区', v: node.metadata?.region || '—', title: 'metadata.region，与下方 IP 探测报告地区相互独立' },
    { k: '节点时区', v: formatTzOffset(node.metadata?.timezone_offset_ms), title: '影响流量桶与每日流量日界线；不叠加到付款/重置 offset_ms' },
    { k: '系统', v: osName(node.host?.platform?.os) || '—', title: node.host?.platform?.os ?? undefined },
    { k: '内核', v: node.host?.platform?.kernel || '—' },
    { k: '虚拟化', v: node.host?.platform?.virtualization || '—' },
    { k: 'CPU', v: cpuText, title: node.host?.cpu?.model ?? undefined },
    { k: '启动时间', v: formatDateTime(node.host?.platform?.boot_time) },
    { k: '本次运行', v: online ? uptime(uptimeMs) : '离线' },
    {
      k: '最近上报',
      v: node.client_timestamp ? `${ago(nowMs - node.client_timestamp)}（${formatDateTime(node.client_timestamp, true).slice(5)}）` : '—',
      title: 'client_timestamp 取自节点本地时钟，可能与服务端时间存在偏差',
    },
    { k: 'IPv4 探测', v: formatIpProbe(node.status?.network?.ip_probe?.ipv4), title: '快照中 IP 地址固定脱敏为 null' },
    { k: 'IPv6 探测', v: formatIpProbe(node.status?.network?.ip_probe?.ipv6), title: '快照中 IP 地址固定脱敏为 null' },
  ]

  if (showPrice && pay) {
    items.push({
      k: '付款计划',
      v: `${money(pay.price, pay.currency)} · ${paymentPeriodLabel(pay.cycle.period)} · ${pay.auto_renew ? '自动续费' : '手动续费'}`,
    })
  }
  if (pay) {
    items.push({
      k: pay.cycle.period === 'one_time' ? '到期时刻' : '下次付款',
      v: exp ? `${formatDateTime(exp.atMs)}（${paymentReminderLabel(exp)}）` : paymentPeriodLabel(pay.cycle.period),
      title: exp ? `精确 UTC：${formatUtcExact(exp.atMs)} · offset_ms=${pay.cycle.offset_ms ?? 0}` : undefined,
    })
  }
  if (tr) {
    items.push({
      k: '流量计划',
      v: `${bytes(tr.limit_bytes)} / ${trafficPeriodLabel(tr.cycle.period)} · ${modeLabel(tr.accounting_mode)}`,
      title: modeLabel(tr.accounting_mode, true),
    })
    items.push({
      k: '下次重置',
      v: tr.cycle.period === 'one_time' ? '一次性（无重置）' : nextReset ? formatDateTime(nextReset) : '—',
      title: nextReset ? `精确 UTC：${formatUtcExact(nextReset)} · offset_ms=${tr.cycle.offset_ms ?? 0}` : undefined,
    })
  }
  return items
}
