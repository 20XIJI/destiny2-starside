# AGENTS.md

Destiny 2 中文资料台（Starside）。零依赖纯静态站点（`site/`）+ 腾讯云 CloudBase 云函数（`functions/api/`），回归测试走标准库 `npm test`。

> 生成产物一律不手改：资料页改 `references/` 或 `data/`，结构改生成器的 `render()`，均通过重跑构建脚本生效。视觉与排版细则在 `design.md`，子系统详规在 `.agents/rules/`。

## 仓库骨架

| 目录 / 文件 | 职责与改法 |
|---|---|
| `site/` | 唯一部署目录。手写文件仅包括：`index.html`、`404.html`、`sw.js`、全部页面 `*/style.css`（含共享样式全站共 61 份 `.css`）、`assets/`（含手写 `boot.js`、`engine.js`、`dialog.js`、`img-studio.js`、`test-notice.js`；不含生成物 `search.json.gz`、`pinyin-dict.json.gz`、`pinyin-match.js`、`assets/packs/*` 与 `assets/rec/*.json.gz`）、`admin/`（不含 `terms.json.gz`、`pages.js`）、`eververse/`、`dps-ranking/filter.js`、`builds/{card,render,likes,tip,shot,set,source}.js`、`builds/card.css`、`builds/new/form.js`（不含构建拼接物 `builds/view.bundle.js`）、`weapons/{app,pvp}.js`、`calc/{engine,app}.js`（不含生成物 `calc/index.html`、`calc/{dr,wd}.json.gz`）、`tier/{style.css,app.js}`（不含生成物 `tier/index.html`、`tier/pool.json.gz`）、`poster/{style.css,app.js}`（不含生成物 `poster/index.html`）与 `emblems/{style.css,app.js}`（不含生成物 `emblems/index.html`、`emblems/data.json.gz`）；其余 HTML、`site/{armor-mods,armor-sets,artifact-mods}/edit.json`（由 `tools/editmap.py` 生成）、数据载荷与拼接脚本均由生成器产出 |
| `references/docs/` | 散文与表资料页源稿（48 篇），改文案直接改 `.md` |
| `references/keys/` | 主键骨架源稿（23 篇，含 `artifact-mods.md`、`armor-sets.md`），改行文案改 `data/` 记录 |
| `references/builds/` | 按赛季存放配装源稿 JSON；`references/pages/` 存矩阵映射 |
| `data/` | 构建输入层（不上线），按四层单向 DAG 组织：`data/catalog/`（纯只读 Manifest + `lookup/`）、`data/upstream/`（`ddc/`、`pinyin.json`、`type-icons.json`）、`data/authored/`（分域稀疏人工资产：`entities.json`、`aliases.json`、`ddc-ignore.json`、`schema/rec-fields.json`、`mechanics/*.json`、`reviews/{aegis,lgpig}.json`、`armory/*.json`、`calc/{wd,dr}.json`）、`data/derived/`（机器蒸馏缓存）与 `data/index/`（不入库）。读取统一走 `resolve.Facts`、`resolve.parse_ref()` 与 `Facts.canonical()` |
| `tools/` | 100% 纯代码目录（0 份 `.json`）：生成器、数据工具、`tools/authored.py`、`tools/io_util.py`、离线测试与三道构建闸门；根目录 `pyproject.toml` 与 `.oxlintrc.json` 固化 `ruff`/`pyright`/`oxlint` 配置 |
| `functions/api/` | CloudBase 云函数：`index.js` 聚合 `routes/{auth,edits,builds,rotation}.js`，与 `shop-common.js`、`eververse.js`、`xur.js` 均为手写主源码；`dialect.js`、`source.js`、`rec-schema.json` 由 `tools/build-terms.py` 从主源码复制，`xur-recs.json` 由同脚本按 `data/catalog/items.json` 与 `data/authored/reviews/` 生成，四者**不手改** |

`.gitignore` 对 `references/` 采用「全忽略 + 白名单」，仅放行 `docs/`、`keys/`、`builds/` 与 `pages/`；新增源稿须落入对应子目录。

### 子系统手册（`.agents/rules/`）

