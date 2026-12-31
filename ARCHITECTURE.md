# Bling · Theme-Pixel (`pixel2`) 架构重构设计

本文档记录 `pixel2` 分支（基线 `a1cff19`）在参照 `status2` 分支（`2af441c`）模块边界原则后的**现状诊断**、**目标模块与职责定义**、**严格模块依赖图（DAG）**以及**自动化约束机制**。

> **约束前提**：本次为纯架构重构，不做任何功能性变更。页面布局、DOM 语义、交互体验、卡片内容、功能集合、Bling API 契约（含 `a/b` vs `a%2Fb` 单次编码、空值语义、周期 `offset_ms`、WS 订阅协议）、`localStorage` 键名（`theme`、`bling-pixel-prefs-v1`）、`config.json` 格式与全部像素动画效果在重构前后保持一致。

---

## 1. 重构前现状与依赖诊断（`pixel2@a1cff19`）

重构前 `src/` 共 47 个代码文件（8,984 行，不含 `styles/pixel.css` 274 行），沿用了上游项目的扁平目录（`api/`、`domain/`、`lib/`、`components/`、`views/`），在适配 Bling 全部实时与 6 类历史接口后出现了严重的**多职责模块**与**反向/循环耦合**。

### 1.1 现状模块级依赖边（实测）

| 依赖方向 | 边数（含纯类型） | 问题定性 |
| --- | ---: | --- |
| `api → domain` | 5（0 type-only） | **违规**：传输层直接依赖领域计算（`stream.ts`、`pingSpark.ts`） |
| `domain → api` | 5（5 type-only） | **循环**：与 `api → domain` 形成 `api ↔ domain` 双向依赖 |
| `lib → api` | 3（1 type-only） | **倒置**：工具层依赖配置/API 单例（`theme.ts`、`config-transfer.ts`、`table-sort.ts`） |
| `lib → domain` | 4（1 type-only） | **倒置**：`lib/table-sort.ts` 实为领域排序逻辑 |
| `components → api` | 13（8 type-only） | **越层**：5 处运行时直连单例（`Summary`、`PixelBackdrop`、`ExpiryReminder`、`ThemeSettingsModal`、`PingRows`） |
| `components → lib → api` | 传递耦合 | **隐式耦合**：`PixelChart.vue` 依赖全局 `lib/theme.ts`，间接耦合 `api/config.ts` |
| `views → api` | 9（2 type-only） | **越层**：视图层直接管理 `AbortController`、HTTP 请求与传输单例 |

对比参考分支 `status2@2af441c`（34 个 JS 文件，2,949 行）：`services` 仅依赖 `config`（通过回调向 `main.js` 推送快照与状态），`domain` 仅依赖 `config`（只返回数据与编码，不含样式与文案），`components` 仅依赖 `config / domain / i18n / utils`，全程严格单向无环。

### 1.2 主要多职责模块与隐式耦合

1. **`src/views/NodeView.vue`（1,768 行，占全仓源码近 20%）**
   同时承担：单节点快照拉取、实时指标与节点信息派生、5 组重复的 `AbortController + loading + error` 历史加载器、60s 定时刷新与 `visibilitychange` 生命周期、全部图表序列构建与坐标格式化、探测图例显隐/独显状态、Hero/流量明细/连接数/实时探测/4 类历史面板模板及 350+ 行样式。
2. **`src/api/stream.ts`（466 行）**
   同时承担：Vue 全局响应式状态、响应结构校验、节点缓存合并规则（全量/局部/发现）、与 `HomeView` 分组维度耦合的 `scopeKeysForNode` 与 `speedHistory` 滚动汇总、HTTP 接口（`fetchSingleNode` / `refreshDiscovery` / `fetchFullOnce`）、WebSocket 多候选降级与 `subscribe/unsubscribe/stop/start` 协议、全局单例及 `visibilitychange` 监听。此外 `scopeKeysForNode` 与 `HomeView.vue` 的 `valuesFor` 重复实现了标签/地区/服务商分组规则。
3. **`src/api/config.ts`（174 行）**
   混杂配置 Schema/默认值/校验、`./config.json` 与 `window.__BLING_PIXEL_CONFIG__` 读取、`localStorage` 持久化、Vue 响应式单例与 `normalizedApiBase()`；导致 `api/history.ts` 与 `api/stream.ts` 隐式依赖全局状态。
