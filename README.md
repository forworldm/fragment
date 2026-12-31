# Bling · Theme-Pixel

将 [Gongsc/Theme-Pixel](https://github.com/Gongsc/Theme-Pixel) 的 8-bit 复古像素风视觉设计、页面结构、交互逻辑与动画体验，完整移植并适配到 **Bling 前端 API** 与数据语义的**独立可部署纯静态前端项目**（Vue 3 + TypeScript + Vite，非 Next.js）。

## 特性与 Bling 语义适配

- **保留 Theme-Pixel 视觉与交互**：奶油白 / 暗夜双配色、3px 黑框硬阴影、固定视口云端机房浮岛与山谷动态像素背景（支持关闭与 `prefers-reduced-motion`）、像素守卫、在线爱心墙、运行经验 `LV.XX` 与 `≥24H / ≥72H / ≥7D` 徽章、21 种像素化 OS Logo、24×18 像素国旗（支持 ISO 码、国旗 Emoji 与常见中英文地区名）、Canvas 逐像素阶梯折线图与棋盘格抖动填充、卡片 / 可排序列表双视图、自托管 Silkscreen 与 Fusion Pixel 12px 字体（无第三方外部请求）。
- **节点标识与缓存规则**：
  - 使用非空字符串 `id` 作为唯一键，路径参数各自**仅调用一次** `encodeURIComponent`（`a/b` → `a%2Fb`，`a%2Fb` → `a%252Fb`，`+` 保留）。
  - 使用 Hash 路由（`#/node/<encoded>`，同时兼容 `#node/<encoded>`）配合 Vite `base: './'`，可部署到任意根路径或子路径，并避免反代折叠 `%2F`。
  - 仅由全量快照（`GET /api/v1/nodes/stats` 或未限范围 WS）与节点发现（`GET /api/v1/nodes`）移除已注销节点；单节点快照（`GET /api/v1/nodes/stats/{node_id}`）与按节点订阅消息只更新对应节点缓存。
  - 展示名缺失时回退到 `id`；重名节点自动附带 `#id` 区分。
- **实时传输**：
  - 首屏立即请求一次 `GET /api/v1/nodes/stats` 避免等待握手超时，同时尝试 WebSocket（`wsPath: "auto"` 依次尝试 `/api/v1/nodes/stream` 与 `/api/v1/nodes/stats`，兼容 Nginx 转发与直连 Bling）。
  - 页面切到后台时通过 WS 发送 `{"command":"stop"}`，回到前台发送 `{"command":"start"}`；WS 不可用时自动降级为 HTTP 轮询（`POLL`）并定时重试恢复。
  - `src/services/stream.ts` 同时封装了 `?stopped=1` 与 `subscribe` / `unsubscribe` / `stop` / `start` 订阅协议（通过回调与 Pinia 状态层 `src/stores/nodes.ts` 解耦）。
- **在线状态与元数据**：
  - 由 `ip_probe.ipv4/ipv6.online` 推导协议栈状态（`V4+V6` / `IPv4` / `IPv6` / `OFFLINE`），并在两项均为 `null` 时结合 `GET /api/v1/nodes` 的 `online` 判定；严格区分 `metadata.region`（配置地区）与 `ip_probe.*.reported_region`（IP 探测地区，回退时以虚线边框标注）。
  - 首页支持按 `metadata.tags`（默认）、`region`、`provider` 三个维度分组筛选，以及 `全部 / 仅在线 / 仅离线` 状态过滤；`metadata.custom` 以虚线标签展示。
  - 不包含 Bling 不存在的后台入口、私有备注、`arch`、`agent_version` 等字段。
- **网站登录**：顶栏钥匙按钮，支持查看会话有效期、退出当前会话 / 全部会话。登录完全由用户主动触发：任何 `401` 都不会弹出登录框。
- **WebSSH（协议 v2）**：节点详情页 Hero 正下方。节点 TOTP 验证、最多 8 个标签页、双击或 F2 重命名、OSC 标题、断线自动重连（恢复令牌 + 输出游标）、令牌失效后输入 TOTP 接管、刷新页面后从「存档」恢复、结束会话二次确认、离开页面提醒。
  - 令牌、验证码、密码、终端输出从不写入 `localStorage`；仅保存会话 ID、标签名与时间（键 `bling-pixel-ssh-recovery`，24 小时）。
  - `auth` / `ssh` 路径由 `apiBase` 去掉末尾 `/nodes` 推导，子路径部署无需额外配置。
- **严格空值与流量/周期语义**：
  - 所有可选采集值缺失（`null`）均显示 `—` 与虚线空条，绝不误作 `0`。
  - 周期流量按 `traffic.total - snapshots.*.*` 计算；支持 `sum` / `max` / `tx` / `rx` 四种计费口径。当套餐周期为 `quarterly` / `semi_annual` / `one_time` 或缺少对应计费快照时，回退展示自然月流量且**不套用**套餐额度进度条。
  - 付款到期与流量重置时刻严格按 `UTC 零点 - offset_ms`（月末截断、不叠加 `metadata.timezone_offset_ms`、到达该毫秒即进入新周期）计算，到期提醒区分自动续费 / 手动续费 / 一次性已到期。
  - 实时探测仅在 `ping_count - loss_count > 0` 时计算平均延迟，`ping_count === 0` 时丢包率为未知；`latency_variance_ms2` 开方标注为标准差 `σ`。
- **完整覆盖 Bling 全部 6 个历史接口**（严格按 `meta.from_ms` / `meta.to_ms` 绘图，保留缺失桶空缺，并发上限 4，切页/隐藏自动 `AbortController` 取消）：
  1. `history/availability`（14D / 30D / 60D / 90D）：像素日历方块条，明确说明 `null` 同时代表无观测或在线时长为 0 且不计入均值。
  2. `history/traffic`（1H / 6H / 24H / 3D，固定 180 秒桶，不传 `resolution_s`）：**流量趋势图**，支持 `曲线 / 柱状 / 累计` 切换与区间收发汇总。
  3. `history/traffic/days`（7D / 30D / 90D / 1Y，节点日历日，不传 `resolution_s`）：**每日流量图**，支持 `柱状 / 曲线 / 累计` 切换。
  4. `history/resources`（1H / 6H / 24H @ 60s，7D / 30D / 60D @ 3600s）：CPU / 内存 / 磁盘（均为 `%`）、网络速率、连接数（支持 `合并` / `分栈 v4/v6`）、进程与线程（`TASKS`），支持跨图联动游标与键盘方向键检视。
  5. `history/load`：按节点快照 `status.resources.load[].period_ms` 动态请求各精确窗口并合并绘制。
  6. `history/probes/{target_name}`：支持 `合并对比`（单击显隐、双击独显、`ALL` 恢复、共用 0–100% 丢包率图、可选最小–最大抖动范围带）与 `逐线路`（延迟+范围带+丢包副图）；超过 4 条按需展开；新目标 `404` 单独标记「尚无历史」；历史关闭 `503 storage_unavailable` 时优雅降级，卡片延迟条自动回退为实时 `min–avg–max` 范围条。
  - 仅非自动加载（首次加载、切换节点/范围、手动点击「刷新历史」）显示骨架屏；60 秒定时刷新与页面可见性恢复采用静默刷新，保留当前图表与数据（不清空、不显示骨架屏），仅以无悬停文案的像素方块表示状态（蓝色闪烁为加载中，黄色为刷新失败），加载完成后像素方块消失，常态与刷新前外观一致。
  - 首次加载失败且无数据可显示时保留原有错误文字提示；已有数据时刷新失败保留旧数据，且共享联动游标的资源、负载与探测图表统一对齐到最新数据的坐标轴，新轴缺失处留空、超出新轴的旧数据截断不显示。
- **错误处理**：先检查 HTTP 状态码与 `Content-Type` 再解析 JSON，完整解析 `application/problem+json` 错误码并安全处理 `403` 空响应体。

## 历史图表偏好

节点详情页会在当前浏览器记住历史分类、两类流量图各自的曲线/柱状/累计模式、连接数合并/分栈、探测合并对比/逐线路、合并图范围带，以及四组时间范围。偏好在同一 origin 下跨节点共享，离开详情页或刷新后恢复；图例显隐、加载更多和游标仍是临时状态。

历史选择单独保存在 `bling-pixel-history-prefs-v1`，不纳入 `config.json` 的导入导出。用户已经选择的历史范围优先于设置面板中的默认范围；未选择的范围继续使用当前有效配置。点击历史分类旁的「恢复历史默认」可清除历史选择，立即使用当前默认值；设置面板的「恢复默认」仍只重置原配置偏好。存储不可用时，选择在当前页面会话中仍可使用。

## 开发与构建

需要 Node.js `>= 22.12.0`：

```bash
npm install
cp .env.example .env   # 设置 VITE_DEV_API 指向你的 Bling 服务
npm run dev            # 启动本地开发服务器 (http://127.0.0.1:5173)
npm test               # 运行 Node 内置单元测试（含架构边界与无环校验）
npm run check:deps     # 使用 dependency-cruiser 校验模块依赖图与分层约束
npm run typecheck      # 仅运行 vue-tsc 类型检查
npm run build          # vue-tsc 类型检查并构建纯静态产物到 dist/
npm run mock           # 本地模拟后端 http://127.0.0.1:8080（账号 admin / example-password，需先 build）
                       # 可传 -- --port=8081 --auth=none|web|all；模拟 shell 支持 help、colors、clear
                       # MOCK_AUTH_MODE=none|web|all；TOTP：curl -X POST http://127.0.0.1:8080/__test/totp
npx playwright install --with-deps chromium   # 首次运行 e2e 前安装无头浏览器
npm run test:e2e       # 构建并运行 Playwright 端到端测试
npm run preview        # 本地预览 dist/
```

## 目录与架构

项目采用 7 层严格单向依赖架构（`main/app → views → components` 与 `composables → stores → services / presentation / chart → domain / utils / platform → config / types`），使用 Pinia 管理应用状态，`components/` 为纯展示层（不直接依赖 `stores` / `services` / `composables`）。完整模块职责清单与依赖图见 [ARCHITECTURE.md](./ARCHITECTURE.md)。

## 运行时配置（`dist/config.json`）

构建后可直接修改 `dist/config.json`（无需重新打包），也可在页面右上角「设置」中调整本地显示偏好并一键导出 `config.json`：

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `siteName` | `"Bling · 像素探针"` | 顶栏与页面标题 |
| `logoUrl` | `""` | 自定义顶栏 Logo，留空回退至内置图标 |
| `apiBase` | `"/api/v1/nodes"` | Bling 节点接口基础路径 |
| `wsPath` | `"auto"` | `"auto"`（先 `/stream` 后 `/stats`）、`"off"`（仅轮询）或自定义路径 |
| `pollIntervalMs` | `2000` | HTTP 轮询间隔（1000–60000 ms） |
| `defaultTheme` | `"system"` | `"system"` / `"light"` / `"dark"` |
| `cardLayout` | `"grid"` | `"grid"` / `"list"` |
| `animatedBackground` | `true` | 是否启用像素世界背景动画 |
| `pixelFont` | `true` | 是否加载中文 Fusion Pixel 12px 字体 |
| `notice` | `""` | 首页顶部纯文本公告 |
| `showSummary` | `true` | 是否显示首页概览 |
| `expiryReminderDays` | `7` | 到期提醒天数（0–365，0 关闭） |
| `showPrice` | `true` | 是否显示价格与付费周期 |
| `hideOffline` | `false` | 是否隐藏离线节点 |
| `showPing` | `true` | 是否在卡片与列表显示探测延迟 |
| `showPingSparkline` | `true` | 是否为卡片拉取近 1 小时 24 格延迟像素条（遇 503 自动熔断） |
| `pingProbes` | `3` | 卡片最多显示的探测目标数（1–6） |
| `pingNames` | `""` | 逗号分隔的优先显示探测目标名称 |
| `defaultRange` | `"6"` | 资源/负载/探测默认范围（小时：`1/6/24/168/720/1440`） |
| `defaultTrafficRange` | `"24"` | 3 分钟流量趋势默认范围（小时：`1/6/24/72`） |
| `defaultDailyTrafficRange` | `"720"` | 每日流量默认范围（小时：`168/720/2160/8760`） |
| `defaultAvailabilityDays` | `30` | 在线可用率默认天数（`14/30/60/90`） |

## Nginx 部署示例

```nginx
server {
    listen 80;
    root /srv/bling-pixel/dist;
    index index.html;

    location / {
        try_files $uri $uri/ /index.html;
    }

    location = /api/v1/nodes/stream {
        proxy_pass http://127.0.0.1:8080/api/v1/nodes/stats;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 120s;
    }

    # WebSSH：需要转发 Upgrade 头，并保留 Host 以通过 Origin 校验
    location ~ ^/api/v1/nodes/[^/]+/ssh$ {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Host $http_host;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 1h;
    }

    # 注意：proxy_pass 末尾不要加 URI 路径，避免 Nginx 解码并折叠节点 ID 中的 %2F
    location /api/ {
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $http_host;   # 登录接口校验 Origin 与 Host
    }
}
```

> **避坑提示**：如果你使用了 `upstream` + `keepalive`，并且为 `/api/` 开启了 `proxy_http_version 2`，**务必为 WebSocket（`proxy_http_version 1.1`）单独定义一个 `upstream`**，不要与 HTTP/2 接口共用同一个 `upstream`。否则 Nginx 可能在同一个 keepalive 连接池里把 HTTP/1.1 的 WebSocket 握手复用进 HTTP/2 上游连接，导致首连异常断连（在 Cloudflare 后常表现为刷新后首次 WebSocket 返回 `520`）。详见 [nginx/nginx#1716](https://github.com/nginx/nginx/issues/1716)。

## 许可与致谢

MIT License。视觉设计、像素世界插画与基础组件移植自 [Gongsc/Theme-Pixel](https://github.com/Gongsc/Theme-Pixel)（MIT）；Bling 前端语义参考 [forworldm/fragment](https://github.com/forworldm/fragment/tree/status2)。字体 Silkscreen 与 Fusion Pixel 遵循 SIL OFL 1.1；国旗来自 `flag-icons`（MIT）；OS 图标许可详见 `public/licenses/`。