| 手册 | 覆盖范围 |
|---|---|
| `.agents/rules/pages.md` | 资料生成器、源稿方言（`META_KEYS`）、页脚归属、更新日志写法 |
| `.agents/rules/builds.md` | 推荐配装 5 薄壳（`builds/view/` 单壳视图）、分层 `.json.gz`、合集、填表页、`vocab.SLOTS`、DIM 导出与 `shot.js` 截图 |
| `.agents/rules/backend.md` | CloudBase 认证、`LEVEL` 权限、四张集合表、`sync.py` 三方对账、在线编辑与审核台 |
| `.agents/rules/frontend.md` | `assets/app.js`、星空 `sky*.js`、按需模块（`chart`/`rota`/`spark`/`armor-rng`/`notice`/`filter`）、`sw.js` 与全站搜索 |
| `.agents/rules/weapons.md` | `weapons/` 三份载荷、DIM 查询语法、属性与 T 级算法、框架数值与作者光圈 |
| `.agents/rules/calc.md` | `site/calc/` 增伤与减伤计算器载荷、规则表、乘区引擎与配装导入 |
| `.agents/rules/deploy.md` | CloudBase 实测部署拓扑、`tcbgw` 协议/压缩/缓存硬约束与全站性能优化路线 |

### 站点与数据约定

- **静态路由**：`serve.json` 禁用 `cleanUrls`，站内链接写全 `xxx/index.html`；新增资料页须同步在首页 `site/index.html` 加 `.entry` 卡片及 `tools/build-home.py` 的 `PREVIEW` 登记。
- **新增独立工具 / 图鉴页必接清单**：除首页卡片与 `build-home.py`（`PREVIEW` + `sync_card`）外，须同步接齐：① `shell.FIXED` 与 `shell.has_search()`（外壳与搜索索引）；② `check_terms.HANDWRITTEN_G1`（手写脚本术语闸门）；③ `build-icon-packs.py::_data_payload_version()`（SW 数据载荷版本）；④ 若含独立图片目录，在 `iconpacks.py` 按首屏批次 + ~750 KB 稳定哈希分片入 SSIP 包并接入 `page_cold_packs()`（禁止留散图跑 HTTP/1.1）；⑤ 若含独立中文检索数据，在 `pinyin.py` 纳入字符集并在 `check_shell.py` 补按需拼音守卫。
- **仅面向桌面端**：无视移动端适配，新页面、工具与交互只按桌面端设计、样式与验证，不为窄屏/触屏做响应式降级或额外维护。
- **界面减法与信息克制**：优先复用 `assets/site.css` 既有外壳与控件（`main`、`.tool-search`、`.tool-empty`、`.toggle`、`.op`），不重复造页面私有容器或按钮；工具/图鉴页不写操作说明书式页首简介；同一数字不上下重复报数；卡片与弹窗不暴露内部工程字段（色值、提取实现）；无内容直接省略，不写「暂无说明」或空横杠占位；全站仅保留必要页脚，不声明数据来自 Bungie / Manifest。
- **模态框交互底线**：所有 `<dialog>` 外部点击关闭必须要求 `pointerdown` 与 `click`/`pointerup` 同落在遮罩外侧（防弹窗内按下拖出误关），且模态框容器自身禁用 `:focus-visible` 整框焦圈。
- **样式层**：先引 `assets/site.css`（全部语义配色、版心 `--wrap`/`--min`、外壳叠色与 UI 强调色 `--accent` 只在此定义），再引页面 `style.css`；**优先复用公共样式**——新增或改动页面控件、筛选栏、标签/分页、弹窗与选中态时，必须先查 `assets/site.css` 直接复用既有类（如 `.tool-chips`/`.facet-bar`/`.tuck-row` + `.toggle` 星芒选中态、`.tool-search`、`.tool-empty`、`.op`），禁止在页面 `style.css` 里另起私有类重画同类交互或选中指示器。
- **数据层读写**：换 manifest 跑 `python3 tools/facts.py --distill`（仅覆写 `data/catalog/`，对 `data/authored/` 零副作用）；全仓强制显式带类型主键 `EntityRef = <ns>:<id>`（`item:`/`perk:`/`set:`/`trait:`/`stat:`/`site:`，零裸数语法糖）；等价归并统一走 `resolve.Facts.canonical()`（`aliases.json` 1 跳 + `entities.json` `mod_family` + Tier A `(en.name, pci)` 自动归并）；合成实体以 `site:<slug>` 登记在 `data/authored/entities.json`。
- **公共辅助一处定义**：文本剥离、归一化、计数断言、标记解析与图标登记统一调用 `tools/markup.py`（`inline()` 默认关闭 `rich=True` 富文本，按需开启）；外壳与弹窗检查标签唯一定义在 `tools/shell.py`。