4. **`src/api/pingSpark.ts`（124 行）**
   位于 `api/` 目录，却实际是包含 `onMounted` / `onBeforeUnmount` / `watch` 的 Vue Composable + 引用计数调度器 + 503 熔断器 + 全局缓存 + 数据模型（`SparkEntry` / `sparkKey`）。
5. **`src/api/history.ts`（194 行）与 `src/api/client.ts`（114 行）**
   `history.ts` 混杂 UI 时间范围预设、时间常量（`DAY_MS` 在 3 处重复定义）、全局 `normalizedApiBase()` 与接口请求；`client.ts` 将 HTTP 错误解析与中文 UI 错误文案硬编码在一起。
6. **`src/domain/traffic.ts`（348 行）与 `domain/probes.ts`、`domain/node.ts`**
   `traffic.ts` 混杂流量计算与付款/重置周期及到期提醒；`probes.ts` 的 `latencyColor()` 直接返回 CSS `var(--green)`；`node.ts` / `traffic.ts` 内嵌了展示层中文文案。
7. **`src/lib/` 职责大杂烩**
   混合纯格式化、领域枚举文案、图表刻度数学（`format.ts`）、领域排序（`table-sort.ts`）、领域运行等级（`runtime.ts`）、配置导入导出（`config-transfer.ts`）、带**导入期副作用**（`matchMedia` + `addEventListener`）的响应式主题状态（`theme.ts`）以及 DOM 字体注册（`fonts.ts`）。
8. **`src/components/PixelChart.vue`（536 行）与扁平 `components/`（23 个文件）**
   `PixelChart` 混杂 Canvas 2D 逐像素光栅化、坐标域/二分查找、指针与键盘交互、ResizeObserver 与全局 `dark` 状态；`PixelFlag` 与 `PixelOsLogo` 重复实现 Canvas SVG 像素化缓存；`ThemeSettingsModal` 直接操作全局配置与 `loadFonts()`；装饰性 `PixelBackdrop` 直接读取 `api/config`；`Summary` 直接读取 `api/stream`；`ExpiryReminder` 直接读取 `api/config`。
9. **`src/views/HomeView.vue`（287 行）、`src/App.vue`（214 行）、`src/router.ts`**
   `HomeView` 用模块级 `<script>` 裸 `ref` 跨路由保留筛选状态，并内嵌分组/过滤逻辑；`App.vue` 混杂启动编排、顶栏 UI 与未加 `scoped` 的全局 `.wrap` 样式；`router.ts` 在模块导入期直接执行 `window.location.replace()`。

---

## 2. 重构后分层与模块职责定义

采用 **7 层严格单向依赖架构（L0 → L6）**，并引入 Vue 3 官方状态管理库 **Pinia**（消除散落的模块级可变单例，支持实例隔离与单元测试）与 **dependency-cruiser**（静态强制校验依赖边界与无环性）。

```text
src/
├── types/                  [L0] 纯协议与共享 DTO 类型（零运行时、零依赖）
├── config/                 [L0] 常量、历史范围规格、配置 Schema 与导入导出（纯函数）
├── utils/                  [L1] 通用纯格式化、日期时间、地区码与 OS 图标匹配
├── domain/                 [L1] 纯 Bling 领域规则与派生（无 Vue/DOM/IO/CSS/UI 文案）
├── platform/               [L1] 浏览器原生 API 薄适配层（无 Vue、无业务）
├── services/               [L2] 框架无关 I/O 与传输层（无 Vue/Store/Domain/UI 文案，显式传参+回调）
├── chart/                  [L2] 纯 8-bit 图表引擎（类型、刻度、Canvas 光栅化、像素条分配）
├── presentation/           [L2] 展示映射与视图模型构建（错误文案、标签、色板、详情/图表 VM）
├── stores/                 [L3] Pinia 响应式状态容器（config / theme / nodes / homeFilter / pingSpark / historyPreferences）
├── composables/            [L3] Vue 生命周期与异步编排 Hook（可取消任务、单节点、历史、Sparkline）
├── components/             [L4] 纯展示组件（严禁依赖 stores / services / composables）
│   ├── pixel/              基础像素图元（Icon / Bar / Guardian / Flag / OsLogo）
│   ├── world/              像素世界动态背景（Backdrop / Cloud / Foliage / Outpost / Valley）
│   ├── chart/              数据可视化（PixelChart / PixelAvailability）
│   ├── common/             通用片段（Notice / GroupTabs / NodeTags）
│   ├── home/               首页组件（SummaryPanel / ExpiryReminder / RuntimeMilestones / HomeToolbar / NodeCard / NodeTable / PingRows）
│   ├── detail/             详情实时区（NodeHero / NodeTrafficBreakdown / NodeSocketsPanel / NodeLiveProbes）
│   ├── history/            详情历史区（HistorySectionTabs / AvailabilitySection / TrafficHistorySection / ResourceHistorySection / ProbeHistorySection / ProbeSplitList / HistoryStatusDot）
│   └── layout/             应用外壳组件（AppHeader / ThemeSettingsModal）
├── views/                  [L5] 路由级容器页（HomeView / NodeView，连接 stores/composables 与组件）
├── app/                    [L6] 应用装配（App.vue / bootstrap.ts / router.ts）
├── styles/                 样式分层（tokens / base / primitives / pixel / detail）
└── main.ts                 [L6] 唯一入口：归一化旧 hash、装配 Pinia 与 Router、挂载 #app
```

