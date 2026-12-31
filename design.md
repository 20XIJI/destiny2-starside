# design.md

Starside 的视觉、排版与桌面交互规范。新增页面、改样式、定颜色之前先读。实现细节、数据流与生成器约束见 `AGENTS.md`。

以下各条是默认，不是禁令。偏离哪一条，就在该页样式表里那条规则上方写下理由。写得出推导就成立，写不出就并回默认。

## 总原则

整页唯一的饱和色来自游戏自身的编码。外壳一律去饱和为骨白与石墨发丝线：不给外壳加彩色、不加发光边框、不加投影。

一个颜色出现在页面上，读者要能反推出它为什么是这个颜色。做不到就别给它颜色。

---

## 一、色彩

### 色相归元素所有

七个元素色相（电弧、冰影、虚空、缚丝、烈日、动能、棱镜）是游戏的既有编码，属于内容。只调亮度，不改色相。

不属于任何元素的游戏术语走 `--c-term`（`.term` 仅在 `armor-sets/`、`palette/`、`raid-guides/` 页面样式表局部定义，不进全局 `assets/site.css`），作者自己的话走 `--c-note`。给它们借一个元素色相，「颜色即元素编码」当场失效。

一条例外：连续量的色阶可以借用色相序列，前提是该列没有元素语义。血量、耗时这类连续量用单色相亮度阶分辨力不够（实测相邻档 ΔE 只到 16.7，而红→橙→金→黄绿→绿能到 21.0，首尾 88.1）。判据是「读者有没有可能把这里的颜色读成元素编码」，落在**列**上而不是整页：色阶那一列只装数值时，那里的绿不会被读成缚丝；同一张表别的列讲元素，读者也不会跨列去联想。反之，色阶那一列自身承载元素语义时，色相仍归元素所有，色阶退回单色相亮度阶。

例外的八个色值收在 `site.css` `:root` 的 `--g-1`..`--g-8`（供 `.gen` 色阶表的 `data-tier` 与 `.g-f`..`.g-s` 字母分级、`dps-ranking/style.css` 的 `.spk`/`.spk-tip` 与 `raid-guides/style.css` 的 `.rg-hp` 共用）。它不是内容语义渲染色（不以 `--c-*` 命名，也不进色板页）；生效范围由内容决定，只有源稿声明了「色阶：」的列才带 `data-tier`。军械库的作者评级与推荐光圈走 `--au-aegis`、`--au-lgpig` 与 `--bone`，不借用 `--g-*`。

元素之外的游戏内编码同样属于内容，照原色走。能量球是金、治疗是绿、威能弹药是紫、特殊弹药是绿、异域装备是金黄、神器是青绿、战斗人员是红，这些在游戏里本来就是那个颜色，站内不另分配。

新加一支渲染色要满足两件事：写得出游戏内的依据，且与全色板逐个比过 ΔE。各支渲染色的取色依据写在 `references/docs/palette.md`（不在此处重抄一份清单）；渲染色的全貌看由它生成的 `palette/` 页面，`assets/site.css` `:root` 与 `palette.md` 由 `tools/check_terms.py` 的 G5 逐条比对。

### 强调靠亮度与字重，不靠新色相

- 行内强调（`em` / `strong` / 表格与记录块内无类 `b`）用 `--bone` + `600`，不占色相。
- 连续正文（`.block p` / `.block ul`、`.gen tbody`、`.r-cell p`、`.pf-verdict-body`、`.pf-mech-body`）统一走 `--text-prose`（`#cdd2dc`），与主标题 `--bone`（`#ebe7dc`）拉开一档层次；次级标签与计数走 `--bone-dim`（`#9ea6b5`），**可读文字与小标签禁落入 `--bone-ghost`**（`#5b6472` 只留给占位 `—`、删除线、分隔符与弱线）。
- 绝大多数着色文字统一 `font-weight: 500`，不加 `text-shadow`。全页着色处逾千，颜色与正文已经有 ΔE ≥ 20 的色相和明度差，退回 `500` 中字重既保住可读性，又不会让连续出现的彩色词糊成一团亮斑。例外：`.art-perk`、`.perk`、`.pvp` 保持正文 `400` 字重，`.enh` 与 `.enh-line` 使用 `600` 字重。
- 注解自成一档：作者的话与游戏内的任何编码无关，走 `--c-note` 浅玫瑰粉（与最近的 `--c-prism` ΔE 23、`--c-unsure` ΔE 24、`--c-health` ΔE 25），字重回到 `400`。全站只有「注解」这一个叫法，也只有 `.note` 这一个类：它曾兼任行标题里的类别、空格占位与强弱箭头三种活，颜色因此从「这是作者的话」退化成「这不重要」。类别走 `.kind`（`--c-legend` 传说紫），表格空值 `.na`（含「无」文案）走 `--bone-dim` 保证对比度，箭头是内容、不着色。
- 限定语降级：`--pvp`（方括号里的 PvP 数值）与 `--unsure`（`[?]` 待测值）字重回到 `400`，`.unsure` 带虚下划线。两者各一支渲染色：PvP 是红，待测是灰玫瑰，与减益同号。

### 定颜色按 ΔE 决策

对比度只衡量明暗，衡量不了色相。以 CIELAB ΔE 为准：

| ΔE | 判读 |
|---|---|
| ≳ 20 | 一眼可分 |
| 12–20 | 需要并排才分得出 |
| < 12 | 视作同一个颜色 |

两条必须一起看的判据：