## 常用命令

```bash
npm start                                     # 本地静态预览（serve site -l 3000 -c ../serve.json）
npm run build                                 # 增量构建（--force / --all 全量重建；--normalize-only 仅纠正源稿）
npm test                                      # Python unittest + Node offline 回归（-- --all 追加全量语料 + ruff/pyright/oxlint）
npm run verify                                # 0-token 真浏览器增量校验（受改动路由 + 匹配探针；--all 扫全站发现路由 + 6 探针）
npm run verify:all                            # 0-token 真浏览器全站校验（ship.py 发版前自动执行）

python3 tools/convert-doc.py [slug]           # 通用资料页（省略 slug 即全部）
python3 tools/convert-artifact-mods.py        # 神器模组页
python3 tools/convert-armor-sets.py           # 护甲套装页
python3 tools/convert-build.py                # 推荐配装页、合集与词表
python3 tools/build-weapons.py                # 军械库载荷与页壳
python3 tools/build-calc.py                   # 增伤与减伤计算器载荷与页壳
python3 tools/build-tier.py                   # T 级表生成器素材池与页壳
python3 tools/build-poster.py                 # 公告图生成器页壳
python3 tools/build-emblems.py                # 名片图鉴载荷与页壳
python3 tools/build-home.py                   # 首页预览与 rota.js 攻略映射
python3 tools/build-search.py                 # 全站搜索索引 search.json.gz 与裁切版 pinyin-dict.json.gz / pinyin-match.js
python3 tools/build-terms.py                  # 编辑台词表 terms.json.gz、页面树与复制共享模块到 functions/api/
python3 tools/build-icon-packs.py             # 全站无重复二进制图标包 assets/packs/*.bin、index.json.gz 与 sw-ver.js

python3 tools/facts.py --distill              # 换 Manifest 时重蒸馏 data/catalog/（不触碰 data/authored/）
python3 tools/migrate.py --check              # 配装源稿 markdown ⇄ JSON 往返一致性
python3 tools/icons.py --pull                 # 拉取缺失官方图转 WebP
python3 tools/ddc.py --check                  # 检查上游 Destiny Data Compendium 差异（--update 刷新；例外记 data/authored/ddc-ignore.json）

tools/ship.sh "提交信息"                       # 完整发版（调 tools/ship.py）：--normalize-only → sync → build → test → verify:all → commit → 并行 deploy --no-sync + push
python3 tools/sync.py                         # 与线上编辑台三方对账（--mine / --theirs 解冲突）
python3 tools/deploy.py --dry-run             # 预演增量上传清单（--all 全量；--all --prune 清理远端孤儿）
tcb fn deploy api --force                     # 修改 functions/api/ 后单独部署云函数

ruff check tools/*.py && pyright tools/*.py   # Python 静态检查
oxlint --type-aware --type-check --deny-warnings site/ functions/ tools/
```

## 构建闸门（`npm run build` 自动执行）

