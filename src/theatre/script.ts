export type MomentKind =
  'offline' | 'recover' | 'reboot' | 'spike' | 'call' | 'idle' | 'loss' | 'traffic' | 'expiry' | 'century'

export interface Moment {
  title: string
  hint: string
  line: string
}

export const MOMENTS: Record<MomentKind, Moment> = {
  offline: { title: '趴桌睡着', hint: '节点掉线', line: '……zZ' },
  recover: { title: '揉眼归队', hint: '节点恢复在线', line: '我回来了！' },
  reboot: { title: '重启头晕', hint: '运行时长清零', line: '刚重启，头有点晕。' },
  spike: { title: '来活了', hint: 'CPU 越过告警阈值', line: '来活了！' },
  call: { title: '领导来电', hint: '高负载持续一分钟', line: '又来电话了，烦不烦。' },
  idle: { title: '带薪摸鱼', hint: 'CPU 低于 5% 超过 10 分钟', line: '摸会儿鱼，就一会儿。' },
  loss: { title: '拍路由器', hint: '拨测丢包', line: '网又卡了……' },
  traffic: { title: '流量见底', hint: '流量配额用掉 90%', line: '流量要省着用了。' },
  expiry: { title: '房租快到期', hint: '7 天内到期', line: '房租快到期了！' },
  century: { title: '入职一百天', hint: '连续运行满 100 天', line: '入职一百天啦！' },
}