### 2.1 各模块职责清单

| 层级 | 模块路径 | 单一职责 | 禁止包含 |
| --- | --- | --- | --- |
| L0 | `types/api.ts` | Bling 快照、发现、6 类历史响应、`problem+json`、WS 命令、`ApiErrorInfo`、`TransportState` 纯类型 | 运行时代码、任何外部导入 |
| L0 | `config/constants.ts` | 集中定义时间单位、传输超时/退避、并发与刷新间隔、阈值、展示上限、存储键名 | 业务逻辑、副作用 |
| L0 | `config/history.ts` | 服务端最大跨度 `MAX_SPAN_MS`、4 组时间范围预设、`resolutionForSpan`、`makeRange` | HTTP 请求、响应式状态 |
| L0 | `config/historyPreferences.ts` | 历史展示选项枚举常量（类型与校验器唯一来源）、逐字段校验、默认值与显式偏好合并 | Vue、DOM、存储、上层模块 |
| L0 | `config/schema.ts` | `SiteConfig` / `LocalConfig` 定义、字段元数据、校验、`pickValidConfig`、差异计算与裁剪 | `fetch`、`localStorage`、Vue |
| L0 | `config/transfer.ts` | `config.json` 导出序列化与导入校验解析（兼容纯对象与包装格式） | DOM 下载、FileReader、Vue |
| L1 | `utils/format.ts` | 字节、MiB、配对、速率、百分比、负载、延迟、丢包、时长、相对时间、时区、货币、OS/CPU 名称清洗 | 领域枚举文案、图表刻度、DOM |
| L1 | `utils/datetime.ts` | 本地/UTC 日期时间格式化与图表时钟标签格式化 | 业务状态、DOM |
| L1 | `utils/region.ts` | 自由文本地区（ISO-2/3、国旗 Emoji、中英文名）→ ISO 3166-1 alpha-2 | DOM、静态资源 |
| L1 | `utils/osLogo.ts` | OS 名称 → 图标 ID 与名称匹配 | DOM、静态资源 |
| L1 | `domain/node.ts` | 节点展示名、在线与协议栈编码、地区来源判定、运行时长、参考时钟、重名集合、搜索匹配、标签提取 | 中文展示文案、CSS、Vue、IO |
| L1 | `domain/cache.ts` | 节点缓存不变量：全量去重替换、局部仅更新不驱逐、发现列表对齐驱逐 | Vue、网络请求 |
| L1 | `domain/resources.ts` | CPU 分项、负载窗口排序去重、内存/交换/磁盘用量、磁盘 IO、网速、任务数、连接数求和 | 文案、CSS、Vue、IO |
| L1 | `domain/traffic.ts` | 周期差值（空值未知）、4 种计费口径、主周期与自然月回退（不误套额度）、多周期明细、跨节点汇总 | 周期日期推算、付款提醒、文案 |
| L1 | `domain/cycle.ts` | `MMDD/YYMMDD/YYYYMMDD` 解析、`UTC 00:00 - offset_ms` 与月末截断、下次周期时刻、付款状态与到期提醒 | 流量计算、文案、DOM |
| L1 | `domain/probes.ts` | 探测统计（`ping_count=0` / 全丢包语义）、丢包/延迟等级编码、目标去重、按配置筛选、数量归一化 | CSS `var(...)`、IO |
| L1 | `domain/runtime.ts` | 本次启动运行经验等级（`LV.XX`）与 `≥24H/72H/7D` 里程碑计数 | DOM、Vue |
| L1 | `domain/overview.ts` | 分组维度提取（唯一事实源）、`scopeKey`、分组标签统计、筛选与离线沉底、总览汇总、滚动速率采样 | Vue、IO、文案 |
| L1 | `domain/sort.ts` | 节点列表多列稳定排序（空值与离线置底） | Vue、DOM |
| L1 | `domain/series.ts` | 稀疏时间桶与节点日历日对齐（保留缺口）、仅观测值累计、Sparkline 24 格分桶与 `SparkEntry`/`sparkKey`、可用率统计与分级 | Vue、IO、Canvas |
| L1 | `platform/storage.ts` | 安全的 `localStorage` 读写删封装（兼容隐私模式与无浏览器环境） | 业务键名、Vue |
| L1 | `platform/fonts.ts` | 自托管 Silkscreen / Fusion Pixel `FontFace` 按需注册与 `.system-font` 切换 | 配置读取、Vue |
| L1 | `platform/themeDom.ts` | 系统暗色偏好读取/订阅（显式调用，无导入副作用）与 `:root.dark` 切换 | `localStorage`、Vue |
| L1 | `platform/observers.ts` | `ResizeObserver`、`:root` class `MutationObserver`、`visibilitychange`、浮层关闭监听与视口坐标裁剪 | Vue、业务状态 |
| L1 | `platform/download.ts` | 浏览器文本文件 Blob 下载触发 | 业务序列化 |
| L1 | `platform/rasterize.ts` | 通用带缓存的 SVG/图片 → 像素化 Canvas DataURL 光栅器（支持 `stretch` / `contain`） | 具体图标列表、Vue |
| L2 | `services/errors.ts` | 结构化 `BlingApiError`（含 `status/code/parameter/title`）与 `isAbortError` | 中文 UI 文案 |
| L2 | `services/http.ts` | `normalizeApiBase`、单次 `encodeURIComponent` URL 拼接、`Content-Type` 检查、`problem+json` 与 403 空体解析 | 全局配置单例、UI 文案 |
| L2 | `services/queue.ts` | 支持 `AbortSignal` 即时出队的 FIFO 并发限流队列 | 任何业务或网络依赖 |
| L2 | `services/configApi.ts` | 拉取 `./config.json` 与读取 `window.__BLING_PIXEL_CONFIG__` 并校验 | `localStorage`、Vue |
| L2 | `services/nodesApi.ts` | 快照/发现结构校验及全量快照、单节点快照、节点发现 HTTP 请求 | 缓存状态、Vue、Domain |
| L2 | `services/historyApi.ts` | 共享并发上限 4 的 6 类历史接口客户端（显式传入 `apiBase` 或 getter）与响应信封校验 | 全局配置单例、UI 预设、Vue |
| L2 | `services/stream.ts` | `createNodeStream`：WS 候选降级、HTTP 轮询回退、退避重连、周期发现、可见性暂停与节点订阅协议（纯回调输出） | Vue、Pinia、Domain、缓存 |
| L2 | `chart/types.ts` | 图表 `Series`、`ChartBand`、`ChartMode`、`ChartDrawOptions`、`BarSegment` 类型 | 运行时依赖 |
| L2 | `chart/scale.ts` | `timeTicks`、`axisTop`、坐标域、断线阈值、二分最近点、XY 轴刻度投影与悬停位置 | DOM、Vue |
| L2 | `chart/renderer.ts` | Canvas 2D 逐像素绘制（网格线、抖动范围带、分组/堆叠柱状、阶梯折线与棋盘格填充） | Vue、主题 Store |
| L2 | `chart/bar.ts` | 像素进度条最大余数法分段着色计算 | Vue、DOM |
| L2 | `presentation/errors.ts` | `ApiErrorInfo` / 未知异常 → 中文错误提示文案（与重构前逐字一致） | `services/` 导入、IO |
| L2 | `presentation/labels.ts` | 领域编码 → 中文徽章/标签/Tooltip/传输状态/周期/口径/可用率文案 | Vue、DOM、IO |
| L2 | `presentation/tones.ts` | 延迟/丢包/额度/标签/Sparkline 语义等级 → CSS 变量色值与像素条高度 | Vue、DOM |
| L2 | `presentation/nodeDetail.ts` | 详情页 CPU 分段图例与节点信息 `facts` 列表构建 | Vue、IO |
| L2 | `presentation/historyAxis.ts` | 游标联动历史图表的共享最新坐标轴解析、偏移判定与越界采样截断 | Vue、IO、`services/` |
| L2 | `presentation/historyCharts.ts` | 6 类历史图表序列、范围带、汇总、坐标格式化器及探测合并/单线视图模型构建 | Vue、IO、`services/` |
| L2 | `presentation/historyStatus.ts` | 历史静默刷新状态判定（骨架屏 / 像素状态块 / 无障碍不可见标签） | Vue、IO、请求编排 |
| L3 | `stores/config.ts` | Pinia：站点基础配置、本地偏好覆盖、合并配置、`apiBase`、加载/保存/重置 | DOM 字体副作用、组件 |
| L3 | `stores/theme.ts` | Pinia：亮/暗主题计算、系统偏好订阅生命周期、手动切换持久化 | 导入期副作用、直接 DOM 细节 |
| L3 | `stores/nodes.ts` | Pinia：节点缓存、发现状态、传输状态、滚动速率历史，驱动 `createNodeStream` | WS 协议细节、UI 组件 |
| L3 | `stores/homeFilter.ts` | Pinia：首页跨路由保留的筛选维度、选中分组、状态过滤、搜索词、视图布局 | 网络请求、DOM |
| L3 | `stores/historyPreferences.ts` | Pinia：10 项历史选择的初始化（由 `app/bootstrap.ts` 在路由渲染前显式调用）、校验、独立本地存储与恢复默认；未覆盖范围回退至 config Store | 历史请求、图表计算、组件、composables；由视图触发初始化 |
| L3 | `stores/pingSpark.ts` | Pinia：卡片近 1H 延迟像素条缓存、引用计数调度、503 熔断、逐源 `watch`（保留 `a1cff19` 修复） | Vue 组件挂载钩子 |
| L3 | `composables/useAbortableTask.ts` | 通用可中止异步任务状态机（`data / loading / error / refreshFailed / skeleton / status / run / abort`）：换 `key` 立即失效，非静默或未结算加载展示骨架屏，静默刷新保留数据并通过像素状态块提示加载/失败 | 具体业务接口 |
| L3 | `composables/useSingleNode.ts` | 详情页单节点直链拉取与 404 错误状态管理 | 模板、历史请求 |
| L3 | `composables/useResourceHistory.ts` | 资源历史与动态 `window_ms` 负载历史并发拉取与中止；静默刷新保留已有快照（含按窗口保留失败负载项），换节点/范围时同步失效并输出骨架屏/像素状态块状态 | 图表渲染 |
| L3 | `composables/useProbeHistory.ts` | 按目标懒展开探测历史拉取（单目标 404 感知）、同查询刷新快照保留与批次提交、区分静默/显式加载的独立请求状态与图例选择 | 图表渲染 |
| L3 | `composables/useNodeHistory.ts` | 接收调用方持有的范围 ref（不回传、不持有），统一协调 5 组历史加载、60s 刷新、`visibilitychange` 中止/恢复与切节点重置 | 模板、Canvas、偏好存储 |
| L3 | `composables/usePingSparks.ts` | 将 `usePingSparkStore` 的 `acquire/release` 绑定到组件生命周期 | 请求实现细节 |
| L4 | `components/*` | 纯展示与局部交互（props 输入、emits 输出）；`PixelChart` 通过 `observeRootClass` 感知暗色切换 | `stores/`、`services/`、`composables/`、`views/`、`app/` |
| L5 | `views/HomeView.vue` / `NodeView.vue` | 路由级容器，装配对应 stores / composables 与展示组件 | 直接 HTTP/WS、Canvas 绘制、大段领域计算 |
| L6 | `app/router.ts` / `bootstrap.ts` / `App.vue` / `main.ts` | 路由创建与旧 hash 显式归一化、启动编排（主题与历史偏好恢复→配置→字体→流→标题）、根组件挂载 | 业务细节与协议实现 |

