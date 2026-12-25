---
paths:
  - "site/assets/app.js"
  - "site/assets/boot.js"
  - "site/assets/engine.js"
  - "site/assets/test-notice.js"
  - "site/assets/chart.js"
  - "site/assets/rota.js"
  - "site/assets/spark.js"
  - "site/assets/home.js"
  - "site/assets/armor-rng.js"
  - "site/assets/sky.js"
  - "site/assets/sky-core.js"
  - "site/assets/sky-page.js"
  - "site/assets/pinyin-match.js"
  - "site/dps-ranking/filter.js"
  - "site/sw.js"
  - "tools/build-search.py"
  - "tools/pinyin.py"
---

# 全站搜索与 app.js

管浏览器里跑的那两件：全站搜索索引，以及 `assets/app.js` 建的工具条、过滤、
分节高亮与列组开关。
改 `assets/app.js` 或 `tools/build-search.py` 之前读这一份。

页面专属的几段拆成按需 ES 模块，由 `app.js` 认出该页的 `data-*` 或结构时动态
`import()`：`chart.js`（压光伤害页观测仪）、`rota.js`（轮换速查表与周期定位，读统一契约 `activities.json` 并在 `now > resetAt + 4min` 时显式告警）、
`spark.js`（多列表内联迷你条形图）、`../dps-ranking/filter.js`（DPS 排行筛选条）、
`home.js`（首页全站搜索框）与 `sky.js`（首页星空）。按页按需加载，`app.js` 保持精简。

星空分三个文件。`sky-core.js` 是公共件：恒星、星座、光点、流星、银河雾的画法，加上
`rng`、`token` 这类小工具，`sky.js` 与 `sky-page.js` 各自 import；恒星与星座怎么生成由各页自己写。
颜色从 `:root` 的 `--bone`、`--accent` 现取，不写色号。

`sky.js` 只有首页用：`.starfield` 画布上的星图、首屏之外卡片的浮起、字标扫光、
分组标题刻度尺的相位、卡片节点之间的星轨。系统要求减少动效时只画一帧静态星图，其余三项不跑。

`sky-page.js` 是内页页首的星空窗，只画 `.page-head` 那一片（恒星、银河雾、本页的星座、流星），
往下的正文背后不画。它不经 `app.js`，由页面 `<head>` 里的 `<script type="module">` 载入
（`shell.head(sky=True)`，用 `shell.page_head()` 的页面都要带）：没有工具条的页面不引 `app.js`，
挂在 `app.js` 上这几页就没有星空。它自己建一张 `.starfield[data-page]` 画布，`site.css` 让它淡入。
窗滚出去之后动画循环停掉，滚回来再起；系统要求减少动效时只画静态一帧，滚动时重画。
星座的种子取 `main[data-src]`（没有就取 `<h1>` 文字），节点数按 `clamp(SECTIONS + 3, 6, 11)` 钳在 6–11 之间。
窗的下沿缺省是标题下的规线；页首上写了 `data-sky-end="<选择器>"` 的，取那个元素的下沿
（军械库写 `.wpn-scope`，让搜索框留在窗的尾巴里）。那个元素**不能是 sticky 的**：滚过一段之后
量到的不是它排版时的位置，窗的下沿会随滚动位置漂。
`check_shell.py` 钉着：带 `.page-head` 的页面必须引 `assets/sky-page.js`。

共用件（`tuck`、`onResize`、`words`、`hit`、`slot`）由 `app.js` 传进去，模块里
不重抄一份。路径按 `document.currentScript.src` 现算：这是个 classic script，
`import()` 里写相对路径按文档基址解，而资料页嵌在各自的目录里，深浅不一。
载入失败要 `console.error` 炸出来，不静默吞掉——吞掉的话页面上只是少一张图。

