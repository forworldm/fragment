<script setup lang="ts">
import { computed, ref, useTemplateRef } from 'vue'
import PixelGuardian from '@/components/pixel/PixelGuardian.vue'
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
      <PixelGuardian :size="36" :online="!grumpy" />
      <div>
        <h3>{{ copy.title }}</h3>
        <span class="display muted">{{ attach ? 'LOAD GAME' : 'NEW GAME' }} · SSH v2</span>
      </div>
    </div>
    <p class="muted">{{ copy.description }}</p>

    <div v-if="tab.sessionId" class="row" role="group" aria-label="终端打开方式">
      <button class="btn sm" type="button" :aria-pressed="attach" :disabled="copy.connecting" @click="emit('action', { type: 'form', id: tab.id, mode: 'attach' })">接管原会话</button>
      <button class="btn sm" type="button" :aria-pressed="!attach" :disabled="copy.connecting" @click="emit('action', { type: 'form', id: tab.id, mode: 'new' })">新建终端</button>
    </div>

    <form class="row" novalidate @submit.prevent="submit">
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
    </form>

    <p v-if="tab.form.error" class="error" role="alert">{{ sshErrorText(tab.form.error) }}</p>
    <button v-if="tab.loadFailed" class="btn sm" type="button" @click="emit('action', { type: 'reload', id: tab.id })">终端组件加载失败，点击重试</button>
    <button v-if="tab.canResume" class="btn sm" type="button" :disabled="copy.connecting" @click="emit('action', { type: 'retry', id: tab.id })">用恢复令牌尝试恢复</button>
    <p class="muted note">节点 TOTP 与网站登录密码相互独立；已成功使用的验证码不能再次使用。</p>
  </div>
</template>

<style scoped>
.card { display: grid; gap: 10px; width: min(420px, 100%); padding: 14px; color: var(--ink); }
.head { display: flex; align-items: center; gap: 10px; }
h3, p { margin: 0; }
h3 { font-size: 15px; font-weight: normal; }
.row { display: flex; flex-wrap: wrap; gap: 10px; }
.totp { flex: 1; width: 0; min-width: 120px; letter-spacing: 0.3em; font-size: 16px; }
.go { background: var(--green); color: #101b13; }
.go:hover { background: var(--green); filter: brightness(1.1); }
.btn:disabled { opacity: 0.5; cursor: not-allowed; }
.error { padding: 6px 8px; border: 2px solid var(--red); color: var(--red); }
.note { line-height: 1.5; }
</style>
