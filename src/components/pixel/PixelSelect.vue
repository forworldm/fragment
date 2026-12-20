<script setup lang="ts" generic="T extends string | number">
import { computed, onBeforeUnmount, ref, useId } from 'vue'

export interface PixelSelectOption<V extends string | number = string> {
  value: V
  label: string
  disabled?: boolean
}

const props = withDefaults(defineProps<{
  options: readonly PixelSelectOption<T>[]
  ariaLabel?: string
  title?: string
  placeholder?: string
  disabled?: boolean
  align?: 'left' | 'right'
}>(), {
  align: 'left',
  disabled: false,
})

const model = defineModel<T>({ required: true })

const root = ref<HTMLElement | null>(null)
const trigger = ref<HTMLButtonElement | null>(null)
const open = ref(false)
const activeIndex = ref(-1)
const listboxId = useId()

const selectedIndex = computed(() => props.options.findIndex(opt => opt.value === model.value))
const selectedLabel = computed(() => {
  const opt = props.options[selectedIndex.value]
  return opt ? opt.label : (props.placeholder ?? '')
})
const activeOptionId = computed(() => (
  open.value && activeIndex.value >= 0 ? `${listboxId}-${activeIndex.value}` : undefined
))

function firstEnabledIndex(start: number, step: 1 | -1): number {
  const len = props.options.length
  if (!len) return -1
  let idx = start
  for (let i = 0; i < len; i++) {
    const opt = props.options[idx]
    if (opt && !opt.disabled) return idx
    idx = (idx + step + len) % len
  }
  return -1
}

function onPointerDownOutside(event: PointerEvent) {
  if (!root.value?.contains(event.target as Node)) close()
}

function bindOutside() {
  document.addEventListener('pointerdown', onPointerDownOutside, true)
}

function unbindOutside() {
  document.removeEventListener('pointerdown', onPointerDownOutside, true)
}

function openMenu(initialStep: 1 | -1 = 1) {
  if (props.disabled || !props.options.length) return
  open.value = true
  const current = selectedIndex.value
  activeIndex.value = current >= 0 && !props.options[current]?.disabled
    ? current
    : firstEnabledIndex(initialStep === 1 ? 0 : props.options.length - 1, initialStep)
  bindOutside()
}

function close(restoreFocus = false) {
  if (!open.value) return
  open.value = false
  activeIndex.value = -1
  unbindOutside()
  if (restoreFocus) trigger.value?.focus()
}

function toggle() {
  if (open.value) close()
  else openMenu()
}

function selectOption(index: number) {
  const opt = props.options[index]
  if (!opt || opt.disabled) return
  model.value = opt.value
  close(true)
}

function moveActive(step: 1 | -1) {
  const len = props.options.length
  if (!len) return
  const base = activeIndex.value >= 0 ? activeIndex.value : (selectedIndex.value >= 0 ? selectedIndex.value : -1)
  const start = base < 0
    ? (step === 1 ? 0 : len - 1)
    : (base + step + len) % len
  const next = firstEnabledIndex(start, step)
  if (next >= 0) activeIndex.value = next
}

function onKeydown(event: KeyboardEvent) {
  if (props.disabled) return
  switch (event.key) {
    case 'ArrowDown':
      event.preventDefault()
      if (!open.value) openMenu(1)
      else moveActive(1)
      break
    case 'ArrowUp':
      event.preventDefault()
      if (!open.value) openMenu(-1)
      else moveActive(-1)
      break
    case 'Home':
      if (!open.value) return
      event.preventDefault()
      activeIndex.value = firstEnabledIndex(0, 1)
      break
    case 'End':
      if (!open.value) return
      event.preventDefault()
      activeIndex.value = firstEnabledIndex(props.options.length - 1, -1)
      break
    case 'Enter':
    case ' ':
      event.preventDefault()
      if (!open.value) openMenu()
      else if (activeIndex.value >= 0) selectOption(activeIndex.value)
      else close()
      break
    case 'Escape':
      if (!open.value) return
      event.preventDefault()
      event.stopPropagation()
      close(true)
      break
    case 'Tab':
      if (open.value) close()
      break
  }
}

onBeforeUnmount(unbindOutside)
</script>

<template>
  <div ref="root" class="pixel-select" :class="{ open, disabled }">
    <button
      ref="trigger"
      type="button"
      class="trigger"
      role="combobox"
      aria-haspopup="listbox"
      :aria-expanded="open"
      :aria-controls="listboxId"
      :aria-activedescendant="activeOptionId"
      :aria-label="ariaLabel"
      :title="title"
      :disabled="disabled"
      @click="toggle"
      @keydown="onKeydown"
    >
      <span class="value">{{ selectedLabel }}</span>
      <svg
        class="caret"
        width="10"
        height="10"
        viewBox="0 0 5 5"
        shape-rendering="crispEdges"
        aria-hidden="true"
      >
        <path d="M0 1h5v1h-5zM1 2h3v1h-3zM2 3h1v1h-1z" fill="currentColor" />
      </svg>
    </button>

    <ul
      v-if="open"
      :id="listboxId"
      class="menu"
      :class="align"
      role="listbox"
      :aria-label="ariaLabel"
    >
      <li
        v-for="(opt, idx) in options"
        :id="`${listboxId}-${idx}`"
        :key="String(opt.value)"
        class="option"
        :class="{
          selected: opt.value === model,
          active: idx === activeIndex,
          disabled: opt.disabled,
        }"
        role="option"
        :aria-selected="opt.value === model"
        :aria-disabled="opt.disabled || undefined"
        @pointerenter="!opt.disabled && (activeIndex = idx)"
        @click="selectOption(idx)"
      >
        {{ opt.label }}
      </li>
    </ul>
  </div>
</template>

<style scoped>
.pixel-select {
  position: relative;
  display: inline-flex;
  flex: none;
}

.trigger {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  height: 30px;
  padding: 0 8px;
  background: var(--panel);
  border: var(--b) solid var(--ink);
  box-shadow: 3px 3px 0 var(--shadow);
  color: var(--ink);
  white-space: nowrap;
  cursor: pointer;
  user-select: none;
}

.trigger:hover:not(:disabled) {
  background: var(--track);
}

.pixel-select.open .trigger {
  transform: translate(3px, 3px);
  box-shadow: none;
}

.trigger:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.value {
  overflow: hidden;
  text-overflow: ellipsis;
}

.caret {
  flex: none;
  transition: transform 80ms steps(2);
}

.pixel-select.open .caret {
  transform: rotate(180deg);
}

.menu {
  position: absolute;
  top: calc(100% + 6px);
  z-index: 40;
  min-width: 100%;
  margin: 0;
  padding: 4px 0;
  list-style: none;
  background: var(--panel);
  border: var(--b) solid var(--ink);
  box-shadow: 3px 3px 0 var(--shadow);
}

.menu.left {
  left: 0;
}

.menu.right {
  right: 0;
}

.option {
  padding: 5px 10px;
  color: var(--ink);
  white-space: nowrap;
  cursor: pointer;
  user-select: none;
}

.option.active:not(.selected):not(.disabled) {
  background: var(--track);
}

.option.selected {
  background: var(--ink);
  color: var(--bg);
}

.option.disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
</style>
