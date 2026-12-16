<script setup lang="ts">
import { computed } from 'vue'
import { cycleUsage, trafficBreakdown } from '@/domain/traffic'
import { modeLabel, trafficRowHint, trafficRowLabel } from '@/presentation/labels'
import type { BlingNode } from '@/types/api'
import { bytes } from '@/utils/format'

const props = defineProps<{ node: BlingNode }>()

const traffic = computed(() => cycleUsage(props.node))
const rows = computed(() => trafficBreakdown(props.node))
</script>

<template>
  <section class="box panel">
    <div class="panel-head">
      <h2><span class="display">TRAFFIC</span> · 多周期流量明细</h2>
      <span v-if="traffic.limit !== null" class="muted">口径：{{ modeLabel(traffic.mode) }}</span>
    </div>
    <div class="table-wrap">
      <table class="kv-table num">
        <thead>
          <tr><th>周期</th><th>↓ 接收</th><th>↑ 发送</th><th>合计</th></tr>
        </thead>
        <tbody>
          <tr v-for="r in rows" :key="r.key" :class="{ primary: r.primary }" :title="trafficRowHint(r)">
            <td>{{ trafficRowLabel(r.key) }}<span v-if="r.primary" class="cur-mark"> *</span></td>
            <td class="rx-text">{{ bytes(r.rx) }}</td>
            <td class="tx-text">{{ bytes(r.tx) }}</td>
            <td>{{ bytes(r.sum) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <p class="panel-note muted">任一累计或周期起点读数为 null 时显示「—」（未知），不按 0 计算。* 为当前主展示周期。</p>
  </section>
</template>
