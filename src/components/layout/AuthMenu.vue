<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'
import PixelGuardian, { type GuardianMood } from '@/components/pixel/PixelGuardian.vue'
import PixelIcon from '@/components/pixel/PixelIcon.vue'
import { LOGOUT_ALL_CONFIRM_MS } from '@/config/auth'
import { observeOutsideDismiss } from '@/platform/pageLifecycle'
import { authErrorText } from '@/presentation/auth'
import type { AuthState } from '@/types/auth'
import { formatDateTime } from '@/utils/datetime'

const props = defineProps<{
  state: AuthState
  login: (username: string, password: string) => Promise<boolean>
}>()
const emit = defineEmits<{ opened: [], closed: [], logout: [], logoutAll: [], recheck: [] }>()

const open = ref(false)
const confirming = ref(false)
const username = ref('')
const password = ref('')
const shake = ref(false)
const reveal = ref(false)
const passwordFocused = ref(false)
const celebrate = ref(false)
const mood = computed<GuardianMood>(() => {
  if (props.state.kind === 'authenticated') return 'happy'
  if (passwordFocused.value || reveal.value) return reveal.value ? 'peek' : 'shy'
  return props.state.error ? 'sad' : 'idle'
})
let celebrateTimer: ReturnType<typeof setTimeout> | undefined
let dialogEpoch = 0
let mounted = true
const root = useTemplateRef<HTMLElement>('root')
const trigger = useTemplateRef<HTMLButtonElement>('trigger')
const userInput = useTemplateRef<HTMLInputElement>('userInput')
const passInput = useTemplateRef<HTMLInputElement>('passInput')
let confirmTimer: ReturnType<typeof setTimeout> | undefined
let stopDismiss: (() => void) | undefined

function close(restoreFocus = false) {
  if (!open.value) return
  open.value = false
  confirming.value = false
  password.value = ''
  reveal.value = false
  passwordFocused.value = false
  dialogEpoch += 1
  clearTimeout(confirmTimer)
  stopDismiss?.()
  emit('closed')
  if (restoreFocus) trigger.value?.focus()
}

async function toggle() {
  if (open.value) return close()
  open.value = true
  dialogEpoch += 1
  stopDismiss = observeOutsideDismiss(root.value!, close)
  emit('opened')
  await nextTick()
  userInput.value?.focus()
}

async function submit() {
  if (props.state.busy) return
  const owner = dialogEpoch
  shake.value = false
  const ok = await props.login(username.value, password.value)
  if (!mounted) return
  password.value = ''
  reveal.value = false
  if (ok) {
    celebrate.value = true
    clearTimeout(celebrateTimer)
    celebrateTimer = setTimeout(() => { celebrate.value = false }, 1600)
  }
  if (!open.value || owner !== dialogEpoch) return
  if (ok) return close(true)
  shake.value = true
  await nextTick()
  passInput.value?.focus()
}

function logoutAll() {
  clearTimeout(confirmTimer)
  if (confirming.value) {
    confirming.value = false
    return emit('logoutAll')
  }
  confirming.value = true
  confirmTimer = setTimeout(() => { confirming.value = false }, LOGOUT_ALL_CONFIRM_MS)
}

watch(() => props.state.kind, () => { confirming.value = false })
onBeforeUnmount(() => {
  mounted = false
  clearTimeout(celebrateTimer)
  clearTimeout(confirmTimer)
  stopDismiss?.()
})
</script>

