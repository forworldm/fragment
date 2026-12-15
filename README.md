# Status 前端（Status Dashboard）

轻量级服务器探针监控前端：原生 ES Modules + [Reef](https://github.com/cferdinandi/reef)（响应式 DOM diff，已内置于 `web/js/vendor`）+ 自绘 SVG 图表。无框架、无运行时依赖，构建产物是纯静态文件。支持中文 / English 双语。

## 功能

- **总览（顶栏右侧）**：在线节点数 / 总数、全网合并实时下行 / 上行速率、传输状态（实时 WebSocket / HTTP 轮询自动降级与恢复）；顶栏下方为搜索框与「全部 / 在线 / 离线」筛选。
- **节点卡片**：在线协议栈状态、运行时长、地区与系统标签；CPU（负载窗口以悬浮提示显示，如“1分钟”）、内存、硬盘进度条；本周期（或本月）流量与套餐额度、近 2 小时流量、实时网速、磁盘读写；最多 3 个探测目标（带丢包分级色点，表头为「探测目标 / 延迟 / 丢包」）。
- **节点详情**：
  - 资源：CPU 分段着色进度条与带色点的分项图例（用户 / 系统 / IO 等待 / 被抢占）、内存 / 交换 / 硬盘、各窗口系统负载、进程与线程。
  - 速度与流量：实时网速与磁盘读写、多周期流量明细、套餐额度。
  - 实时延迟：多列目标布局，平均 / 最小–最大 / 抖动 / 次数 / 采样时间，超出 3 个的目标按需展开。
  - 连接：IPv4 / IPv6 的 TCP、UDP、TIME_WAIT、RAW。
  - 节点信息：左右对齐、虚线分隔，含付款周期与流量重置的下次时间。
- **历史曲线**：资源（使用率合并图、网络、连接、任务、各窗口负载）、网络延迟（延迟 + 最小–最大范围带 + 丢包）、流量（3 分钟 / 每日）；多图时间轴联动游标、键盘可操作；探测曲线默认加载前 3 个，其余由底部按钮展开。
- **主题与语言**：亮 / 暗主题（跟随系统，可手动切换并记忆）；中 / 英文切换（跟随浏览器语言，可手动切换并记忆）。

## 目录结构

```text
web/
├── index.html              页面骨架、首屏主题同步脚本
├── css/                    tokens / base / components / card / detail / history / chart
└── js/
    ├── main.js             入口：只负责装配
    ├── config.js           接口路径、阈值、展示数量等常量
    ├── i18n/               zh / en 词典与 t()（无外部依赖）
    ├── state/store.js      响应式状态（nodes / ui）
    ├── domain/             纯业务派生：node / resources / traffic / probes / overview
    ├── services/           stream（WS + 轮询）/ historyApi / queue（并发限流）
    ├── components/         page / card / detail / probes / parts（HTML 字符串模板）
    ├── history/            panel / loaders / probeCharts / tasks / series / chart / cursor / link / path / scale
    ├── ui/                 router / theme / lang / toolbar
    ├── utils/format.js     纯格式化
    └── vendor/reef.js
test/                       node:test 单元测试（domain、stream、historyApi、i18n、渲染）
```

依赖方向：`main → components / history / ui / services → domain / utils → i18n / config`。`domain` 只返回数据与编码，文案统一在组件层经 `t()` 翻译。

## 开发与构建

```bash
npm install            # 仅安装构建工具 Vite
cp .env.example .env   # VITE_DEV_API 为开发代理的上游地址
npm run dev            # http://localhost:3000，/api 代理到上游（含 WebSocket）
npm test               # 单元测试（Node 内置 test runner）
npm run build          # 产物位于 dist/，使用相对路径，可部署到任意目录
```

## 部署

`dist/` 是纯静态文件，需要由 Web 服务器同时提供静态资源与后端接口的反向代理：

| 前端请求 | 上游 |
|---|---|
| `GET /api/v1/nodes/stats` | 节点全量快照（HTTP 轮询兜底） |
| `GET /api/v1/nodes/{id}/history/...` | 历史曲线接口 |
| `WS /api/v1/nodes/stream` | 实时推送，需转发到上游 `/api/v1/nodes/stats` |

Nginx 示例：

```nginx
location / {
    root /srv/status/dist;
    try_files $uri /index.html;
}
location = /api/v1/nodes/stream {
    proxy_pass http://127.0.0.1:8080/api/v1/nodes/stats;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_read_timeout 120s;
}
location /api/ {
    proxy_pass http://127.0.0.1:8080;
}
```

未配置 WebSocket 转发时，前端会在约 4 秒后自动降级为 2 秒一次的 HTTP 轮询，并每 30 秒尝试恢复 WebSocket。

## 行为约定

- 节点在线状态由快照中 IPv4 / IPv6 探测结果推导（任一可达即在线）。
- 前端只使用快照与历史接口，不调用节点发现接口。
- 流量用量遵循“任一读数缺失则用量未知”；套餐周期回退到自然月时不套用套餐额度。
- 历史请求并发上限 4，切换节点 / 收起目标 / 离开详情页会取消未完成的请求。
- 新增文案时同步修改 `web/js/i18n/zh.js` 与 `en.js`，测试会校验两边 key 与占位符一致。
