<script setup lang="ts">
import PixelIcon from '@/components/pixel/PixelIcon.vue'
import { hintTimeText, tabLabel } from '@/presentation/ssh'
import type { SshAction, SshHint, SshTabView, TerminalSurface } from '@/types/ssh'
import { formatDateTime } from '@/utils/datetime'
import SshPane from './SshPane.vue'
import SshTabs from './SshTabs.vue'

defineProps<{
  nodeName: string
  tabs: SshTabView[]
  activeId: string | null
  hints: SshHint[]
  others: { id: string, name: string }[]
  otherCount: number
  collapsed: boolean
  limitText: string
  terminalOf: (id: string) => TerminalSurface<HTMLElement> | null
}>()
const emit = defineEmits<{ action: [action: SshAction] }>()
</script>

<template>
  <section class="ssh box" aria-label="WebSSH 终端">
    <div class="head">
      <h2>
        <PixelIcon name="terminal" :size="16" />
        <span>WebSSH 终端</span>
        <span class="muted node">· {{ nodeName }}</span>
        <span v-if="collapsed" class="muted node summary">{{ tabs.length }} 个标签页保持中 · {{ hints.length }} 个可恢复</span>
      </h2>
      <button class="btn sm" type="button" @click="emit('action', { type: 'new-tab' })">+ 新终端</button>
      <button class="btn sm toggle" type="button" :aria-expanded="!collapsed" aria-label="收起 / 展开终端面板" title="收起 / 展开终端面板" @click="emit('action', { type: 'collapse', value: !collapsed })">
        <PixelIcon :name="collapsed ? 'down' : 'up'" :size="12" />
      </button>
    </div>

    <div v-show="!collapsed" class="body">
      <SshTabs v-if="tabs.length" :tabs="tabs" :active-id="activeId" @action="emit('action', $event)" />
      <p v-if="limitText" class="limit" role="status">{{ limitText }}</p>
      <div v-if="otherCount" class="line muted">
        <span>其他节点还有 {{ otherCount }} 个标签页保持中：</span>
        <RouterLink v-for="other in others" :key="other.id" :to="{ name: 'node', params: { id: other.id } }">{{ other.name }}</RouterLink>
      </div>
      <div v-if="hints.length" class="line saves">
        <span class="muted save-label"><PixelIcon name="save" :size="14" />可恢复会话（存档）：</span>
        <span v-for="hint in hints" :key="hint.sessionId" class="chip" :title="`${tabLabel(hint)}\n${hintTimeText(hint, formatDateTime)}\n用新的节点 TOTP 接管该会话`">
          <button class="restore" type="button" @click="emit('action', { type: 'restore', sessionId: hint.sessionId })">
            <PixelIcon name="save" :size="12" /><bdi>{{ tabLabel(hint) }}</bdi> · #{{ hint.sessionId.slice(0, 8) }} · TOTP 恢复
          </button>
          <button class="drop" type="button" :aria-label="`移除记录 ${tabLabel(hint)}`" @click="emit('action', { type: 'dismiss', sessionId: hint.sessionId })">
            <PixelIcon name="close" :size="9" />
          </button>
        </span>
      </div>
      <p v-if="!tabs.length" class="muted empty">还没有打开的终端。点击「+ 新终端」开始冒险。</p>
      <template v-for="tab in tabs" :key="tab.id">
        <SshPane v-show="tab.id === activeId" :tab="tab" :terminal="terminalOf(tab.id)!" :active="tab.id === activeId && !collapsed" @action="emit('action', $event)" />
      </template>
    </div>
  </section>
</template>

<style scoped>
.ssh { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; padding: 12px 14px; scroll-margin-top: 68px; }
.head { display: flex; align-items: center; gap: 10px; }
h2 { display: flex; flex: 1; flex-wrap: wrap; align-items: center; gap: 8px; min-width: 0; margin: 0; font-size: 15px; font-weight: normal; }
.node { font-size: 12px; overflow-wrap: anywhere; }
.body { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; }
p { margin: 0; }
.limit { padding: 6px 8px; border: 2px solid var(--yellow); }
.line { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.save-label { display: inline-flex; align-items: center; gap: 6px; }
.chip { display: inline-flex; border: 2px dashed var(--ink); }
.chip button { display: inline-flex; align-items: center; gap: 4px; padding: 3px 7px; border: 0; background: none; cursor: pointer; }
.chip button:hover { background: var(--track); }
.drop { border-left: 2px dashed var(--ink) !important; }
</style>