1. 方向计入判断。比正文亮 + `600` 字重读作强调；比正文暗 + `600` 字重读作噪声。同样的 ΔE，方向反了就是反效果。
2. 新色与全色板逐个比。只跟正文比会漏掉与既有色的碰撞。

定色前在 scratchpad 并排渲染同一段真实内容，看过再落。覆盖变量时覆盖终值（`--enemy`、`--el-kinetic`），不覆盖上游的 `--c-*`：`--enemy: var(--c-enemy)`（`#e45865`）等语义变量在 `:root` 就已求值完毕，在后代只改 `--c-enemy` 不生效。

### 两条着色路径

源稿都是 markdown，着色有两种落法，按源稿的性质选：

- **显式标记**（`artifact-mods/` 与 `references/docs/`、`references/keys/` 正文）：源稿里写 `{token|文字}`，token 即 `site.css` `:root` 的语义名。逐处可控，能表达词表推不出来的语义；代价是写稿要标颜色。
- **词表着色**（`armor-sets/`）：由 `tools/convert-armor-sets.py` 的 `GLOSSARY` 自动匹配正文术语，词表无法区分的语义写显式标记。引号内的已知名字使用其词表归属，未知增益名使用局部类 `.term`（定义在 `armor-sets/style.css`）。

两条路共用同一批 token，页面之间的颜色语言不分叉。同一个术语只能落到同一个 token 上，由 `tools/check_terms.py` 钉住：`--el-solar` 与 `--deb-solar` 渲染色相同，着成哪个用眼睛看不出来。

词表着色的三条约束：

1. token 只用既有的，不为新页面新增渲染色。新页面带来新色相，等于每加一页就重新定义一次色彩语言。
2. 词表归属要有依据，取自游戏内编码或数据源自己的着色，不凭手感分配。依据写在生成器的词表注释里。
3. 长词排在短词前面，`能量球` 先于 `能量`、`威能弹药` 先于 `弹药`，否则短词先匹配会把长词切碎。

一次都没命中的词是死配置，生成器当场报错。**不写死每个词的命中数**：源稿要持续编辑，写死会让每次改句子都误报。

不属于任何元素的引号内 buff 名走局部类 `.term`（`--c-term` 暖沙，仅在 `armor-sets/`、`palette/`、`raid-guides/` 页面样式表定义，不作为 `assets/site.css` 的全局类）：给它们借一个元素色相，「颜色即元素编码」当场失效。`--c-buff` 那支蓝留给「增益」一词本身，同一段里两者要分得开。

### 一处契约

改配色只改一处：`assets/site.css` 的 `:root`。那里分两层：渲染色一族一支（`--c-*`），语义 token 一对一映射到渲染色（`--el-arc`、`--deb-arc`…）。两族此刻共用同一个色号也各写各的，改一族不牵动另一族。源稿里的 token 直接引用语义名，改渲染色只改 `--c-*` 的右值，生成器不必重跑。

同一处还放着六组不属于内容语义的槽位，改它们同样不必重跑生成器：

| 组 | token | 用于 |
|---|---|---|
| 外壳文字中性色 | `--bone`、`--text-prose`、`--bone-dim`、`--bone-ghost` | 三档可读文字（主文字暖骨白 `#ebe7dc`、正文冷灰白 `#cdd2dc`、次文字冷石板 `#9ea6b5`，`--bone-dim`/`--bone-ghost` 沿用历史前缀但实为冷灰阶）+ 一档非阅读层（`#5b6472`，仅限占位 `—`、删除线、分隔符与弱线，禁用于正文、标签与输入占位符） |
| 外壳面色与底纹 | `--ink`、`--surf-well`、`--surf-1/2/3`、`--tint`、`--grid`、`--atmo` | 深空底（`#0b0d14`）、输入凹槽底 `--surf-well`（`#080a10`）+ 石墨蓝灰三级实色面（`#0f131d` → `#161c2b` → `#1e2638`）、单档半透白叠色、88px 刻线网格与顶部大气层（顶色止于 `#12172a`，与 `--ink` ΔE 11.30 < 12） |
| 外壳边线、高光、圆角与模糊 | `--hair`、`--hair-lit`、`--bd-in`、`--bd-ctrl`、`--bd-ctrl-hi`、`--sh-block`、`--sh-well`、`--sh-dlg`、`--blur-bar/dlg`、`--r-lg/md/sm/xs/pill` | 常规实色框线 `--hair`（`#2a3040`）、强调线 `--hair-lit`（`#3c4457`）、容器内部分隔细线 `--bd-in`（`6.5%`）、控件描边 `--bd-ctrl`（`8.5%`）/ 悬停 `--bd-ctrl-hi`（`15%`）；顶缘内高光 `--sh-block`、凹槽内阴影 `--sh-well`、弹窗投影 `--sh-dlg`；毛玻璃两档 `--blur-bar`（`12px`）/ `--blur-dlg`（`8px`）；圆角五档 `8px / 6px / 4px / 2px / 999px` |
| 动效缓动与层叠阶梯 | `--ease-silk`、`--ease-out`、`--z-head/pop/float/drag` | 丝滑缓动 `--ease-silk`（`cubic-bezier(.16, 1, .3, 1)`）与减速缓动 `--ease-out`（`cubic-bezier(.22, 1, .36, 1)`）；全站层叠四档：`--z-head`（`30`，吸顶顶栏）、`--z-pop`（`40`，浮层/下拉）、`--z-float`（`60`，悬浮详情/通知）、`--z-drag`（`80`，拖拽与最顶层） |
| UI 强调色与元素域 | `--accent`、`--accent-warm`、`.b-arc`..`.b-prismatic` | `--accent`（默认 `--c-arc`）驱动焦点环、当前 chip、卡片左缘、主动作与星空光点；单领域内页覆写为对应 `--c-*`，多元素复合工具页（`weapons/`、`calc/`）覆写为中性 `var(--bone)`；`--accent-warm` 映射 `--c-solar` 作暖色提示；`.b-*` 供局部容器切换分支强调色 |
| 作者评级与特殊渐变 | `--au-aegis`、`--au-lgpig`、`--halo-both`、`--prism-crystal` | 军械库、刷取清单与配装卡的作者标识、双作者推荐光圈与棱镜晶体渐变，集中定义避免多页各写一套色号 |
| 版心与基线尺度 | `--wrap-std/wide`、`--wrap`、`--gutter`、`--min`、`--stick` | 两档版心（`1060px` / `1400px`）、两侧页边 `24px`、最小宽度自动推导与吸顶基准 `45px` |

