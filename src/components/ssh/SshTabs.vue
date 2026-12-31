<script setup lang="ts">
import { nextTick, ref } from 'vue'
import PixelIcon from '@/components/pixel/PixelIcon.vue'
import { sshStatusText, sshTone, tabLabel } from '@/presentation/ssh'
import type { SshAction, SshTabView } from '@/types/ssh'

defineProps<{ tabs: SshTabView[], activeId: string | null }>()
const emit = defineEmits<{ action: [action: SshAction] }>()

const editing = ref('')
const draft = ref('')
let original = ''
let input: HTMLInputElement | null = null
const setInput = (el: unknown) => { input = el as HTMLInputElement | null }

async function startEdit(tab: SshTabView) {
  editing.value = tab.id
  original = draft.value = tabLabel(tab)
  await nextTick()
  input?.focus()
  input?.select()
}

function finish(save: boolean) {
  const id = editing.value
  if (!id) return
  editing.value = ''
  if (save && draft.value !== original) emit('action', { type: 'rename', id, name: draft.value })
}

async function onKey(event: KeyboardEvent) {
  if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return
  event.preventDefault()
  const button = (event.target as HTMLElement).parentElement?.querySelector<HTMLElement>('[role="tab"]')
  finish(event.key === 'Enter')
  await nextTick()
  button?.focus()
}

/** Keep the editor open until the click target is known, so neighbours don't shift under the pointer. */
function holdFocus(event: MouseEvent) {
  if (editing.value && (event.target as HTMLElement).closest('button')) event.preventDefault()
}
</script>

<template>
  <div class="tabs" role="tablist" aria-label="终端标签页" @mousedown="holdFocus" @click="finish(true)">
    <div v-for="tab in tabs" :key="tab.id" class="tab" :class="[sshTone(tab.phase), { on: tab.id === activeId }]">
      <input
        v-if="editing === tab.id"
        :ref="setInput"
        v-model="draft"
        class="tab-edit"
        aria-label="重命名终端标签，留空恢复默认名称"
        autocomplete="off"
        spellcheck="false"
        dir="auto"
        @click.stop
        @blur="finish(true)"
        @keydown="onKey"
      >
      <button
        v-show="editing !== tab.id"
        class="select"
        type="button"
        role="tab"
        aria-keyshortcuts="F2"
        :aria-selected="tab.id === activeId"
        :title="`${sshStatusText(tab)}\n双击或按 F2 重命名`"
        @click="emit('action', { type: 'select', id: tab.id })"
        @dblclick="startEdit(tab)"
        @keydown.f2.prevent="startEdit(tab)"
      >
        <i class="lamp" aria-hidden="true" />
        <span dir="auto">{{ tabLabel(tab) }}</span>
      </button>
      <button
        class="x"
        type="button"
        title="关闭标签页（不结束远端终端，可用 TOTP 恢复）"
        :aria-label="`关闭标签页：${tabLabel(tab)}`"
        @click="emit('action', { type: 'close', id: tab.id })"
      >
        <PixelIcon name="close" :size="9" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.tabs { display: flex; flex-wrap: wrap; gap: 8px; }
.tab { display: flex; align-items: stretch; height: 30px; border: var(--b) solid var(--ink); background: var(--panel); box-shadow: 3px 3px 0 var(--shadow); }
.tab.on { background: var(--ink); color: var(--bg); transform: translate(2px, 2px); box-shadow: 1px 1px 0 var(--shadow); animation: insert 0.16s steps(2); }
button { display: inline-flex; align-items: center; gap: 8px; border: 0; background: none; cursor: pointer; color: inherit; }
@keyframes insert { from { transform: translate(0, -3px); } to { transform: translate(2px, 2px); } }
.select { max-width: 16em; padding: 0 8px; }
.select span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.x { padding: 0 6px; }
.x:hover { background: var(--red); color: var(--bg); }
.tab-edit { width: 11em; padding: 0 8px; border: 0; background: var(--panel); color: var(--ink); }
.lamp { width: 8px; height: 8px; background: var(--muted); }
.ready .lamp { background: var(--green); }
.busy .lamp { background: var(--yellow); animation: blink 0.8s steps(1) infinite; }
.error .lamp { background: var(--red); }
@keyframes blink { 50% { opacity: 0.3; } }
</style>
