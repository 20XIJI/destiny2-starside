#!/usr/bin/env python3
"""把资料页源稿转成资料页：散文与表在 references/docs/，主键骨架在 references/keys/。

用法：
    python3 tools/convert-doc.py            # 全部重新生成
    python3 tools/convert-doc.py ammo       # 只生成一篇

一篇 markdown 对应一个页面目录：<slug>.md → <slug>/index.html，源稿在哪一处由 shell.source_path() 现找。
页面自己的样式写在 <slug>/style.css，本脚本不碰。

排版按 design.md 第四节：连续阅读版心 760px 居中，表格按内容定宽再居中。

解析不上的结构、对不上的正文一律抛错中止，不出半成品。
"""

from dataclasses import dataclass, field
from html import escape
import json
import os
import re
import sys
from typing import Any, Sequence
from urllib.parse import quote

import editmap
import markup
import pagedex
import raid
import recpack
import render as layout  # 本文件自己有个 render()，别名避开
import rows
import shell
from markup import (
    IMG,
    LINK,
    REC_ROW,
    Icons,
    bmark,
    die,
    inline,
    meta_line,
    meta_of,
    no_nested_span,
    paragraphs,
    plain,
    source_context,
    src_hash,
    text_of,
    typeset,
    whole_marker,
)


# 刷取与购物清单子页：同级切换条与声明式多维筛选（app.js data-facets）。
FARM_GROUPS = (
    (
        "小棒猪刷取清单",
        (
            ("exotic-weapons", "异域武器"),
            ("exotic-armors", "异域护甲"),
            ("legendary-primary", "白弹紫枪"),
            ("legendary-special", "绿弹紫枪"),
            ("legendary-heavy", "威能紫枪"),
            ("farming-sets", "护甲套装"),
        ),
        ("shopping-primary", "Aegis 购物清单"),
    ),
    (
        "Aegis 购物清单",
        (
            ("shopping-primary", "白弹"),
            ("shopping-special", "绿弹"),
            ("shopping-heavy", "威能"),
            ("shopping-other", "其他"),
        ),
        ("exotic-weapons", "小棒猪刷取清单"),
    ),
    (
        "异域图鉴",
        (
            ("exotic-weapon", "异域武器详解"),
            ("exotic-armor", "异域护甲详解"),
        ),
        ("exotic-weapons", "小棒猪刷取清单"),
    ),
)
FARM_FACETS = {
    "exotic-weapons": "场景=scene:single;勇士=champ:single;档位=tier:single;元素=elem:single",
    "exotic-armors": "部位=slot:single;定位=scene:single",
    "exotic-weapon": "场景=scene:single;勇士=champ:single;档位=tier:single;元素=elem:single",
    "exotic-armor": "部位=slot:single;定位=scene:single",
    "farming-sets": "件数=pieces:single",
    **{
        s: "档位=tier:single;元素=elem:single;勇士=champ:single;双推=both:single"
        for s in (
            "legendary-primary",
            "legendary-special",
            "legendary-heavy",
            "shopping-primary",
            "shopping-special",
            "shopping-heavy",
            "shopping-other",
        )
    },
}
FARM_GUIDE_SECS = frozenset({"评级说明", "说明", "排序说明"})
COLS = re.compile(r"^列：")

# 头部的「键：值」行。键名固定，正文行不会被误认。
META_KEYS = (
    "描述",
    "更新",
    "页脚",
    "待测标记",
    "鸣谢",
    "数据源",
    "导航",
    "路径",
    "上级",
    "上级路径",
    "列组",
    "互斥列组",
    "默认列组",
    "首屏图标",
    "首屏记录",
    "此刻",
    "跳转分行",
    "图表",
    "标注",
    "默认曲线",
    "说明排印",
    "版式",
    "推算器",
)
META_LINE = meta_line(META_KEYS)

# 仅 1–2 节或极短页不出跳转 chip（保留搜索框），避免导航栏堆放无意义按钮。
NO_CHIPS = {"exotic-weapons", "farming-sets", "shopping-other", "sources"}

# 刷取清单与购物清单首节的折叠说明就在页顶，不进顶栏跳转。
SKIP_CHIP_TITLES = {"评级说明", "说明"}

# 超长分节标题在顶栏跳转条里使用短名，正文标题保持完整。
CHIP_SHORT = {
    "armor-rng": {
        "底层随机种子机制": "随机种子",
        "12 种护甲原型与第三属性映射表": "原型映射",
        "双读快速反查表（楷模典范 + 装甲兵 → X 与 Y）": "双读反查",
        "23 列机灵模组权重矩阵（XMap 全表）": "机灵权重",
    },
    "game-mechanics": {
        "超能能量生成": "超能生成",
        "战斗人员分类": "战斗人员",
        "战斗人员祸因": "祸因",
        "屏障勇士": "屏障",
        "过载勇士": "过载",
        "势不可挡勇士": "势不可挡",
    },
    "legendary-primary": {
        "自动步枪（奶枪）": "奶枪",
    },
    "shopping-special": {
        "榴弹发射器-后膛": "后膛榴弹",
    },
    "shopping-heavy": {
        "榴弹发射器-弹鼓": "弹鼓榴弹",
    },
    "exotic-weapon": {
        "阅读说明": "说明",
    },
    "ammo": {
        "武器弹药生成": "武器生成",
        "技能与超能弹药生成": "技能与超能",
        "弹药生成属性": "生成属性",
        "弹药生成系数": "生成系数",
        "护甲套装加成": "套装加成",
        "弹药块拾取量": "弹药块拾取",
    },
}

# 分节级声明：「色阶：列名 阈值 …」。同样按整行剥离，不进正文。
SCALE_LINE = re.compile(r"^色阶：(.*)$", re.M)
CARD_LINE = re.compile(r"^卡片：(.*)$", re.M)
# 「攻略：标题 | 图 | 链接 | 注解」是站外攻略的一张卡，一行一张。见 guides_of()。
GUIDE_LINE = re.compile(r"^攻略：(.*)$", re.M)
# 「轮换：YYYY.M.D」是分节级声明：这一节的表是一条按周走的轮换轴，起始日写在这里。
# 与「色阶：」同一种做法——按整行剥离，落成表上的 data-rota，由 assets/rota.js 读。
ROTA_LINE = re.compile(r"^轮换：(.*)$", re.M)
# 「周期：YYYY.M.D H:MM 周|日」是表格级声明：紧跟其后的表按固定周数或天数循环，
# 落成表上的 data-cycle，由 assets/rota.js 按本机时钟高亮当前行。
CYCLE_LINE = re.compile(r"^周期：(.*)$", re.M)

@dataclass
class BuildContext:
    """单页构建上下文：替代模块级可变全局，隔离每次 build() 的页面状态。"""

    slug: str = ""
    page: str = ""
    icons: Icons | None = None
    dex: pagedex.Index | None = None
    row_keys: dict[int, list[str]] = field(default_factory=dict)
    row_perks: dict[int, dict[str, str]] = field(default_factory=dict)
    row_spots: dict[int, list[tuple[str, str, str] | None]] = field(
        default_factory=dict
    )
    origins: editmap.Origins | None = None
    layout_page: layout.Page | None = None
    typeset: bool = False
    section: tuple[str, str] = ("", "")
    rows_state: rows.RowsState = field(default_factory=rows.get_state)

    def raid_hooks(self) -> raid.RaidHooks:
        if self.icons is None:
            die("图标登记处还没装上，无法渲染副本页")
        return raid.RaidHooks(
            icons=self.icons,
            scale_of=scale_of,
            tier_of=tier_of,
            grouped=grouped,
            split_cells=split_cells,
            is_rule=is_rule,
            render_blocks=lambda *a, **kw: render_blocks(*a, ctx=self, **kw),
            where_of=where_of,
            doc_id_of=doc_id_of,
            scale_line=SCALE_LINE,
            meta_line=META_LINE,
        )


CELL_BREAK = "\\\\"  # 表格单元格里的换行标记，见 render_table()
BR = re.compile(r"<br\s*/?>")  # 渲染后那一格里的换行，切组合行标题用


ROW_LINK = re.compile(r"\[([^\]]+)\]\((?!http)([^)#?]+/index\.html)\)")


def anchors_of(path: str | None) -> dict[str, str]:
    """一篇源稿的「行标题 → 分节锚点」。从源稿现算，不读产出——同一次构建里
    产出可能还是上一版，锚点会指错分节。锚点即分节序号，与 render() 一致。

    主键骨架那种源稿的行标题写在主键后面两个空格之后。
    """
    if not path:
        return {}
    if path not in _ANCHORS:
        table: dict[str, str] = {}
        if os.path.exists(path):
            with open(path, encoding="utf-8") as f:
                doc = f.read()
            n, skeleton = 0, False
            for line in doc.split("\n"):
                first = None
                if line.startswith("## "):
                    n += 1
                    skeleton = False
                elif line.startswith("列："):
                    skeleton = True
                elif not line.strip():
                    skeleton = False
                elif skeleton and n and not line.strip().startswith("=="):
                    first = line.strip().partition("  ")[2]
                elif line.startswith("|") and n:
                    cells = split_cells(line)
                    if cells and not is_rule(cells) and lane_of(cells) is None:
                        first = cells[0]
                if first:
                    name = text_of(markup.uncolor(first), collapse=True)
                    if name and name not in table:
                        table[name] = "sec-%d" % n
        _ANCHORS[path] = table
    return _ANCHORS[path]


_ANCHORS: dict[str, dict[str, str]] = {}


def land(md: str, slug: str) -> str:
    """站内链接落到行上：`[电光手雷](../arc/index.html)` →
    `…/index.html?q=电光手雷#sec-3`。文字在目标页找不到同名行就原样留着。

    落地过滤由目标页自己的搜索框接手（app.js 的 filter()），与全站搜索的命中
    链接同一套。锚点给到分节即可，行由 q 挑出来。
    """
    here = os.path.dirname(where_of(md, slug))

    def fix(m: re.Match[str]) -> str:
        text, url = m.group(1), m.group(2)
        target = os.path.normpath(os.path.join(here, os.path.dirname(url)))
        table = anchors_of(shell.source_path(os.path.basename(target)))
        hold = table.get(text.strip())
        return (
            "[%s](%s?q=%s#%s)" % (text, url, quote(text.strip()), hold)
            if hold
            else m.group(0)
        )

    return ROW_LINK.sub(fix, md)