<template>
  <div ref="root" class="auth" :data-state="state.kind">
    <button
      ref="trigger"
      class="btn auth-trigger"
      type="button"
      aria-haspopup="dialog"
      :aria-expanded="open"
      :aria-label="`网站登录状态：${state.kind === 'authenticated' ? state.username : '未登录'}`"
      title="网站登录状态（节点 TOTP 与此相互独立）"
      @click="toggle"
    >
      <PixelIcon :name="state.kind === 'authenticated' ? 'user' : 'key'" :size="14" class="key" />
      <span class="name">{{ state.kind === 'authenticated' ? state.username : '登录' }}</span>
    </button>

    <span v-if="celebrate" class="one-up display" aria-hidden="true">1UP!</span>

    <div v-if="open" class="popover box" role="dialog" aria-label="网站登录">
      <div class="head">
        <PixelGuardian :size="44" :mood="mood" :online="state.kind !== 'disabled'" :data-mood="mood" />
        <div>
          <b>{{ state.kind === 'authenticated' ? '当前会话' : '网站登录' }}</b>
          <span class="display muted">{{ state.kind === 'authenticated' ? 'PLAYER 1 · READY' : 'INSERT COIN' }}</span>
        </div>
        <button class="btn sm icon-sm" type="button" aria-label="关闭" @click="close(true)">
          <PixelIcon name="close" :size="10" />
        </button>
      </div>

      <p v-if="state.notice" class="warn" role="status">当前会话已失效，未能确认撤销全部会话。</p>

      <template v-if="state.kind === 'authenticated'">
        <p class="who">{{ state.username }}</p>
        <dl>
          <div><dt class="muted">空闲到期</dt><dd class="num">{{ state.idleExpiresMs ? formatDateTime(state.idleExpiresMs) : '—' }}</dd></div>
          <div><dt class="muted">绝对到期</dt><dd class="num">{{ state.expiresMs ? formatDateTime(state.expiresMs) : '无固定期限' }}</dd></div>
        </dl>
        <div class="row">
          <button class="btn" type="button" :disabled="state.busy" @click="emit('logout')">退出当前会话</button>
          <button class="btn" :class="{ danger: confirming }" type="button" :disabled="state.busy" @click="logoutAll">
            {{ confirming ? '确认退出全部会话？' : '退出全部会话' }}
          </button>
        </div>
        <p v-if="state.error" class="error" :class="{ shake }" role="alert" @animationend="shake = false">
          <PixelIcon name="alert" :size="12" /><span>{{ authErrorText(state.error) }}</span>
        </p>
        <p class="muted note">退出后本页会关闭终端连接并重新匿名加载数据；远端终端不会被结束。</p>
      </template>

      <template v-else>
        <p class="muted note">
          {{ state.kind === 'disabled' ? '当前部署未启用网站认证，可直接浏览公开数据并使用节点 TOTP 连接终端。' : '登录用于访问受保护接口与 WebSSH；节点终端仍需单独的节点验证码。' }}
        </p>
        <form novalidate @submit.prevent="submit">
          <label><span>用户名</span>
            <input ref="userInput" v-model="username" class="input" name="username" autocomplete="username" autocapitalize="off" spellcheck="false" :disabled="state.busy">
          </label>
          <label><span>密码</span>
            <span class="password">
              <input ref="passInput" v-model="password" class="input" name="password" :type="reveal ? 'text' : 'password'" autocomplete="current-password" :disabled="state.busy" @focus="passwordFocused = true" @blur="passwordFocused = false">
              <button class="btn icon eye-toggle" type="button" :aria-label="reveal ? '隐藏密码' : '显示密码'" :aria-pressed="reveal" @mousedown.prevent @click="reveal = !reveal">
                <PixelIcon :name="reveal ? 'eye' : 'eye-off'" :size="14" />
              </button>
            </span>
          </label>
          <button class="btn submit" type="submit" :disabled="state.busy">{{ state.busy ? '正在登录…' : '登录' }}</button>
        </form>
        <p v-if="state.error" class="error" :class="{ shake }" role="alert" @animationend="shake = false">
          <PixelIcon name="alert" :size="12" /><span>{{ authErrorText(state.error) }}</span>
        </p>
        <button v-if="state.kind === 'disabled'" class="btn sm" type="button" @click="emit('recheck')">重新检查会话</button>
      </template>
    </div>
  </div>
</template>

<style scoped>
.auth { position: relative; }
.auth[data-state='authenticated'] .key { color: var(--green); }
.name { max-width: 9em; overflow: hidden; text-overflow: ellipsis; }
.popover {
  position: absolute;
  top: calc(100% + 12px);
  right: 0;
  z-index: 20;
  width: min(300px, calc(100vw - 32px));
  display: grid;
  gap: 10px;
  padding: 14px;
  max-height: calc(100svh - 80px);
  overflow: auto;
}
.head { display: flex; align-items: center; gap: 10px; }
.head div { display: grid; flex: 1; }
.head b { font-weight: normal; font-size: 15px; }
.icon-sm { width: 24px; justify-content: center; padding: 0; align-self: flex-start; }
p, dl, dd { margin: 0; }
form { display: grid; gap: 10px; }
label { display: grid; gap: 4px; }
input { width: 100%; }
.password { display: flex; align-items: stretch; gap: 8px; min-width: 0; }
.password .input { min-width: 0; flex: 1; }
.password .input:focus,
.password .input:focus-visible {
  transform: none;
  box-shadow: 3px 3px 0 var(--shadow);
  outline: 2px solid var(--blue);
  outline-offset: -4px;
}
.password .eye-toggle { flex: none; }
.password .eye-toggle[aria-pressed='true'] {
  background: color-mix(in srgb, var(--blue) 18%, var(--panel));
  color: var(--ink);
  transform: none;
  box-shadow: 3px 3px 0 var(--shadow);
}
.password .eye-toggle[aria-pressed='true']:hover { background: color-mix(in srgb, var(--blue) 28%, var(--panel)); }
.password .eye-toggle:active { transform: translate(3px, 3px); box-shadow: none; }
.one-up { position: absolute; z-index: 41; top: calc(100% + 4px); left: 50%; translate: -50% 0; color: var(--green); font-size: 14px; text-shadow: 2px 2px 0 var(--ink); pointer-events: none; white-space: nowrap; animation: rise 1.6s steps(8) forwards; }
@keyframes rise { from { transform: translateY(10px); opacity: 1; } to { transform: translateY(-8px); opacity: 0; } }
.submit { justify-content: center; }
.btn:disabled { opacity: 0.6; cursor: wait; }
.who { font-size: 18px; overflow-wrap: anywhere; }
dl { display: grid; gap: 4px; }
dl div { display: flex; justify-content: space-between; gap: 8px; }
.row { display: flex; flex-wrap: wrap; gap: 10px; }
.danger, .danger:hover { background: var(--red); color: var(--bg); }
.error { display: flex; align-items: flex-start; gap: 6px; padding: 6px 8px; border: 2px solid var(--red); color: var(--red); background: color-mix(in srgb, var(--red) 8%, var(--panel)); }
.error svg { flex: none; margin-top: 3px; }
.warn { padding: 6px 8px; border: 2px solid var(--yellow); background: color-mix(in srgb, var(--yellow) 16%, var(--panel)); }
.note { line-height: 1.6; }
.shake { animation: shake 0.3s steps(2) 2; }
@keyframes shake { 25% { translate: -4px 0; } 75% { translate: 4px 0; } }
@media (max-width: 480px) {
  .popover { position: fixed; top: 60px; left: 12px; right: 16px; width: auto; }
}
@media (max-width: 420px) {
  .name { display: none; }
}
</style>