类名按语义命名，不按颜色命名。敌人分档写 `.bar-red` / `.bar-orange` / `.bar-yellow`：游戏内的血条本来就是这三色，读者能反推出颜色为什么是这个颜色。同一个颜色不给第二个名字：同值的两个类名会让同一个术语在两页写成两个 token，而渲染完全相同、肉眼查不出来。这一条由 `tools/check_terms.py` 钉住。

---

## 二、图形语言、星空与首页

### 竖标、圆点与菱形的分工

全站装饰与状态几何严格分工，不再在新控件里随意旋转 `45deg` 画小菱形：

| 形态 | 用途 | 现网位置 |
|---|---|---|
| **2×12px 圆角竖标** | 分节标题前导标记（`border-radius: 1px`，取 `--accent`），后接刻度发丝线 `.sect-label::after` | `.sect-label::before` |
| **4–5px 圆点** | 导航与筛选指示、列表分隔与条件标记（实心圆标定激活项，空心圆作分组隔断与条件点） | `.chip-glide::after`、`.chip-break`、`.nav-bridge::after`、高密度 `.toggle[aria-pressed="true"]::after`、`.cond::before` |
| **菱形** | 仅留给品牌站标与少数强仪式感语义，不向普通控件扩散 | 站标 `.mark`（含弹窗头标 `.ss-dlg-mark`）、首页星轨端点 `.route::before/::after`、神器/装备档位 `.rhombi` |

### 星空与星空窗

首页背景（`assets/sky.js`）是一张固定画布上的星图：骨白的恒星与星座（不铺全屏雾带，避免暖白雾抬高深空底色与冲淡卡片对比），沿星座边走的光点取 `--accent`，不发光、不投影，不引入新色相。首页目录卡片与分组标题始终可见，滚动和历史回退不播放入场动画；系统要求减少动效时，星空整层静止。

内页的页首（`assets/sky-page.js`）是一片星空窗：整幅宽的恒星、一条斜过的银河雾、本页专属的星座，标题站在窗里。星座按页面 `main[data-src]`（缺省取 `h1` 文本）定种子，一页一座；恒星的位置全站同一片天。星越靠近窗底越稀，落到标题下的规线时散尽，正文与表格背后不放星。窗随页面滚走，滚出视口后停止 `requestAnimationFrame` 循环。页面覆写了 `--accent` 时（全站现由 28 份页面样式表覆写，带首页 `k-*` 左缘色的卡片由 `check_shell.py::check_home_accents` 校验前后一致），星空光点同步换色。

工具与图鉴页若需让星空窗包住首屏工具栏或范围页签，统一在 `.page-head` 上声明 `data-sky-end="<selector>"`（由 `sky-page.js` 读取该元素底边作为 `bandBot`），不再为单页写特例逻辑。现网接入页包括 `weapons/`（`.wpn-scope`）、`eververse/`（`.ev-scope`）、`calc/`（`.calc-mode`）、`tier/`（`.tier-bar`）、`poster/`（`.ps-bar`）与 `emblems/`（`.em-bar`）。

### 首页结构、卡片与星轨

首页样式独立收在 `assets/home.css`，背景不叠 88px 正交刻线网格，把空间留给 `.starfield` 星图：

