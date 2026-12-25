# AGENTS.md — Destiny 2 Starside

> Destiny 2 中文桌面资料台（`starside.work`），零依赖纯静态站点（`site/`）+ 腾讯云 CloudBase 云函数（`functions/api/`）。高信息密度、视觉克制、面向中文玩家。

## 1. 领域不变量与明确边界

- **生成产物一律不手改**：资料页改 `references/` 或 `data/authored/`，页面结构改 `tools/` 生成器 `render()`，均重跑 `npm run build` 生效；`site/` 为唯一部署目录。
- **数据层唯一契约**：`data/catalog/` 为只读 Manifest 蒸馏层（`facts.py --distill` 不触碰 `data/authored/`）；`data/authored/` 与 `references/keys/` 强制显式带类型主键 `EntityRef = <ns>:<id>`（`item:`/`perk:`/`set:`/`trait:`/`stat:`/`site:`，零裸数语法糖），合成实体以 `site:<slug>` 登记在 `data/authored/entities.json`，分节行索引另用 `row:` 合成键；`data/index/`、`references/builds/`、`data/catalog/` 与 `functions/api/xur-recs.json` 为消费层/源稿短键边界；读取与等价归并统一走 `tools/resolve.py`（`Facts`、`parse_ref()`、`Facts.canonical()`）。
- **静态数据版本与缓存桶**：全站 `.json.gz` 统一顶层 `"ver"`（`tools/shell.py::DATA_CACHE = "starside-data-v2"`，`site/sw.js` 与 `site/assets/boot.js` 同源）；护甲部位展示口径统一为 `头盔 / 臂铠 / 胸甲 / 腿甲 / 职业物品`（定义在 `tools/markup.py::ARMOR_PARTS`）。
- **静态路由**：`serve.json` 禁用 `cleanUrls`，所有站内链接写全 `xxx/index.html`。
- **公共样式与辅助唯一源**：视觉与排版细则见 `design.md`，语义配色与共享控件（`.tool-chips`/`.facet-bar`/`.tuck-row` + `.toggle`、`.tool-search`、`.tool-empty`、`.op`）唯一定义在 `site/assets/site.css`（先引 `assets/site.css` 再引页面 `style.css`，禁另起私有类重画同类交互或选中指示器）；生成器文本剥离、标记解析（`inline()` 默认 `rich=False`）与图标加载属性统一走 `tools/markup.py`，外壳片段唯一定义在 `tools/shell.py`。
- **界面克制与文案红线**：工具/图鉴页不写操作说明书式页首简介；同一数字不上下重复报数；卡片与弹窗不暴露内部工程字段（色值、提取实现）；无内容直接省略（不写「暂无说明」或空横杠占位）；页脚不声明数据来自 Bungie / Manifest。
- **原生模态框底线**：`<dialog>` 外部点击关闭统一走 `site/assets/dialog.js::bindDialogDismiss()`（要求 `pointerdown` 与 `pointerup` 同落遮罩外侧，防拖出误关），且容器自身禁 `:focus-visible` 整框焦圈。
- **显式 Anti-Goals**：**仅面向桌面端**，不做窄屏/触屏响应式适配；不引入前端构建打包或哈希文件名；Solo 项目直接提交 `main`，非明确要求绝不执行 `sync.py`、`deploy.py`、`tcb fn deploy`、`tools/ship.sh` 或 `git push`。

## 2. 易踩陷阱与非常规索引

- **混合目录覆盖陷阱**：
  - `functions/api/{dialect.js,source.js,rec-schema.json,xur-recs.json}` 由 `tools/build-terms.py` 生成/同步，**严禁手改**。
  - `site/` 内除手写页（`index.html`、`404.html`、`sw.js`、`eververse/`、`admin/` 主源码与各页 `style.css` / 交互脚本）外，生成的 HTML、数据 `.json.gz`、`edit.json`、`builds/view.bundle.js`、`assets/{packs,rec}/*`、`assets/pinyin-match.js`、`admin/pages.js` 均由构建覆写，**严禁手改**。
  - `.gitignore` 对 `references/` 采用「全忽略 + 白名单」，仅放行 `docs/`（散文/表，改文案直接改 `.md`）、`keys/`（主键骨架，改行文案改 `data/`）、`builds/` 与 `pages/`，新增源稿须落入对应子目录；`data/index/` 不入库。