资料库物品名的拼音与英文检索走 `assets/pinyin-dict.json.gz` + `assets/pinyin-match.js`（构建时由 `tools/pinyin.py` 按
`data/` 里物品、套装、护甲模组族的中文名现裁词典 `d`，带中文白名单 `w`、英文名 `e` 与独立的副本别名表 `a`）。拼音与英文只打在物品名上：首页 `ranked()` 的条目名档、
资料页工具条从行标题／`.r-nm`／`h4`／`h3` 取出且落在白名单里的那一截、军械库
的武器／护甲／套装名。副本名不进物品拼音白名单 `w`，改由 `starsidePy.expand()` 按别名表 `a` 展开（4 字母及以下英文缩写整词匹配，5 字母及以上英文名 ≥3 字母前缀匹配，中文别称 ≥2 字前缀匹配），覆盖首页全站搜索、资料页工具条与军械库（含 `source:`、`sets` 作用域 `is:` 及对应补全）；介绍、首领名与词条说明仍是原文子串。
全拼、简拼、中英混与多音字；英文名大小写、连字符与撇号不计。
拼音词典与匹配器全站一律按交互按需懒加载（搜索框聚焦/输入或 URL 带 `?q=` 时由 `app.js`、`home.js`、`weapons/app.js`、`builds/new/form.js`、`calc/app.js` 经 `assets/boot.js` 按需拉取并缓存至 `starside-data-v2`），不在 HTML 首屏硬引（由 `check_shell.py` 钉住）。

`assets/boot.js`（`window.starsideBoot`）统一负责 `.json.gz` 解压（`0x1f 0x8b` 魔数判定 + `DecompressionStream('gzip')`）、`starside-data-v2` / `starside-builds-v1` `Cache API` 读写与部署偏斜保护（仅按响应 `data.ver` 写键并清理同路径旧 `?v=*`；`ver === ''` 且无 `__ssPre` 时直连 `fetch` 不读写缓存），服务 `assets/search.json.gz`、`admin/terms.json.gz`、`assets/pinyin-dict.json.gz`、20 份 `assets/rec/*.json.gz`、`builds/*.json.gz` 与 `calc/{wd,dr}.json.gz`。

`assets/search.json.gz` 由 `tools/build-search.py` 生成，**不手改**。
站点全局的机制与闸门在 `AGENTS.md`，视觉规范在 `design.md`。

## 全站搜索

首页 `index.html` 的 `.hero-search` 是搜全站的入口；资料页工具条上那只只搜本页，两者互不影响。

索引 `assets/search.json.gz` 由 `tools/build-search.py` 从已生成的页面现扫，不手改：改文案改源稿，
重跑 `npm run build`。扫产出而不是扫源稿：三个生成器的产出结构统一（`section[id]`、
`.gen tbody tr`、`.mod`、`.set`），一份实现覆盖全部页面；源稿那边要按生成器分三种方言处理，
且没有分节 id，链过去落不到位置。页面清单取 `shell.pages()`，与 `check_shell.py` 同一份，
新增一篇资料不必回来登记。

产出为确定性 gzip 压缩 JSON（`{"ver": ..., "data": [...]}`），经 `assets/boot.js` 拉取并持久缓存进 `starside-data-v2`（本地开发走 `npm start`）。
记录按页面、分节分组，按出现顺序归属前面最近的页面与分节：

| 记录 | 形状 |
|---|---|
| 页面，每页一条 | `{"u":路径,"t":标题,"d":描述}`，其后是这一页的分节与条目。源稿写「数据源：是」的再带 `"c":1` |
| 分节，每节一条 | `{"a":锚点,"l":分节}`，其后是这一节的条目 |
| 条目 | `[名称, 全文]`，全文里第一个 `¶` 代写名称；全文末尾接英文名 |
| 条目，全文与前一个同名条目相同 | `[名称]` |

为压缩载荷与运行时内存占用，页面与分节不在每个条目上重复，
名称不在全文里再写一遍，同名条目逐字相同的全文只写一次（异域武器、异域护甲的
详解页与刷取清单页各有一百多条相同）。首页 `home.js` 的 `unpack()` 把它展开回
每条带齐 `u` `a` `l` `n` `x` 的记录，匹配、排序与渲染只认展开后的形状。
全文里本来就有 `¶` 时 `build-search.py` 中止：展开会把那一处换成名称。