- **顶部功能带与吸顶目录**：字标区（`.hero`，不写操作说明书式简介）下方依次为 `.hero-band`（居中全站搜索 `.hero-search` + 底部单行实时轮换栏 `.hero-rota`，含轮换入口、本周突袭/地牢、每小时扭曲星球与光尘/仄）与吸顶分类导航 `.home-nav`（复用 `.tool-chips` + 底缘滑移 `.chip-glide`）。
- **军械库旗舰卡（`.armory-deck` / `.armory-card`）**：通栏横幅卡，左栏放标题、范围标签与三项计数（`.arm-ledger`），右栏放代表武器、四栏词条连线矩阵、四维属性条与渐隐装备尾瀑（`.arm-stage`）。
- **常规首页卡片**：由「**56px 命运 2 切角铭牌节点（`.entry-node`，`<svg><use href="#en-frame"/>...</svg>`）+ 标题 `h3` + 页面真实内容预览（`<!--pv-->`）+ 可选右侧计数（`.entry-meta`）**」构成。首页卡片**不放定位副标、不放 `.entry-stamp` 更新时间（由 `check_shell.py` 强制禁止）、不放标题旁 `→` 装饰箭头**。预览内容由 `tools/build-home.py` 从各页现取，覆盖图标排（40px）、条目格（28px 图标 + 名称，最多两行、列数取条数半数上取整）、前三排行（短条按第一名比例走 `--edge`）、折线曲线、乘区算式、微型 T 级条、名片横幅（192×39px）、双行参数表与阶段节点链。卡片高度由预览自然撑出，不为同行等高硬定预览高度。
- **左缘亮边与微透石板底**：`.entry` 采用 `--r-lg`（`8px`）圆角、`color-mix(in srgb, var(--hair-lit) 58%, var(--hair))` 描边、顶缘内高光（`7%`）与高不透明度冷蓝微透渐变（`--surf-2` `92%` → `--surf-1` `88%` → `--surf-1` `76%`），在无全屏雾带前提下兼顾微透星图呼吸感与正文清晰度。左缘 2px 亮边 `.entry::after` 默认取 `var(--edge, var(--accent))`，静置时 `scaleY(.5)` 居中半高（`opacity: .68`），悬停与聚焦伸展至全长。首页可读辅助与预览文案统一走 `--text-prose`（`#cdd2dc`），标题与主数值走 `--bone`（`#ebe7dc`），避免整页文字落入 `--bone-dim` 偏暗。当该页主题对应游戏内既有编码时，由 `site.css` 的 `.entries > li.k-*`（或单入口特例，如 `calc/index.html?m=wd` 取 `--c-solar`）接管 `--edge`，节点图标色与左侧 `6.5%` 淡色晕同步跟随。讲配装、排行、攻略、站务的页面留在缺省档，**不给每一页都配一支色**。
- **纵贯星轨**：同一列里相邻卡片的节点由 `.route` 虚线相连（`transform: translateX(-50%)` 居中对齐），两端各一枚菱形，巡游光点 `.route b` 取 `--accent`，仅做 `transform` + `opacity` 合成层动画。

---

## 三、字体、字号与中文排版

### 字体与字号阶梯

四个角色，在 `assets/site.css` 的 `--font-*`（同时全局声明 `button, input, select, textarea { font-family: inherit; }`）：

| 变量 | 用于 | 字族 |
|---|---|---|
| `--font-disp` | 显示层、字标、计数与小标签 | Chakra Petch（自托管 latin 子集，600 与 700 两个字重各约 10 KB） |
| `--font-cn` | 中文标题与条目名 | PingFang SC / Noto Sans SC / Microsoft YaHei |
| `--font-body` | 正文与表格数值 | 比例无衬线（SF Pro Text / Inter / PingFang SC），全站默认挂 `font-variant-numeric: tabular-nums` |
| `--font-mono` | 显式代码、查询语法、源稿文本框 | 等宽字族（SF Mono / Menlo） |

`--font-disp` 与 `--font-body` 靠浏览器按字符逐族回退：拉丁与数字取前一族字面，中文自动落到中文无衬线。不拆标签。`--font-body` 用比例无衬线加 `tabular-nums`，数字照旧等宽对齐，而中英混排里的拉丁词（`PvE`、`DPS`、`Perk`）按自然字宽排，不撑出等宽方格的空洞。`--font-read` 与 `--fs-*` 均已退役（由 `tools/check_type.py` 的 T4 禁止回潮）。

全站正文字号收敛为五档整数像素阶梯（`12 / 13 / 14 / 16 / 20px`，展示级大字 `≥ 28px` 或 `clamp()`），禁止写 `10px / 11px / 15px / 18px / 22px` 及小数像素字号（由 `check_type.py` T4 钉住 `font-size` 与 `font` 简写）。

字距只施加于拉丁与数字。`.sect-label` 这类可能是纯中文的位置用 `.2em` 封顶（`check_type.py` T1 仅放行 `.en` 超过 `.2em`）。

**不用字形表达图形语义。**`⯁`（U+2BC1）在中文字体栈下无字形，`◈`（U+25C8）在 serif 下无字形。档位与装饰一律 CSS / SVG 绘制，见 `.rhombi`。

### 中文排版

空格不是内容。中文里的空格是数据源的产物，清掉它不算改内容。四条规矩：

| 位置 | 处理 |
|---|---|
| 中文标点两侧 | 不留空格。标点自带边距 |
| 汉字与汉字之间 | 不留空格。中文不分词 |
| 汉字与数字、拉丁之间 | 留一个空格 |
| 括号、引号内侧 | 紧贴内容 |

标签不算字间隔：空格躲在 `</span>` 后面同样要清掉。着色只覆盖词本身，空白、句读、换行一律移出着色 span，只剩壳的空 span 直接剥掉。

---

## 四、版心、外壳与数据容器

### 两档版心

版心收敛为两档，不按页面类型硬造第三档或零散半档：

| 档位 | 变量与宽度 | 适用页面 | 例 |
|---|---|---|---|
| 默认主档 | `--wrap-std`（`1060px`） | 绝大多数资料页、连续阅读页、左栏索引、单套配装页与填表页 | `ammo/`、`armor-sets/`、`boss-hp/`、`exotic-weapon/`、`exotic-weapons/`、`seasons/`、`builds/view/`、`builds/new/` |
| 超宽档 | `--wrap-wide`（`1400px`） | 仅内容确实极宽或横向密集的页面：多列宽表、三列并排、双列大卡片目录与工坊/计算工作台 | `weapon-frames/`、`dps/`、`swap-dps/`、`dps-ranking/`、`buff-debuffs/`、`artifact-mods/`、`armor-mods/`、`shopping-*`、`legendary-*`、首页、`pve-farming/`、`builds/` 目录与合集、`weapons/`、`calc/`、`tier/`、`poster/`、`emblems/` |