def icon_sub(md: str, ctx: BuildContext | None = None) -> str:
    """把 ![](icons/x.png) 换成 <img>。图标登记处由 build() 装上。"""
    icons = ctx.icons if ctx is not None else None
    return IMG.sub(lambda m: icons.html(m.group(1)), md) if icons else md


def wrap(
    tag: str, md: str, attrs: str = "", ctx: BuildContext | None = None
) -> str:
    """一个块的内容整体只有一个标记时，class 落在块上，不套一层 span。

    <th class="t-red">红血</th> 比 <th><span class="t-red">红血</span></th> 干净，
    p.note、p.formula 同理。
    """
    md = icon_sub(md.strip(), ctx)
    hit = whole_marker(md)
    if hit:
        return '<%s%s class="%s">%s</%s>' % (
            tag,
            attrs,
            hit[0],
            inline(hit[1], rich=True),
            tag,
        )
    return "<%s%s>%s</%s>" % (tag, attrs, inline(md, rich=True), tag)


# ── 解析 ────────────────────────────────────────────────────────────────
def broke(cell: str) -> str:
    r"""单元格里的 \\ 换成 <br>。

    一行源稿就是一行表格，所以格内换行只能靠标记。选 \\ 是因为中文正文、数值与
    链接里都不会出现它——用 // 会把链接里的 https:// 一并切开。
    """
    return cell.replace(CELL_BREAK, "<br>")


def split_cells(row: str) -> list[str]:
    """表格行按 | 切分成每一格的文本。切格规则只有 markup.cells() 一处定义。"""
    row = row.strip()
    return [row[a:b].strip() for a, b in (markup.cells(row) or [])]


def is_rule(cells: list[str]) -> bool:
    """表头下的 |---|---| 分隔行，以及行组之间的 --- 分隔行。"""
    return all(re.fullmatch(r":?-{3,}:?", c or "") for c in cells) and any(cells)


LANE = re.compile(r"^==\s*(.+?)\s*==$")


def lane_of(cells: list[str]) -> str | None:
    """表内横幅行 `| == 近战技能 == |`：一格写组名，跨满整表宽。

    源表每个职业下面是三块横幅分节（近战技能／超能技能／星相），末列同一列复用
    ——技能填冷却，星相填碎片槽位。照搬这个形状，组名就不必摊成一个逐行重复的
    「类别」列，冷却与槽位也不必拆成两列各空一半。

    不是横幅行返回 None，其余资料页的产出一个字不变。
    """
    if len(cells) != 1:
        return None
    m = LANE.match(cells[0])
    return m.group(1) if m else None


def colkey(name: str) -> str:
    """列名按去掉排版件比对：空格、格内换行 \\ 与图标都不算列名的一部分。

    表头里的空格是折行点（页面样式表给表头上了 word-break: keep-all，中文只在
    空格处断行），属于排版；「色阶：」「列组：」指的是同一列，不该被排版牵着走。
    表头里的图标同理——战斗人员倍率页每个列名上面顶着一枚档位图标，那是这一列的
    标识，不是它的名字。
    """
    return "".join(IMG.sub("", name).replace(CELL_BREAK, "").split())


NUM = re.compile(r"\d+(?:\.\d+)?")


def num(t: str) -> int | float:
    """整数写成 int，小数写成 float。生命值是整数、伤害倍率是小数，两种都要分档。"""
    return float(t) if "." in t else int(t)


def scale_of(spec: str) -> tuple[str, list[int | float]]:
    """「色阶：列名 阈值 阈值 …」→ (列名, [阈值])。阈值须升序。

    阈值写在源稿里、一张表一套：分档是内容判断（多少算高血量随体系而变），
    生成器只负责比对，不内建任何领域常识。

    列名可以带空格（表头的折行点），所以从后往前认阈值：末尾连着的数值是阈值，
    剩下的是列名。
    """
    parts = spec.split()
    cut = len(parts)
    while cut and NUM.fullmatch(parts[cut - 1]):
        cut -= 1
    col, nums = " ".join(parts[:cut]), parts[cut:]
    if not col or len(nums) < 2:
        die("「色阶：」要写成「列名 阈值 阈值 …」，至少两个阈值：%r" % spec)
    vals = [num(n) for n in nums]
    if vals != sorted(vals) or len(set(vals)) != len(vals):
        die("「色阶：」的阈值要严格升序：%s" % vals)
    return col, vals


def marks_of(md: str) -> list[tuple[str, list[int]]]:
    """「标注：列名 值 值 …」→ [(列名, [值])]，可写多行，一列一行。

    图表默认标出的几个点，落成表上的 data-marks，由 assets/app.js 画。写在源稿里
    而不是 app.js 里：标哪几个点是内容判断（哪些光等差值得记住），与阈值同理。
    """
    out: list[tuple[str, list[int]]] = []
    for spec in re.findall(r"^标注：(.*)$", md, re.M):
        parts = spec.split()
        cut = len(parts)
        while cut and re.fullmatch(r"-?\d+", parts[cut - 1]):
            cut -= 1
        col, nums = " ".join(parts[:cut]), parts[cut:]
        if not col or not nums:
            die("「标注：」要写成「列名 值 值 …」：%r" % spec)
        # 同一个值写两遍不报错，去重即可——列表是手写的，重复只是手滑
        seen: list[int] = []
        for n in (int(v) for v in nums):
            if n not in seen:
                seen.append(n)
        out.append((col, sorted(seen)))
    return out


def columns_of(md: str) -> tuple[dict[str, str], list[str]]:
    """「列组：组名 = 列名、列名 …」→ ({列名: 组名}, [组名])。

    列太多的表靠列组分批显示：工具条按组给出开关，读者自己拼视图。这里只把归属
    落成表头上的 data-g，怎么显隐是 assets/app.js 的事。

    没有声明就返回空，其余资料页的产出一个字不变。
    """
    groups: dict[str, str] = {}
    order: list[str] = []
    for spec in re.findall(r"^列组：(.*)$", md, re.M):
        name, sep, cols = (s.strip() for s in spec.partition("="))
        if not sep or not name or not cols:
            die("「列组：」要写成「组名 = 列名、列名 …」：%r" % spec)
        if name in order:
            die("「列组：」重复声明了 %r" % name)
        order.append(name)
        for col in cols.split("、"):
            col = colkey(col)
            if col in groups:
                die("列 %r 同时属于 %r 与 %r" % (col, groups[col], name))
            groups[col] = name
    return groups, order


def grouped(n: str | int) -> str:
    """大数按三位一组切开，组间距由 CSS 给，**不插入逗号字符**。

    逗号进文本会破坏保真比对（源稿 12117、产出 12,117），就得在 check() 里给
    数值列开特例——闸门一旦有特例就不再是闸门。分组只是排版，交给 CSS：
    列宽也只多一个间距，插逗号要多一个整字宽。

    四位数不分组：1234 一眼就读得出来，切成 1·234 反而碎。
    """
    t = str(n)
    if len(t) <= 4:
        return t
    parts: list[str] = []
    while len(t) > 3:
        parts.insert(0, t[-3:])
        t = t[:-3]
    parts.insert(0, t)
    return "".join('<span class="g">%s</span>' % p for p in parts)


def tier_of(text: str, bounds: Sequence[int | float]) -> int | None:
    """数值落在第几档，1 起。不是纯数值就返回 None，不硬套。"""
    plain_txt = re.sub(r"<[^>]+>", "", text).strip().replace(",", "")
    if not NUM.fullmatch(plain_txt):
        return None
    v = num(plain_txt)
    tier = 1
    for b in bounds:
        if v >= b:
            tier += 1
    return tier


