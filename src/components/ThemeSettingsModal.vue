<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import {
  baseConfig,
  config,
  hasLocalOverrides,
  resetLocalOverrides,
  saveLocalOverrides,
  type SiteConfig,
} from '@/api/config'
import { CONFIG_FILE_LIMIT, exportDeployConfig, parseImportedConfig } from '@/lib/config-transfer'
import { loadFonts } from '@/lib/fonts'

const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement>()
const picker = ref<HTMLInputElement>()
const error = ref('')
const message = ref('')
const pasted = ref('')

const form = reactive({
  cardLayout: config.value.cardLayout,
  animatedBackground: config.value.animatedBackground,
  pixelFont: config.value.pixelFont,
  showSummary: config.value.showSummary,
  showPrice: config.value.showPrice,
  hideOffline: config.value.hideOffline,
  showPing: config.value.showPing,
  showPingSparkline: config.value.showPingSparkline,
  pingProbes: config.value.pingProbes,
  pingNames: config.value.pingNames,
  expiryReminderDays: config.value.expiryReminderDays,
  defaultRange: config.value.defaultRange,
  defaultTrafficRange: config.value.defaultTrafficRange,
  defaultDailyTrafficRange: config.value.defaultDailyTrafficRange,
  defaultAvailabilityDays: config.value.defaultAvailabilityDays,
})

function syncFormFrom(src: SiteConfig) {
  form.cardLayout = src.cardLayout
  form.animatedBackground = src.animatedBackground
  form.pixelFont = src.pixelFont
  form.showSummary = src.showSummary
  form.showPrice = src.showPrice
  form.hideOffline = src.hideOffline
  form.showPing = src.showPing
  form.showPingSparkline = src.showPingSparkline
  form.pingProbes = src.pingProbes
  form.pingNames = src.pingNames
  form.expiryReminderDays = src.expiryReminderDays
  form.defaultRange = src.defaultRange
  form.defaultTrafficRange = src.defaultTrafficRange
  form.defaultDailyTrafficRange = src.defaultDailyTrafficRange
  form.defaultAvailabilityDays = src.defaultAvailabilityDays
}

function applyLocal() {
  error.value = ''
  const days = Math.min(365, Math.max(0, Math.floor(Number(form.expiryReminderDays) || 0)))
  const probes = Math.min(6, Math.max(1, Math.floor(Number(form.pingProbes) || 3)))
  form.expiryReminderDays = days
  form.pingProbes = probes
  saveLocalOverrides({ ...form })
  loadFonts(config.value.pixelFont)
  message.value = '已保存到当前浏览器（立即生效）。如需对所有访客生效，请导出 config.json 放入部署目录。'
}

function resetLocal() {
  resetLocalOverrides()
  syncFormFrom(baseConfig.value)
  loadFonts(config.value.pixelFont)
  error.value = ''
  message.value = '已恢复站点默认配置。'
}

