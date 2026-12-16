<script setup lang="ts">
import { computed } from 'vue'
import type { ProbeSummary } from '@/domain/probes'
import { latencyColor } from '@/presentation/tones'
import { formatLoss, formatMs } from '@/utils/format'

const props = defineProps<{
  probes: ProbeSummary[]
  previewLimit: number
}>()

const expanded = defineModel<boolean>('expanded', { required: true })
const shown = computed(() => expanded.value ? props.probes : props.probes.slice(0, props.previewLimit))
</script>

<template>
  <div v-if="probes.length" class="live-probes">
    <div class="panel-head sub-head">
      <h3>实时探测（{{ probes.length }}）</h3>
      <button v-if="probes.length > previewLimit" class="btn sm" type="button" @click="expanded = !expanded">
        {{ expanded ? '收起' : `展开全部 ${probes.length}` }}
      </button>
    </div>
    <div class="probe-cards">
      <div v-for="p in shown" :key="p.target" class="probe-card">
        <div class="pc-top">
          <span class="pc-name" :title="p.target">{{ p.target }}</span>
          <span class="num" :style="{ color: latencyColor(p.avg, p.count > 0 && p.ok === 0) }">
            {{ p.avg !== null ? formatMs(p.avg, 1) : p.count > 0 ? '超时' : '—' }}
          </span>
        </div>
        <div class="pc-meta muted num">
          <span>范围 {{ p.min !== null && p.max !== null ? `${Math.round(p.min)}–${Math.round(p.max)}ms` : '—' }}</span>
          <span :title="p.variance !== null ? `总体方差 ${p.variance} ms²` : undefined">σ {{ p.stddev !== null ? `${p.stddev.toFixed(1)}ms` : '—' }}</span>
          <span :class="`loss-${p.tone}`">丢包 {{ formatLoss(p.loss) }} ({{ p.lost }}/{{ p.count }})</span>
        </div>
      </div>
    </div>
  </div>
  <p v-else class="panel-note muted">该节点当前未配置实时探测目标。</p>
</template>

<style scoped>
.live-probes {
  margin-top: 14px;
  padding-top: 10px;
  border-top: 2px dashed var(--track);
}
.panel-head.sub-head { margin-bottom: 8px; }
.probe-cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 220px), 1fr));
  gap: 8px;
}
.probe-card {
  padding: 6px 8px;
  border: 2px solid var(--track);
  background: var(--bg);
}
.pc-top {
  display: flex;
  justify-content: space-between;
  gap: 8px;
}
.pc-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pc-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 8px;
  margin-top: 2px;
  font-size: 11px;
}
.loss-warn { color: var(--yellow); }
.loss-danger { color: var(--red); }
</style>
