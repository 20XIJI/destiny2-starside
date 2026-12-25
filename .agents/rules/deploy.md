---
paths:
  - "tools/deploy.py"
  - "tools/ship.sh"
  - "tools/ship.py"
  - "tools/iconpacks.py"
  - "tools/build-icon-packs.py"
  - "site/sw.js"
  - "cloudbaserc.json"
---

# 部署架构与性能约束

记录 `starside.work` 的实测线上拓扑、平台硬约束与对应的前端工程化策略（基于 `starside.work` 抓包、DNS 与 `tcb` CLI 实测）。

## 线上拓扑

| 维度 | 实测配置 |
|---|---|
| 正式域名 | `starside.work` → `CNAME starside.work.tcbaccess.tencentcloudbase.com.` |
| 接入层 | CloudBase **HTTP 网关**（`server: tcbgw`），非独立 CDN 节点 |
| 环境与套餐 | `dea-mods-d1g0j2rile2323f73` · `ap-shanghai` · **CloudBase 个人版**（无权自定义 CDN 规则） |
| 路由绑定 | `/` → 静态托管 `destiny2-starside`（COS 桶 `ff38-static-dea-mods-d1g0j2rile2323f73-1351976047`）<br>`/api` → 云函数 `api`（`lam-i2hsm5gr`，`Nodejs20.19`，256 MB，60s 超时） |
| 测试域名 | `https://dea-mods-d1g0j2rile2323f73-1351976047.tcloudbaseapp.com`（固定 `cache-control: no-store, max-age=0`） |

## 平台实测硬约束（`tcbgw`）

1. **协议锁死 `HTTP/1.1`**：浏览器单域名并发上限 6 条连接，单请求回源 COS 约 `56–104 ms`（总 TTFB 约 `180–240 ms`）。
2. **无服务端 Gzip / Brotli 压缩**：所有 `.html` / `.css` / `.js` / `.json` 均以原始体积下发；但预压缩 `.gz` 文件可正常以 `200 OK` + `content-type: application/gzip` 原样透传。
3. **默认统一 5 分钟缓存**：全资源类型（含 `.webp` 图标与 `.woff2` 字体）默认返回 `cache-control: public, max-age=300, s-maxage=600`。可在 CloudBase 控制台「HTTP 网关 → 缓存配置 / Headers 设置」按需补充长缓存规则。

## 工程应对策略

- **大体积纯数据载荷走预压缩 `.json.gz` + 客户端 `DecompressionStream('gzip')`**：
  - 生成器以 `gzip.compress(raw, compresslevel=9, mtime=0)` 输出确定性 `.json.gz`（本地预览统一走 `npm start`）。
  - 客户端解压前必须检查魔数前两字节 `0x1f 0x8b`，避免未来切换支持自动压缩的 CDN 后发生双解压报错。
  - 全站通用索引、记录包与计算器数据统一经 `site/assets/boot.js`（`window.starsideBoot`）加载并持久缓存至 `starside-data-v2`（已登记于 `site/sw.js` `KEEP_CACHES` 与 `tools/shell.py::DATA_CACHE`），覆盖 `assets/search.json.gz`、`admin/terms.json.gz`、`assets/pinyin-dict.json.gz`、20 份 `assets/rec/*.json.gz` 与 `calc/{wd,dr}.json.gz`（`calc/index.html` 在 `<head>` 阻塞样式表前以 `shell.emit_sspre` 按模式对 `wd`/`dr.json.gz` 做 Cache-API-first 预拉）；全站 36 份 `.json.gz` 统一顶层 `"ver"`，内置部署偏斜保护（仅按响应内 `data.ver` 写键并清理旧 `?v=*`）。
  - 20 个 `recpack.RECPACK_PAGES` 记录块页采用 `RecPack` 策略：页面仅下发薄 HTML 壳（保留 HTTP 200 路由、`<title>`/`og:*`/`<h1>`/页脚与 `<= 1.5 KB` 内联 `<style>`），数据走对应 `assets/rec/<slug>.json.gz`，并在 `<head>` 阻塞样式表前以内联 Cache-API-first 预拉脚本把 `.json.gz` 与样式表、`engine.js` 并行（命中 `starside-data-v2` 不重发），由 `site/assets/engine.js` 先过滤后按视口窗口增量水合。
  - 军械库按首屏/池/详情拆为 `weapons/{index,pool,text}.json.gz` 三层预压缩载荷，由客户端解压并持久缓存至 `starside-wpn-v1`。
  - 配装子系统 `builds/{catalog,vocab,desc-live,desc-form}.json.gz` 与 `builds/shards/<season>.json.gz` 统一经 `assets/boot.js`（`starsideBoot.loadGz`）解压并持久缓存至 `starside-builds-v1`（`builds/{index,sets/index}.html` 与 `builds/view/index.html` 均在 `<head>` 阻塞样式表前以 `shell.emit_sspre` 分别对 `catalog.json.gz` 与当前赛季分片做 Cache-API-first 并行预拉，`builds/view/index.html` 单 `<script defer>` 加载构建期合并的 `builds/view.bundle.js`）；旧外链 `/builds/s29/*` 已弃用，由 EdgeOne 边缘规则拦截，不再通过 `site/404.html` 重定向。