1. **`check_terms.py`（G1–G5）**：以 `tools/items.py`、`data/derived/term-items.json`、`data/derived/term-perks.json` 为唯一术语真相。覆盖全部源稿（G1–G5）、`data/authored/` 站内文本与 `assets/rec/*.json.gz`（G1/G2/G3 反查/G4）及 18 份手写页面/脚本（`index.html`、`eververse/{index.html,app.js}`、`assets/{armor-rng,app,home,chart,img-studio,dialog}.js`、`changelog/app.js`、`weapons/{app,pvp}.js`、`builds/new/form.js`、`dps-ranking/filter.js`、`calc/app.js`、`tier/app.js`、`poster/app.js`、`emblems/app.js` 的 G1）；任何禁用词、错色 token、未定义 class 或色板不一致直接中止。
2. **`check_type.py`（T1–T6）**：禁止中文吃进宽字距（`>.2em`）、禁用非法 `background` 简写颜色层与嵌套 `:has()`、检查 HTML 开闭标签、禁止小数像素字号与越出五档字号表、禁止资料页正文块加窄 `max-width`、锁定 `--wrap` 两档白名单（`--wrap-std`/`--wrap-wide`）。
3. **`check_shell.py`**：校验 `shell.py` 外壳（含 `shell.SW`、`shell.NOTICE`、`shell.HIT`、`shell.EDIT`）全站逐字一致、首页卡片目标文件/配色/配装数与磁盘产出一致且不残留 `.entry-stamp`、首屏关键外壳 gzip 体积不超过 `SHELL_BUDGET`（34 KB），以及所有资料页进入搜索索引。改共享外壳片段需同步手写页面。

## 前端性能与部署红线

- **首屏与按需加载**：`markup.loading_attr()` 统一判定 `fetchpriority="high"` 与 `loading="lazy"`；`assets/site.css` 拆出首页 `assets/home.css` 与记录页 `assets/rec.css`，`<= 1.5 KB` 的页面 `style.css` 直接内联进 `<style>`；拼音匹配 `assets/pinyin-dict.json.gz` + `assets/pinyin-match.js` 全站按搜索框聚焦/输入或 `?q=` 懒加载，不在 HTML 首屏硬引；长页 `content-visibility: auto` 不可套在含 `sticky` 后代的容器上，且只写 `contain-intrinsic-height`（禁写含宽度的 `contain-intrinsic-size`）。
- **静态资源与缓存**：`deploy.py` 暂存上传时对 JS 批量运行 `bun build --no-bundle --minify`（无 `bun` 时回退块注释与缩进剥离）、对 CSS 运行 `minify_css` 并执行 `node --check`，并通过 `SKIP` 排除 `rotation/{eververse,xur,stats,likes}.json`。图标均按内容 md5 前 10 位命名 `.webp`，**严禁原地覆盖 `.webp`**。线上 `starside.work` 走 CloudBase 个人版 HTTP 网关（`tcbgw`，HTTP/1.1、无服务端 gzip、全类型默认 `max-age=300`；详规见 `.agents/rules/deploy.md`），大体积纯数据载荷统一走 `.json.gz` + 客户端 `DecompressionStream('gzip')` 与 `Cache API` 持久缓存；20 个 `recpack.RECPACK_PAGES` 记录块页采用 `RecPack` 薄 HTML 壳 + `assets/rec/*.json.gz` + `assets/engine.js` 先过滤后视口窗口水合；全站引用图标通过 `tools/iconpacks.py` + `tools/build-icon-packs.py` 打包为无重复 SSIP 二进制包（`assets/packs/*.bin`、`index.json.gz` 与 `sw-ver.js`），由 `site/sw.js`（`shell.SW` 注册）执行 7 槽白名单缓存（`starside-data-v1`、`starside-wpn-v1`、`starside-builds-v1`、`starside-packs-v1`、`starside-ico-v1`、`starside-meta-v1`、`starside-shell-v1`），按清单版本 Cache-First 缓存非管理端 JS/CSS 并以 SWR 缓存 HTML，同时透传 `/api`、`admin/` 与 `rotation/*`；不引入构建哈希文件名。
- **发布纪律**：部署前工作区必须干净；`--prune` 禁止与增量部署混用；严禁使用 CloudBase 控制台「更新服务」（仅用于紧急回滚）。

## 验证与工作流

- **验证层次**：`npm run build`（三道闸门）→ `npm test`（离线单元测试与一致性回归）→ 隔离 HTTP 端口 + `playwright-cli`（禁止在含 `content-visibility: auto` 长页用 `--full-page` 截图；用完立即 `close` 并清理会话）→ `ruff` / `pyright` / `oxlint`。
- **提交规则**：Solo 项目直接提交 `main`；仅在用户明确要求时执行 `sync.py`、`deploy.py`、`tcb fn deploy` 或 `git push`。