---

## 3. 严格模块依赖图（DAG）

```mermaid
flowchart TD
  main["main.ts (L6)"]
  app["app/ (L6)"]
  views["views/ (L5)"]
  compFeat["components/{home,detail,history,layout} (L4)"]
  compBase["components/{pixel,world,chart,common} (L4)"]
  composables["composables/ (L3)"]
  stores["stores/ (L3)"]
  services["services/ (L2)"]
  presentation["presentation/ (L2)"]
  chart["chart/ (L2)"]
  domain["domain/ (L1)"]
  utils["utils/ (L1)"]
  platform["platform/ (L1)"]
  config["config/ (L0)"]
  types["types/ (L0)"]

  main --> app
  app --> views
  app --> compFeat
  app --> compBase
  app --> stores
  app --> presentation
  app --> domain
  app --> platform
  app --> config

  views --> compFeat
  views --> compBase
  views --> composables
  views --> stores
  views --> presentation
  views --> domain
  views --> config

  compFeat --> compBase
  compFeat --> presentation
  compFeat --> chart
  compFeat --> domain
  compFeat --> utils
  compFeat --> platform
  compFeat --> config
  compFeat --> types

  compBase --> presentation
  compBase --> chart
  compBase --> domain
  compBase --> utils
  compBase --> platform
  compBase --> config
  compBase --> types

  composables --> stores
  composables --> services
  composables --> presentation
  composables --> domain
  composables --> platform
  composables --> config
  composables --> types

  stores --> services
  stores --> presentation
  stores --> domain
  stores --> platform
  stores --> config
  stores --> types

  services --> config
  services --> types

  presentation --> chart
  presentation --> domain
  presentation --> utils
  presentation --> config
  presentation --> types

  chart --> config
  chart --> utils

  domain --> config
  domain --> types

  utils --> config
  config --> types
```