- **按构建版本号 `ver` 写入浏览器 `Cache API`**：
  - 缓存键绑定 `?v=<ver>`，发版变版本号时自动清理同名前缀旧缓存；`localhost` / `127.0.0.1` 跳过持久缓存以保证本地开发实时性。
  - 禁止在 `<head>` 为 `Cache API` 托管的 `.json.gz` 添加 `<link rel="preload" as="fetch">`（`tcbgw` `max-age=300` 下会在 >5 分钟热访时绕过 `Cache API` 强下整包）。
- **按需懒加载非首屏大索引与劝返脚本**：
  - `assets/pinyin-dict.json.gz` + `assets/pinyin-match.js` 全站仅在搜索框聚焦/输入或 URL 带 `q=` 时动态载入，不阻塞首屏。
  - `shell.NOTICE` 仅在 `*.tcloudbase(app)?.com` 域名按 `[rel=icon]` 基址动态 `import` `assets/test-notice.js`，正式域名零额外请求。
- **`tools/deploy.py::SKIP` 停传云端发布的静态快照与部署顺序**：
  - `SKIP` 排除 `site/rotation/{eververse,xur,activities,stats,likes}.json`（`--all --prune` 阶段会把本地已存在的上述快照拷入临时 staging 目录以保活，并在发布结束后触发重发布补齐）。
  - 轮换快照契约变更时严格按「`tcb fn deploy api --force` → 触发 `sync_rotation`/`sync_xur`/`sync_weekly` 刷新 COS → `deploy.py`」顺序上线。
- **全站无重复二进制图标包（`SSIP` `.bin`）+ 严格白名单 Service Worker（`site/sw.js`）**：
  - `tools/iconpacks.py` + `tools/build-icon-packs.py` 将全站引用图标（含 `site/assets/rec/*.json.gz` `icons[]`、`calc/{wd,dr}.json.gz` 与 `tier/pool.json.gz`）按「1 图标 → 1 包、零重复」无损拼接至 `site/assets/packs/*.bin`（含 `builds-core.bin`、填表独用 `builds-picker.bin` 与计算器独用 `local-calc.bin`）、紧凑清单 `index.json.gz`（`page_cold_packs()` 含 `tier/` 冷包白名单）与供 `sw.js` 同步加载的版本脚本 `sw-ver.js`，语义名货币图标（`dust/coin/glimmer/silver.webp`）排除出包。
  - 军械库 `weapons/index.html` 在 `<head>` 阻塞样式表前通过 `boot_script` 并行拉取 `index.json.gz` 与首包（默认 `wpn-boot.bin`，`s=armor` 为 `wpn-armor`+`wpn-boot`，`s=sets` 为 `sets`），`weapons/app.js` 按需懒建 `Blob URL`，`wpn-armor`/`sets`/`wpn-pool`/`wpn-rest` 仅随范围切换或交互按需拉取（不作 `load` 后全量预热），与 `sw.js` 共用 `starside-packs-v1` `Cache API` 桶。
  - `site/sw.js` 通过 `shell.SW` 在全站于 `DOMContentLoaded` + `requestAnimationFrame` 后提前注册（`updateViaCache:"none"`；默认 `localhost` 跳过，`?sw=1` 本地强制启用、`?nosw=1` 一键注销），在 `activate` 时仅保留 7 个白名单缓存桶（`KEEP_CACHES`：`starside-packs-v1`、`starside-ico-v1`、`starside-meta-v1`、`starside-shell-v1`、`starside-wpn-v1`、`starside-builds-v1`、`starside-data-v2`，其中 `starside-meta-v1` 存清单 `index.json.gz`）。拦截覆盖：清单 `"s"` 登记的非管理端 JS/CSS 按版本号 Cache-First 落 `starside-shell-v1`（未命中时以 `?v=<ver>` + `cache: 'no-cache'` 穿透浏览器与 `tcbgw` 缓存，且所有由 `serveShellAsset` 返回的壳资源统一覆写 `Cache-Control: no-cache` 以防 Chromium Blink `MemoryCache` 沿用 `tcbgw` 的 `max-age=300` 绕过 SW 拦截）、强版本壳页 `weapons/` 与 `builds/` HTML 走 Network-First（在线直取 `no-cache` 并回写 `starside-shell-v1`，仅离线回退缓存）、其余规范化路径 HTML 按 `PACK_VER` 走 SWR（`no-cache` 刷新）落 `starside-shell-v1`，并内置 HTML ↔ 壳资源版本一致性守卫（`serveHtml` 回源或 SWR 后台刷新时并发校验 30 B `assets/packs/sw-ver.js`：`remoteVer !== PACK_VER` 时禁止写入旧版本 HTML 缓存槽、主动触发 `registration.update()`，并按 `resultingClientId` / `clientId` 隔离令已下发新版 HTML 的文档绕过旧版 `starside-shell-v1` 改以 `?v=<remoteVer>` + `no-cache` 拉取配套新版 JS/CSS），以及打包清单内图标、内容哈希 `.webp`、护甲套装效果图标 `armor-sets/icons/*.png`（`isSetPng`）与 `.woff2` 字体；`/api`、`admin/`、`rotation/*`、`sw.js` 与 `assets/packs/sw-ver.js` 严格透传。已缓存的 `.bin` 包直接 0 网络切片返回；包未命中时按 `index.json.gz` 的 `p` 密度白名单（单页命中该包 ≥ 20 张或有效字节占比 ≥ 35%）决定是否冷拉整包，稀疏命中降级单图直出并落 `starside-ico-v1`，避免攻略页/首页因 1–3 张散落图标拖下跨区大包。
