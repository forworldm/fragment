export type Toggle = 'on' | 'off'
export type Layout = 'medium' | 'large' | 'list' | 'probe'
export type Mode = 'light' | 'dark' | 'auto'
export type Page = 'dashboard' | 'duty' | 'traffic' | 'stability' | 'worldmap' | 'billing' | 'detail'
export type Theme = 'ice' | 'rose' | 'white'
/** The palette family in use. Dark or light is a separate choice. */
export type Look = Theme | 'classic'
export type Link = 'opening' | 'live' | 'polling' | 'lost' | 'denied'
export const outage = { lost: '连接中断，正在重试', denied: '未授权（401）· 节点数据需要登录后查看' }
export type Coords = Record<string, [number, number]>
export type Limits = { cpu: number; ram: number; disk: number }
export interface Settings {
  site: string
  ui_skin: 'hud' | 'classic'
  hud_palette: Theme
  hero_style: 'big' | 'compact'
  boot_screen: 'session' | 'always' | 'off'
  hero_title: string
  hero_subtitle: string
  brand_sub: string
  default_mode: Mode
  brand_icon: 'symbol' | 'avatar' | 'none'
  core_crew: Toggle
  show_char: Toggle
  char_url: string
  char_awake_url: string
  bg_video: string
  bg_video_awake: string
  bg_video_opacity: number
  view_switch: Toggle
  default_view: Layout
  duty_room: Toggle
  home_scene: Toggle
  offline_joke: Toggle
  announce_text: string
  footer_text: string
  version_tag: string
  alert_cpu: number
  alert_ram: number
  alert_disk: number
  visual_effects: Toggle
  background_motion: Toggle
  node_coords: Coords
  target_coords: Coords
  echo_preset_targets: string[]
  echo_default_group: 'auto' | 'preset' | 'custom'
}
export const defaults: Settings = {
  site: 'NanoMuse',
  ui_skin: 'hud',
  hud_palette: 'ice',
  hero_style: 'big',
  boot_screen: 'session',
  hero_title: '',
  hero_subtitle: '静默观测，信号常在。',
  brand_sub: 'NANOMUSE · OBSERVATORY',
  default_mode: 'light',
  brand_icon: 'symbol',
  core_crew: 'off',
  show_char: 'on',
  char_url: '',
  char_awake_url: '',
  bg_video: '',
  bg_video_awake: '',
  bg_video_opacity: 1,
  view_switch: 'on',
  default_view: 'probe',
  duty_room: 'on',
  home_scene: 'on',
  offline_joke: 'on',
  announce_text: '',
  footer_text: '',
  version_tag: 'v2.2.0',
  alert_cpu: 80,
  alert_ram: 80,
  alert_disk: 90,
  visual_effects: 'on',
  background_motion: 'on',
  node_coords: {},
  target_coords: {},
  echo_preset_targets: [],
  echo_default_group: 'auto',
}
export const limits = (s: Settings): Limits => ({
  cpu: +s.alert_cpu || 80,
  ram: +s.alert_ram || 80,
  disk: +s.alert_disk || 90,
})
export const portrait = (s: Settings, open: boolean) =>
  (open && s.char_awake_url) || s.char_url || (open ? './char-awake-cutout.webp' : './char-sleep-cutout.webp')
export const detailLink = (id: string, ping = false) =>
  `#/detail/${encodeURIComponent(id)}${ping ? '?tab=ping' : ''}`
