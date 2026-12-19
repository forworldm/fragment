# NanoMuse · 静默观测站

面向 Bling 前台的独立 React、TypeScript、Vite 项目。构建产物仅含静态资源，不需要 Next.js、服务端渲染、主题管理插件或第三方在线字体。

## 安装与验证

在本目录使用 Node.js 20.19+ 或 22.12+：

```sh
npm ci
npm test
npm run build
```

部署 **整个 `dist/`**。`npm run dev` 与 `npm run preview` 分别用于开发与检查构建产物，需要在同一站点反代下使用真实接口。单独启动静态服务器不会生成任何节点。可部署到站点根目录或 `/observatory/` 这样的子路径，子路径末尾保留 `/`。页面使用 Hash 路由，入口为 `#/`、`#/duty`、`#/traffic`、`#/stability`、`#/worldmap`、`#/billing` 及 `#/detail/<单次编码的原始 ID>`。复制图片需要浏览器支持和安全上下文，下载不依赖剪贴板。

完整的浏览器回归使用编译后的站点，测试目录启动临时本地 HTTP 和 WebSocket 服务，不触碰在线节点。安装浏览器后执行：

```sh
npx playwright install --with-deps chromium
npm run e2e
```

## 部署

浏览器默认请求同源 `/api/v1/nodes/stats` 的 WS 全量和 HTTP 兜底；若直连升级失败，还尝试 `/api/v1/nodes/stream`。其他请求仅为六类只读历史和静态配置。反代示例中 `bling` 指你已配置的 upstream，`map` 放在 http 块。不要在通用 proxy_pass 后附加 URI 或重写已编码的节点路径。

```nginx
map $http_upgrade $nm_connection {
    default upgrade;
    ''      close;
}

server {
    listen 80;
    root /srv/nanomuse/dist;
    index index.html;
    location / { try_files $uri $uri/ =404; }
    location ^~ /api/v1/nodes/ {
        proxy_pass http://bling;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $nm_connection;
        proxy_read_timeout 120s;
    }
}
```

如果网关只允许单独的 WebSocket 路径，可另外把精确的 `/api/v1/nodes/stream` 转发到上游 `/api/v1/nodes/stats` 并设置同样的 Upgrade 头。使用 HTTPS 站点时，客户端会使用 WSS。不要把管理员端口或认证信息放进静态目录。

## 主题配置

源文件 `public/config.json`；上线后直接修改 `dist/config.json`，刷新生效，无需重新打包。缺省字段回退到 `src/contract/site.ts`。站点的品牌、文案、资源地址和可见范围由部署者设置，访客对配色、动效、视图、角色、历史范围等的选择保存在当前浏览器。测试站点模板不包含在发布目录中。

|配置|范围与用途|
|---|---|
|`site`, `brand_sub`, `brand_icon`|站名、副标、`symbol` / `avatar` / `none`|
|`ui_skin`, `default_mode`|`hud` 或 `classic`，默认明暗 `light` / `dark` / `auto`|
|`hud_palette`, `hero_style`, `boot_screen`|`ice` / `rose` / `white`；`big` 或 `compact`；`session` / `always` / `off`。经典界面走紧凑首屏，不播放建立链路。|
|`hero_title`, `hero_subtitle`, `announce_text`, `footer_text`, `version_tag`|标题、副标题、站点公告、页脚与版本标签，纯文本|
|`show_char`, `char_url`, `char_awake_url`|肖像开关、默认与全在线立绘，空时用本地图片。跨域自定义立绘如需绘入海报须允许 CORS。|
|`bg_video`, `bg_video_awake`, `bg_video_opacity`|紧凑首屏的常态/全在线肖像视频及透明度 0 到 1|
|`view_switch`, `default_view`|交付配置默认打开视图切换，初始 `probe`；另有 `medium` 星阵、`large` 星核、`list` 回声。设为 `off` 时仅探针。|
|`core_crew`, `home_scene`, `duty_room`, `offline_joke`|星核值班员、详情家、值班室、离线小剧场。开关均为 `on` / `off`。离线小剧场颜色与文案仅作演出，不生成虚假读数。|
|`visual_effects`, `background_motion`|渐变光影和动效，遵循系统减弱动态偏好|
|`alert_cpu`, `alert_ram`, `alert_disk`|CPU、内存和磁盘告警阈值，单位百分比|
|`node_coords`, `target_coords`|对象，键为原始节点 ID、原始拨测目标名；值为 `[纬度, 经度]`。优先使用配置，否则根据名称中的已知城市、地区代码等作示意定位，不能定位的目标不连线。|
|`echo_preset_targets`, `echo_default_group`|真实目标名称数组；`auto` / `preset` / `custom`。在链路页选组和隐藏线路，不会创建拨测任务。|

分组先取第一个非空的 `group:组名` 标签，否则取配置地区。部署时无需改动 Bling 数据结构。协议、功能清单和验收见 [docs/01-bling.md](docs/01-bling.md)、[docs/02-nanomuse.md](docs/02-nanomuse.md)、[docs/03-mapping.md](docs/03-mapping.md)、[docs/ACCEPTANCE.md](docs/ACCEPTANCE.md)，模块说明见 [ARCHITECTURE.md](ARCHITECTURE.md)。

## 素材与来源

原画、场景图集、角色台词、动作编排、场景/海报绘制与视觉样式来自 [saladinxp/komari-nano-muse](https://github.com/saladinxp/komari-nano-muse/tree/510544c) 的 main。界面和绘制层使用真实 Bling 节点；没有引入旧应用和旧网络服务。协议语义及分层验证参考 [status2](https://github.com/forworldm/fragment/tree/status2) 和 [pixel2](https://github.com/forworldm/fragment/tree/pixel2)。字体许可随 `public/` 发布。该上游版本不含覆盖全部美术与引擎的统一许可声明，公开再分发前请确认相关授权。