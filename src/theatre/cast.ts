import type { Server } from '../contract/bling'
import { groupOf } from '../domain/signal'
import { put, saved } from '../platform/storage'
import { CHARACTERS } from './characters'

const roles = new Map(CHARACTERS.map((person) => [person.key, person]))
const storageKey = 'duty-cast'
const choices = new Map(
  Object.entries(saved<Record<string, string>>(storageKey, {})).filter(([, key]) => roles.has(key)),
)
const save = () => put(storageKey, JSON.stringify(Object.fromEntries(choices)))

export function seedOf(key: string) {
  let number = 2166136261
  for (let i = 0; i < key.length; i++) number = Math.imul(number ^ key.charCodeAt(i), 16777619)
  return number >>> 0
}
export const characterOf = (id: string) =>
  roles.get(choices.get(id) ?? '') ?? CHARACTERS[seedOf(id) % CHARACTERS.length]
export function changeRole(id: string, key: string) {
  if (roles.has(key)) {
    choices.set(id, key)
    save()
  }
}
export function assign(nodes: Server[]) {
  const counts = new Map<string, number>(),
    local = new Map<string, number>()
  function register(n: Server, role: string) {
    const index = JSON.stringify([groupOf(n), role])
    counts.set(role, 1 + (counts.get(role) ?? 0))
    local.set(index, 1 + (local.get(index) ?? 0))
  }
  const unassigned = nodes.filter((n) => {
    const role = choices.get(n.id)
    if (role) register(n, role)
    return !role
  })
  for (const n of unassigned) {
    const start = seedOf(n.id) % CHARACTERS.length
    const score = (k: string) => (local.get(JSON.stringify([groupOf(n), k])) ?? 0) * 1000 + (counts.get(k) ?? 0)
    const best = [...CHARACTERS.slice(start), ...CHARACTERS.slice(0, start)].sort(
      (a, b) => score(a.key) - score(b.key),
    )[0]
    choices.set(n.id, best.key)
    register(n, best.key)
  }
  if (unassigned.length) save()
}
