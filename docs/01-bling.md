# Bling 能力盘点

依据 [前端契约](https://clip.304404.xyz/43065)，并核对 `forworldm/fragment` 的 `status2@10cb377`、`pixel2@1c73cba`。下列编号供映射、验收复用。先列能力，不按已有页面裁剪。

## 身份、传输

|编号|能力|约束|
|---|---|---|
|B01|`GET /api/v1/nodes` 发现、`/stats/{node_id}` 单点、WS 指定节点|可选访问方式，不是全量订阅的前置。单点和局部消息不能删别的节点。本需求直接订阅全部，不需要这两种查询。|
|B02|WS `/api/v1/nodes/stats`，反代可另设 `/stream`；GET `/stats` 同结构|空订阅即全部，握手即首帧；`?stopped=1`、`subscribe/unsubscribe` 增删子集、移除最后一个恢复全量；`stop/start` 暂停/立即恢复。服务端 ping 不是应用层轮询。|
|B03|`updated`、`servers[]`、`id`、`client_timestamp`|合法空快照，注销才消失，只有全量替换。ID 非空唯一，名称可空可重复，ID 和目标必须原样保留，各路径段编码一次。全局更新和采集时钟不同。|

## 单节点完整快照

|编号|字段|含义和边界|
|---|---|---|
|B04|`metadata`|name、order、region、provider、custom、timezone_offset_ms、tags；配置地区与探测地区分开。|
|B05|`host`|platform.os/kernel/virtualization/boot_time、cpu.model/logical_cores、memory/swap/disk.total_bytes。运行时间用同一节点时钟。|
|B06|`status.resources`|cpu.total/user/system/iowait/steal_pct；load[].period_ms 与 value 任意窗口；memory/swap/disk.used_bytes；disk.read_rate/write_rate (B/s)；tasks.processes/threads。可空。|
|B07|`status.network.ip_probe`、`status.connections`|IPv4、IPv6 各自 online（含未知）、source、reported_region，地址始终脱敏；两栈均离线才掉线。TCP、UDP、TIME_WAIT、RAW 必须分别可查。|
|B08|`network.traffic`|rate 实时 B/s、total 累计 B、recent 近 **2 小时** B；rx 收，tx 发。|
|B09|`network.snapshots`|calendar.day/month/year 和 billing.daily/monthly/annual 是起点累计值，不是用量。每方向用 total 减起点，缺读数为未知。|
|B10|`service_plan.traffic`|独立周期、limit_bytes、accounting_mode=sum/max/tx/rx。只有匹配周期才可计额度，不匹配时可展示自然月，但不得冒充套餐。|
|B11|`service_plan.payment`|独立周期、price、currency、auto_renew；不代表流量重置日期。|
|B12|两类 cycle|monthly/quarterly/semi_annual/annual/one_time，MMDD/YYMMDD/YYYYMMDD，重复只取月日，月底截断但不漂移。UTC 零点减有符号 offset_ms，空偏移为零，不加节点时区，到点进入下周期。一次性无周期性续费和重置。|
|B13|`status.ping_probes[]`|原始 target、timestamp、ping_count、loss_count、latency_sum_ms、min_latency_ms、max_latency_ms、latency_variance_ms2。均值仅除成功数；全丢无延迟；零次无丢包率；方差单位 ms²。|

## 历史

`GET /api/v1/nodes/{node_key}/history/...`，仅必要参数；所有请求都用十进制毫秒 `[from_ms,to_ms)`，原始跨度先校验。响应保留 `node_key`、`meta.from_ms/to_ms/generated_at_ms`。按实际范围画图，不按请求范围拉伸；桶起点 `at_ms`，缺桶、null 与零不同。空结果可以起止相等。

|编号|路径与限制|信息|
|---|---|---|
|B14|`resources`，resolution_s=60 最多 24h，3600 最多 60d|有效观测时长加权的 CPU、内存、磁盘百分比，收发 B/s，进程、线程，v4/v6 TCP/UDP 共 11 项，各自可空。|
|B15|`load`，同上且要 window_ms|每一个精确 period_ms 分别查询，多线可比较。|
|B16|`probes/{target_name}`，分辨率同 B14|源桶成功平均、最小、最大、方差、丢包百分比独立使用；无样本与全丢不同。无桶内次数，不可把桶均值冒充整段成功均值。|
|B17|`traffic`，最多 3d，无 resolution|按节点日历偏移的固定 180 秒已结束桶，rx_mib、tx_mib 是 MiB 数量，不是速率。|
|B18|`traffic/days`，最多 365d，无 resolution|节点日历日 day 原文，收发 MiB，可含今日，无 interval_seconds。|
|B19|`availability`，最多 90d，无 resolution|UTC 已结束日，online_percent 为服务端有效观测期间在线占比；null 既可能无观测也可能在线时长为零。|
|B20|错误、退化|先看 HTTP 状态和媒体类型。400 各参数/范围问题、404 节点不存在或新目标尚未入库、500 内部错误、503 存储不可用、403 空体，`application/problem+json` 带 code/parameter。区分 200 空数组、加载中、断连和历史故障。|