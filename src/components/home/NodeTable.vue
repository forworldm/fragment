<script setup lang="ts">
import { computed, ref } from 'vue'
import NodeTags from '@/components/common/NodeTags.vue'
import PixelBar from '@/components/pixel/PixelBar.vue'
import { CARD_LOAD_LIMIT } from '@/config/constants'
import { paymentStatus } from '@/domain/cycle'
import { displayName, locationOf, onlineState, referenceNow, uptimeMs } from '@/domain/node'
import type { ProbeSummary } from '@/domain/probes'
import { cpuOf, loadList, netRate, usageOf } from '@/domain/resources'
import { sortNodes, type SortDirection, type SortKey } from '@/domain/sort'
import { cycleUsage } from '@/domain/traffic'
import {
  cycleKindLabel,
  locationSourceLabel,
  modeLabel,
  onlineBadge,
  onlineLabel,
} from '@/presentation/labels'
import { latencyColor } from '@/presentation/tones'
import type { BlingNode } from '@/types/api'
import { ago, bytes, formatLoad, formatLoss, formatWindow, pct, rate, uptime } from '@/utils/format'

const props = defineProps<{
  nodes: BlingNode[]
  discovery: ReadonlyMap<string, boolean>
  updated: number
  duplicateNames: ReadonlySet<string>
  probes?: ReadonlyMap<string, ProbeSummary[]>
}>()

const emit = defineEmits<{
  select: [id: string]
}>()

const sortKey = ref<SortKey | null>(null)
const direction = ref<SortDirection>('ascending')

const columns = computed(() => [
  { key: 'name', label: 'NODE', description: '节点名称' },
  { key: 'cpu', label: 'CPU', description: 'CPU 使用率' },
  { key: 'ram', label: 'RAM', description: '内存使用率' },
  { key: 'disk', label: 'DISK', description: '磁盘使用率' },
  { key: 'network', label: '↓ / ↑', description: '实时接收与发送速率合计' },
  ...(props.probes ? [{ key: 'ping', label: 'PING', description: '当前线路实时平均延迟' }] : []),
  { key: 'traffic', label: 'TRAFFIC', description: '当前周期（或自然月）流量' },
  { key: 'uptime', label: 'UPTIME', description: '本次启动运行时长' },
] as { key: SortKey, label: string, description: string }[])

const sortedNodes = computed(() => sortKey.value && (sortKey.value !== 'ping' || props.probes)
  ? sortNodes(props.nodes, sortKey.value, direction.value, props.discovery, props.updated, props.probes)
  : props.nodes)

const nowMs = computed(() => referenceNow(props.updated))

const rows = computed(() => sortedNodes.value.map((node) => {
  const state = onlineState(node, props.discovery.get(node.id))
  const name = displayName(node)
  return {
    node,
    name,
    state,
    loc: locationOf(node),
    cpu: cpuOf(node),
    mem: usageOf(node, 'memory'),
    disk: usageOf(node, 'disk'),
    speed: netRate(node),
    loads: loadList(node, CARD_LOAD_LIMIT),
    traffic: cycleUsage(node),
    up: state.online ? uptimeMs(node, props.updated) : null,
    expiry: paymentStatus(node, nowMs.value),
    probes: props.probes?.get(node.id) ?? [],
  }
}))

function toggleSort(key: SortKey) {
  direction.value = sortKey.value === key && direction.value === 'ascending' ? 'descending' : 'ascending'
  sortKey.value = key
}
</script>