`site.css` 默认 `--wrap: var(--wrap-std)`、`--min: calc(var(--wrap) + var(--gutter) * 2)`（两侧各 `24px` 边距，主档自动推导为 `1108px`）。普通主档页不必手写 `--wrap` 与 `--min`；超宽页在 `:root` 写 `--wrap: var(--wrap-wide)`，仅默认折叠态或布局需求不同的页面显式覆写 `--min`（如 `1024px`、`1064px`、`1104px`、`1180px`、`1188px`、`1240px`、`1280px`、`1400px`）。版心白名单由 `tools/check_type.py` 的 T6 钉住。

`1400px` 由实测下限定出：`dps-ranking` 默认折叠态自然表宽 1346px（加两侧 48px 边距为 1394px），`weapon-frames` 默认 14 列宽 1298px，`builds/sets` 目录加配装行宽 1356px。三者同时被 `1400px` 零溢出包住，在 1440px 主流笔记本屏上也不顶边。

### 间距标尺与亲密性

全站间距（`margin*`、`padding*`、`gap`、`--gutter`）遵循三项规则，由 `tools/check_type.py` 的 **T9** 校验：

1. **4px 主档位 + `±2px` 微距**：主档取值从 `4px` 开始按 4 的倍数递进（`4 / 8 / 12 / 16 / 20 / 24 / 32 / 40 / 48 / 64 / 88px`），紧凑组件与微调另行放行 `±2px`（不含 `6 / 10 / 14 / 18 / 22px`），border 叠压放行 `-1px`。全站页边留白统一引用 `var(--gutter)`（`24px`）。
2. **亲密性（组间明显大于组内）**：页内分节间距 `40–64px`、同级表/卡间 `24px`、标题到所属表/内容 `16px`（`.r-head` 顶距归 `0`，不与 `.sect-label` 叠加）、卡片/单元格内边距 `16–20px`、组内相邻项 `4–12px`。
3. **核算可见边缘**：含透明热区外扩（如 `.chip` `padding-inline: 12px` 对应 `.tool-chips` / `.sect-label .chip` `margin-inline: -12px`）或分隔线两侧叠压的组件，按实际可见边缘核对总留白。几何居中优先用 `inset: 0; margin: auto;` 或 `margin-inline: auto;`，避免写死奇数 px 偏移。

### 对齐原则（共享轨道、垂线收敛与基线）

对齐靠结构约束而非逐像素手调，与间距标尺配套使用：

1. **重复元信息行用 Grid 锁列轨**：上下相邻 ≥2 行包含固定语义槽（如版本号 / 日期 / 状态 / 操作）时，用 `display: grid`（或 `subgrid`）锁死前序槽宽，禁 `flex + gap` 顺序拼接导致后列随字数左右晃成锯齿；短前缀（赛季号 `S2`–`S29`、序号、日期）按最长项预留固定宽。注意实测 `--font-disp`（`Chakra Petch`）与 `--font-cn`（`PingFang SC`）均不含 `tnum` OpenType 字形特性，动态或纵列严格等宽数字须落回 `--font-body`（真等宽 `tabular-nums`）或锁固定槽宽/右对齐。
2. **垂线收敛与外挂标记**：同一阅读区收敛为 1 条主文本左脊柱（节标题、条目名、正文首字落同一垂线）；短编号、时间轴锚点、列表短横统一外挂在主脊柱左侧固定槽内，不逐层新增互不相干的缩进线。
3. **可见墨迹边缘对齐**：含透明点击热区的无框控件（如 `.tool-chips` 按停靠方向单侧 `margin-right` / `margin-left: -12px`，`.tuck-row` 与图标按钮按热区回拉），让字形可见边缘而非透明盒边缘对齐主脊柱与右端操作缘。带外框或底轨的容器（如 `.calc-mode` 胶囊框、`.ev-scope` 通栏底线页签栏）以外框边缘对齐主脊柱，不将框线拉出页边。
4. **基线对齐 vs. 视觉居中**：同行混字号纯文本（如 `16px` 标题 + `12px` 日期与状态）一律 `align-items: baseline`；仅「图标/徽章 + 单行字」或定高按钮用 `align-items: center`，徽章/圆点内字形按大写字高居中（CSS `line-height: 1` + `text-box: trim-both cap alphabetic`，SVG `dominant-baseline="central"`）。
5. **表头同向与渲染坐标验真**：表格 `th` 与同列 `td` 保持相同 `text-align`（文左、数右、定宽徽章居中）；`verify_site.cjs` 在真浏览器里跳过 `thead` 隐藏的卡片化表并展开 `rowspan`/`colspan` 后校验 `th`/`td` 同向，并按同一父容器/看板作用域校验重复行各槽 `getBoundingClientRect()` 偏差 `≤ 1px`。

宽表与记录网格默认归入 `1060px` 主档。`.r-plain` 与 `.r-farm-exo` 首列身份栏约 `11em`–`12.5em`，在 `1060px` 下正文列约 740–840px（约 50 字/行）；拉到超宽档会把正文撑到 80–90 字一行，扫读回行过长。列多到 `1060px` 装不下时才升到 `1400px` 超宽档。

同一套样式服务几种页面时，版心档位按页面特征限定，不写在 `:root` 上。`builds/` 拆为 `builds/style.css` 与共享卡片样式 `builds/card.css`，共同覆盖配装页、索引页、合集页与填表页：配装详情页与填表页走默认 `1060px` 主档，索引页与合集页由 `body:has(.entries)` / `body:has(.set-wrap)` 覆写 `--wrap: var(--wrap-wide)` 走 `1400px` 超宽档。