def render_table(
    lines: list[str],
    scales: dict[str, list[int | float]] | None = None,
    groups: dict[str, str] | None = None,
    marks: list[tuple[str, list[int]]] | None = None,
    curves: list[str] | None = None,
    rota: str | None = None,
    base: int = 0,
    cycle: str | None = None,
    default: list[str] | None = None,
    initial_rules: list[str] | None = None,
    ctx: BuildContext | None = None,
) -> list[str]:
    """markdown 表格 → <table class="gen">。

    第一行是表头，第二行是 |---| 分隔。正文里再出现一行 --- 就另起一个 <tbody>，
    行组之间的分界由 CSS 的 tbody + tbody 画，不落成类名。
    每行第一格是行标题（<th scope="row">），其余是数据格。

    **首格留空即向上合并**（`rowspan`）：连续多行属于同一个行标题时，只在第一行
    写名字，后续行首格留空。源稿里那个名字只出现一次，保真比对因此照旧成立——
    重复写一遍再靠生成器去重，源稿与页面就会有两份真相。

    scales 是 {列名: [阈值]}：这些列的数值格按落在第几档带上 data-tier，
    由页面样式表决定每档的颜色。阈值随体系而变（突袭与地牢的血量不是一个量级），
    所以按表给，不做全页一套。

    groups 是 {列名: 列组名}：表头带上 data-g，工具条据此建列组开关。属性不进
    正文，保真比对看不见它。

    marks 是 [(列名, [值])]：落成表上的 data-marks，图表据此标点。列名与值都要
    在表里真实存在，写错即中止——静默少标一个点，眼睛查不出来。

    curves 是 [列名]：落成表上的 data-lines，图表加载时只画这几条，其余由图例
    开关打开。无 JS 时表里所有列照常可读。

    base 是 lines[0] 在源稿里的行号：每行落一个 data-b 给在线编辑台反查。
    **格号不落进 HTML**，DOM 的 cellIndex 白送——4339 行表格约三万五千格，
    逐格戳要多出几十 KB。合并行没有 <th scope="row">，cellIndex 整体前移一位，
    源稿格号 = cellIndex + 1，判据与列组隐藏那两条规则同源。
    """
    head = split_cells(lines[0])
    if len(lines) < 2 or not is_rule(split_cells(lines[1])):
        die(
            ("第 %d 行：" % (base + 2) if base > 0 else "")
            + "表格第二行必须是 |---|---| 分隔行：%s" % lines[0][:60]
        )

    col_at = {colkey(c): i for i, c in enumerate(head)}
    head_context = "表头第 %d 行：" % (base + 1) if base > 0 else ""
    if groups:
        missing = [c for c in head if colkey(c) not in groups]
        if missing:
            die(
                head_context
                + "这些列没写进任何「列组：」，工具条会漏掉它们：%s"
                % "｜".join(missing)
            )

    tiers = {}
    for col, bounds in (scales or {}).items():
        if colkey(col) not in col_at:
            die(
                head_context
                + "「色阶：」指的列 %r 不在表头里：%s" % (col, "｜".join(head))
            )
        if col_at[colkey(col)] == 0:
            die(head_context + "「色阶：」不能指首列，那一列是行标题不是数值")
        tiers[col_at[colkey(col)]] = bounds

    # 先摊平成行与行组分界，再算合并跨度：跨度要看后面几行，边扫边输出算不出来。
    # 三种元素：None 是行组分界，str 是横幅行的组名，list 是一行数据格。
    rows = []
    for offset, line in enumerate(lines[2:], start=2):
        cells = split_cells(line)
        if is_rule(cells):
            rows.append(None)
            continue
        lane = lane_of(cells)
        if lane is not None:
            rows.append(lane)
            continue
        if len(cells) != len(head):
            die(
                ("第 %d 行：表格有" % (base + offset + 1) if base > 0 else "表格某行有")
                + " %d 格，表头是 %d 格：%s" % (len(cells), len(head), line[:60])
            )
        rows.append(cells)

    span = [1] * len(rows)  # 0 表示这一行的首格并入了上一个行标题
    owner = None
    for i, cells in enumerate(rows):
        if not isinstance(cells, list):  # 行组分界或横幅行，合并不跨组
            owner = None
            continue
        if cells[0]:
            owner = i
            continue
        if owner is None:
            die(
                "表格某个行组的第一行首格是空的，没有可合并的行标题：%s"
                % "｜".join(cells)[:60]
            )
        span[owner] += 1
        span[i] = 0

    attr = ""
    if marks:
        keys = {c[0] for c in rows if isinstance(c, list)}
        spec = []
        for col, vals in marks:
            if colkey(col) not in col_at:
                die("「标注：」指的列 %r 不在表头里：%s" % (col, "｜".join(head)))
            miss = [v for v in vals if str(v) not in keys]
            if miss:
                die("「标注：」指的值不在首列里：%s" % "、".join(str(v) for v in miss))
            spec.append("%s %s" % (col, " ".join(str(v) for v in vals)))
        attr += ' data-marks="%s"' % ";".join(spec)
    if curves:
        for col in curves:
            if colkey(col) not in col_at:
                die("「默认曲线：」指的列 %r 不在表头里：%s" % (col, "｜".join(head)))
            if col_at[colkey(col)] == 0:
                die("「默认曲线：」不能指首列，那一列是横坐标不是曲线")
        attr += ' data-lines="%s"' % "、".join(curves)
    if rota:
        # 轮换轴的起始日：app.js 据此算「本周是第几轮」。表本身仍是页面本体，
        # 无 JS 时轮换顺序完整可读，与图表页同一条约定。
        attr += ' data-rota="%s"' % rota
    if cycle:
        attr += ' data-cycle="%s"' % cycle

    # 表头行也戳：它同样是源稿的一行（改列名走这里），而且它一戳，每张表的第一个
    # <tr> 必然带号，「没有 data-b 就是上一行 +1」那条不会跨表接到上一张去。
    if groups and initial_rules is not None:
        fixed = groups[colkey(head[0])]
        default_set = default or ()
        for i, col in enumerate(head, 1):
            if groups[colkey(col)] == fixed or groups[colkey(col)] in default_set:
                continue
            initial_rules.extend(
                (
                    ".cols-loading .gen thead th:nth-child(%d)" % i,
                    ".cols-loading .gen tbody tr:has(> th) > :nth-child(%d)" % i,
                    ".cols-loading .gen tbody tr:not(:has(> th)) > :nth-child(%d)"
                    % (i - 1),
                )
            )
    o = ['<table class="gen"%s>' % attr, "<thead>", "<tr%s>" % bmark(base)]
    o += [
        wrap(
            "th",
            broke(c),
            ' scope="col"' + (' data-g="%s"' % groups[colkey(c)] if groups else ""),
            ctx=ctx,
        )
        for c in head
    ]
    o += ["</tr>", "</thead>", "<tbody>"]
    # data-band 让相邻的合并块能上交替底色。CSS 数不了「第几个合并块」——每块行数
    # 不等，:nth-child 对不上，计数器又不能参与着色，所以这一位由生成器打。
    # 只有真用到合并的表才需要它；没有合并的表照旧输出干净的 <tr>。
    banded = any(n > 1 for n in span)
    band = 1
    prev = None
    lane = ""
    row_keys = ctx.row_keys if ctx is not None else {}
    row_spots = ctx.row_spots if ctx is not None else {}
    row_perks = ctx.row_perks if ctx is not None else {}
    origins = ctx.origins if ctx is not None else None
    typeset_on = ctx.typeset if ctx is not None else False
    dex = ctx.dex if ctx is not None else None
    for ri, (cells, n) in enumerate(zip(rows, span)):
        # lines[0] 是表头、lines[1] 是分隔行。**连号就不戳**：一张表的行在源稿里
        # 本来连着，逐行戳一遍 413 行的表要多出一千多字节 gzip。省掉的那些由
        # 「没有 data-b 的行 = 上一行 +1」补回来，而生成器只在这条成立时才省。
        # 行组分界行（|---|）占一行却不出 <tr>，所以它后面那行不连号、照旧戳。
        at = base + 2 + ri
        mark = "" if prev is not None and at == prev + 1 else bmark(at)
        if cells is None:
            o += ["</tbody>", "<tbody>"]
            band = 1
            continue
        # 横幅行自己领一个 <tbody>：组间那道横线照旧由 CSS 的 tbody + tbody 画，
        # 搜索时 app.js 也按这个 tbody 数「这一组还剩几行可见」。
        if isinstance(cells, str):
            lane = text_of(broke(cells), collapse=True)
            o += [
                "</tbody>",
                "<tbody>",
                '<tr class="lane"%s>%s</tr>'
                % (
                    mark,
                    wrap(
                        "th",
                        broke(cells),
                        ' colspan="%d" scope="colgroup"' % len(head),
                        ctx=ctx,
                    ),
                ),
            ]
            prev = at
            band = 1
            continue
        row = []
        stamp = []
        if n:
            band ^= 1  # 每遇到一个新行标题翻一次
            attrs = ' scope="row"' + (' rowspan="%d"' % n if n > 1 else "")
            row.append(wrap("th", broke(cells[0]), attrs, ctx=ctx))
            # 行标题指向的那件东西的主键。戳在 <tr> 上不戳在 <th> 上：合并块里
            # 只有第一行有 <th>，而整块说的是同一件东西。
            # **取渲染后那一格**，与索引里的名字同一份：源稿原文里格内换行还是
            # 字面的两个反斜杠，拿它去查源稿线索一个都对不上（复刻那几把就是这么漏的）。
            stamp = row_keys.get(at) or []
        for ci, c in enumerate(cells[1:], start=1):
            if ci in tiers:
                tier = tier_of(c, tiers[ci])
                if tier is None:
                    die("「色阶：」指的列里有非数值格：%r" % c[:40])
                # 色阶列是纯数值，直接输出：分组标签由 grouped() 给，
                # 不走 wrap()——那条路会把 <span> 当文本转义掉。
                # 小数不分组：三位一组是为了读长整数，1.0110 切开只会更难读。
                text = grouped(int(c)) if "." not in c else c
                row.append('<td data-tier="%d">%s</td>' % (tier, text))
                continue
            spot = (row_spots.get(at) or [None] * len(cells))[ci]
            row.append(
                wrap(
                    "td",
                    broke(c),
                    origins.attr(spot) if spot and origins else "",
                    ctx=ctx,
                )
            )
        # 索引拿排印之前那一份：配装悬停与装备库读它，.cond、<b> 与费用方块只给本页
        indexed = "".join(row)
        if typeset_on:
            row[-1] = typeset_cell(row[-1])
        row = [cost_cell(c) for c in row]
        prev = at
        body = "".join(row)
        if dex is not None and ctx is not None and n:
            # 名字取**渲染后**那一格，不取源稿原文：着色标记要剥掉、格内换行已经
            # 变成 <br>，与 vocab 从产出的 <th> 取文那一份才对得上。
            index_row(dex, row[0], stamp, indexed, lane, ctx, row_perks.get(at))
        o.append(
            "<tr%s%s>%s</tr>" % (mark, ' data-band="%d"' % band if banded else "", body)
        )
    o += ["</tbody>", "</table>"]
    return o


CELL = re.compile(r"^(<td[^>]*>)(.*)(</td>)$", re.S)
COST_CELL = re.compile(r'^(<td[^>]*class="cost"[^>]*>)(\d)(</td>)$')


def typeset_cell(td: str) -> str:
    """末格（说明）按空行分段，每段交给 markup.typeset()。整格只有一个标记、class
    落在 <td> 上的那种不动：拆成段落会把那个 class 管着的文字挪出它的作用范围。"""
    hit = CELL.match(td)
    if not hit or "class=" in hit.group(1):
        return td
    # 段与段之间留一个换行：搜索索引剥标签取文，不留的话上一段的句号直接粘着下一段
    body = "\n".join("<p>%s</p>" % typeset(p) for p in paragraphs(hit.group(2)))
    return hit.group(1) + body + hit.group(3)


def cost_cell(td: str) -> str:
    """单个数字的耗费格前面画同样多枚方块，数字照写。几档耗费（「1–2–3」）只写字。"""
    hit = COST_CELL.match(td)
    if not hit:
        return td
    pips = "<i></i>" * int(hit.group(2))
    return '%s<span class="pips" aria-hidden="true">%s</span>%s%s' % (
        hit.group(1),
        pips,
        hit.group(2),
        hit.group(3),
    )


def index_row(
    dex: pagedex.Index,
    title: str,
    stamp: list[str],
    body: str,
    lane: str,
    ctx: BuildContext,
    perks: dict[str, str] | None = None,
) -> None:
    """一行 → 索引里的条目。说明用 vocab 那三个现成的抽法，不另写一份。"""
    anchor, label = ctx.section
    page = ctx.page
    mine = () if page in pagedex.NO_DESC else pagedex.tds(body)
    icon = pagedex.IMG.search(body)
    shown = text_of(title, collapse=True)
    # 落不到库里主键上的行合成一个，规则在 rows.minted() 一处定义。
    keys = list(stamp) or ([rows.minted(page, shown)] if shown else [])
    dex.add(
        keys=keys,
        anchor=anchor,
        kind=lane or label,
        name=shown,
        icon=pagedex.site_path(page, icon.group(1)) if icon else "",
        desc=pagedex.wrap(*pagedex.panel(mine)),
    )


