import { useState } from 'react'
import type { Settings } from '../contract/site'
import type { Server } from '../contract/bling'
import { put, saved } from '../platform/storage'
import { useChoice } from './site'

export function useTargets(nodes: Server[], settings: Settings) {
  const names = [...new Set(nodes.flatMap((n) => n.status.ping_probes.map((p) => p.target)).filter(Boolean))]
  const defaults = settings.echo_preset_targets.filter((k) => names.includes(k))
  const [preset, choose] = useChoice<string>('echo-set', settings.echo_default_group)
  const [hidden, save] = useState(() => new Set(saved<string[]>('echo-hidden', [])))
  const group = defaults.length && preset !== 'custom' ? 'preset' : 'custom'
  const selected =
    group === 'preset'
      ? new Set(defaults)
      : hidden.size
        ? new Set(names.filter((name) => !hidden.has(name)))
        : undefined
  function change(name?: string) {
    const set = new Set(hidden)
    if (name == null) set.clear()
    else if (set.has(name)) set.delete(name)
    else set.add(name)
    put('echo-hidden', JSON.stringify([...set]))
    save(set)
  }
  return { names, defaults, group, choose, change, selected }
}