### 站点外壳、页首与顶栏星桥搜索

- **站点外壳恒定同宽**：`.site-head`（`position: sticky; top: 0; z-index: var(--z-head)`，半透毛玻璃底 `rgba(13, 17, 26, .84)` + `backdrop-filter: blur(var(--blur-bar))`）与 `.site-foot` 在所有页面同宽（`max-width: var(--wrap-wide)` 即 `1400px`）。它们是站点的框，不跟着正文收窄；收窄只作用于 `.page-head` 与 `main`。
- **页首紧凑留白**：`.page-head` 默认内边距为 `clamp(44px, calc(3.8 * var(--vw)), 56px) var(--gutter) 24px`；配装、计算器与工坊页进一步收紧顶距至 `20px–36px`，不留无意义大段空高。工具与图鉴页不写操作说明书式页首简介。标题默认左对齐；两侧带对称装饰的横幅标题居中，居中只作用于标题本身。
- **内页顶栏「星桥航点」搜索**：带搜索的内页在 `.site-nav` 内以三段式排列——左侧站标与面包屑、中间渐显连接丝线 `.nav-bridge`（右端 5px 圆点航点，聚焦或有值亮 `--accent`，无命中转 `--c-enemy`）、右侧 `380×32px` 骨白铆点四角准星框 `.tool-search-wrap`（内置 `/` 键提示 `.tool-search-kbd`、实时命中计数 `.tool-count` 与清除按钮 `.tool-search-clear`）。下层 `.toolbar` 放分节芯片或列组切换，全宽左对齐；顶栏右侧辅助入口（如 `.site-nav a.nav-aside`、`a.pf-swap`）统一收编为 `height: 26px; padding: 0 10px` 的 `.op` 按钮。
- **精简页脚**：不重复导航条已有的回首页入口，只保留更新时间、精简口径（待测统一为「标注 `[?]` 尚待核实」）、数据源与鸣谢；不写二次加工套话，不声明数据来自 Bungie / Manifest。

### 配装页脊柱与排布

每一行都拉满版心的版面走 `1060px` 主档。配装页由多行面板组成，左右两缘在整页上落成两条垂直脊柱，比跨行格宽一致更要紧。**别用 `column-count` 排这种版面**：分栏点随内容漂移，脊柱立不起来。

格宽随行内格数变，跨行不强求等宽；面板内边距取与格间沟相同的值（`8px`），保证外框到格子与格子之间节奏一致。配装详情页头（`.build-head.is-view`）采用 96px 核心图 + 标题/操作同行的紧凑头部，元信息与推荐人内联并排，底端以 `.build-foot` 收口。

一般面板按 `--n` 分份额（`.slot` `flex: var(--n) 1 calc(18px + (var(--n) - 1) * 8px)`），第一区（职业/超能/技能 与 星相/碎片）按内容特征定死三列分工：首列由 `--cell: 130px` 锁宽 `flex: 0 0 calc(26px + 2 * var(--cell))` 使职业与星相纵向上下对齐；超能面板固定 `flex: 0 0 224px` 容下 8–11 字带冒号全称；技能槽与碎片槽以 `flex: 1 1 0` 吃掉行内余量。

### 两类数据容器、左栏索引与正文微件

面板、长卷表格与记录块的圆角按同心阶梯走：分节大块（`.gen` 整表、`.r-head` + `.rec` 连续长卷首尾、`.artifact`、工作台工具栏）用 `--r-lg`（`8px`），次级面板（`.slot` / `.rig` / `.verdict` / `.pf-facets`）用 `--r-md`（`6px`），内部磁贴（`.item`）、控件按钮（`.toggle` / `.op`）与行内药丸用 `--r-sm`（`4px`）。长卷容器外框用实色 `1px solid var(--hair)` 加顶缘内高光 `--sh-block`，内部行线与列线退至极淡半透明白 `--bd-in`。

站内数据页按渲染形态分为两类，共用同一套视觉语言：

1. **生成表格（`.gen`，共 22 页，定义在 `assets/site.css`）**：
   - 表格宽度默认 `width: 100%` 走满版心（内容超过版心时由 min-content 自己撑开）。
   - 同一页同屏可见的多张同构表须对齐列宽（如 `boss-hp/`、`elements/index.html`）：用 `table-layout: fixed` 加写死在 `thead th` 上的短列实测最大宽，正文列不设宽吃掉余量；列形不止一种时用「恰好 N 列」前缀圈定（`.gen:has(thead th:nth-child(N)):not(:has(thead th:nth-child(N+1)))`），避免 `nth-child` 误伤异构表。格内图须满足「图宽 + 左右内边距 ≤ 列宽」。同屏看不见两张表或列差不到 20px 时不做强行对齐。
   - 表头列名对齐方式跟着本列正文走；首列行标题 `th[scope="row"]` 一律居中；`boss-hp/` 的多段阶段血量靠横线与行分色对齐，收掉列间竖线（`border-left: 0`）。