function exportJson() {
  const merged: SiteConfig = { ...config.value, ...form }
  const blob = new Blob([exportDeployConfig(merged)], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'config.json'
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function importText(text: string) {
  error.value = ''
  message.value = ''
  try {
    const { values, ignored } = parseImportedConfig(text)
    syncFormFrom(values)
    message.value = `已载入显示项${ignored ? `（忽略 ${ignored} 个未知字段）` : ''}，点击「保存偏好」生效。站点级字段（如 apiBase / siteName / notice）需直接替换服务端 dist/config.json。`
  }
  catch (e) {
    error.value = (e as Error).message
  }
}

async function onFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (file.size > CONFIG_FILE_LIMIT) {
    error.value = '配置文件不能超过 256 KiB'
    return
  }
  importText(await file.text())
}

function close() {
  dialog.value?.close()
}

onMounted(() => dialog.value?.showModal())
</script>

<template>
  <dialog ref="dialog" class="modal box" aria-labelledby="settings-title" @close="emit('close')" @cancel.prevent="close">
    <header class="heading">
      <h2 id="settings-title">显示设置 · config.json</h2>
      <button class="btn icon" type="button" aria-label="关闭设置" @click="close">×</button>
    </header>

    <div class="body">
      <p class="muted intro">
        Bling 为纯只读前端 API，不提供后台主题配置接口。以下选项保存在当前浏览器本地；站长可点击「导出 config.json」覆盖静态部署目录中的同名文件。
      </p>

      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <p v-if="message" class="message" role="status">{{ message }}</p>

      <div class="grid">
        <label class="check"><input v-model="form.animatedBackground" type="checkbox"> 背景动态效果</label>
        <label class="check"><input v-model="form.pixelFont" type="checkbox"> 中文像素字体（Fusion Pixel）</label>
        <label class="check"><input v-model="form.showSummary" type="checkbox"> 显示首页概览</label>
        <label class="check"><input v-model="form.showPrice" type="checkbox"> 显示价格与付费周期</label>
        <label class="check"><input v-model="form.hideOffline" type="checkbox"> 隐藏离线节点</label>
        <label class="check"><input v-model="form.showPing" type="checkbox"> 显示探测延迟</label>
        <label class="check"><input v-model="form.showPingSparkline" type="checkbox" :disabled="!form.showPing"> 卡片近 1H 延迟像素条</label>
      </div>

      <div class="fields">
        <label>
          <span class="muted">默认布局</span>
          <select v-model="form.cardLayout" class="select">
            <option value="grid">卡片</option>
            <option value="list">列表</option>
          </select>
        </label>
        <label>
          <span class="muted">到期提醒天数（0 关闭）</span>
          <input v-model.number="form.expiryReminderDays" class="input num" type="number" min="0" max="365">
        </label>
        <label>
          <span class="muted">卡片延迟线路数（1–6）</span>
          <input v-model.number="form.pingProbes" class="input num" type="number" min="1" max="6">
        </label>
        <label>
          <span class="muted">默认资源/探测范围</span>
          <select v-model="form.defaultRange" class="select">
            <option value="1">1 小时</option>
            <option value="6">6 小时</option>
            <option value="24">24 小时</option>
            <option value="168">7 天</option>
            <option value="720">30 天</option>
            <option value="1440">60 天</option>
          </select>
        </label>
        <label>
          <span class="muted">默认 3 分钟流量范围</span>
          <select v-model="form.defaultTrafficRange" class="select">
            <option value="1">1 小时</option>
            <option value="6">6 小时</option>
            <option value="24">24 小时</option>
            <option value="72">3 天</option>
          </select>
        </label>
        <label>
          <span class="muted">默认每日流量范围</span>
          <select v-model="form.defaultDailyTrafficRange" class="select">
            <option value="168">7 天</option>
            <option value="720">30 天</option>
            <option value="2160">90 天</option>
            <option value="8760">365 天</option>
          </select>
        </label>
        <label class="wide">
          <span class="muted">指定显示的探测目标（逗号分隔，留空按服务端顺序）</span>
          <input v-model="form.pingNames" class="input" type="text" placeholder="例如：Cloudflare / SG, 电信 CN2">
        </label>
      </div>

      <div class="transfer">
        <button class="btn" type="button" @click="exportJson">导出 config.json</button>
        <button class="btn" type="button" @click="picker?.click()">导入 JSON 文件</button>
        <input ref="picker" type="file" accept=".json,application/json" hidden @change="onFile">
        <button v-if="hasLocalOverrides" class="btn" type="button" @click="resetLocal">恢复默认</button>
      </div>

      <details class="paste">
        <summary>粘贴配置 JSON</summary>
        <textarea v-model="pasted" class="input" rows="4" spellcheck="false" placeholder="{ &quot;showPrice&quot;: true, ... }" />
        <button class="btn sm" type="button" :disabled="!pasted.trim()" @click="importText(pasted)">校验并载入</button>
      </details>
    </div>

    <footer class="footer">
      <button class="btn" type="button" @click="close">关闭</button>
      <button class="btn primary" type="button" @click="applyLocal">保存偏好</button>
    </footer>
  </dialog>
</template>

<style scoped>
.modal {
  width: min(680px, calc(100% - 24px));
  max-height: calc(100dvh - 32px);
  padding: 0;
  color: var(--ink);
  font: var(--fs) / 1.5 var(--font);
  overflow: auto;
}
.modal::backdrop { background: rgb(0 0 0 / 55%); }
.heading, .footer {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 18px;
}
.heading { justify-content: space-between; border-bottom: 2px solid var(--track); }
.footer { justify-content: flex-end; border-top: 2px solid var(--track); }
h2 { margin: 0; font-size: 18px; font-weight: normal; }
.body { display: grid; gap: 14px; padding: 14px 18px; }
.intro { margin: 0; }
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
  gap: 8px 14px;
}
.check {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
}
.check input { accent-color: var(--ink); width: 15px; height: 15px; }
.fields {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
  gap: 10px 14px;
  padding-top: 10px;
  border-top: 2px dashed var(--track);
}
.fields label { display: grid; gap: 4px; }
.fields .wide { grid-column: 1 / -1; }
.transfer {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  padding-top: 10px;
  border-top: 2px dashed var(--track);
}
.paste summary { cursor: pointer; width: fit-content; }
.paste textarea { display: block; width: 100%; min-height: 84px; margin: 8px 0; resize: vertical; }
.error { margin: 0; color: var(--red); }
.message { margin: 0; border-left: 3px solid var(--green); padding-left: 8px; }
.primary { background: var(--ink); color: var(--bg); }
.primary:hover { opacity: 0.9; background: var(--ink); }
.btn:disabled { opacity: 0.5; cursor: not-allowed; }
</style>