### 3.1 关键硬性边界规则

1. **全局无环**：文件级与模块级均不允许任何循环依赖（包括 `import type`）。
2. **纯核隔离**：`types`、`config`、`utils`、`domain`、`chart`、`presentation` 严禁导入 `vue`、`pinia`、`vue-router`、`services`、`stores`、`composables`、`components`、`views`、`app`。
3. **传输层解耦**：`services` 仅可导入 `types`、`config` 与自身（无环），严禁导入 `vue`、`pinia`、`domain`、`presentation`、`stores`、`platform`。
4. **领域层纯净**：`domain` 仅可导入 `types`、`config` 与自身（无环），不包含 CSS 变量、DOM、网络请求与展示文案。
5. **展示组件无状态源耦合**：`components/**` 严禁导入 `stores`、`services`、`composables`、`views`、`app`；`components/world` 仅可依赖自身与 `assets`；特性组件目录（`home`、`detail`、`history`、`layout`）彼此隔离，禁止横向互相引用。
6. **Store 内部单向**：`theme → config`、`nodes → config`、`pingSpark → {config, nodes}`、`historyPreferences → config`，`config` 与 `homeFilter` 不依赖其他 store。
7. **无导入期副作用**：`router.ts` 与 `stores/theme.ts` 不在模块顶层修改 `window.location` 或注册 `matchMedia` 监听器，统一由 `main.ts` / `app/bootstrap.ts` 显式启动。