2. **`RecPack` 记录卷（`.r-head` + `.rec`，共 20 页，定义在 `assets/rec.css`）**：
   - 用于高密度条目页（如 `weapon-perks/`、`exotic-weapon/`、`exotic-armor/`、元素子页与刷取/购物清单），以 CSS Grid 维持长卷贯通感，不拆散成孤立卡片。
   - `.rec` 偶数行底色使用实色混色 `color-mix(in srgb, #fff 3%, var(--surf-1))`，不用半透 `--tint`，避免底下的 88px 刻线网格穿透隔行底色。
   - 条目内的次级折叠面板（`.pf-mech > summary`）采用顶部分隔线 + 素字「展开 / 收起」，与页首大号指南折叠卡（`.pf-guide > summary`）拉开层级。
3. **左栏粘性索引（`armor-sets/`）**：条目多到要扫读、正文又长到要连续读时走左栏索引——250px 左栏（`position: sticky` 停在分节标题下方）+ 44px 沟 + 760px 正文 = 1054px，归入 `1060px` 主档。
4. **共享正文通栏与微件**：资料页行宽由 `--wrap` 一处定，正文段落、列表与页头说明与分节发丝线、表格对齐同一条脊柱，**禁止在正文块上另套窄 `max-width`**（由 `check_type.py` T5 钉住；超宽表自撑 `main` 时再将分节标题与段落锚回 `min(calc(var(--wrap) - 44px), calc(100vw - 44px))`）。正文内的结构化片段统一复用 `site.css` 微件：条件前置行 `.cond`（4px 空心圆点）、双列参数块 `.kv-grid` / `.kv-item`、附注引用 `.fn`、列表项 `.bul` 与强化行 `.enh-line`。

---

## 五、控件、模态框与交互底线

### 三种可点

可点控件按**点下去发生什么**分三种，不按它长在哪分。判据一句话就能验：

| 类 | 点下去 | 静置与激活长相 | 例 |
|---|---|---|---|
| `.chip` | 滚到本页某处，或去另一页。什么都不改 | 素字 + 悬停柔底（`--r-sm` 圆角），当前态提亮至 `--bone` 并由压在规线上的滑移指针 `.chip-glide`（渐隐细丝 + 4px 实心圆点）标定；宽屏分组用 4px 空心圆点 `.chip-break` 隔开 | 首页分类目录、内页分节跳转 |
| `.toggle` | 改变**看得见什么**：哪些行、哪几列、哪条曲线、哪个视图 | S2 星图精密键（`30px` 高、`4px` 圆角、方向性顶光边、`--surf-2 → --surf-1` 底与顶高光，带 `5px` 空心/实心 `--accent` 状态圆点；高密度容器 `.tool-chips` / `.facet-bar` / `.tuck-row` 内自动退回素字 + 底轨渐隐丝 + 4px 发光圆点） | 详情开关、隐藏 Aegis、预览配装、合集展开、列组开关、多维筛选 |
| `.op` | 改数据或产生副作用 | 同 `.toggle` 的 S2 星图精密键，按压 `scale(.98)` 回弹；另供 `.is-primary`（`--accent` 渐变实底主动作，悬停切 `--bone`）与 `.is-quiet`（轻边次级动作，如控台「重置」）两档修饰 | 通过、驳回、保存、删除、投稿、复制、导出图片、点赞、重置 |

`.toggle` 与 `.op` 同形，只差按下态语义：开关按下去停在那儿（`aria-pressed` / `aria-current`），动作按下去回弹。全站独立控件共用 `assets/site.css` 一份定义，页面样式表只按需压尺寸，不另造私有按钮造型；密度退化由三处容器（`.tool-chips`、`.facet-bar`、`.tuck-row`）一处判定。

### 共享基元与按需表单控件（`assets/site.css`、`assets/controls.css`）

- **`site.css` 常驻基元**：既有公共类包括 `.tab-bar`（横向页签栏）、`.seg`（分段切换组；`.seg.is-flush` 用于贴齐工具栏或无外边距排布）、`.sw-pick`（色块/ swatches 选择器）、`.icon-x`（统一 14px SVG 关闭叉号按钮）与 `.op.is-sm`（紧凑高度操作键）；新增 `.panel`（统一 `--surf-1` + `--hair` + `--r-lg` + `--sh-block` 容器面板）与 `.kbd`（键盘快捷键帽）。
- **`assets/controls.css` 按需表单控件**：避免把表单与提示条样式塞进全站关键外壳，独立收编 `.in`（文本框，含 `.is-sm` / `.is-block` / `.bad`）、`.sel`（下拉框，含 `.is-sm`）、`.range`（滑块，含 `.is-over`）与 `.banner`（提示横幅，含 `.is-error`）。仅由 6 个消费页按需引入：`admin/`、`calc/`、`eververse/`、`power-delta/`、`tier/` 与 `weapons/`。

**放行的按钮与视觉特例**：
- 页头大号传送门卡片（`builds/` `.head-portal`）与顶栏范围/模式切换页签（`weapons/` `.wpn-scope`/`.wpn-views`、`eververse/` `.ev-scope`、`calc/` `.calc-mode`）。
- 后台工作台（`admin/` `.x-btn`）：审核台一屏需分三档（含 `.x-btn.go` 实底绿、`.x-btn.fill` 实底骨白与 `.x-btn.danger` 危险动作），保持独立命名；`admin/edit.css` 仅消费 `site.css` 既有 token。
- 高密度领域微控件：`weapons/` `.wpn-quick` / `.fc` 武器剪影行、填表页装备槽位 `button.item` / `.tagset`、工坊页（`tier/`、`poster/`、`emblems/`）画布/色板微调控台、`calc/` Canvas 渲染常量与 Frame 专用绘制参数。

### 轻重分三档，危险靠位置不靠颜色

一组动作里最多分三档：

