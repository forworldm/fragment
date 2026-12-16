<script setup lang="ts">
import { computed } from 'vue'
import { probeList } from '@/domain/probes'
import { CONNECTION_KEYS, sumConn } from '@/domain/resources'
import type { BlingNode } from '@/types/api'
import NodeLiveProbes from './NodeLiveProbes.vue'

const props = defineProps<{
  node: BlingNode
  probePreviewLimit: number
}>()

const expanded = defineModel<boolean>('probesExpanded', { required: true })
const liveProbes = computed(() => probeList(props.node))
</script>

<template>
  <section class="box panel">
    <div class="panel-head">
      <h2><span class="display">SOCKETS</span> · 实时连接数</h2>
      <span class="muted">IPv4 / IPv6</span>
    </div>
    <div class="table-wrap">
      <table class="kv-table num">
        <thead>
          <tr><th>类型</th><th>IPv4</th><th>IPv6</th><th>合计</th></tr>
        </thead>
        <tbody>
          <tr v-for="c in CONNECTION_KEYS" :key="c.key">
            <td class="display">{{ c.label }}</td>
            <td>{{ node.status?.connections?.ipv4?.[c.key] ?? '—' }}</td>
            <td>{{ node.status?.connections?.ipv6?.[c.key] ?? '—' }}</td>
            <td>{{ sumConn(node, c.key) ?? '—' }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <NodeLiveProbes v-model:expanded="expanded" :probes="liveProbes" :preview-limit="probePreviewLimit" />
  </section>
</template>