def cards_of(spec: str, up: int) -> list[str]:
    """「卡片：slug、slug」→ 实内容预览卡（pve-farming 总览页）。

    标题、描述、更新时间、条目规模与前排装备图标均从目标源稿与 data/ 现取，不重抄。
    """
    slugs = [x.strip() for x in spec.split("、") if x.strip()]
    cols = 1 if len(slugs) == 1 else (4 if len(slugs) == 4 else 3 if len(slugs) >= 5 else 2)
    n_ico = 5 if cols == 3 else 4
    prefix = "../" * up
    o = ['<ul class="entries" data-cols="%d">' % cols]
    for slug in slugs:
        path = shell.source_path(slug)
        if path is None:
            die("「卡片：」指的 %r 在 references/ 下没有源稿" % slug)
        with open(path, encoding="utf-8") as f:
            doc = f.read()
        hit = re.match(r"^#\s+(.+)$", doc.split("\n")[0])
        if not hit:
            die("「卡片：」指的 %r 源稿第一行不是「# 页面标题」" % slug)
        full_title = hit.group(1).strip()
        title = re.sub(r"^(?:刷取清单|购物清单)\s*·\s*", "", full_title)
        desc = meta_of(doc, "描述")
        stamp = meta_of(doc, "更新")
        kcls = (
            "k-exotic"
            if slug.startswith("exotic-")
            else "k-ammo"
            if slug.endswith("-special")
            else "k-heavy"
            if slug.endswith("-heavy")
            else ""
        )
        icons_html = ""
        if rows.is_skeleton(doc):
            heads = rows.heads(slug)
            unit = "件" if slug == "exotic-armors" else "套" if slug == "farming-sets" else "把"
            count_txt = "%d %s" % (len(heads), unit)
            if cols > 1:
                icos = []
                for k in heads:
                    p = rows.icon_file(k)
                    if p and p not in icos:
                        icos.append(p)
                    if len(icos) >= n_ico:
                        break
                if icos:
                    icons_html = '<div class="pf-icons">%s</div>' % "".join(
                        '<img src="%s%s" alt="" width="38" height="38" loading="lazy">'
                        % (prefix, p)
                        for p in icos
                    )
        else:
            n_rows = sum(
                1
                for line in doc.split("\n")
                if line.startswith("|")
                and not is_rule(split_cells(line))
                and not line.startswith("| 分组 |")
                and not line.startswith("| 目的地 |")
                and not line.startswith("| 任务 |")
                and not line.startswith("| 地牢 |")
                and not line.startswith("| 突袭 |")
            )
            count_txt = "%d 条来源" % n_rows if n_rows else ""

        li_cls = ' class="%s"' % kcls if kcls else ""
        href = "%s%s/index.html" % (prefix, where_of(doc, slug))
        if cols == 1:
            o += [
                "<li%s>" % li_cls,
                '<a class="pf-card" href="%s">' % href,
                '<div class="pf-card-head"><h3>%s</h3><p class="pf-desc">%s</p></div>'
                % (title, desc),
                '<div class="pf-foot"><span class="pf-count">%s</span>'
                '<span class="pf-stamp">更新 %s</span>'
                '<span class="pf-go" aria-hidden="true">查看 →</span></div>'
                % (count_txt, stamp),
                "</a>",
                "</li>",
            ]
        else:
            o += [
                "<li%s>" % li_cls,
                '<a class="pf-card" href="%s">' % href,
                '<div class="pf-card-head"><h3>%s</h3><span class="pf-count">%s</span></div>'
                % (title, count_txt),
                '<p class="pf-desc">%s</p>' % desc,
                icons_html,
                '<div class="pf-foot"><span class="pf-stamp">更新 %s</span>'
                '<span class="pf-go" aria-hidden="true">查看 →</span></div>' % stamp,
                "</a>",
                "</li>",
            ]
    o.append("</ul>")
    return o


def farm_chrome(slug: str, up: int) -> list[str]:
    """刷取与购物清单子页顶部的同级切换条与声明式筛选栏容器。"""
    prefix = "../" * up
    out = []
    for label, items, (other_slug, other_label) in FARM_GROUPS:
        if any(s == slug for s, _ in items):
            tabs = "".join(
                '<a class="pf-tab" href="%s%s/index.html"%s>%s</a>'
                % (
                    prefix,
                    s,
                    ' aria-current="page"' if s == slug else "",
                    name,
                )
                for s, name in items
            )
            swap = '<a class="pf-swap" href="%s%s/index.html">切换到 %s →</a>' % (
                prefix,
                other_slug,
                other_label,
            )
            out.append(
                '<nav class="pf-subnav" aria-label="%s">'
                '<span class="pf-subnav-lbl">%s</span>'
                '<div class="pf-tabs">%s</div>%s</nav>' % (label, label, tabs, swap)
            )
            break
    spec = FARM_FACETS.get(slug)
    if spec:
        bars = []
        for dim in spec.split(";"):
            name = dim.split("=", 1)[0]
            bars.append(
                '<nav class="facet-bar" data-facet="%s" aria-label="%s"></nav>'
                % (name, name)
            )
        cls = "pf-facets pf-facets-2x2" if slug in ("exotic-weapon", "exotic-weapons") else "pf-facets"
        out.append('<div class="%s">%s</div>' % (cls, "".join(bars)))
    return out


def guides_of(spec: str, ctx: BuildContext | None = None) -> list[str]:
    """「攻略：标题 | icons/x.jpg | 链接 | 注解」→ 一张攻略图卡。

    与「卡片：」的分工：那一条指向站内的资料页、文字从对方源稿现读；这一条的标题
    与配图站内没有第二份，只能写在这一行上。注解可省。链接以 http(s):// 开头时
    作为站外文档新开标签页；站内相对路径（*.html）同窗跳转。
    """
    icons = ctx.icons if ctx is not None else None
    if icons is None:
        die("图标登记处还没装上，「攻略：」取不到图的尺寸")
    parts = [x.strip() for x in spec.split("|")]
    if len(parts) not in (3, 4):
        die("「攻略：」要写「标题 | 图 | 链接」，注解可选，源稿写的是 %r" % spec)
    name, img, url = parts[:3]
    tag = parts[3] if len(parts) == 4 else ""
    external = url.startswith(("http://", "https://"))
    if not external and not url.endswith(".html"):
        die("「攻略：」的链接要以 http(s):// 开头或指向站内 .html，源稿写的是 %r" % url)
    attrs = ' target="_blank" rel="noopener"' if external else ""
    return [
        "<li>",
        '<a class="guide" href="%s"%s>' % (url, attrs),
        icons.html(img, cls="guide-shot"),
        '<span class="guide-name">%s%s</span>'
        % (name, '<span class="guide-tag">%s</span>' % tag if tag else ""),
        "</a>",
        "</li>",
    ]


def _parse_record_groups(
    lines: list[str], ctx: BuildContext
) -> tuple[layout.Page, list[tuple[str | None, list[str]]]]:
    """解析一节的主键行 → groups，同时登记 layout_page.titles 与 dex。"""
    groups: list[tuple[str | None, list[str]]] = []
    cur: tuple[str | None, list[str]] | None = None
    covered: dict[str, list[str]] = {}
    for raw in lines:
        line = raw.strip()
        if not line or COLS.match(line):
            continue
        lane = LANE.match(line)
        if lane:
            cur = (lane.group(1).strip(), [])
            groups.append(cur)
            continue
        hit = REC_ROW.match(line)
        if not hit:
            die("%s 的主键区里有认不出的行：%r" % (ctx.page, line[:60]))
        if cur is None:
            cur = (None, [])
            groups.append(cur)
        all_keys = hit.group(1).split()
        key = all_keys[0]
        if len(all_keys) > 1:
            covered[key] = all_keys
        if ctx.layout_page is not None:
            ctx.layout_page.titles[key] = hit.group(2).strip()  # 行标题以源稿为准
        cur[1].append(key)

    page_ctx = ctx.layout_page
    if page_ctx is None:
        die("_parse_record_groups() 在 build() 之前跑了：layout_page 还没装上")
    dex = ctx.dex
    if dex is not None:
        anchor, label = ctx.section
        page = ctx.page

        def put(key: str, kind: str, q: str | None = None) -> None:
            icon = rows.icon_file(key)
            dex.add(
                keys=covered.get(key, [key]),
                anchor=anchor,
                kind=kind,
                name=page_ctx.name(key),
                icon=pagedex.site_path(page, rows.rel(icon, page)) if icon else "",
                # 配装填表页的悬停面板读这一段；缺了面板整块不出
                desc=layout.panel_of(page_ctx, key),
                **({} if q is None else {"q": q}),
            )

        for lane_lbl, keys in groups:
            for key in keys:
                if layout.is_class_item(key):
                    put(key, lane_lbl or label, q="")
                    for col in (rows.facts().at(key) or {}).get(
                        "site_perkColumns"
                    ) or ():
                        for spirit in col:
                            put(str(spirit), lane_lbl or label)
                    continue
                put(key, lane_lbl or label)
                for nm, ik in rows.exotic_pool(key).items():
                    ico = rows.icon_file(ik)
                    dex.add(
                        keys=[ik],
                        anchor=anchor,
                        kind="异域词条",
                        name=nm,
                        q=page_ctx.name(key),
                        icon=pagedex.site_path(page, rows.rel(ico, page))
                        if ico
                        else "",
                        desc=layout.panel_of(page_ctx, ik),
                    )
                for e in (rows.facts().at(key) or {}).get("enhanced") or ():
                    desc = page_ctx.prose(e["realgame_details"])
                    for by in e["by"]:
                        by_ico = rows.icon_file(str(by))
                        dex.add(
                            keys=[key],
                            anchor=anchor,
                            kind=lane_lbl or label,
                            name="%s（%s）" % (page_ctx.name(key), page_ctx.name(str(by))),
                            icon=pagedex.site_path(page, rows.rel(by_ico, page))
                            if by_ico
                            else "",
                            q=page_ctx.name(key),
                            desc=desc,
                        )
                for sub in rows.subs_of(ctx.slug, key):
                    ico = rows.icon_file(sub)
                    dex.add(
                        keys=[sub],
                        anchor=anchor,
                        kind=lane_lbl or label,
                        name=page_ctx.name(sub),
                        q=page_ctx.name(key),
                        icon=pagedex.site_path(page, rows.rel(ico, page))
                        if ico
                        else "",
                        desc=layout.panel_of(page_ctx, sub),
                    )
    return page_ctx, groups


