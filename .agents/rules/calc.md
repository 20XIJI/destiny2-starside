---
paths:
  - "site/calc/**"
  - "tools/build-calc.py"
  - "data/authored/calc/*.json"
  - "tools/quality/calc.cjs"
---

# 增伤与减伤计算器

管 `site/calc/`（`calc/index.html`）的构建校验、双模式纯计算引擎、交互面板、配装导入与离线回归。手写源码为 `site/calc/{engine.js,app.js,style.css}` 与声明式规则 `data/authored/calc/{wd,dr}.json`；`site/calc/index.html` 与 `site/calc/{wd,dr}.json.gz` 由 `python3 tools/build-calc.py` 生成，**不手改**。

## 构建与校验（`tools/build-calc.py`）

- **声明式输入与硬校验**：读 `data/authored/calc/{wd,dr}.json`，校验顶层 `mode`、`categories`、`artifacts`（与 `references/keys/artifact-mods.md` 当季神器逐项一致）、唯一 `id` 与 1–3 位小写字母数字短码 `code`（`CODE_RE`）、公式白名单（`VALID_WD_FORMULAS` / `VALID_DR_FORMULAS`），以及带类型 `refs`（`<ns>:<id>`）、`setHash`/`setPieces`（2 或 4，`data/catalog/sets.json`）与 `artifact` 归属。
- **零外链与详情渲染**：禁止 `bungie.net` 或任何外链；所有 `icon` 须在 `site/` 盘上存在，`href` 落到站内现有文件，护甲模组变体缺链由 `_fill_mod_variant_hrefs()` 从 `data/derived/mod-variants.json` 补齐。`_resolve_full_info()` 优先取对应记录 `Facts.mechanic()` 的 `details`、回退内联 `info`，过 `items.misspelled()`（G1）并由 `markup.inline(rich=True)` 渲染；`_sort_sources()` 写入展示序 `ord`。
- **确定性产出**：`pack_payload()` 产出带 8 位内容 md5 `ver` 的 `site/calc/{wd,dr}.json.gz`；`render_html()` 产出薄壳 `site/calc/index.html`，在 `<main id="calc-app">` 挂 `data-dr-ver`、`data-wd-ver`、`data-shards`，外链 `style.css` 与 `../assets/boot.js`、`engine.js`、`app.js`。

## 计算模型（`site/calc/engine.js`）

`engine.js` 为无 DOM 的 UMD 纯模块（`window.starsideCalcEngine` / Node `require`），全部状态变更先过 `sanitizeState()` 钳制范围并执行硬互斥（数值常量与插值节点以 `data/authored/calc/{wd,dr}.json` 与 `engine.js` 为唯一真相）。

- **武器增伤 & 易伤（`computeWD()`）**：
  - 8 类目标档位（`boss`/`minor`/`major`/`champion`/`miniboss`/`vehicle`/`construct`/`shield`）：`construct` 免疫 `cat === 'debuffs'` 全部易伤，`shield` 额外乘护盾匹配倍率；支持 `__enhanced` 强化 Perk 开关（默认开）。
  - 4 个单值取最大桶（`MAX_ONLY_GROUPS`：`global`/`empowering`/`surge`/`activity`，同桶仅最高项生效，其余标 `superseded: true`）；`group === 'melee'` 桶内相加后乘入；其余独立乘区连乘 `*(1 + val)`；负向词条按 `penalty` 乘入，首领按声明乘 `bossScale`；`modifierOnly` 不直接二次相乘，仅改写目标源上下文并在明细展示边际增量。
  - `weaponsStat`（0–200）按标准/威能模式分段作用于 0–100 与 100–200 对应目标档位；`primaryHoning` 走 `PRIMARY_HONING_KNOTS` 线性插值。