- **图标、渲染与加载陷阱**：
  - `.webp` 图标按内容 md5 前 10 位命名，**严禁原地覆盖 `.webp`**。
  - 长页 `content-visibility: auto` 禁套在含 `sticky` 后代的容器上，且只写 `contain-intrinsic-height`（禁写含宽度的 `contain-intrinsic-size`）；用 `playwright-cli` 验证这类长页时禁 `--full-page` 截图，用完立即 `close`。
  - 禁止在 `<head>` 为 Cache-API 托管的 `.json.gz` 加 `<link rel="preload" as="fetch">`，禁止在 HTML 首屏硬引 `assets/pinyin-match.js`（须交互按需加载）。
- **发布陷阱**：`deploy.py` 要求工作区干净，且禁止将 `--prune` 与增量部署混用（`--prune` 仅配 `--all`）；严禁在 CloudBase 控制台点「更新服务」（仅限紧急回滚）。
- **新增页面必接联动**：
  - 普通资料页：同步在 `site/index.html` 加 `.entry` 卡片并在 `tools/build-home.py::PREVIEW` 登记。
  - 独立工具 / 图鉴页：除首页卡片、`PREVIEW` 与 `shell.sync_card()` 外，须接齐 `shell.FIXED` + `shell.has_search()`、`check_terms.HANDWRITTEN_G1`、`build-icon-packs.py::_data_payload_version()`；含独立图片目录须接入 `iconpacks.py` SSIP 分片与 `page_cold_packs()`（禁留散图跑 HTTP/1.1）；含中文检索数据须接入 `pinyin.py` 字符集与 `check_shell.py` 按需拼音守卫。
- **按需查阅的本地手册（改前先读）**：
  - 视觉、配色、版心与桌面交互：`design.md`
  - 资料生成器、源稿方言与更新日志：`.agents/rules/pages.md`
  - 推荐配装、合集、填表页与 DIM 导出：`.agents/rules/builds.md`
  - 军械库、属性/T 级与作者光圈：`.agents/rules/weapons.md`
  - 增伤/减伤计算器引擎与规则表：`.agents/rules/calc.md`
  - 全站搜索、`app.js`、星空与按需前端模块：`.agents/rules/frontend.md`
  - CloudBase API、权限、在线编辑台与三方对账：`.agents/rules/backend.md`（改 `tools/sync.py` 或同步/配装云函数动作另读 `.agents/skills/sync-protocol/SKILL.md`）
  - `tcbgw` 平台约束、`.json.gz`/`RecPack`/`SSIP` 与 `sw.js` 缓存架构：`.agents/rules/deploy.md`
  - 端到端真浏览器校验流程：`.agents/skills/verify/SKILL.md`

## 3. 常用命令

```bash
# 本地预览与增量构建（自动执行三道闸门：check_terms G1-G5 / check_type T1-T8 / check_shell）
npm start                                                   # serve site -l 3000 -c ../serve.json
npm run build                                               # 增量构建（支持 --force / --all / --normalize-only）
python3 tools/convert-doc.py [slug]                         # 单篇资料页重建（其余单页生成器见 tools/{convert,build}-*.py）

# 离线回归、静态检查与真浏览器校验
npm test                                                    # Python unittest + Node 离线回归
npm test -- --all                                           # 全量语料 + ruff / pyright / oxlint（与 CI 一致）
npm run verify                                              # 0-token 真浏览器增量校验（受改动路由 + 匹配探针）
npm run verify:all                                          # 全站发现路由 + 6 探针（发版前自动执行）
ruff check tools/*.py && pyright tools/*.py
oxlint --type-aware --type-check --deny-warnings site/ functions/ tools/

# 数据维护（按需手动运行）
python3 tools/facts.py --distill                            # 换 Manifest 重蒸 data/catalog/（可选 --src <目录>）
python3 tools/migrate.py --check                            # 配装源稿 markdown ⇄ JSON 往返一致性
python3 tools/icons.py --pull                               # 拉取缺失官方图转 WebP
python3 tools/ddc.py --check                                # 检查上游 DDC 差异（--update 刷新；例外记 data/authored/ddc-ignore.json）

# 远端对账与发布（仅在用户明确要求时执行）
python3 tools/sync.py                                       # 与线上编辑台三方对账（--mine / --theirs <_id> 解冲突）
python3 tools/deploy.py --dry-run                           # 预演增量上传（--all 全量；--all --prune 清理远端孤儿）
tools/ship.sh "提交信息"                                     # 完整发版（normalize → sync → build → test --all → verify:all → commit → deploy + push）
tcb fn deploy api --force                                   # 单独部署 functions/api/ 云函数
```