def render_blocks(
    chunk: str,
    scales: dict[str, list[int | float]] | None = None,
    groups: dict[str, str] | None = None,
    marks: list[tuple[str, list[int]]] | None = None,
    curves: list[str] | None = None,
    up: int = 0,
    rota: str | None = None,
    base: int = 0,
    default: list[str] | None = None,
    initial_rules: list[str] | None = None,
    ctx: BuildContext | None = None,
) -> list[str]:
    """分节正文 → 段落、列表、定义列表、表格、卡片。

    base 是 chunk 第一行在源稿里的行号，每个块据此落一个 data-b。
    「卡片：」「攻略：」两种指令行不戳——它们本来就不进保真比对，也不由就地编辑改。
    """
    o, i = [], 0
    lines = chunk.split("\n")
    cycle = None
    while i < len(lines):
        line = lines[i].rstrip()
        if not line.strip():
            i += 1
            continue

        if line.startswith("周期："):
            cycle = line[len("周期：") :].strip()
            if not re.fullmatch(
                r"\d{4}\.\d{1,2}\.\d{1,2}( \d{1,2}:\d{2})? [周日]", cycle
            ):
                die("「周期：」要写成 YYYY.M.D H:MM 周|日，源稿写的是 %r" % cycle)
            i += 1
            continue

        if line.startswith("卡片："):
            o += cards_of(line[len("卡片：") :], up)
            i += 1
            continue

        if line.startswith("攻略："):  # 连着的几行合成一个 <ul>
            o.append('<ul class="guides">')
            while i < len(lines) and lines[i].startswith("攻略："):
                o += guides_of(lines[i].rstrip()[len("攻略：") :], ctx=ctx)
                i += 1
            o.append("</ul>")
            continue

        if line.lstrip().startswith("|"):
            start = i
            while i < len(lines) and lines[i].lstrip().startswith("|"):
                i += 1
            o += render_table(
                [ln.strip() for ln in lines[start:i]],
                scales,
                groups,
                marks,
                curves,
                rota,
                base + start,
                cycle=cycle,
                default=default,
                initial_rules=initial_rules,
                ctx=ctx,
            )
            cycle = None
            continue

        # 定义列表：术语一行，紧跟以「: 」开头的定义行。
        # 定义可以写多行——一条技能动辄十几行说明，挤成一行没法读也没法改。
        # 连着的「: 」行并成一条 <dd>，行间落 <br>；中间的空行留作段落间隔。
        if i + 1 < len(lines) and lines[i + 1].startswith(": "):
            o.append('<dl class="rules">')
            while i + 1 < len(lines) and lines[i + 1].startswith(": "):
                o.append(wrap("dt", lines[i], bmark(base + i), ctx=ctx))
                i += 1
                dstart = i
                defn = []
                while i < len(lines):
                    if lines[i].startswith(": "):
                        defn.append(lines[i][2:].strip())
                        i += 1
                    elif (
                        not lines[i].strip()
                        and i + 1 < len(lines)
                        and lines[i + 1].startswith(": ")
                    ):
                        defn.append("")  # 段落间隔，落成一个空行
                        i += 1
                    else:
                        break
                o.append(
                    wrap(
                        "dd",
                        "<br>".join(defn),
                        bmark(base + dstart, base + i - 1),
                        ctx=ctx,
                    )
                )
                while i < len(lines) and not lines[i].strip():
                    i += 1
            o.append("</dl>")
            continue

        if line.startswith("- "):
            # 连着几条的开头标记相同时（更新日志里同一天的同一种改动类型），只让第一条
            # 显形，后面几条的标记加上 is-same 由样式表收掉——**字要留在 DOM 里**，
            # check() 是剥标签后与源稿逐字比对，删掉那两个字当场报错。
            o.append("<ul>")
            prev = None
            while i < len(lines) and lines[i].startswith("- "):
                item = lines[i][2:]
                hit = markup.LEAF.match(item)
                html = wrap("li", item, bmark(base + i), ctx=ctx)
                if hit and (hit.group(1), hit.group(2)) == prev:
                    html = html.replace(
                        'class="%s"' % hit.group(1),
                        'class="%s is-same"' % hit.group(1),
                        1,
                    )
                prev = (hit.group(1), hit.group(2)) if hit else None
                o.append(html)
                i += 1
            o.append("</ul>")
            continue

        # 段落：连续非空行合成一段，段内换行落成 <br>
        start = i
        while (
            i < len(lines)
            and lines[i].strip()
            and not lines[i].lstrip().startswith("|")
            and not lines[i].startswith("- ")
            and not (i + 1 < len(lines) and lines[i + 1].startswith(": "))
        ):
            i += 1
        o.append(
            wrap(
                "p",
                "<br>".join(ln.strip() for ln in lines[start:i]),
                bmark(base + start, base + i - 1),
                ctx=ctx,
            )
        )
    return o


def flag_of(md: str, key: str) -> bool:
    """布尔键只认「是」。写「否」当场报错，不静默当真——不需要就整行删掉。"""
    v = meta_of(md, key, required=False)
    if v and v != "是":
        die("「%s：」只能写「是」，源稿写的是 %r；不需要就把整行删掉" % (key, v))
    return bool(v)


def where_of(md: str, slug: str) -> str:
    """「路径：」把页面挂到子目录里（elements/arc）；缺省是 slug 本身、挂在站点根下。"""
    return meta_of(md, "路径", required=False) or slug


def doc_id_of(slug: str) -> str:
    """这一篇在库里的 `_id`：源稿落在 docs/ 还是 keys/ 就写哪一处。

    产出目录（elements/arc）与源稿路径（keys/arc）不是同一个，就地编辑靠这一位
    找回源稿；写错了整页永远定位不到。
    """
    path = shell.source_path(slug)
    return shell.doc_id(path) if path else "docs/%s" % slug