排序仍是三档：页面标题、条目名、正文。每一档里带 `c:1` 的 Compendium 页排在前面，
扫描顺序作次键，所以「枯萎囤积」先出异域武器详解、再出刷取清单。武器名命中
（详解、刷取、购物清单三页、武器 PERK／框架、传说刷取）时，在 DDC 条目名之后
插一条跳到 `weapons/index.html?q=`；只命中了「异域武器」这类页标题时，插在
DDC 页面命中之后。护甲、首领、配装不跳。这一条不计入命中数。
`tools/quality/frontend.cjs` 钉住标旗、枯萎囤积的顺序、以及搜「卡鲁斯大帝」不跳。

英文名接在全文末尾，从 `data/` 记录的 `i18n.en.name` 取（manifest 蒸馏而来）。**只进全文那一格，不上页面**：站点是中文站，英文名在正文里
出现一次都会破坏版式。`tools/quality/frontend.cjs` 用
`home.js` 的 `unpack()` 展开索引后钉着这一条——掉了的症状是「搜中文照样能搜到」，
没有人会发现。同一条测试也查展开结果：每个条目挂得上页面与分节，全文里不剩 `¶`。

索引是页面文本的第二份副本，但它在另一个文件里、不进任何页面的 HTML，
各生成器的逐字保真闸门因此照旧成立。

表格行逐格取再用空格接。产出里格与格之间没有空白，整行剥标签会把相邻两格粘成一个词「1最后遗愿」。格内的行内标签照旧粘着，那与页面上 `textContent` 的行为一致，
两处搜索的匹配范围因此相同。合并块的续行没有 `<th>`，名称沿用上一行的，
它们本来就属于同一个行标题。

折线图页的表不进索引（`.toolbar` 带 `data-chart`）：行里全是坐标点（`-100 0.000 0.000`），
搜出来读者也用不上，整页只留页面本身那一条。

`check()` 那一档的闸门写在脚本里：每页至少一个带 id 的分节，分节必须取得到标题，
模组与套装必须取得到名称，任一条不合即中止。

### 新增内容怎么进索引

什么都不必登记，跑 `npm run build` 即可。新增一行表格、一个模组、一整篇资料，
索引都从产出现扫；页面清单走 `shell.pages()`，新页面自己会出现在里面。

`check_shell.py` 钉住这一条：清单里的每个页面都得在 `assets/search.json.gz` 里出现，
只跑了生成器、忘了跑 `build-search.py` 的那一次当场报出，不等读者搜不到才发现。

### 站内链接落到行上

站内链接一律写成 `<页面>?q=<词>#<锚点>`，落地由目标页自己的搜索框接手过滤
（`app.js` 的 `filter()`），读者不必在一整节里自己找。三处生成：

| 来源 | 谁补的 |
|---|---|
| 全站搜索的命中项 | `home.js`，过滤词就是读者输入的那个 |
| 配装页的每一格 | `builds/render.js`，过滤词取自词表与赛季分片 |
| 资料页正文里的站内链接 | `convert-doc.py` 的 `land()`，文字在目标页是行标题时才补 |

`land()` 从目标页的源稿现算锚点，不读产出：同一次构建里产出可能还是上一版，
锚点会指错分节。文字在目标页找不到同名行就原样留着（changelog 里那些指整页的链接
本来就该落页顶）。

两条落地约束，由 `vocab.check_landing()` 钉住，`npm run build` 时执行：

1. 过滤词必须在目标页滤得出条目。词在那一页一个字都不出现时，读者看到的是一张
   空页：比不过滤更糟，且 href 本身完全正常，从产出上查不出来。护甲模组的变体因此
   用复合行的名字当过滤词，「电弧虹吸」在那一页一次都不出现。
2. 分节标题那一类条目不带过滤词，只滚到分节：它们是分节不是行，拿去过滤会把整页
   行滤光。

没有搜索框的页面不加 `?q=`。判据按 `app.js` 的三档来（列组模式与折线图模式整块不
建搜索），**不能只看 `data-item`**：神器模组页用的是缺省选择器，工具条上一个 `data-*`
都没有，按那一条会被判成没有搜索框，147 个模组的链接整批丢掉过滤词。