### 3.2 自动化校验

- `npm run check:deps`：通过 `.dependency-cruiser.mjs` 校验全部层级白名单、禁止循环依赖与禁止跨特性组件依赖。
- `npm test`：包含 `test/architecture.test.mjs`（基于 TypeScript AST 校验 `.ts` 与 `.vue` 的模块边界、循环依赖、纯层禁止框架/DOM/CSS 变量泄漏）以及领域、服务、图表/展示、Pinia Store 单元测试。
- `npm run build`：`vue-tsc --build && vite build` 严格类型检查与生产构建。

---

## 4. 网站登录与 WebSSH

### 4.1 新增模块（依赖仍为单向无环）

| 层级 | 模块 | 单一职责 |
| --- | --- | --- |
| L0 | `types/{auth,ssh}.ts`、`config/{auth,ssh,sshHints,apiRoot}.ts` | DTO 与端口接口、协议常量与上限、恢复记录字段白名单 |
| L1 | `domain/ssh/policy.ts` | 连接结束后的处置、重连预算（纯函数） |
| L1 | `domain/ssh/paneForm.ts` | 验证表单状态机：连接中锁定、错误只归属本次提交 |
| L1 | `platform/xterm.ts`、`platform/pageLifecycle.ts` | xterm 适配（懒加载、顺序写入、flush）、页面生命周期与浮层关闭 |
| L2 | `services/ssh/protocol.ts` / `connection.ts` / `hintStore.ts` | v2 编解码 / 单条 WebSocket 生命周期与双向流控 / 恢复记录持久化 |
| L2 | `services/authApi.ts` | 认证 HTTP 客户端与错误分类 |
| L3 | `controllers/{sshSession,sshWorkspace,authSession}.ts` | **新增层**：无框架状态机；终端、连接、存储均经注入 |
| L3 | `stores/{ssh,auth}.ts` | 控制器的响应式门面 |
| L4 | `components/ssh/*`、`components/layout/AuthMenu.vue` | 纯展示（`SshAction` 事件向上） |
| L5 | `views/SshDock.vue` | 绑定 store 与终端面板 |
| L6 | `app/session.ts` | 协调互不依赖的认证、SSH 与节点数据 |