1. **主动作**——往前走的那一枚。全站常规场景统一用 `.op.is-primary`（取本页 `--accent` 渐变实底，已用于弹窗确认、导图复制、配装投稿、计算器与工坊主操作）；后台审核台的「通过」使用 `.x-btn.go`（`--c-strand` 绿，与状态词同色），与审核无关的主动作（登录、添加编辑者）用 `.x-btn.fill`（实底骨白）。
2. **普通 / 次级**——常规操作用默认 `.op`，高频辅助或重置用 `.op.is-quiet`。
3. **不可逆**——删除、移除、清空。**按钮不给它颜色，靠一道分隔线推到整条动作栏的另一端。**站内的红是「战斗人员」的编码，不可逆操作按钮仍靠位置分组与发丝分隔符（`.op-sep`、`.tool-sep`、`.x-cut`）区分；现网输入校验、搜索无命中与弹窗错误（`.in.bad`、`.banner.is-error`、`[data-miss]`、`.ss-dlg-err`）统一暂用 `--c-enemy`，不再混用 `--c-note`（注解）。

反过来的错误比不显眼更贵：不可逆动作不可挂主动作实底色，否则全台最不可逆的动作长得像安全确认。分档之前先问「点错了要动谁的数据」。

### 原生 `<dialog>` 模态框与浮层

全站模态框统一基于原生 `<dialog>` + `showModal()`，共享组件包括 `dialog.ss-dlg`（`assets/dialog.js`）与 `dialog.ss-studio`（`assets/img-studio.js`），业务弹窗（`emblems/`、`calc/`、`builds/new/`）沿用同一套视觉与交互底线：

- **容器与遮罩**：`--surf-1` 实色面 + `1px solid var(--hair-lit)` + `--r-lg` 圆角 + `--sh-dlg` 投影；`::backdrop` 使用深色半透遮罩配 `backdrop-filter: blur(var(--blur-dlg))` 与 `overscroll-behavior: contain`。
- **焦点与关闭底线**：模态框 `<dialog>` 容器自身必须禁 `:focus-visible` 整框焦圈（`outline: none`，焦点落在内部控件上）；外部点击关闭统一调用 `assets/dialog.js::bindDialogDismiss(dlg)`（默认挂 `closedby="any"`，若浏览器支持 `closedBy` 则交由原生处理；否则在 `pointerdown` 与 `pointerup` 同落在弹窗外侧时才 `dlg.close()`，通过 `WeakMap` 幂等去重并返回解绑函数），防止弹窗内按下拖选出界时误关。`prefers-reduced-motion: reduce` 下取消弹窗入场动画。
- **悬浮详情面板（`.dpanel`）**：配装页装备悬停/点开详情在视口下方空间不足时自动切 `.is-above` 向上展开并开启面板内滚动，不裁出视口。

### 布局、无障碍与高频性能硬约束

- **不在 sticky 元素的祖先链上开 `overflow`。**一旦祖先成为滚动容器，其内部 `position: sticky` 不再相对视口生效，横向滚动条也会落到数万像素高元素的底部。横向溢出交给页面本身，由 `body { width: fit-content; min-width: max(var(--min), 100%); }` 兜底。
- **仅面向桌面端，不做窄屏适配。**这是明确取向：不新增响应式断点、不做窄屏纵向堆叠。
- **质量与无障碍底线**：保留 `:focus-visible`、`prefers-reduced-motion` 与全站统一细滚动条（`scrollbar-width: thin`）。`clip-path` 会裁掉 `outline`，那种位置改用内嵌 `box-shadow` 画焦点环。
- **`content-visibility: auto` 禁令**：不能套在含 `position: sticky` 后代的容器上（带 paint containment 会裁掉内部 sticky）；且只写 `contain-intrinsic-height`，禁写含宽度的 `contain-intrinsic-size`。配装合集页因此套在 `.set-one` 上而不是含左栏目录的 `.set-wrap`。
- **渐进增强对称性**：多视图默认只显一套由 JS 加载时施加，无 JS 时全部可读；对称地，折线图与轮换轮盘收起源表时不用 `hidden`（会移出无障碍树），走 `app.js` 的 `tuck()` 包进 `.off-screen` 外层 `div`（不直接套在 `<table>` 自身），视觉收起而屏幕阅读器照旧可读。
- **合成层优先与单源高亮**：滑移游标（`.chip-glide`）、常驻微动效（`.sup-cell`、`.pl-art`、`.route`）只驱动 `transform` 与 `opacity`，禁止动画 `left`、`width` 或 `background` 引发主线程回流与逐帧重绘。键盘与指针共用列表（如首页搜索 `.hits`）坚持单源 `aria-selected` 高亮，不叠加重复 CSS `:hover` 态与拖沓过渡，也不在高频列表悬停时触发预渲染或强制回流。

---

## 六、改样式的做法

1. 改前先想清楚要验证什么：颜色分不分得开、行长是否舒服、表格宽度与交互反馈是否顺手。
2. 涉及定色或版式权衡时，在临时 scratchpad 把同一段**真实内容**按几种方案并排渲染，合成假数据看不出问题。
3. 用 `playwright-cli` 滚到目标位置（`behavior: 'instant'`）截视口，在 1:1 可读比例下目检；含 `content-visibility: auto` 的长页禁 `--full-page`。
4. 落进 `assets/site.css` 或页面样式表后，跑完 `npm run build`（自动过 T1–T9、G1–G5 与外壳校验）与 `npm test`。

截图与断言的具体命令见 `AGENTS.md` 的《验证与工作流》。
