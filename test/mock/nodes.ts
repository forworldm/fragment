/** Snapshot fixture for the mock server. */
export function makeNode(id: string, name: string) {
  return {
    id,
    client_timestamp: 1797249599000,
    metadata: {
      name,
      provider: 'Example Cloud',
      order: 1,
      custom: null,
      region: 'Singapore',
      timezone_offset_ms: 28800000,
      tags: ['edge'],
    },
    service_plan: { payment: null, traffic: null },
    host: {
      platform: { os: 'Debian 12', kernel: '6.8.0', virtualization: 'kvm', boot_time: 1797163199000 },
      cpu: { model: 'AMD EPYC 7763', logical_cores: 4 },
      memory: { total_bytes: 4096 },
      swap: { total_bytes: 0 },
      disk: { total_bytes: 10000 },
    },
    status: {
      resources: {
        cpu: { total_pct: 12.5, user_pct: 8, system_pct: 4, iowait_pct: 0.5, steal_pct: 0 },
        load: [{ period_ms: 300000, value: 0.4 }, { period_ms: 60000, value: 0.8 }],
        memory: { used_bytes: 1024 },
        swap: { used_bytes: 0 },
        disk: { used_bytes: 5000, read_rate: 100, write_rate: 200 },
        tasks: { processes: 50, threads: 120 },
      },
      network: {
        ip_probe: {
          ipv4: { source: 'ipinfo' as const, address: null, reported_region: 'SG', online: true },
          ipv6: { source: 'ipinfo' as const, address: null, reported_region: 'SG', online: true },
        },
        snapshots: {
          calendar: { day: { rx: 900, tx: 400 }, month: { rx: 500, tx: 200 }, year: { rx: 100, tx: 50 } },
          billing: { daily: { rx: 850, tx: 380 }, monthly: { rx: 600, tx: 300 }, annual: { rx: 200, tx: 100 } },
        },
        traffic: {
          rate: { rx: 1024, tx: 512 },
          total: { rx: 1000, tx: 500 },
          recent: { rx: 100, tx: 50 },
        },
      },
      connections: {
        ipv4: { tcp: 10, udp: null, time_wait: 2, raw: 0 },
        ipv6: { tcp: 5, udp: null, time_wait: null, raw: 0 },
      },
      ping_probes: [],
    },
      }
}