`views → components → presentation`，`stores → controllers → domain / services → config → types`。

### 4.2 不变量

1. replay 字节全部被终端消费前输入保持锁定；游标只在连续消费后前进。
2. TOTP 永不自动重放；自动重连只使用恢复令牌，且有单轮次数/时长与滚动窗口双重上限。
3. 新终端 Ready 校验通过前不丢弃旧屏幕；新建失败不影响旧会话。
4. 节点数据刷新、路由切换不销毁终端（DOM 元素由适配器持有，面板只做挂载/摘除）。
5. 节点数据不等待登录；仅服务端确认的登录/退出才重新拉取，退出时清除令牌与已拉取数据。
6. 关闭标签 / 页面只断开传输；只有「结束会话」二次确认后发送 `user_terminate`。
7. HTTP 快照不得覆盖请求期间到达的完整 WS 推送；停止、重启及更新请求使旧响应失效。身份变化同时使单节点请求与 Sparkline 缓存代次失效。
8. 认证与 SSH 在控制器、服务、配置及展示层互不依赖，由依赖检查强制约束；跨业务行为仍统一放在 `app/session.ts`。
9. 会话仅接收 `TerminalPort`，展示组件仅接收 `TerminalSurface`；完整 `TerminalAdapter` 由工作区持有。主题更新经 store 转发给工作区，展示层不接触写入、销毁或凭据能力。
10. 自动恢复期间由 `app/session.ts` 检查网站身份，确认过期后暂停重试并保留恢复令牌；重新登录后自动继续。手动断开的会话不自动恢复。退出全部会话收到 401 也清除本页令牌与数据，但不宣称其他会话已撤销。

### 4.3 移植来源与回归验证

以 so5.6 控制器和单一工作区为基础，吸收 so56m 的 `1334f29` 快照竞争修复及 `flow.ts`、`heartbeat.ts`。流控账本与心跳独立于连接生命周期；空输入不会堵塞发送队列。xterm 只通过终端端口参与会话，适配器使用可注入的最小库接口，写入抛错后不伪造消费且阻止错误游标恢复。

连接层测试参考 ops5，补充回放跨窗口、延迟 CREDIT、背压、休眠唤醒、重复/过期消费回调、应用关闭优先级以及本地适配器异常。模拟服务端参考 kera，保留独立线协议实现，补充 Open/帧校验、窗口上限、ANSI 演示命令与 CLI 参数。

### 4.4 像素交互与终端主题

界面沿用 so56m 的守护兽表情、密码显隐、分帧 `1UP!`、局部错误抖动、TOTP 蓄力条与传输动画、卡带标签、软盘存档和 `LIFE` 爱心。扫描线只出现在验证和结束覆盖层；活动终端正文保持清晰。折叠栏同时展示标签数与可恢复会话数。浮层以捕获阶段的 `composedPath()` 判断外部点击，Escape 尊重输入法组合状态。

终端明暗配色取自 kera，配色常量位于 `config/terminalTheme.ts`。`app/session.ts` 监听主题并交给轻量 store 转发，控制器仍只关心会话和工作区。xterm 更新配色不重建实例，新标签及替换视图继承当前主题。`e2e/pixel-ui.spec.ts` 使用真实浏览器和独立模拟后端验证这些交互。