def render(
    md: str, slug: str, digest: str, ctx: BuildContext | None = None
) -> tuple[str, str]:
    if ctx is None:
        ctx = BuildContext(slug=slug, page=where_of(md, slug))
    # digest 由调用方给：它是**盘上那份源稿**的 sha1，而这里的 md 可能已经把骨架
    # 展开成表了。库里存的是盘上那一份，两边要对得上。
    md = land(md, slug)
    m = re.match(r"^#\s+(.+)$", md.split("\n")[0])
    if not m:
        die("源稿第一行必须是「# 页面标题」")
    title = m.group(1).strip()

    def meta(key: str, required: bool = True) -> str:
        return meta_of(md, key, required)

    desc, stamp, foot = meta("描述"), meta("更新"), meta("页脚", required=False)
    thanks = meta("鸣谢", required=False)
    mark = meta("待测标记", required=False)
    if not re.fullmatch(r"\d{4}\.\d{1,2}\.\d{1,2}", stamp):
        die("「更新：」要写成 YYYY.M.D，源稿写的是 %r" % stamp)

    groups, order = columns_of(md)
    toolbar, default, initial_rules = None, [], []
    if groups:

        def listed(key: str, required: bool = True) -> list[str]:
            names = [g.strip() for g in meta(key, required).split("、") if g.strip()]
            for g in names:
                if g not in order:
                    die("「%s：」里的 %r 没有对应的「列组：」声明" % (key, g))
            return names

        default = listed("默认列组")
        # 互斥的几组一次只开一组：全开会把行撑得过长，扫读时对不上行
        solo = listed("互斥列组", required=False)
        if len([g for g in default if g in solo]) > 1:
            die("「默认列组：」里有多个互斥组同时打开")
        toolbar = {"data-cols": "、".join(default)}
        if solo:
            toolbar["data-solo"] = "、".join(solo)

    # 「此刻：是」→ 工具条槽位带 data-clock，assets/app.js 据此按本机时钟给表里
    # 当前那一格打 data-now。时刻只有运行时才知道，不能写进产出，所以走 JS。
    # 开关叫 data-clock、标记叫 data-now，两者不同名——同名时 [data-now] 会把
    # 工具条自己也选进去，样式与断言都要额外绕开它。
    if flag_of(md, "此刻"):
        toolbar = dict(toolbar or {}, **{"data-clock": ""})

    # 「图表：是」→ 工具条槽位带 data-chart，assets/app.js 据此把表画成折线图并
    # 把表本身收起。无 JS 时表完整可读。
    if flag_of(md, "图表"):
        toolbar = dict(toolbar or {}, **{"data-chart": ""})
    marks = marks_of(md)
    if marks and not flag_of(md, "图表"):
        die("「标注：」要配合「图表：是」用，没有图就没有点可标")

    # 「默认曲线：列名、列名」→ 表上的 data-lines，图表加载时只画这几条。哪条是主线
    # 是内容判断（这一页的传说战役与标准几乎重叠，同时画只会互相盖住），与「标注：」
    # 同理写在源稿里，不写进 app.js。
    curves = [
        c.strip() for c in meta("默认曲线", required=False).split("、") if c.strip()
    ]
    if curves and not flag_of(md, "图表"):
        die("「默认曲线：」要配合「图表：是」用，没有图就没有曲线可选")

    # 「轮换：」或「周期：」出现在任一分节里 → 工具条槽位带 data-rota，页面因此引上 app.js。
    # 起始日写在表上（一张表一条轴），这里只是个开关。
    if ROTA_LINE.search(md) or CYCLE_LINE.search(md):
        toolbar = dict(toolbar or {}, **{"data-rota": ""})

    # 「导航：是」→ 顶部工具条：搜索框 + 每个分节一枚跳转 chip，与神器模组页同一套。
    # 条目是表格行，所以带这一档的表**不能用首格留空合并**——按行隐藏会把合并块
    # 豁开，行标题要逐行写全。
    if flag_of(md, "导航"):
        # 搜索按表格行工作，data-item 认的就是 .gen 的行。没有表格的页面给了搜索框
        # 也永远零命中，所以只给跳转 chip——app.js 见 data-item 缺席即走那一档。
        # 轮换页的表由轮盘与时刻表接管，不按行过滤，同样只出分节跳转 chip。
        # 两处 if 分开写是为了保住属性顺序：既有页面的产出因此零 diff。
        # 按记录排版的那几页没有 markdown 表格，条目是 article.rec
        has_items = (
            bool(re.search(r"^\|[-\s|]+\|$", md, re.M))
        ) and not ROTA_LINE.search(md)
        nav = {"data-section": ".block"}
        if has_items:
            nav["data-item"] = ".gen tbody tr:not(.lane)"
        if slug in NO_CHIPS:
            nav["data-label"] = ""
        else:
            nav["data-label"] = ".sect-label"
            nav["data-chip-label"] = "分节"
        if has_items:
            nav["data-noun"] = "条目"
        if slug in FARM_FACETS:
            nav["data-facets"] = FARM_FACETS[slug]
        toolbar = dict(toolbar or {}, **nav)

    # 「跳转分行：<分节标题>」→ chip 从这一节起另起一行。分节多到一行放不下时，
    # 按内容分组换行，不交给自动折行随便断在哪。指的分节要真存在，写错即中止。
    brk = meta("跳转分行", required=False)
    if brk:
        if toolbar is None or "data-section" not in toolbar:
            die("「跳转分行：」要配合「导航：是」用，没有 chip 就没有行可分")
        titles = [IMG.sub("", h).strip() for h in re.findall(r"^## (.+)$", md, re.M)]
        if brk not in titles:
            die("「跳转分行：」指的 %r 不是任何一个分节标题" % brk)
        toolbar["data-chip-break"] = brk

    # 层数决定资源前缀与面包屑
    where = where_of(md, slug)
    up = where.count("/") + 1
    full = "%s · Starside" % title
    o = [
        shell.head(
            full,
            desc,
            app_js=toolbar is not None,
            up=up,
            sky=True,
            outdir=os.path.join(shell.SITE, where),
        ),
        shell.nav(
            title,
            toolbar,
            up=up,
            parent=[
                x.strip() for x in meta("上级", required=False).split("、") if x.strip()
            ],
            parent_href=(
                "%s%s/index.html" % ("../" * up, meta("上级路径", required=False))
                if meta("上级路径", required=False)
                else "../index.html"
            ),
        ),
        shell.page_head(title),
        # data-src 是这一篇在库里的 _id（取法见 doc_id_of()），就地编辑靠它找回源稿。
        '<main data-src="%s" data-src-hash="%s">' % (doc_id_of(slug), digest),
    ]
    if slug in FARM_FACETS:
        o += farm_chrome(slug, up)

    body = META_LINE.sub("", md[md.index("\n") :])
    parts = re.split(r"^## ", body, flags=re.M)
    if parts[0].strip():
        die(
            "第一个 ## 之前有正文，资料页的正文一律归在分节里：%r"
            % parts[0].strip()[:60]
        )
    if len(parts) == 1:
        die("源稿一个 ## 分节都没有")

    # body 保留标题末尾的换行；这里与 bmark 一样使用 0 起行号。
    # re.split 删掉的 '## ' 不含换行，各 part 的行数守恒，累加即得偏移。
    # META/SCALE/ROTA 只剥行内容、保留换行；给人的诊断另转成 1 起行号。
    off, offs = 0, []
    for part in parts:
        offs.append(off)
        off += part.count("\n")

    for si, part in enumerate(parts[1:], 1):
        head, _, chunk = part.partition("\n")
        at = offs[si]  # 「## 分节」那一行
        # 「色阶：」是分节级声明，按整行剥离——留在正文里会进保真比对
        scales = {}
        for hit in SCALE_LINE.finditer(chunk):
            col, bounds = scale_of(hit.group(1).strip())
            if col in scales:
                die("「色阶：」给同一列 %r 写了两套阈值" % col)
            scales[col] = bounds
        chunk = SCALE_LINE.sub("", chunk)
        hit = ROTA_LINE.search(chunk)
        rota = hit.group(1).strip() if hit else None
        # 起始日后面可以跟一个时刻：轮换轴的周界就是游戏的每周重置（周三 01:00），
        # 只写到日会让重置前那一小时提前跳到下一周。
        if rota and not re.fullmatch(r"\d{4}\.\d{1,2}\.\d{1,2}( \d{1,2}:\d{2})?", rota):
            die("「轮换：」要写成 YYYY.M.D 或 YYYY.M.D H:MM，源稿写的是 %r" % rota)
        chunk = ROTA_LINE.sub("", chunk)
        o.append('<section class="block" id="sec-%d">' % si)
        # 标题末尾的 [文字](链接) 落成标签行右端的 chip（首页「更新日志 →」那一个），
        # 不进标题正文——app.js 取分节名时只认首个文本节点，chip 因此不会混进跳转 chip。
        label, chip = head.strip(), ""
        hit = re.search(r"\s*\[([^\]]+)\]\((https?://[^)]+)\)$", label)
        if hit:
            label = label[: hit.start()]
            chip = '<a class="chip" href="%s" target="_blank" rel="noopener">%s</a>' % (
                hit.group(2),
                hit.group(1),
            )
        # 分节标题里也允许放图标：源表每个职业段前有一枚职业徽章，标题是它的位置
        head_html = inline(icon_sub(label, ctx), rich=True)
        sec_title = text_of(head_html, collapse=True)
        chip_attr = ""
        if ctx.slug.startswith(("legendary-", "shopping-")) and sec_title in SKIP_CHIP_TITLES:
            chip_attr = " data-chip-skip"
        elif sec_title in CHIP_SHORT.get(ctx.slug, {}):
            chip_attr = ' data-chip="%s"' % escape(CHIP_SHORT[ctx.slug][sec_title], quote=True)
        o.append('<h2 class="sect-label"%s%s>%s%s</h2>' % (bmark(at), chip_attr, head_html, chip))
        if si == 1 and flag_of(md, "推算器"):
            o.append('<div class="armor-calc" data-armor-calc></div>')
        ctx.section = ("sec-%d" % si, sec_title)
        dex = ctx.dex
        if dex is not None:
            head_icon = pagedex.IMG.search(head_html)
            if head_icon and ctx.section[1]:
                # 分节标题自带的图标也进索引：配装页首要用真的职业图标。
                # **不带过滤词**：拿分节名去页内过滤会把整页行滤光，落地是一张空页。
                dex.add(
                    keys=[rows.minted(ctx.page, "分节/" + ctx.section[1])],
                    anchor=ctx.section[0],
                    kind="分节",
                    name=ctx.section[1],
                    icon=pagedex.site_path(ctx.page, head_icon.group(1)),
                    q="",
                )
        inner = render_blocks(
            chunk,
            scales,
            groups,
            marks,
            curves,
            up,
            rota,
            at + 1,
            default=default,
            initial_rules=initial_rules,
            ctx=ctx,
        )
        if slug in FARM_FACETS and ctx.section[1] in FARM_GUIDE_SECS and not COLS.search(chunk):
            o.append(
                '<details class="pf-guide"><summary>展开%s</summary>'
                '<div class="pf-guide-body">%s</div></details>'
                % (ctx.section[1], "".join(inner))
            )
        else:
            o += inner
        o.append("</section>")

    # 「数据源：是」用 shell.py 里那个 Destiny Data Compendium 出处，一字不改；
    # 写别的值就是这一页自己的出处，二次加工那句由 shell.source_note() 接上。
    # 鸣谢只写人，且只写在该贡献者实际参与的页面上，不做全站铺开。
    src = meta("数据源", required=False)
    # 待测值那句话全站只有 shell.unsure_note() 一处定义，标记形状按本页写的填。
    first = inline(foot, rich=True) if foot else ""
    if mark:
        first += shell.unsure_note(mark)
    o += [
        "</main>",
        "",
        shell.foot(
            stamp,
            first,
            source=(
                shell.COMPENDIUM_SRC
                if src == "是"
                else inline(src, rich=True)
                if src
                else None
            ),
            thanks=inline(thanks, rich=True) if thanks else None,
        ),
    ]
    if flag_of(md, "图表"):
        app_script = '<script src="%sassets/app.js" defer></script>' % ("../" * up)
        o[0] = o[0].replace(
            app_script,
            '<script>document.documentElement.classList.add("chart-loading")</script>\n'
            '<script src="%sassets/app.js" defer '
            "onerror=\"document.documentElement.classList.remove('chart-loading')\"></script>"
            % ("../" * up),
        )
    if initial_rules:
        o[0] = o[0].replace(
            "</head>",
            '<script>document.documentElement.classList.add("cols-loading")</script>\n'
            "<style>%s{display:none}</style>\n</head>" % ",".join(initial_rules),
        )
    if flag_of(md, "推算器"):
        o[0] = o[0].replace(
            "</head>",
            '<script src="%sassets/armor-rng.js" defer></script>\n</head>'
            % ("../" * up),
        )
    return "\n".join(o), title


# ── 自检 ────────────────────────────────────────────────────────────────
def check(md: str, out: str, slug: str) -> None:
    """正文逐字保真：产出剥掉标签后与源稿逐字相等。

    两侧同样归一化：去空格，去 markdown 的标记字符（这些在页面上由字重、颜色与
    表格线承担，不落成字符）。源稿是要持续编辑的，所以不写死每种块的条数——
    真正的闸门是「一个字都没多、没少」。
    """
    lines = []
    src = CYCLE_LINE.sub(
        "",
        GUIDE_LINE.sub(
            "",
            CARD_LINE.sub(
                "",
                ROTA_LINE.sub(
                    "", SCALE_LINE.sub("", META_LINE.sub("", md[md.index("\n") :]))
                ),
            ),
        ),
    )
    for raw in src.split("\n"):
        line = raw.strip()
        if line.startswith("|"):  # 表格：只去分隔符与分隔行
            cells = split_cells(line)
            lane = lane_of(cells)
            if lane is not None:  # 横幅行只留组名，== 是标记
                lines.append(lane)
            elif not is_rule(cells):
                lines.append("".join(cells))
            continue
        for mark in ("## ", "# ", "- ", ": "):  # 块标记只去行首那一个
            if line.startswith(mark):
                line = line[len(mark) :]
                break
        lines.append(line)
    body = "\n".join(lines)
    body = IMG.sub("", body)  # 图标不落成字符，两侧都不留
    body = LINK.sub(r"\1", body)  # 链接只留文字
    body = body.replace("~~", "")  # 划掉的线由 <s> 画，不落成字符
    # 只去成对的那一种：正文里的单个 ~ 是「约等于」
    body = markup.OPEN.sub("", body)  # 着色标记的开括号连分隔符
    want = plain(body)  # 字重、着色与格内换行不落成字符

    main = out[out.index("<main ") : out.index("</main>")]
    # 卡片的文字来自被指向的那篇源稿，不是本篇的正文，不进逐字保真
    main = re.sub(r'<ul class="entries"[^>]*>.*?</ul>', "", main, flags=re.S)
    # 攻略卡同理：标题与配图站内没有第二份，那一行整行剥离，两侧都不留
    main = re.sub(r'<ul class="guides">.*?</ul>', "", main, flags=re.S)
    got = text_of(main)
    if got != want:
        for i, (a, b) in enumerate(zip(got, want)):
            if a != b:
                die(
                    "%s 正文第 %d 字起对不上：\n  产出 %r\n  源稿 %r"
                    % (slug, i, got[i : i + 40], want[i : i + 40])
                )
        die("%s 正文长度对不上：产出 %d 字，源稿 %d 字" % (slug, len(got), len(want)))

    no_nested_span(main, "%s（检查 wrap() 的整块判定）" % slug)
    if "{" in main or "}" in main:
        die("%s 有没转换的着色标记" % slug)