### 点开一条命中之后

命中项的链接写成 `<页面>?q=<词>#<锚点>`。落到那一页由那一页自己的搜索框接手过滤
（`app.js` 的 `filter()`），所以索引不必知道条目落在页面里的哪一行，锚点给到分节即可；
没有搜索框的页面（索引带 `ns:1` 标记）只滚到分节。先过滤再滚：defer 脚本在解析完成后、锚点定位前执行，
顺序天然是对的。

索引不进首屏，由 `home.js` 经 `starsideBoot.load()` 从 `assets/search.json.gz` 取回并持久缓存至 `starside-data-v2`。取回仅在首次搜索交互（`pointerdown` / `focus` / `input`）时懒加载，不做空闲预取。取不到时在计数位（`.tool-count`）上报出来，不留一个搜不出东西的空框。

## assets/app.js

首页走 `.hero-search` 那一支：建全站搜索框与命中列表，其余分支一概不跑。资料页的工具条
（搜索框、跳转 chip）从 DOM 读取分节标题构建，**不在 HTML 里写任何源文本**：写了就等于页面出现源表格文本的第二份副本，保真自检立即报重复。

选择器由页面在 `.toolbar` 上用 `data-*` 声明，缺省是神器模组页那一套，所以那一页的 HTML 一个字不用改：

| 属性 | 缺省（神器模组页） | 护甲套装页 | 资料页（`导航：是`） |
|---|---|---|---|
| `data-section` | `.artifact` | `.cat` | `.block` |
| `data-item` | `.mod` | `.set` | `.gen tbody tr:not(.lane)` |
| `data-label` | `.art-head h2` | `.cat-head span` | `.sect-label` |
| `data-noun` | 模组 | 套装 | 条目 |
| `data-chip-label` | 神器 | 分类 | 分节 |

20 个 `recpack.RECPACK_PAGES` 记录块页采用 `RecPack` 薄壳 + `assets/engine.js`（`window.starsideEngine`）渲染：`<main>` 通过 `data-rec-pack` / `data-rec-ver` / `data-rec-page` 声明数据包，经 `assets/boot.js` 加载 `assets/rec/<slug>.json.gz` 并持久缓存至 `starside-data-v2`。`engine.js` 执行先过滤后水合：默认首屏同步挂载前 `INITIAL_BATCH = 12` 条，其余各未水合分节各自挂载 `.rec-sentinel` 由 `IntersectionObserver`（`rootMargin = '600px 0px'`）随上下滚动按节增量水合；带 `?q=` 或触发搜索/筛选时先对内存条目过滤、仅挂载命中项（检索字段含 `item.st` 副标题与武器词条拼音，`rid` 按 3 段键驻留）；点击 `#sec-N` 跳转或 `?q=...#sec-N` 落地时同步水合目标分节再滚动。`engine.hydrateAll()`、`engine.editMap()` 与 DOM `data-b` 供 `admin/edit.js` 进编辑态时全量水合并直接读取记录 SHA 与编辑坐标，不再依赖 `edit.json`。

另有一个可选的 `data-chip-break`：值等于哪枚 chip 的文字，就在那枚之前插一个占满整行的空项，chip 从那里另起一行。源稿写「跳转分行：」，护甲模组页用它把五个部位与十一个副本分成两行。

切一屏内容的 chip 一律 `history.replaceState`，只有钻进详情才压栈。跳转 chip
（`assets/app.js`）、合集目录（`builds/set.js`）与编辑台那三枚标签（`admin/admin.js`）
都是在同一屏里换个位置，走原生的片段导航点一枚攒一格，点五枚就得按五下返回键才出得去
这一页。跳转 chip 拦下默认行为自己滚，`href` 原样留着供右键复制与中键新开。
`file://` 下 `replaceState` 抛 `SecurityError`，所以 hash 即状态的那一处（合集目录）
先试再拦，抛了就放行、退回原生导航；跳转 chip 的地址栏不同步不影响滚动，不必回退。
编辑台从列表点开一条（换成收件箱版面）照旧 `pushState`：那才是钻进去一层，返回键
该回到列表；收件箱里换条、审完跳下一条就地 `replaceState`。

