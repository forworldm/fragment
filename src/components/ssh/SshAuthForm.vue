<script setup lang="ts">
import { computed, ref, useTemplateRef } from 'vue'
import PixelGuardian from '@/components/pixel/PixelGuardian.vue'
import PixelIcon from '@/components/pixel/PixelIcon.vue'
import { SSH_MAX_TOTP_BYTES } from '@/config/ssh'
import { authFormCopy, sshErrorText } from '@/presentation/ssh'
import type { SshAction, SshTabView } from '@/types/ssh'

const props = defineProps<{ tab: SshTabView }>()
const emit = defineEmits<{ action: [action: SshAction] }>()

/** The code lives only here and is cleared on submit. */
const code = ref('')
const input = useTemplateRef<HTMLInputElement>('input')
const attach = computed(() => Boolean(props.tab.sessionId) && props.tab.form.authMode !== 'new')
const copy = computed(() => authFormCopy(props.tab, attach.value))
const grumpy = computed(() => ['locked', 'auth_failed', 'token_invalid'].includes(props.tab.form.error))

function submit() {
  if (props.tab.loading || props.tab.loadFailed || copy.value.connecting) return
  const value = code.value
  code.value = ''
  emit('action', { type: 'submit', id: props.tab.id, code: value })
}

defineExpose({ focus: () => input.value?.focus({ preventScroll: true }) })
</script>

<template>
  <div class="card box" data-kind="totp">
    <div class="head">
      <PixelGuardian :size="36" :mood="grumpy ? 'sad' : 'idle'" />
      <div class="titles">
        <h3>{{ copy.title }}</h3>
        <span class="display muted">{{ attach ? 'LOAD GAME' : 'NEW GAME' }} · SSH v2</span>
      </div>
    </div>
    <p class="muted desc">{{ copy.description }}</p>

    <div v-if="tab.sessionId" class="row" role="group" aria-label="终端打开方式">
      <button class="btn sm" type="button" :aria-pressed="attach" :disabled="copy.connecting" @click="emit('action', { type: 'form', id: tab.id, mode: 'attach' })">接管原会话</button>
      <button class="btn sm" type="button" :aria-pressed="!attach" :disabled="copy.connecting" @click="emit('action', { type: 'form', id: tab.id, mode: 'new' })">新建终端</button>
    </div>

    <form novalidate @submit.prevent="submit">
      <span v-if="!copy.connecting" class="display coin" aria-hidden="true">▶ INSERT CODE</span>
      <div class="row">
        <input
          ref="input"
          v-model="code"
          class="input totp num"
          data-totp-input
          inputmode="numeric"
          autocomplete="one-time-code"
          spellcheck="false"
          placeholder="验证码"
          aria-label="节点动态验证码 TOTP"
          :maxlength="SSH_MAX_TOTP_BYTES"
          :disabled="copy.connecting"
        >
        <button class="btn go" type="submit" :disabled="tab.loading || tab.loadFailed || copy.connecting">{{ copy.submit }}</button>
      </div>
      <div v-if="code.length && !copy.connecting" class="charge" aria-hidden="true"><i v-for="n in Math.min(code.length, SSH_MAX_TOTP_BYTES)" :key="n" /></div>
    </form>
    <div v-if="copy.connecting" class="link" aria-hidden="true">
      <span class="display">YOU</span><span class="wire" /><span class="display">NODE</span>
    </div>

    <p v-if="tab.form.error" class="error" role="alert">
      <PixelIcon name="alert" :size="12" /><span>{{ sshErrorText(tab.form.error) }}</span>
    </p>
    <button v-if="tab.loadFailed" class="btn sm" type="button" @click="emit('action', { type: 'reload', id: tab.id })">终端组件加载失败，点击重试</button>
    <button v-if="tab.canResume" class="btn sm" type="button" :disabled="copy.connecting" @click="emit('action', { type: 'retry', id: tab.id })">用恢复令牌尝试恢复</button>
    <p class="muted note">节点 TOTP 与网站登录密码相互独立；已成功使用的验证码不能再次使用。</p>
  </div>
</template>

<style scoped>
.card { display: grid; justify-items: center; gap: 10px; width: min(420px, 100%); padding: 16px; text-align: center; color: var(--ink); }
.head { display: flex; align-items: center; gap: 10px; text-align: left; }
.titles { display: grid; gap: 2px; min-width: 0; }
h3, p { margin: 0; }
h3 { font-size: 15px; font-weight: normal; text-wrap: balance; }
.desc { text-wrap: balance; line-height: 1.5; }
form { display: grid; justify-items: center; gap: 6px; width: 100%; }
.coin {
  display: inline-block;
  padding: 1px 6px;
  color: color-mix(in srgb, var(--yellow) 58%, var(--ink));
  font-size: 11px;
  animation: flash 1s steps(1) infinite;
}
:root.dark .coin { color: var(--yellow); text-shadow: 1px 1px 0 var(--shadow); }
@keyframes flash { 50% { opacity: 0.4; } }
.charge { display: flex; flex-wrap: wrap; justify-content: center; gap: 3px; width: 100%; min-height: 4px; }
.charge i { width: 12px; height: 4px; flex: none; background: var(--green); box-shadow: 1px 1px 0 color-mix(in srgb, var(--shadow) 35%, transparent); }
.link { display: flex; align-items: center; gap: 8px; width: min(280px, 100%); justify-self: center; font-size: 11px; }
.wire { flex: 1; min-width: 48px; height: 8px; border: 2px solid var(--ink); background: repeating-linear-gradient(90deg, var(--green) 0 8px, var(--track) 8px 16px); animation: transfer 0.6s steps(4) infinite; }
@keyframes transfer { to { background-position: 32px 0; } }
.row { display: flex; flex-wrap: wrap; justify-content: center; gap: 10px; width: 100%; }
.totp { flex: 1; width: 0; min-width: 120px; max-width: 240px; letter-spacing: 0.25em; font-size: 16px; text-align: center; }
.go { background: var(--green); color: #101b13; }
.go:hover { background: var(--green); filter: brightness(1.08); }
.btn:disabled { opacity: 0.65; cursor: not-allowed; }
.error { display: flex; align-items: flex-start; gap: 6px; width: 100%; justify-content: center; padding: 6px 8px; border: 2px solid var(--red); color: var(--red); background: color-mix(in srgb, var(--red) 8%, var(--panel)); text-align: left; }
.error svg { flex: none; margin-top: 3px; }
.note { line-height: 1.5; text-wrap: balance; font-size: 11px; }
@media (max-width: 420px) {
  .card { padding: 12px; gap: 8px; }
}
</style>
