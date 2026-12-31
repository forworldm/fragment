<script setup lang="ts">
import { nextTick, ref, useTemplateRef } from 'vue'
import PixelIcon from '@/components/pixel/PixelIcon.vue'
import { sshStatusText, sshTone, tabLabel } from '@/presentation/ssh'
import type { SshAction, SshTabView } from '@/types/ssh'

const props = defineProps<{ tabs: SshTabView[], activeId: string | null }>()
const emit = defineEmits<{ action: [action: SshAction] }>()

const list = useTemplateRef<HTMLElement>('list')
const editing = ref('')
const draft = ref('')
let original = ''
let input: HTMLInputElement | null = null
const setInput = (el: unknown) => { input = el as HTMLInputElement | null }

function focusTab(id: string) {
  list.value?.querySelector<HTMLButtonElement>(`[data-tab="${id}"]`)?.focus()
}

async function startEdit(tab: SshTabView) {
  if (editing.value === tab.id) return
  finish(true)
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
  event.stopPropagation()
  const id = editing.value
  finish(event.key === 'Enter')
  await nextTick()
  focusTab(id)
}

function move(step: number) {
  if (!props.tabs.length) return
  list.value?.setAttribute('data-nav', 'keyboard')
  const index = props.tabs.findIndex(tab => tab.id === props.activeId)
  const next = props.tabs[(Math.max(0, index) + step + props.tabs.length) % props.tabs.length]
  if (!next) return
  emit('action', { type: 'select', id: next.id })
  void nextTick(() => focusTab(next.id))
}

function jump(index: number) {
  const next = props.tabs[index]
  if (!next) return
  list.value?.setAttribute('data-nav', 'keyboard')
  emit('action', { type: 'select', id: next.id })
  void nextTick(() => focusTab(next.id))
}

/** Keep the editor open until the click target is known, so neighbours don't shift under the pointer. */
function holdFocus(event: MouseEvent) {
  list.value?.setAttribute('data-nav', 'pointer')
  if (editing.value && event.button === 0 && (event.target as Element).closest('button')) event.preventDefault()
}
</script>

<template>
  <div ref="list" class="tabs" role="tablist" aria-label="终端标签页" @mousedown="holdFocus">
    <div v-for="tab in tabs" :key="tab.id" class="tab" :class="[sshTone(tab.phase), { on: tab.id === activeId }]" role="presentation">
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
        v-else
        class="select"
        type="button"
        role="tab"
        :data-tab="tab.id"
        aria-keyshortcuts="F2"
        :aria-selected="tab.id === activeId"
        :title="`${tabLabel(tab)} · ${sshStatusText(tab)}\n双击或按 F2 重命名，←/→ 切换标签`"
        @click="finish(true); emit('action', { type: 'select', id: tab.id })"
        @dblclick="startEdit(tab)"
        @keydown.f2.prevent="startEdit(tab)"
        @keydown.left.prevent="move(-1)"
        @keydown.right.prevent="move(1)"
        @keydown.home.prevent="jump(0)"
        @keydown.end.prevent="jump(tabs.length - 1)"
      >
        <i class="lamp" aria-hidden="true" />
        <span dir="auto">{{ tabLabel(tab) }}</span>
      </button>
      <button
        class="x"
        type="button"
        title="关闭标签页（不结束远端终端，可用 TOTP 恢复）"
        :aria-label="`关闭标签页：${tabLabel(tab)}`"
        @click="finish(true); emit('action', { type: 'close', id: tab.id })"
      >
        <PixelIcon name="close" :size="9" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.tabs { display: flex; flex-wrap: wrap; gap: 8px; }
.tab { display: flex; align-items: stretch; min-width: 0; height: 30px; border: var(--b) solid var(--ink); background: var(--panel); box-shadow: 3px 3px 0 var(--shadow); }
.tab.on { background: var(--ink); color: var(--bg); transform: translate(2px, 2px); box-shadow: 1px 1px 0 var(--shadow); animation: insert 0.16s steps(2); }
button { display: inline-flex; align-items: center; gap: 8px; border: 0; background: none; cursor: pointer; color: inherit; }
@keyframes insert { from { transform: translate(0, -3px); } to { transform: translate(2px, 2px); } }
.select { max-width: 16em; padding: 0 8px; }
.select span { max-width: 14ch; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.x { padding: 0 6px; opacity: 0.72; }
.x:hover { opacity: 1; background: var(--red); color: var(--bg); }
.tab-edit { width: 14ch; padding: 0 8px; border: 0; background: var(--panel); color: var(--ink); }
.lamp { width: 8px; height: 8px; flex: none; background: var(--muted); }
.ready .lamp { background: var(--green); }
.busy .lamp { background: var(--yellow); animation: blink 0.7s steps(1) infinite; }
.error .lamp { background: var(--red); }
@keyframes blink { 50% { opacity: 0.3; } }
</style>