搜索按条目的 `textContent` 过滤，整行不命中隐藏行，整节不命中隐藏分节与其 chip。隐藏靠 `hidden` 属性，`site.css` 里一条 `[hidden] { display: none !important }` 兜住：条目本身是 grid / flex，组件规则又排在 `site.css` 之后，不加 `!important` 就得每个组件页重述一遍。神器模组页检索期间三档并排对照关系失效，清空即恢复。

`.toolbar` 带 `data-cols` 时走列组模式（武器框架页），搜索与分节 chip 整块不建：chip 文字取自表头的 `data-g`（属性值，不是正文，不进保真比对），开关落成一张内建样式表按列序下的 `display: none`。同一列要下两条规则：合并行没有 `<th>`，序号整体前移一位，只下一条会让合并行错位隐藏。`data-solo` 里的组一次只开一组。

`.toolbar` 带 `data-facets` 时多出几行维度 chip（配装索引页）：搜索与跳转 chip
照旧建，下面按维度各加一行。维度从条目上现扫，不写进 HTML：写了就是同一份文本的
第二个来源。同行多选取并集、行间取交集，再与搜索框取交集；`filter()` 里那句命中判断
因此接上一个 `facetPass(i)`，隐藏与空节收起全都复用现成的那几段。

`.toolbar` 带 `data-chart` 时走压光观测仪模式（压光伤害页），同样不建搜索与分节 chip：从 `.gen` 表现读数据画 SVG，画完由 `tuck()` 收起源表（见《资料文档页》那一条），并通过面板头栏「数据表」按钮支持按需原地展开完整数值。面板提供三视图切换（`mult` 伤害倍率、`marginal` 每光收益、`ehp` 等效怪血量）、实战区缩放开关（`.zoom`，`-50~+20`）、预设标注开关（仅倍率视图显示）、曲线图例显隐开关与底部光等差滑杆（`.cd-slider`）及读数面板。SVG 坐标系固定 `960×320`，等比缩放；浮层读数框 `pointer-events: none` 以免抢占指针事件导致抖动。
图表模块载入期间预留图表位置并隐藏源表；模块失败时显示错误并恢复源表。无 JavaScript 时源表照常可读。

## 其余独立前端模块

- **站点公告与更新日志（`tools/editorial.py` + `tools/build-home.py` + `changelog/app.js`）**：`references/docs/notices.md` 声明 `版式：公告`，由 `convert-doc.py` 委派 `editorial.render_notices()` 产出左栏期号目录与双列图文专题，`build-home.py` 复用 `PREVIEW` 数据同时填充 `/notices/` 图文槽位与首页军械库下方的「近期上新」3 卡橱窗（`#recent-updates`，可按 `data-nid` 收起并写入 `localStorage.sn`，下期自动重开）；旧浮窗 `assets/notice.js` 与 `build-notices.py` 已退役。`changelog/app.js` 提供更新日志左栏类型筛选、按月直达与实时搜索。
- **护甲 3.0 推算器（`assets/armor-rng.js`）**：UMD 模块暴露 `window.ArmorRng`，基于 Bungie 原型插槽池（`1315181101`）与第三属性池（`445741600`）的共享随机数权重矩阵推算机灵聚焦分配；源稿写 `推算器：是` 时自动 `mountAll()`，`eververse/` 按需调 `ArmorRng.mount(...)`。
- **输出手法筛选与内联条形图（`dps-ranking/filter.js`、`assets/spark.js`）**：由 `app.js` 在命中对应表格结构时动态 `import()`；`filter.js` 提供职业、类别、可续与隐藏整活/Bug 四维筛选，`spark.js` 按数值列生成内联迷你条形图与千位分组排印。
- **测试域名劝返与 Service Worker（`assets/test-notice.js`、`site/sw.js`）**：按需加载条件、白名单缓存桶与拦截规则统一见 `.agents/rules/deploy.md`。

