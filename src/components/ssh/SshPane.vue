<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import PixelGuardian from '@/components/pixel/PixelGuardian.vue'
import PixelIcon from '@/components/pixel/PixelIcon.vue'
import { RETRY_LIMITS, SSH_CONFIRM_MS } from '@/config/ssh'
import { observeResize } from '@/platform/observers'
import { END_TEXT, sshStatusText, sshTone } from '@/presentation/ssh'
import type { SshAction, SshTabView, TerminalSurface } from '@/types/ssh'
import SshAuthForm from './SshAuthForm.vue'

const props = defineProps<{ tab: SshTabView, terminal: TerminalSurface<HTMLElement>, active: boolean }>()
const emit = defineEmits<{ action: [action: SshAction] }>()

const root = useTemplateRef<HTMLElement>('root')
const host = useTemplateRef<HTMLElement>('host')
const viewport = useTemplateRef<HTMLElement>('viewport')
const form = useTemplateRef<InstanceType<typeof SshAuthForm>>('form')
const confirming = ref(false)
let confirmTimer: ReturnType<typeof setTimeout> | undefined
let stopResize: (() => void) | undefined
let frame = 0

const showAuth = computed(() => props.tab.phase === 'auth' || props.tab.form.authMode !== '')
const showEnded = computed(() => props.tab.phase === 'ended' && !showAuth.value)
const live = computed(() => props.tab.phase === 'ready' || props.tab.phase === 'replaying')
const busy = computed(() => ['connecting', 'retry_wait', 'draining'].includes(props.tab.phase))
const hearts = computed(() => Math.max(0, RETRY_LIMITS.maxRunAttempts - props.tab.attempt))
const act = (type: 'retry' | 'disconnect' | 'terminate') => emit('action', { type, id: props.tab.id })

function terminate() {
  clearTimeout(confirmTimer)
  if (confirming.value) {
    confirming.value = false
    return act('terminate')
  }
  confirming.value = true
  confirmTimer = setTimeout(() => { confirming.value = false }, SSH_CONFIRM_MS)
}

function scheduleFit() {
  cancelAnimationFrame(frame)
  frame = requestAnimationFrame(() => {
    if (props.active) emit('action', { type: 'fit', id: props.tab.id })
  })
}

/** Move focus only when it is idle or already inside this panel. */
async function focus() {
  await nextTick()
  requestAnimationFrame(() => {
    const owner = document.activeElement
    const panel = root.value?.closest('.ssh')
    if (!props.active || (owner && owner !== document.body && !panel?.contains(owner))) return
    if (owner instanceof HTMLInputElement && owner.classList.contains('tab-edit')) return
    if (showAuth.value) form.value?.focus()
    else if (props.tab.phase === 'ready') props.terminal.focus()
  })
}

watch([() => props.active, () => props.tab.phase, () => props.tab.loading, showAuth], () => {
  if (!props.active) confirming.value = false
  if (props.tab.phase !== 'ready' && props.tab.phase !== 'replaying') confirming.value = false
  scheduleFit()
  void focus()
})

onMounted(() => {
  host.value!.append(props.terminal.element)
  stopResize = observeResize(viewport.value!, scheduleFit)
  scheduleFit()
  void focus()
})

onBeforeUnmount(() => {
  // The terminal element (and its scrollback) survives; only detach it.
  props.terminal.element.remove()
  stopResize?.()
  cancelAnimationFrame(frame)
  clearTimeout(confirmTimer)
})
</script>