- **伤害抗性 & 有效生命（`computeDR()`）**：常规抗性连乘承伤系数 `multiplier = Π(1 - effDR)`、`totalDR = 1 - multiplier`；环境倍率叠加 `incomingMult = multiplier × pressure × threat × twistedMult`（压光 `pressures`、元素威胁 `threats`、扭曲修改器）。EHP 拆为生命（含固有生命抗性）、护盾（`shieldHP(health-stat)` 走 `SHIELD_KNOTS`）与覆盖护盾（职业属性 101–200 叠加且带 `shieldOnly` / `appliesTo` 专属抗性），`incomingMult === 0`（100% 免伤）返 `Infinity`。
- **硬互斥与上限**：单神器硬互斥（`activeArtifact()` / `artifactLocked()`，DR 与 WD 各自保证至多 1 件当季神器）；胸甲抗性模组 `chestModCap = 3`（`modRoom()` / `chestModLocked()`，元素胸甲 `ELEMENTAL_CHEST_SET` 仅最高项生效其余标 `superseded`）；护甲套装 `setPieceCap = 5`（`setRoom()` / `setLocked()`，同 `setHash` 2 件与 4 件合并计件不重复累加）；超能互斥 `isExclusiveSuper()`（最多 1 个），`disabledInSuper` 在超能期间失效，`blockedBy` / `requires` 控制屏蔽与前置依赖。

## 间接触发与交互面板（`site/calc/app.js`）

- **`GRANTS` 间接触发（5 条链路）**：WD 的 `weakenGrant`→`weaken`、`radiant`→`radiant`、`blessing`→`blessing-of-the-sky`、`surgeGrant`→`weapon-surge`，以及 DR 的 `resistGrant`→`resist`（`effectiveResist` 1–4 层走 `resistPoly`）。引擎自动激活对应基础项，`app.js` 的 `grantSupersededInfo()` 与 `buildLedgerModel()` 在明细去重并标注「同源不叠加」或「被覆盖」。
- **界面与检索**：采用 `--wrap-wide`；左栏吸顶展示汇总、可点击反筛来源的乘区拆解条、目标/环境开关与明细，右栏提供筛选与卡片墙（悬停实时预览差值，点详情开原生 `<dialog id="calc-dialog">`）。搜索框支持 `Enter` 提交与聚焦，聚焦/输入经 `starsideBoot.ensurePinyin()` 懒加载拼音词典；`isDrPerk()` 隔离 `guards` 类别，英勇利刃防御词条仅在选定单枪胶囊后激活。

## 配装导入、分享与结果图导出

- **配装一键导入（`?from=<season>/<slug>&mi=<i>`）**：由 `builds/render.js::calcBtnHtml()` 生成入口；`app.js::runBuildImport()` 读 `<main data-shards>`，经 `starsideBoot.load('../builds/shards/<season>.json.gz', ver, { cache: 'starside-builds-v1', strict: true })` 与 `{dr,wd}.json.gz` 并行拉取后调 `engine.importBuild()`（**不读 `catalog.json.gz`**）。默认载入**仅角色**配置（映射 `dim.equipped`、`exoticArmorHash`、`params.mods` 叠层、`params.setBonuses`、神器与 `parseStatText()` 六维下限钳至 200），故意不默认开启武器 Perk 与异域武器源以避免多枪叠算失真；带增减伤词条的武器归入 `guns[]`，横幅提供「单枪加成」切换条（`data-imp-gun`，默认 `-1`「仅角色」），一次仅挂载单把武器。
- **URL 分享编解码**：每次状态变更经 `syncUrl()` 以 `history.replaceState` 同步 `?m=wd|dr&s=<base64url>`；`encodeShare()` / `decodeShare()` 采用 v1 紧凑载荷（以短码 `code` 作键、省去默认值），非法或版本不符统一返回 `{ ok: false, error: 'INVALID_SHARE' }` 并弹错回退默认状态。
- **PNG 结果图导出**：`exportResultCard()` 在 2× Canvas（宽 760px）上绘制品牌页眉、汇总、乘区/EHP 与生效明细，下载 `starside-calc-{wd,dr}.png`。

## 缓存、图标包与回归

- **数据缓存与图标包**：`{wd,dr}.json.gz` 走 `starsideBoot.load()` 落 `starside-data-v2`（`shell.DATA_CACHE`）；计算器独用本地图标由 `tools/iconpacks.py` 打包进 `site/assets/packs/local-calc.bin`。
- **离线回归（`tools/quality/calc.cjs`）**：随 `npm test` 执行，覆盖 DR/WD 全部公式与边界（EHP、压光、威胁、100% 免伤、分桶、造物免疫、间接触发）、单神器互斥与 3 槽/5 件上限、分享编解码往返与畸形输入拒绝、`fast-check` 属性不变量（缺失回退 200 次确定性随机），以及对 `builds/shards/s29.json.gz` 全量配装成员的穷举 `importBuild()` 校验与单枪隔离断言。
