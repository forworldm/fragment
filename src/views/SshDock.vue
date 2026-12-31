<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import SshWorkspace from '@/components/ssh/SshWorkspace.vue'
import { displayName } from '@/domain/node'
import { useNodesStore } from '@/stores/nodes'
import { useSshStore } from '@/stores/ssh'
import type { SshAction } from '@/types/ssh'

/** Binds the SSH store to the presentational panel for one node route. */
const props = defineProps<{ nodeId: string }>()
const ssh = useSshStore()
const nodes = useNodesStore()
const workspace = ssh.workspace()
const limitReached = ref(false)
const anchor = useTemplateRef<HTMLElement>('anchor')

const view = computed(() => ssh.view(props.nodeId))
const nameOf = (id: string) => {
  const node = nodes.findNode(id)
  return node ? displayName(node) : id
}
const others = computed(() => [...new Set(view.value.others.map(t => t.nodeId))].map(id => ({ id, name: nameOf(id) })))
const limitText = computed(() => limitReached.value && view.value.full
  ? `标签数量已满（${view.value.maxTabs}），无法为 ${nameOf(props.nodeId)} 新建终端。请先关闭不用的标签。`
  : '')

watch(() => props.nodeId, () => { limitReached.value = false })

async function openTerminal(newTab = false) {
  limitReached.value = !ssh.open(props.nodeId, { newTab })
  await nextTick()
  anchor.value?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
}

function onAction(action: SshAction) {
  switch (action.type) {
    case 'new-tab': return void openTerminal(true)
    case 'collapse': return ssh.setCollapsed(props.nodeId, action.value)
    case 'restore':
      limitReached.value = !ssh.restore(props.nodeId, action.sessionId)
      return
    case 'dismiss': return workspace.dismissHint(action.sessionId)
    case 'rename': return workspace.rename(action.id, action.name)
    case 'form': return workspace.showForm(action.id, action.mode)
    case 'submit': return workspace.submit(action.id, action.code)
    default: return workspace[action.type](action.id)
  }
}

defineExpose({ openTerminal })
</script>

<template>
  <div v-show="view.visible" ref="anchor">
    <SshWorkspace
      v-if="view.visible"
      :node-name="nameOf(nodeId)"
      :tabs="view.tabs"
      :active-id="view.activeId"
      :hints="view.hints"
      :others="others"
      :other-count="view.others.length"
      :collapsed="view.collapsed"
      :limit-text="limitText"
      :terminal-of="workspace.terminal"
      @action="onAction"
    />
  </div>
</template>