CHANGELOG_ACTS = ("新增", "改动", "订正")


def check_changelog_acts(md: str, rel: str) -> None:
    """更新日志校验：改动类型限定三种，且同一天内同类型须连续成段。"""
    seen: set[str] = set()
    prev: str | None = None
    for n, line in enumerate(md.split("\n"), start=1):
        if line.startswith("## "):
            seen, prev = set(), None
            continue
        hit = re.match(r"- \{act\|([^}]*)\}", line)
        if not line.startswith("- ") or not hit:
            if line.startswith("- "):
                die("%s:%d 这一条没以 {act|类型} 开头" % (rel, n))
            continue
        act = hit.group(1)
        if act not in CHANGELOG_ACTS:
            die("%s:%d 写了「%s」，类型只有%s" % (rel, n, act, "、".join(CHANGELOG_ACTS)))
        if act != prev and act in seen:
            die("%s:%d 「%s」在这一天里断开了，同类型的几条要连成一段" % (rel, n, act))
        seen.add(act)
        prev = act


def _compile_intro_and_recs(
    chunk: str, base: int, builder: recpack.PackBuilder, ctx: BuildContext
) -> tuple[list[Any], dict[str, Any] | None]:
    """解析 RecPack 分节正文：收集 intro 块（带绝对行号）与主键区数据。"""
    intro: list[Any] = []
    block_data: dict[str, Any] | None = None
    lines = chunk.split("\n")
    i = 0
    while i < len(lines):
        line = lines[i].rstrip()
        if not line.strip():
            i += 1
            continue
        if REC_ROW.match(line) or COLS.match(line) or LANE.match(line):
            start = i
            while i < len(lines):
                one = lines[i].strip()
                if one and not (
                    REC_ROW.match(one) or COLS.match(one) or LANE.match(one)
                ):
                    break
                i += 1
            page_ctx, groups = _parse_record_groups(lines[start:i], ctx)
            block_data = builder.compile_section_blocks(
                page_ctx, groups, ctx.section[1], rows.AUTHORED.get(ctx.slug, "Aegis")
            )
            continue
        if i + 1 < len(lines) and lines[i + 1].startswith(": "):
            pairs = []
            while i + 1 < len(lines) and lines[i + 1].startswith(": "):
                dt_b = base + i
                dt_md = builder.rewrite_md_imgs(
                    lines[i].strip(), from_outdir=True, cls="", sized=True
                )
                i += 1
                dstart = i
                defn = []
                while i < len(lines):
                    if lines[i].startswith(": "):
                        defn.append(
                            builder.rewrite_md_imgs(
                                lines[i][2:].strip(),
                                from_outdir=True,
                                cls="",
                                sized=True,
                            )
                        )
                        i += 1
                    elif (
                        not lines[i].strip()
                        and i + 1 < len(lines)
                        and lines[i + 1].startswith(": ")
                    ):
                        defn.append("")
                        i += 1
                    else:
                        break
                pairs.append([dt_b, dt_md, [base + dstart, base + i - 1], "<br>".join(defn)])
                while i < len(lines) and not lines[i].strip():
                    i += 1
            intro.append(["dl", None, pairs])
            continue
        if line.startswith("- "):
            items_li = []
            while i < len(lines) and lines[i].startswith("- "):
                items_li.append(
                    [
                        base + i,
                        builder.rewrite_md_imgs(
                            lines[i][2:].strip(), from_outdir=True, cls="", sized=True
                        ),
                    ]
                )
                i += 1
            intro.append(["ul", None, items_li])
            continue
        start = i
        while (
            i < len(lines)
            and lines[i].strip()
            and not lines[i].lstrip().startswith("|")
            and not lines[i].startswith("- ")
            and not (i + 1 < len(lines) and lines[i + 1].startswith(": "))
            and not (REC_ROW.match(lines[i].strip()) or COLS.match(lines[i].strip()) or LANE.match(lines[i].strip()))
        ):
            i += 1
        intro.append(
            [
                "p",
                [base + start, base + i - 1],
                "<br>".join(
                    builder.rewrite_md_imgs(
                        ln.strip(), from_outdir=True, cls="", sized=True
                    )
                    for ln in lines[start:i]
                ),
            ]
        )
    return intro, block_data