<template>
  <div class="box scroller">
    <table>
      <thead>
        <tr class="display">
          <th v-for="col in columns" :key="col.key" scope="col" :aria-sort="sortKey === col.key ? direction : 'none'">
            <button
              type="button"
              class="sort-button"
              :title="`按${col.description}排序`"
              @click="toggleSort(col.key)"
            >
              {{ col.label }}
              <span class="sort-arrow" :class="{ active: sortKey === col.key }" aria-hidden="true">
                {{ sortKey === col.key ? (direction === 'ascending' ? '↑' : '↓') : '↕' }}
              </span>
            </button>
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="r in rows" :key="r.node.id" :class="{ off: !r.state.online }" @click="emit('select', r.node.id)">
          <td>
            <div class="name">
              <i class="dot" :class="{ on: r.state.online }" :title="onlineLabel(r.state)" />
              <RouterLink :to="{ name: 'node', params: { id: r.node.id } }" @click.stop>{{ r.name }}</RouterLink>
              <span v-if="duplicateNames.has(r.name)" class="muted num id-sub">#{{ r.node.id }}</span>
              <span v-if="r.state.online" class="badge display stack" :title="onlineLabel(r.state)">{{ onlineBadge(r.state) }}</span>
              <span v-if="r.loc" class="badge" :class="{ inferred: !r.loc.configured }" :title="locationSourceLabel(r.loc)">{{ r.loc.text }}</span>
              <span v-if="r.expiry?.expired" class="badge dead">已到期</span>
              <NodeTags :node="r.node" :show-custom="false" class="table-tags" />
            </div>
          </td>

          <template v-if="r.state.online">
            <td :title="r.loads.length ? `负载：${r.loads.map(l => `${formatWindow(l.periodMs)} ${formatLoad(l.value)}`).join(' / ')}` : undefined">
              <div class="cell">
                <PixelBar :value="r.cpu.total" :cells="8" />
                <span class="num">{{ pct(r.cpu.total, 0) }}</span>
              </div>
            </td>
            <td>
              <div class="cell">
                <PixelBar :value="r.mem.percent" :cells="8" />
                <span class="num">{{ pct(r.mem.percent, 0) }}</span>
              </div>
            </td>
            <td>
              <div class="cell">
                <PixelBar :value="r.disk.percent" :cells="8" />
                <span class="num">{{ pct(r.disk.percent, 0) }}</span>
              </div>
            </td>
            <td class="num">{{ rate(r.speed.rx) }} / {{ rate(r.speed.tx) }}</td>
            <td v-if="probes" class="lat num">
              <span
                v-for="p in r.probes"
                :key="p.target"
                :title="`${p.target} · 丢包 ${formatLoss(p.loss)} (${p.lost}/${p.count})`"
                :style="{ color: latencyColor(p.avg, p.count > 0 && p.ok === 0) }"
              >{{ p.avg !== null ? Math.round(p.avg) : p.count > 0 ? '×' : '—' }}</span>
              <span v-if="!r.probes.length" class="muted">—</span>
            </td>
          </template>
          <td v-else :colspan="probes ? 5 : 4" class="gone">
            OFFLINE · 最后上报 {{ r.node.client_timestamp ? ago(nowMs - r.node.client_timestamp) : '未知' }}
          </td>

          <td class="num" :title="`${cycleKindLabel(r.traffic.kind)} ↓${bytes(r.traffic.rx)} ↑${bytes(r.traffic.tx)}${r.traffic.limit ? ` · ${modeLabel(r.traffic.mode, true)}` : ''}`">
            <template v-if="r.traffic.limit !== null">
              {{ bytes(r.traffic.used) }}<span class="muted"> / {{ bytes(r.traffic.limit) }}</span>
            </template>
            <template v-else>
              ↓{{ bytes(r.traffic.rx) }} ↑{{ bytes(r.traffic.tx) }}
            </template>
          </td>
          <td class="num">{{ r.state.online ? uptime(r.up) : '—' }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.scroller { overflow-x: auto; }

table {
  width: 100%;
  min-width: 920px;
  border-collapse: collapse;
}

th,
td {
  padding: 8px 12px;
  text-align: left;
  white-space: nowrap;
}

th {
  font-size: 12px;
  font-weight: normal;
  border-bottom: var(--b) solid var(--ink);
}

.sort-button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
}

.sort-button:hover { color: var(--purple); }
.sort-arrow { color: var(--muted); }
.sort-arrow.active { color: var(--ink); }

tbody tr { cursor: pointer; }
tbody tr + tr td { border-top: 2px dashed var(--track); }
tbody tr:hover { background: var(--track); }
tr.off { color: var(--muted); }

.name {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  max-width: 400px;
}

.name a {
  min-width: 0;
  max-width: 200px;
  overflow: hidden;
  text-overflow: ellipsis;
  text-decoration: none;
}

.id-sub { font-size: 11px; }
.stack { font-size: 10px; }
.inferred { border-style: dashed; }
.table-tags { flex-basis: 100%; min-width: 0; }

.cell {
  display: grid;
  grid-template-columns: 80px 36px;
  align-items: center;
  gap: 8px;
}

.cell span { text-align: right; }
.gone { color: var(--red); }

.lat span + span::before {
  content: ' / ';
  color: var(--muted);
}

.badge.dead {
  border-color: var(--ink);
  background: var(--red);
  color: #fff;
}
</style>
