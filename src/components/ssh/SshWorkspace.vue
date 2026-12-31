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
        <span class="title">WebSSH 终端</span>
        <span class="muted node">· {{ nodeName }}</span>
      </h2>
      <div class="head-actions">
        <button class="btn sm" type="button" @click="emit('action', { type: 'new-tab' })">+ 新终端</button>
        <button class="btn sm toggle" type="button" :aria-expanded="!collapsed" aria-label="收起 / 展开终端面板" title="收起 / 展开终端面板（连接保持）" @click="emit('action', { type: 'collapse', value: !collapsed })">
          <PixelIcon :name="collapsed ? 'down' : 'up'" :size="12" />
        </button>
      </div>
    </div>

    <p v-if="collapsed && (tabs.length || hints.length)" class="muted summary">
      已收起<template v-if="tabs.length"> · {{ tabs.length }} 个标签页保持中</template><template v-if="hints.length"> · {{ hints.length }} 个可恢复会话</template>
    </p>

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
.head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px; }
h2 { display: flex; flex: 1 1 180px; align-items: center; gap: 8px; min-width: 0; margin: 0; font-size: 15px; font-weight: normal; }
.title { flex: none; white-space: nowrap; }
.node { min-width: 0; font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.head-actions { display: flex; align-items: center; gap: 8px; margin-left: auto; flex: none; }
.summary { font-size: 12px; }
.body { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; }
p { margin: 0; }
.limit { padding: 6px 10px; border: 2px solid var(--ink); background: color-mix(in srgb, var(--yellow) 18%, var(--panel)); }
.line { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.save-label { display: inline-flex; align-items: center; gap: 6px; }
.chip { display: inline-flex; border: 2px dashed var(--ink); background: var(--panel); }
.chip button { display: inline-flex; align-items: center; gap: 6px; padding: 3px 8px; border: 0; background: none; cursor: pointer; }
.chip button:hover { background: var(--track); }
.drop { border-left: 2px dashed var(--ink) !important; }
</style>