def compile_recpack_page(
    md: str,
    slug: str,
    digest: str,
    outdir: str,
    eager_n: int,
    builder: recpack.PackBuilder,
    ctx: BuildContext,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """编译单个 RecPack 页面的数据结构与薄壳元数据（不落盘，支持多页共包）。"""
    md = land(md, slug)
    m = re.match(r"^#\s+(.+)$", md.split("\n")[0])
    if not m:
        die("源稿第一行必须是「# 页面标题」")
    title = m.group(1).strip()

    def meta(key: str, required: bool = True) -> str:
        return meta_of(md, key, required)

    desc, stamp, foot = meta("描述"), meta("更新"), meta("页脚", required=False)
    thanks = meta("鸣谢", required=False)
    mark = meta("待测标记", required=False)
    if not re.fullmatch(r"\d{4}\.\d{1,2}\.\d{1,2}", stamp):
        die("「更新：」要写成 YYYY.M.D，源稿写的是 %r" % stamp)

    toolbar: dict[str, str] | None = None
    if flag_of(md, "导航"):
        nav = {"data-section": ".block", "data-item": ".rec"}
        if slug in NO_CHIPS:
            nav["data-label"] = ""
        else:
            nav["data-label"] = ".sect-label"
            nav["data-chip-label"] = "分节"
        nav["data-noun"] = "条目"
        if slug in FARM_FACETS:
            nav["data-facets"] = FARM_FACETS[slug]
        toolbar = nav

    brk = meta("跳转分行", required=False)
    if brk:
        if toolbar is None or "data-section" not in toolbar:
            die("「跳转分行：」要配合「导航：是」用，没有 chip 就没有行可分")
        titles = [IMG.sub("", h).strip() for h in re.findall(r"^## (.+)$", md, re.M)]
        if brk not in titles:
            die("「跳转分行：」指的 %r 不是任何一个分节标题" % brk)
        toolbar["data-chip-break"] = brk

    where = where_of(md, slug)
    up = where.count("/") + 1
    body = META_LINE.sub("", md[md.index("\n") :])
    parts = re.split(r"^## ", body, flags=re.M)
    if parts[0].strip():
        die(
            "第一个 ## 之前有正文，资料页的正文一律归在分节里：%r"
            % parts[0].strip()[:60]
        )
    if len(parts) == 1:
        die("源稿一个 ## 分节都没有")

    off, offs = 0, []
    for part in parts:
        offs.append(off)
        off += part.count("\n")

    secs: list[dict[str, Any]] = []
    got_keys: set[str] = set()
    for si, part in enumerate(parts[1:], 1):
        head, _, chunk = part.partition("\n")
        at = offs[si]
        label, chip = head.strip(), None
        hit = re.search(r"\s*\[([^\]]+)\]\((https?://[^)]+)\)$", label)
        if hit:
            label = label[: hit.start()]
            chip = [hit.group(1), hit.group(2)]
        head_html = inline(icon_sub(label, ctx), rich=True)
        sec_title = text_of(head_html, collapse=True)
        ctx.section = ("sec-%d" % si, sec_title)
        dex = ctx.dex
        if dex is not None:
            head_icon = pagedex.IMG.search(head_html)
            if head_icon and ctx.section[1]:
                dex.add(
                    keys=[rows.minted(ctx.page, "分节/" + ctx.section[1])],
                    anchor=ctx.section[0],
                    kind="分节",
                    name=ctx.section[1],
                    icon=pagedex.site_path(ctx.page, head_icon.group(1)),
                    q="",
                )
        label_packed = builder.rewrite_md_imgs(
            label, from_outdir=True, cls="", sized=True
        )
        intro, block_data = _compile_intro_and_recs(chunk, at + 1, builder, ctx)
        sec_obj: dict[str, Any] = {
            "id": "sec-%d" % si,
            "b": at,
            "t": label_packed,
        }
        if chip:
            sec_obj["chip"] = chip
        if ctx.slug.startswith(("legendary-", "shopping-")) and sec_title in SKIP_CHIP_TITLES:
            sec_obj["skip"] = 1
        elif sec_title in CHIP_SHORT.get(ctx.slug, {}):
            sec_obj["short"] = CHIP_SHORT[ctx.slug][sec_title]
        if slug in FARM_FACETS and sec_title in FARM_GUIDE_SECS and not COLS.search(chunk):
            sec_obj["guide"] = 1
        if intro:
            sec_obj["intro"] = intro
        if block_data:
            if block_data.get("head"):
                sec_obj["head"] = block_data["head"]
            if block_data.get("mx"):
                sec_obj["mx"] = block_data["mx"]
                for mx in block_data["mx"]:
                    for row in mx.get("rows") or ():
                        if row.get("key"):
                            got_keys.add(row["key"])
            if block_data.get("groups"):
                sec_obj["groups"] = block_data["groups"]
                for grp in block_data["groups"]:
                    for item in grp.get("items") or ():
                        if item.get("key"):
                            got_keys.add(item["key"])
            for k in block_data.get("keys") or ():
                got_keys.add(k)
        secs.append(sec_obj)

    # 校验：源稿里的每枚主键都已编进 RecPack
    want_keys = [
        m_row.group(1).split()[0]
        for raw in md.split("\n")
        if (m_row := REC_ROW.match(raw.strip())) is not None
    ]
    missing = [k for k in want_keys if k not in got_keys]
    if missing:
        die("%s 有 %d 枚主键没编进 RecPack：%s" % (slug, len(missing), "、".join(missing[:5])))

    page_obj: dict[str, Any] = {
        "src": doc_id_of(slug),
        "sh": digest,
        "rich": True,
        "eager": eager_n,
        "secs": secs,
    }
    if slug in FARM_FACETS:
        page_obj["facets"] = FARM_FACETS[slug]

    shell_meta: dict[str, Any] = {
        "slug": slug,
        "where": where,
        "outdir": outdir,
        "up": up,
        "title": title,
        "desc": desc,
        "stamp": stamp,
        "foot": foot,
        "thanks": thanks,
        "mark": mark,
        "src": meta("数据源", required=False),
        "parent": [
            x.strip() for x in meta("上级", required=False).split("、") if x.strip()
        ],
        "parent_href": (
            "%s%s/index.html" % ("../" * up, meta("上级路径", required=False))
            if meta("上级路径", required=False)
            else "../index.html"
        ),
        "toolbar": toolbar,
        "digest": digest,
        "sec_count": len(secs),
    }
    return page_obj, shell_meta


def render_recpack_shell(meta_info: dict[str, Any], ver: str) -> str:
    """根据 RecPack 版本号渲染薄 HTML 壳。"""
    slug = meta_info["slug"]
    up = meta_info["up"]
    title = meta_info["title"]
    pack_rel = ("../" * up) + recpack.pack_rel_from_site(slug)
    full = "%s · Starside" % title
    pre_rec = shell.emit_sspre(
        "starside-data-v1",
        'v?a+"?v="+encodeURIComponent(v):a',
        init_js='var a=new URL(%s,document.baseURI).href.split("?")[0],v=%s;'
        % (json.dumps(pack_rel), json.dumps(ver)),
    )
    o = [
        shell.head(
            full,
            meta_info["desc"],
            app_js=meta_info["toolbar"] is not None,
            up=up,
            sky=True,
            rec_css=True,
            outdir=meta_info["outdir"],
            engine_js=True,
            pre_head=pre_rec,
        ),
        shell.nav(
            title,
            meta_info["toolbar"],
            up=up,
            parent=meta_info["parent"],
            parent_href=meta_info["parent_href"],
        ),
        shell.page_head(title),
        '<main data-src="%s" data-src-hash="%s" data-rec-pack="%s" data-rec-ver="%s" data-rec-page="%s" data-sec-count="%d">'
        % (
            doc_id_of(slug),
            meta_info["digest"],
            pack_rel,
            ver,
            slug,
            meta_info["sec_count"],
        ),
    ]
    if slug in FARM_FACETS:
        o += farm_chrome(slug, up)
    o.append('<noscript><p class="rest-wait">本页条目需启用 JavaScript 才能显示。</p></noscript>')

    src = meta_info["src"]
    first = inline(meta_info["foot"], rich=True) if meta_info["foot"] else ""
    if meta_info["mark"]:
        first += shell.unsure_note(meta_info["mark"])
    o += [
        "</main>",
        "",
        shell.foot(
            meta_info["stamp"],
            first,
            source=(
                shell.COMPENDIUM_SRC
                if src == "是"
                else inline(src, rich=True)
                if src
                else None
            ),
            thanks=inline(meta_info["thanks"], rich=True)
            if meta_info["thanks"]
            else None,
        ),
    ]
    return "\n".join(o)


def build_recpack_page(slug: str) -> None:
    """编译单个 RecPack 页面并写出数据包与薄壳。"""
    origins = editmap.Origins()
    src = shell.source_path(slug) or os.path.join(shell.DOC_DIR, slug + ".md")
    with source_context(os.path.relpath(os.path.realpath(src), shell.ROOT)):
        if not os.path.exists(src):
            die("找不到源稿 %s" % src)
        with open(src, encoding="utf-8") as f:
            md = f.read()
        where = where_of(md, slug)
        digest = src_hash(md)
        outdir = os.path.join(shell.SITE, *where.split("/"))
        if not os.path.isdir(outdir):
            die("输出目录不存在：%s/（新页面要先建目录并写 style.css）" % where)
        eager = meta_of(md, "首屏图标", required=False)
        if not eager or not eager.isdigit():
            die(
                "%s 为 RecPack 页面，源稿要写「首屏图标：N」（首屏放不下就写 0）"
                % slug
            )
        icons = Icons(outdir, int(eager))
        searchable = (
            meta_of(md, "导航", required=False) == "是"
            and not re.search(r"^列组：", md, re.M)
            and meta_of(md, "图表", required=False) != "是"
        )
        dex = (
            pagedex.Index(where, pagedex.TOKENS[where], searchable)
            if where in pagedex.TOKENS
            else None
        )
        ctx = BuildContext(
            slug=slug,
            page=where,
            icons=icons,
            dex=dex,
            origins=origins,
            layout_page=layout.Page(slug, where, icons.html, origins=origins),
            typeset=flag_of(md, "说明排印"),
        )
        builder = recpack.PackBuilder(outdir, origins)
        page_obj, meta_info = compile_recpack_page(
            md, slug, digest, outdir, int(eager), builder, ctx
        )

    gz_bytes, ver = builder.finalize({slug: page_obj})
    pack_path = recpack.write_pack(slug, gz_bytes)
    out = render_recpack_shell(meta_info, ver)
    shell.emit(meta_info["outdir"], out, meta_info["title"])
    stale_edit = os.path.join(meta_info["outdir"], editmap.FILE)
    if os.path.exists(stale_edit):
        os.remove(stale_edit)
    if not shell._EMIT_HUSH:
        print(
            "  %s —— %.1f KB (v=%s)"
            % (os.path.relpath(pack_path, shell.SITE), len(gz_bytes) / 1024, ver)
        )
    if ctx.dex is not None:
        _, n = ctx.dex.write()
        if not shell._EMIT_HUSH:
            print("  data/index/%s.json  %d 条" % (where, n))


def build(slug: str) -> None:
    if slug in recpack.RECPACK_PAGES:
        build_recpack_page(slug)
        return

    src = shell.source_path(slug) or os.path.join(shell.DOC_DIR, slug + ".md")
    with source_context(os.path.relpath(os.path.realpath(src), shell.ROOT)):
        if not os.path.exists(src):
            die("找不到源稿 %s" % src)
        with open(src, encoding="utf-8") as f:
            md = f.read()
        if slug == "changelog":
            check_changelog_acts(md, os.path.relpath(os.path.realpath(src), shell.ROOT))
        where = where_of(md, slug)
        # **盘上那一份的 sha1，在展开之前算**：编辑台拿它与库里 docs 那一条的 hash
        # 比，而库里存的正是盘上这一份。拿展开后的算，主键骨架页会永远被判成过期。
        digest = src_hash(md)
        row_keys: dict[int, list[str]] = {}
        row_perks: dict[int, dict[str, str]] = {}
        row_spots: dict[int, list[tuple[str, str, str] | None]] = {}
        origins = editmap.Origins()
        if rows.is_skeleton(md):
            md, row_keys, row_perks, row_spots = rows.expand(md, slug, where)

        outdir = os.path.join(shell.SITE, *where.split("/"))
        if not os.path.isdir(outdir):
            die("输出目录不存在：%s/（新页面要先建目录并写 style.css）" % where)
        eager = meta_of(md, "首屏图标", required=False)
        if eager and not eager.isdigit():
            die("「首屏图标：」要写一个整数，源稿写的是 %r" % eager)
        icons = Icons(outdir, int(eager) if eager else 0)
        searchable = (
            meta_of(md, "导航", required=False) == "是"
            and not re.search(r"^列组：", md, re.M)
            and meta_of(md, "图表", required=False) != "是"
        )
        dex = (
            pagedex.Index(where, pagedex.TOKENS[where], searchable)
            if where in pagedex.TOKENS
            else None
        )
        ctx = BuildContext(
            slug=slug,
            page=where,
            icons=icons,
            dex=dex,
            row_keys=row_keys,
            row_perks=row_perks,
            row_spots=row_spots,
            origins=origins,
            layout_page=layout.Page(slug, where, icons.html, origins=origins),
            typeset=flag_of(md, "说明排印"),
        )

        layout_mode = meta_of(md, "版式", required=False)
        if layout_mode == "副本":
            hooks = ctx.raid_hooks()
            out, title = raid.render(md, slug, digest, hooks)
            raid.check(md, out, slug, hooks)
        else:
            out, title = render(md, slug, digest, ctx=ctx)
            check(md, out, slug)
        if icons.refs and not eager:
            die(
                "%s 有 %d 处图标引用，源稿要写「首屏图标：N」"
                "（首屏放不下就写 0）" % (slug, icons.refs)
            )

        shell.emit(outdir, origins.seal(out), title)
        n = origins.write(outdir)
        if n and not shell._EMIT_HUSH:
            print("  %s/%s  %d 处出处" % (where, editmap.FILE, n))
        if ctx.dex is not None:
            _, n = ctx.dex.write()
            if not shell._EMIT_HUSH:
                print("  data/index/%s.json  %d 条" % (where, n))


def main() -> None:
    if len(sys.argv) > 2:
        die(__doc__ or "")
    rows.reset_state()
    if len(sys.argv) == 2:
        build(sys.argv[1])
        unbuilt()
        print(
            "仅更新本资料页；未更新搜索、配装词表与悬停说明。发布前运行 npm run build"
        )
        return
    slugs = [
        slug for slug, _ in shell.sources() if "%s/index.html" % slug not in shell.FIXED
    ]
    if not slugs:
        die("references/docs/ 与 references/keys/ 下没有 .md 源稿")
    if len(slugs) > 3:
        shell.hush_emit(True)
    for slug in slugs:
        build(slug)
    unbuilt()
    if len(slugs) > 3:
        print("%d 页" % len(slugs))
    shell.hush_emit(False)


def unbuilt() -> None:
    """记录上取不出来的格子。页面照写（那一格留空），全部写完再一次报出并中止。"""
    if rows.PROBLEMS:
        die(
            "%d 格从记录上取不出来：\n%s"
            % (
                len(rows.PROBLEMS),
                "\n".join("  %s｜%s｜%s：%s" % p for p in rows.PROBLEMS),
            )
        )


if __name__ == "__main__":
    main()
