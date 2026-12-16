import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { FilterAxis, StatusFilter } from '../domain/overview.ts'

/** Keeps HomeView filter, search, and layout choices alive across route navigation. */
export const useHomeFilterStore = defineStore('homeFilter', () => {
  const axis = ref<FilterAxis>('tag')
  const selected = ref<string | null>(null)
  const statusFilter = ref<StatusFilter>('all')
  const query = ref('')
  const layout = ref<'grid' | 'list' | null>(null)

  return { axis, selected, statusFilter, query, layout }
})