<template>
  <section ref="root" class="pane" :data-phase="tab.phase" :data-tone="sshTone(tab.phase)" role="tabpanel">
    <div class="status">
      <span class="lamp" />
      <span class="text" role="status">{{ sshStatusText(tab) }}</span>
      <span v-if="tab.phase === 'retry_wait'" class="hp" :title="`本轮剩余重连次数 ${hearts}`" aria-hidden="true">
        <span class="display">LIFE</span>
        <PixelIcon v-for="n in RETRY_LIMITS.maxRunAttempts" :key="n" :name="n <= hearts ? 'heart' : 'heart-empty'" :size="10" />
      </span>
      <bdi v-if="tab.title" class="osc muted" :title="tab.title">{{ tab.title }}</bdi>
      <span class="actions">
        <span v-if="tab.sessionId" class="muted num sid">#{{ tab.sessionId.slice(0, 8) }}</span>
        <template v-if="live">
          <button class="btn sm" type="button" @click="act('retry')">重连</button>
          <button class="btn sm" type="button" @click="act('disconnect')">断开</button>
          <button class="btn sm terminate" :class="{ danger: confirming }" type="button" @click="terminate">{{ confirming ? '确认结束远端终端？' : '结束会话' }}</button>
        </template>
        <button v-else-if="busy" class="btn sm" type="button" @click="act('disconnect')">取消</button>
        <template v-else-if="!showAuth && !showEnded">
          <button v-if="tab.canResume" class="btn sm" type="button" @click="act('retry')">重连</button>
          <button v-if="tab.sessionId" class="btn sm" type="button" @click="emit('action', { type: 'form', id: tab.id, mode: 'attach' })">TOTP 接管</button>
          <button class="btn sm" type="button" @click="emit('action', { type: 'form', id: tab.id, mode: 'new' })">新建终端</button>
        </template>
      </span>
    </div>

    <div v-if="tab.phase === 'replaying' || tab.phase === 'connecting'" class="skeleton loadbar" />

    <div ref="viewport" class="viewport" :class="{ locked: tab.phase !== 'ready' }">
      <div ref="host" class="host" />
      <div v-if="showAuth || showEnded" class="overlay">
        <SshAuthForm v-if="showAuth" ref="form" :tab="tab" @action="emit('action', $event)" />
        <div v-else class="card box" data-kind="ended">
          <PixelGuardian :size="48" :online="false" />
          <span class="display big">{{ END_TEXT[tab.endReason]?.title ?? 'GAME OVER' }}</span>
          <p>{{ END_TEXT[tab.endReason]?.detail ?? '终端会话已结束' }}</p>
          <span class="display muted">CONTINUE?</span>
          <button class="btn" type="button" @click="emit('action', { type: 'form', id: tab.id, mode: 'new' })">新建终端（输入新 TOTP）</button>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.pane { border: var(--b) solid var(--ink); min-width: 0; }
.status {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-bottom: var(--b) solid var(--ink);
  background: var(--bg);
}
.lamp { width: 8px; height: 8px; flex: none; background: var(--muted); box-shadow: 0 0 0 2px var(--ink); }
[data-tone='ready'] .lamp { background: var(--green); }
[data-tone='busy'] .lamp { background: var(--yellow); animation: blink 0.8s steps(1) infinite; }
[data-tone='error'] .lamp { background: var(--red); }
@keyframes blink { 50% { opacity: 0.3; } }
.text { overflow-wrap: anywhere; }
.hp { display: inline-flex; align-items: center; gap: 3px; color: #ef6461; }
.hp .display { margin-right: 4px; font-size: 11px; }
.osc { min-width: 0; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1 1 80px; }
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-left: auto; }
.danger, .danger:hover { background: var(--red); color: var(--bg); }
.loadbar { height: 6px; }
.viewport { position: relative; height: clamp(380px, 58svh, 560px); background: var(--terminal-bg); }
.host { position: absolute; inset: 8px; overflow: hidden; }
.host :deep(.ssh-xterm-host) { width: 100%; height: 100%; }
.locked .host { opacity: 0.85; }
.overlay {
  position: absolute;
  inset: 0;
  z-index: 6;
  display: flex;
  overflow: auto;
  padding: 14px;
  background: repeating-linear-gradient(0deg, rgb(21 21 27 / 0.86) 0 2px, rgb(21 21 27 / 0.74) 2px 4px);
}
.overlay > * { margin: auto; flex: none; }
.card { display: grid; justify-items: center; gap: 8px; width: min(420px, 100%); padding: 16px; text-align: center; color: var(--ink); }
.card p { margin: 0; }
.big { font-size: 26px; }
@media (max-width: 640px) {
  .viewport { height: 340px; }
  .overlay { padding: 8px; }
}
</style>
