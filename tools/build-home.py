#!/usr/bin/env python3
"""首页卡片的内容预览 → index.html。

首页手写，但每张卡里 `<!--pv-->` 与 `<!--/pv-->` 之间那一段由本脚本写：读者靠
预览认出那一页讲什么，而预览里的名字、数值、图标一律从那一页的产出现取，页面
一改、重跑即跟上。挑哪几项是人定的，写在下面的 PICK_* 里；取值的规则写在各自的
函数里。首页其余部分（分组、节点图标、副标、数值）照旧手写或由 sync_home() 改写。

用法：python3 tools/build-home.py      改写 index.html。npm run build 里排在各生成器之后，
                                     它读的是那些生成器刚写出的页面。
"""

import html
import json
import os
import re

import io_util
import markup
import recpack
import shell

HOME = os.path.join(shell.SITE, "index.html")
ROTA_JS = os.path.join(shell.SITE, "assets", "rota.js")

PICK_PERKS = ("聚合充能", "元素磨砺", "加速突击", "失时弹匣")
PICK_ARTIFACT = ("粒子重建", "动能合成", "狙击手冥想", "银白重炮")
PICK_SETS = (
    ("埃希恩记忆", "2 件"),
    ("埃希恩记忆", "4 件"),
    ("溢冰", "2 件"),
    ("欧里克斯记忆", "2 件"),
)
PICK_FARMING = (
    "异域武器",
    "异域护甲",
    "白弹紫枪",
    "威能紫枪",
    "护甲套装",
)
PICK_SOURCES = ("Destiny Data Compendium", "Destiny 2: Boss Damage", "DIM 社区")
PICK_BUFFS = (
    ("牵引器火炮", "命中", "牵引器火炮", None),
    ("狩猎陷阱", "陷落锚", "狩猎陷阱", None),
    ("光焰之井", "站在井内", "光焰之井", "触发"),
    ("武器属性", "0–100 区间，威能", "武器属性", "威能武器"),
)
PICK_FRAMES = ("高冲击力框架", "适配框架")
PICK_EMBLEMS = ("上升的愿望", "我们始于星间")
CHAMPIONS = ("屏障勇士", "过载勇士", "势不可挡勇士")
PICK_SCALARS = ("自动步枪", "斥候步枪")
SCALAR_COLS = ("红血", "橙血", "勇士", "首领")
DELTA_AT = (-50, -30, -20, -10, -5, 0, 5, 10, 20)
DELTA_MARK = (-20, 0)
PALETTE = (
    "c-arc",
    "c-solar",
    "c-void",
    "c-stasis",
    "c-strand",
    "c-prism",
    "c-exotic",
    "c-enemy",
    "c-ammo",
    "c-artifact",
)
ELEMENTS = (
    ("电弧", "el-arc"),
    ("烈日", "el-solar"),
    ("虚空", "el-void"),
    ("冰影", "el-stasis"),
    ("缚丝", "el-strand"),
    ("棱镜", "el-prismatic"),
)
ROTA_ICONS = {
    "最后一愿": "98c8ef41c9",
    "救赎花园": "d287b3dc33",
    "深岩墓室": "068796ce27",
    "玻璃拱顶": "32e9ee0e2f",
    "门徒誓约": "189d589701",
    "国王的陨落": "5d2addda27",
    "梦魇根源": "810e9c5f15",
    "克洛塔的末日": "c8f1bde352",
    "救赎的边缘": "0c0db34c1c",
    "破碎王座": "00ab7fe800",
    "异端深渊": "9214e0910b",
    "预言": "e9dff45136",
    "贪婪之握": "c4510de46d",
    "二象性": "3fa872c35b",
    "守望者尖塔": "1b0cdbee38",
    "深渊机灵": "1737ba2584",
    "战争领主的废墟": "56ba6f109c",
    "晚星之主": "9fa7dd1645",
    "分离教义": "a1fbe13ded",
    "欧洲无人区": "e1585cefcb",
    "幽梦之城": "d0cb509d79",
    "王座世界": "9dc57beeac",
    "月球": "8b98ce6055",
    "木卫二": "74caaa1a48",
    "涅索斯": "71667cc86a",
    "发射基地": "8cb59c6413",
}

N_EAGER = 4

MARK = re.compile(r"<!--pv-->.*?<!--/pv-->", re.S)
ROTA_MARK = re.compile(r"<!--rota-->.*?<!--/rota-->", re.S)
SHELF_MARK = re.compile(r"<!--shelf-->.*?<!--/shelf-->", re.S)
ENTRY_NEW_RE = re.compile(r'<span class="entry-new">新</span>')


def read(rel):
    return shell.read_page(os.path.join(shell.SITE, rel))


def text(s):
    """一格的纯文本；格内换行记成 ' / '，好按行拆"""
    return markup.text_of(re.sub(r"<br\s*/?>", " / ", s), collapse=True).strip()


def esc(s):
    return html.escape(s, quote=True)


def near(slug, src):
    """页面里的相对图片路径 → 站点根起算的路径"""
    return os.path.normpath(os.path.join(slug, src))


def tables(slug):
    return re.findall(r"<table.*?</table>", read(slug + "/index.html"), re.S)


def heads(table):
    """表头的格内换行是排版不是分隔（「基础<br>伤害」），直接接上"""
    return [
        markup.text_of(x, collapse=True).strip()
        for x in re.findall(r'<th[^>]*scope="col"[^>]*>(.*?)</th>', table, re.S)
    ]


def rows(slug, table):
    """表体逐行：[(单元格文本, 单元格里第一张图)]。分组横幅那种单格行跳过。"""
    out = []
    for body in re.findall(r"<tbody.*?</tbody>", table, re.S):
        for row in re.findall(r"<tr.*?</tr>", body, re.S):
            cells = []
            for c in re.findall(r"<t[hd][^>]*>(.*?)</t[hd]>", row, re.S):
                src = re.findall(r'<img[^>]+src="([^"]+)"', c)
                cells.append((text(c), near(slug, src[0]) if src else ""))
            if len(cells) > 1:
                out.append(cells)
    return out


def sections(slug):
    """[(分节标题, 分节 HTML)]"""
    parts = re.split(r'(?=<section class="block")', read(slug + "/index.html"))[1:]
    return [
        (text(search(r"<h2[^>]*>(.*?)</h2>", p, slug + " 的分节").group(1)), p)
        for p in parts
    ]


def need(ok, msg):
    """条件不成立就中止。markup.must 只认 re.Match，布尔值要走这一条。"""
    if not ok:
        markup.die(msg)


def search(pattern, s, what):
    return markup.must(re.search(pattern, s, re.S), "首页预览：%s的结构对不上" % what)


def find(what, pool, name):
    need(name in pool, "首页预览：%s里找不到「%s」" % (what, name))
    return pool[name]


class Imgs:
    """按文档序给图编号：前 N_EAGER 张高优先级，其余懒加载"""

    def __init__(self):
        self.n = 0

    def __call__(self, path, size, title=""):
        need(
            os.path.exists(os.path.join(shell.SITE, path)),
            "首页预览：图不存在 %s" % path,
        )
        w, h = size if isinstance(size, tuple) else (size, size)
        at = markup.loading_attr(self.n, N_EAGER)
        self.n += 1
        return '<img src="%s" alt="%s"%s width="%d" height="%d" %s decoding="async">' % (
            path,
            esc(title) if title else "",
            ' title="%s"' % esc(title) if title else "",
            w,
            h,
            at,
        )


def pv_icons(img, items, size, extra=""):
    return '<span class="pv pv-icons%s">%s</span>' % (
        extra,
        "".join(img(p, size, n) for n, p in items),
    )


def pv_items(img, items):
    """图标在左、名字在右，最多两行：列数取条数的一半向上取整，同一列上下对齐"""
    out = []
    for icons, name, sub, cls in items:
        size = 28 if len(icons) == 1 else 22
        out.append(
            '<span class="pv-it%s"><span class="pv-ic">%s</span><span class="pv-tx">'
            '<span class="pv-nm">%s</span>%s</span></span>'
            % (
                " " + cls if cls else "",
                "".join(img(p, size) for p in icons),
                esc(name),
                '<span class="pv-sb">%s</span>' % sub if sub else "",
            )
        )
    return (
        '<span class="pv pv-items" style="grid-template-columns: repeat(%d, max-content)">%s</span>'
        % ((len(items) + 1) // 2, "".join(out))
    )


def pv_rank(img, items):
    """前三名：名次、图标、名字（下面一道按数值比例的短线）、数值"""
    top = max(v for _, v, _ in items)
    out = []
    for i, (name, v, icon) in enumerate(items):
        out.append(
            '<span class="pv-rn">%d</span>%s<span class="pv-rname">%s<s style="width:%.1f%%"></s></span><b>%s</b>'
            % (
                i + 1,
                img(icon, 24) if icon else "<i></i>",
                esc(name),
                100 * v / top,
                format(v, ",") if isinstance(v, int) else "%.3f" % v,
            )
        )
    return '<span class="pv pv-rank">%s</span>' % "".join(out)


def pv_curve(points, xlab, ylab, marks):
    xs = [x for x, _ in points]
    ys = [y for _, y in points]
    x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
    w, h, pad = 300, 64, 4

    def fx(x):
        return pad + (x - x0) / (x1 - x0) * (w - 2 * pad)

    def fy(y):
        return h - pad - (y - y0) / ((y1 - y0) or 1) * (h - 2 * pad)

    path = "M" + " L".join("%.1f %.1f" % (fx(x), fy(y)) for x, y in points)
    dots = "".join(
        '<circle cx="%.1f" cy="%.1f" r="2.6"/><text x="%.1f" y="%.1f">%s</text>'
        % (fx(x), fy(y), fx(x), fy(y) - 7 if fy(y) > 20 else fy(y) + 15, esc(lab))
        for x, y, lab in marks
    )
    return (
        '<span class="pv pv-curve"><svg viewBox="0 0 %d %d" preserveAspectRatio="none" aria-hidden="true">'
        '<path d="%s"/>%s</svg><span class="pv-ax"><span>%s</span><span>%s</span></span></span>'
        % (w, h, path, dots, esc(xlab), esc(ylab))
    )


def pv_chips(items, sep=""):
    joint = "<em>%s</em>" % sep if sep else ""
    return '<span class="pv pv-chips">%s</span>' % joint.join(
        '<span class="pv-chip%s">%s</span>' % (" " + c if c else "", esc(n))
        for n, c in items
    )


def pv_table(head, body):
    cells = "".join("<small>%s</small>" % esc(x) for x in head)
    for r in body:
        cells += '<span class="pv-th">%s</span>' % esc(r[0]) + "".join(
            "<b>%s</b>" % esc(v) for v in r[1:]
        )
    return (
        '<span class="pv pv-table" style="grid-template-columns: auto repeat(%d, auto)">%s</span>'
        % (len(head) - 1, cells)
    )


REC = re.compile(r'<article class="rec[^"]*"[^>]*>(.*?)</article>', re.S)
REC_NAME = re.compile(r'<div class="r-nm[^"]*">(.*?)</div>', re.S)
REC_ICON = re.compile(r'<img[^>]+src="([^"]+)"')
REC_TIER = re.compile(r'<span class="r-tier [^"]*"[^>]*>(.*?)</span>', re.S)
REC_TAG = re.compile(r'<b class="r-tag"[^>]*>(.*?)</b>', re.S)
REC_TIER_LONG = re.compile(r'<div class="r-tier-long"[^>]*>(.*?)</div>', re.S)
REC_FARM_TIER = re.compile(r'<b class="pf-tier-pill"[^>]*>(.*?)</b>', re.S)


def lg_list(slug):
    """LGpig 刷取清单：按分节 → [(名字, 图, 评级或定位)]，页内顺序即他的排序。

    支持 RecPack（薄壳 + .json.gz）、静态 article.rec 与表格页。
    """
    html_path = os.path.join(shell.SITE, slug, "index.html")
    raw_html = read(slug + "/index.html")
    rp = recpack.detect_pack(raw_html)
    if rp:
        pack = recpack.load_pack(recpack.resolve_pack_path(html_path, rp[0]))
        out = []
        for _, _, items in recpack.iter_page_sections(pack, rp[1]):
            got = []
            for it in items:
                nm = recpack.item_display_name(it)
                ico = recpack.item_primary_icon(it, pack)
                if nm and ico:
                    got.append((nm, ico, recpack.item_primary_grade(it)))
            out.append(got)
        return out
    out = []
    for _, sec in sections(slug):
        got = []
        for t in re.findall(r"<table.*?</table>", sec, re.S):
            for r in rows(slug, t):
                if r[1][1]:
                    got.append((r[0][0], r[1][1], r[2][0]))
        for m in REC.finditer(sec):
            body = m.group(1)
            name, icon = REC_NAME.search(body), REC_ICON.search(body)
            if not (name and icon):
                continue
            grade = (
                REC_TIER.search(body)
                or REC_TIER_LONG.search(body)
                or REC_FARM_TIER.search(body)
                or REC_TAG.search(body)
            )
            got.append(
                (
                    text(name.group(1)),
                    re.sub(r"^(\.\./)+", "", icon.group(1)),
                    text(grade.group(1)) if grade else "",
                )
            )
        out.append(got)
    return out


def weapons_index():
    return io_util.read_json_gz(os.path.join(shell.SITE, "weapons", "index.json.gz"))


def weapons_pool():
    return io_util.read_json_gz(os.path.join(shell.SITE, "weapons", "pool.json.gz"))


def type_icons():
    with open(os.path.join(shell.ROOT, "data", "upstream", "type-icons.json"), encoding="utf-8") as f:
        return json.load(f)


def _interp_stat(raw: int, cap: int, curve: list[int]) -> int:
    v = max(0, min(cap, raw))
    if not curve or len(curve) < 4:
        return v
    pts = [(curve[i], curve[i + 1]) for i in range(0, len(curve), 2)]
    if v <= pts[0][0]:
        return pts[0][1]
    if v >= pts[-1][0]:
        return pts[-1][1]
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        if x0 <= v <= x1:
            t = (v - x0) / (x1 - x0) if x1 != x0 else 0.0
            return round(y0 + t * (y1 - y0))
    return v


def _pick_armory_specimen(idx, pool):
    """选 1 把当前版本双作者共推的传说代表枪，用于首页星链检视台。"""
    v = idx["v"]
    qt_by_st = {q[2]: (q[0], q[1]) for q in v["qt"]}
    stat_idx = {s[1]: i for i, s in enumerate(pool["s"])}
    want_stats = ("射程", "稳定性", "操控性", "填装速度")
    want_si = [stat_idx[s] for s in want_stats if s in stat_idx]
    best = None
    for i, w in enumerate(idx["w"]):
        if w[15] != i or w[8] != 5:
            continue
        if not (w[14] and w[14][0] == "S" and "T0" in w[14][1].split()):
            continue
        if w[12] < 0 or w[2] not in qt_by_st:
            continue
        pw = pool["w"][i]
        if len(pw[2]) < 4:
            continue
        g = pool["g"][pw[0]]
        g_map = {e[0]: (k, e) for k, e in enumerate(g)}
        if not all(si in g_map and g_map[si][0] < len(pw[1]) and pw[1][g_map[si][0]] is not None for si in want_si):
            continue
        rec_map = {r[0]: r[1] for r in pw[3]}
        # 检查前 4 栏均至少 3 枚词条且至少 2 栏含双推词条
        col_both = 0
        col_rec = 0
        valid_cols = True
        for col in pw[2][:4]:
            plugs = pool["L"][col[2]]
            if len(plugs) < 3:
                valid_cols = False
                break
            recs = [rec_map.get(b, 0) | (rec_map.get(e, 0) if e >= 0 else 0) for b, e in plugs]
            if any(r == 3 for r in recs):
                col_both += 1
            if any(r > 0 for r in recs):
                col_rec += 1
        if not valid_cols or col_both < 2:
            continue
        both_n = sum(1 for r in pw[3] if r[1] == 3)
        score = (col_rec, col_both, both_n, len(pw[3]), -i)
        if best is None or score > best[0]:
            best = (score, i)
    need(best is not None, "首页预览：找不到可用于军械库星链检视台的 S/T0 传说武器")
    assert best is not None
    i = best[1]
    w = idx["w"][i]
    pw = pool["w"][i]
    rec_map = {r[0]: r[1] for r in pw[3]}
    el_info = v["el"][str(w[3])]
    wt_name, wt_ico = qt_by_st[w[2]]
    fr_name = v["fr"][w[12]][0]
    target_rows = (1, 0, 2, 1)
    want_set = set(want_si)
    cols = []
    sel_plugs = []
    for ci, col in enumerate(pw[2][:4]):
        cname = pool["lb"][col[0]]
        plugs = pool["L"][col[2]]
        items = []
        for b, e in plugs:
            pid = e if e >= 0 else b
            rec = rec_map.get(b, 0) | (rec_map.get(e, 0) if e >= 0 else 0)
            p = pool["p"][pid]
            stat_hit = sum(st[1] for st in p[4] if st[0] in want_set and st[1] > 0)
            items.append({
                "name": p[1],
                "icon": "assets/icons/%s.webp" % p[2],
                "enh": e >= 0,
                "rec": rec,
                "stats": p[4],
                "hit": stat_hit,
            })
        rec_items = sorted(
            [it for it in items if it["rec"] > 0],
            key=lambda it: (it["rec"] == 3, it["hit"], it["rec"]),
            reverse=True,
        )
        other_items = [it for it in items if it["rec"] == 0]
        chosen = (rec_items[:2] + other_items)[:3]
        lead = chosen.pop(0)
        tr = target_rows[ci]
        chosen.insert(tr, lead)
        sel_plugs.append(lead)
        cols.append({"label": cname, "items": chosen, "sel": tr})

    delta = {}
    for sp in sel_plugs:
        for si, val in sp["stats"]:
            delta[si] = delta.get(si, 0) + val

    g = pool["g"][pw[0]]
    g_map = {e[0]: (k, e) for k, e in enumerate(g)}
    stats = []
    for sn, si in zip(want_stats, want_si):
        k, entry = g_map[si]
        raw_base = int(pw[1][k])
        base_v = _interp_stat(raw_base, entry[1], entry[2])
        tot_v = _interp_stat(raw_base + delta.get(si, 0), entry[1], entry[2])
        stats.append((sn, base_v, tot_v))

    return {
        "name": w[1],
        "icon": "assets/icons/%s.webp" % w[10],
        "el_cls": el_info[1],
        "wt_name": wt_name,
        "wt_ico": wt_ico,
        "frame": fr_name,
        "grades": (w[14][0], w[14][1].split()[0]),
        "crafted": bool(w[9] & 4),
        "cols": cols,
        "stats": stats,
    }


def weapons(img):
    """军械库星链检视台：1 把双推 S/T0 主角武器的词条星链矩阵 + 属性微条 + 右侧渐隐馆藏尾。"""
    idx = weapons_index()
    pool = weapons_pool()
    ticons = type_icons()
    spec = _pick_armory_specimen(idx, pool)

    ew = [
        (n, p) for n, p, g in lg_list("exotic-weapons")[0] if re.search(r"T0(?!\.)", g)
    ][:8]
    seen, leg = set(), []
    for w in idx["w"]:
        if (
            w[8] == 5
            and w[14]
            and w[14][0] == "S"
            and "T0" in w[14][1].split()
            and w[2] not in seen
        ):
            seen.add(w[2])
            leg.append((w[1], "assets/icons/%s.webp" % w[10]))
    ea = [(n, p) for sec in lg_list("exotic-armors") for n, p, _ in sec[:2]]
    need(
        len(ew) == 8 and len(leg) >= 6 and len(ea) == 6,
        "首页预览：军械库馆藏尾凑不齐（T0 异域 %d、传说 %d、护甲 %d）"
        % (len(ew), len(leg), len(ea)),
    )
    shelf = []
    for i in range(6):
        shelf += [ew[i], leg[i], ea[i]]
    tail_items = (shelf + ew[6:])[:15]

    vb, inner = ticons[spec["wt_ico"]]
    wt_svg = '<svg class="arm-wt-svg" viewBox="%s" aria-hidden="true">%s</svg>' % (vb, inner)
    craft_badge = '<i class="arm-craft" aria-hidden="true"></i>' if spec["crafted"] else ""

    # 精确圆心坐标：32px 词条圆，列间距 16px（步进 48px → x=16,64,112,160），行间距 8px（步进 40px → y=16,56,96）
    col_x = (16, 64, 112, 160)
    row_y = (16, 56, 96)
    pts = [(col_x[ci], row_y[col["sel"]]) for ci, col in enumerate(spec["cols"])]
    path_d = "M" + " L".join("%d %d" % (x, y) for x, y in pts)

    cols_html = []
    for col in spec["cols"]:
        dots = []
        for ri, p in enumerate(col["items"]):
            cls = ["arm-perk"]
            if ri == col["sel"]:
                cls.append("is-sel")
            if p["rec"] == 3:
                cls.append("by-al")
            elif p["rec"] == 1:
                cls.append("by-a")
            elif p["rec"] == 2:
                cls.append("by-l")
            if p["enh"]:
                cls.append("is-enh")
            dots.append(
                '<span class="%s" title="%s">%s</span>'
                % (" ".join(cls), esc(p["name"]), img(p["icon"], 24))
            )
        cols_html.append(
            '<span class="arm-col"><span class="arm-dots">%s</span>'
            '<span class="arm-col-lb">%s</span></span>'
            % ("".join(dots), esc(col["label"]))
        )

    stats_html = []
    for sn, base_v, tot_v in spec["stats"]:
        bonus = max(0, tot_v - base_v)
        base_w = min(base_v, tot_v)
        bonus_el = (
            '<u class="arm-bar-add" style="left:%d%%;width:%d%%"></u>' % (base_w, bonus)
            if bonus
            else ""
        )
        stats_html.append(
            '<span class="arm-stat"><span>%s</span><b>%d</b>'
            '<i class="arm-bar"><s style="width:%d%%"></s>%s</i></span>'
            % (esc(sn), tot_v, base_w, bonus_el)
        )

    tail_rows = []
    for r in range(3):
        row_imgs = "".join(img(p, 44, n) for n, p in tail_items[r * 5 : (r + 1) * 5])
        tail_rows.append('<span class="arm-tail-row">%s</span>' % row_imgs)

    return (
        '<span class="pv arm-stage">'
        '<span class="arm-gun">'
        '<span class="arm-gun-frame">%s%s</span>'
        '<span class="arm-gun-info">'
        '<span class="arm-gun-top"><i class="arm-el %s" aria-hidden="true"></i>'
        '<span class="arm-gun-name">%s</span></span>'
        '<span class="arm-gun-meta">%s<span>%s</span></span>'
        '<span class="arm-grades">'
        '<span class="arm-g au-a"><i aria-hidden="true"></i>%s</span>'
        '<span class="arm-g au-l"><i aria-hidden="true"></i>%s</span>'
        "</span></span></span>"
        '<span class="arm-matrix">'
        '<svg class="arm-links" viewBox="0 0 176 112" aria-hidden="true">'
        '<path class="arm-link-rail" d="%s"/>'
        '<path class="arm-link-dash" d="%s"/>'
        '<circle class="arm-pulse" r="2.6">'
        '<animateMotion dur="4.2s" repeatCount="indefinite" path="%s"/>'
        "</circle>"
        "</svg>%s</span>"
        '<span class="arm-stats">%s</span>'
        '<span class="arm-tail" aria-hidden="true">%s</span>'
        "</span>"
        % (
            img(spec["icon"], 64, spec["name"]),
            craft_badge,
            esc(spec["el_cls"]),
            esc(spec["name"]),
            wt_svg,
            esc(spec["frame"]),
            esc(spec["grades"][0]),
            esc(spec["grades"][1]),
            path_d,
            path_d,
            path_d,
            "".join(cols_html),
            "".join(stats_html),
            "".join(tail_rows),
        )
    )


def builds_top(slug, n):
    cat_path = os.path.join(shell.ROOT, "data", "index", "builds-catalog.json")
    need(os.path.isfile(cat_path), "首页预览：找不到 data/index/builds-catalog.json，先跑 convert-build.py")
    with open(cat_path, encoding="utf-8") as f:
        cat = json.load(f)
    sets = slug == "builds/sets"
    icons = cat.get("icons") or []
    scenes = cat.get("scenes") or []
    classes = list(cat.get("classes") or ()) + ["多职业"]
    live = [b for b in (cat.get("builds") or []) if bool(b.get("set")) == sets]
    out = []
    for top in scenes:
        pool = [b for b in live if b.get("sc") and b["sc"][0] == top]
        for cls in classes:
            for b in pool:
                if b.get("cls") != cls:
                    continue
                if "Aegis" in (b.get("by") or ()):
                    continue
                core = b.get("core") or []
                need(core and 0 <= core[0] < len(icons), "首页预览：%s 的 %s 缺少核心图" % (slug, b.get("id")))
                br_slug = markup.BRANCH.get(b.get("br"), "")
                need(br_slug, "首页预览：%s 的 %s 分支无效：%r" % (slug, b.get("id"), b.get("br")))
                out.append(
                    (
                        b["t"],
                        "b-" + br_slug,
                        icons[core[0]],
                        b.get("cls") or "",
                        top,
                        int(b.get("set") or 0),
                    )
                )
                if len(out) == n:
                    return out
    need(len(out) == n, "首页预览：%s 取不到 %d 套" % (slug, n))
    return out


def builds(img):
    items = []
    for title, cls_br, path, cls_nm, scene, _ in builds_top("builds", 4):
        short = re.sub(r"^终局内容[：:]\s*", "", title)
        sub = " · ".join(x for x in (cls_nm, scene) if x)
        items.append(([path], short, esc(sub), cls_br))
    return pv_items(img, items)


def build_sets(img):
    items = []
    for title, cls_br, path, cls_nm, _, cnt in builds_top("builds/sets", 4):
        short = re.sub(r"^合集\s*[·:：]\s*", "", title)
        sub = " · ".join(x for x in (cls_nm, "%d 套" % cnt if cnt else "") if x)
        items.append(([path], short, esc(sub), cls_br))
    return pv_items(img, items)


def perks(img):
    pool = {}
    for sec in lg_list("weapon-perks"):
        for n, p, _ in sec:
            pool.setdefault(n, p)
    return pv_items(
        img, [([find("武器 PERK 页", pool, n)], n, "", "") for n in PICK_PERKS]
    )


def frames(_img):
    """自动步枪的经典框架微型参数表（单发基础伤害 / 射速 / 精准倍率）"""
    t = tables("weapon-frames")[0]
    hd = [h.replace(" ", "") for h in heads(t)]
    col_dmg = hd.index("基础伤害") - 1
    col_rpm = hd.index("真实射速") - 1
    col_crit = hd.index("精准倍率") - 1
    pool = {}
    in_ar = False
    for r in rows("weapon-frames", t):
        if r[0][0] == "自动步枪":
            in_ar = True
            r = r[1:]
        elif in_ar and len(r) == len(hd):
            break
        elif not in_ar:
            continue
        pool[r[0][0]] = r
    body = []
    for name in PICK_FRAMES:
        r = find("武器框架页自动步枪", pool, name)
        body.append(
            [
                name,
                "%.2f" % float(r[col_dmg][0]),
                "%.0f RPM" % float(r[col_rpm][0]),
                "×%.2f" % float(r[col_crit][0]),
            ]
        )
    return pv_table(["自动步枪", "单发基础", "射速", "精准倍率"], body)


def armor_mods(img):
    return pv_items(
        img,
        [
            ([r[1][1]], r[0][0], "", "")
            for r in rows("armor-mods", tables("armor-mods")[0])[:4]
        ],
    )


def armor_sets(img):
    pool = {}
    for art in re.findall(
        r'<article class="set".*?</article>', read("armor-sets/index.html"), re.S
    ):
        name = text(search(r"<h3>(.*?)</h3>", art, "护甲套装页").group(1))
        for src, piece, bonus in re.findall(
            r'<img class="bonus-icon" src="([^"]+)".*?<span class="piece">([^<]*)</span>'
            r'<span class="bonus-name">([^<]*)</span>',
            art,
            re.S,
        ):
            pool["%s %s" % (name, piece)] = (near("armor-sets", src), bonus)
    items = []
    for name, piece in PICK_SETS:
        icon, bonus = find("护甲套装页", pool, "%s %s" % (name, piece))
        items.append(([icon], "%s %s" % (name, piece), esc(bonus), ""))
    return pv_items(img, items)


def exotic_weapon(img):
    return pv_icons(img, [(n, p) for n, p, _ in lg_list("exotic-weapons")[0][:8]], 40)


def exotic_armor(img):
    return pv_icons(
        img, [(n, p) for sec in lg_list("exotic-armors") for n, p, _ in sec[:3]], 40
    )


def elements(_img):
    return pv_chips(ELEMENTS)


def artifact(img):
    pool = {}
    for m in re.finditer(
        r'<img class="mod-icon" src="([^"]+)"[^>]*>\s*<h4[^>]*>(.*?)</h4>',
        read("artifact-mods/index.html"),
    ):
        pool.setdefault(text(m.group(2)), near("artifact-mods", m.group(1)))
    return pv_items(
        img, [([find("神器模组页", pool, n)], n, "", "") for n in PICK_ARTIFACT]
    )


def cooldown(_img):
    t = tables("ability-cooldown")[0]
    hd = heads(t)
    row = [r for r in rows("ability-cooldown", t) if r[0][0] == "闪电手雷"][0]
    at = [(i, re.fullmatch(r"(\d+) ?属性", h)) for i, h in enumerate(hd)]
    pts = [(int(m.group(1)), float(row[i][0])) for i, m in at if m]
    (a, ya), (b, yb) = pts[0], pts[-1]
    return pv_curve(
        pts,
        "闪电手雷 · %d → %d 属性" % (a, b),
        "%g → %g 秒" % (ya, yb),
        [(a, ya, "%g" % ya), (b, yb, "%g" % yb)],
    )


def boss_hp(img):
    t = tables("boss-hp")[0]
    got = []
    for r in rows("boss-hp", t):
        c = [x for x, _ in r]
        i = 1 if len(c) == len(heads(t)) else 0
        got.append((c[i], int(c[i + 1]), ""))
    return pv_rank(img, got[:3])


def farming(_img):
    names = {
        text(x)
        for x in re.findall(r"<h3>(.*?)</h3>", read("pve-farming/index.html"), re.S)
    }
    for n in PICK_FARMING:
        need(n in names, "首页预览：刷取指南页里找不到「%s」" % n)
    return pv_chips([(n, "") for n in PICK_FARMING])


def raids(img):
    got = re.findall(
        r'<img class="guide-shot" src="([^"]+)"[^>]*>\s*<span class="guide-name">([^<]*)</span>',
        read("raid-guides/index.html"),
    )[:2]
    return '<span class="pv pv-shots">%s</span>' % "".join(
        "<span>%s<small>%s</small></span>"
        % (img(near("raid-guides", s), (128, 72)), esc(n))
        for s, n in got
    )


def ranking(slug, col):
    def make(img):
        t = tables(slug)[0]
        at = heads(t).index(col)
        return pv_rank(
            img,
            [
                (
                    r[0][0].split(" / ")[0],
                    int(r[at][0]),
                    r[1][1] or next((c[1] for c in r if c[1]), ""),
                )
                for r in rows(slug, t)[:3]
            ],
        )

    return make


def rota_data():
    page = read("rotation/index.html")
    t0 = search(r'data-rota="([^"]+)"', page, "轮换页").group(1)
    body = rows("rotation", tables("rotation")[0])
    raids_ = [r[1][0] for r in body if r[1][0]]
    dungeons = [r[2][0] for r in body if r[2][0]]
    chain = [
        x.strip()
        for x in text(
            search(r'<p[^>]*class="chain"[^>]*>(.*?)</p>', page, "轮换页").group(1)
        ).split("→")
        if x.strip() != "回到开头"
    ]
    all_names = raids_ + dungeons + chain
    for n in all_names:
        h = find("轮换图标", ROTA_ICONS, n)
        path = "rotation/icons/%s.webp" % h
        need(
            os.path.exists(os.path.join(shell.SITE, path)),
            "首页预览：图不存在 %s" % path,
        )
    need(set(ROTA_ICONS) == set(all_names), "首页预览：ROTA_ICONS 与轮换页条目不一致")
    return t0, raids_, dungeons, chain


EVERVERSE_ITEMS = (
    ("主要光尘优惠", "assets/icons/dust.webp"),
    ("银币新品", "assets/icons/silver.webp"),
    ("仄 · 奇异硬币", "assets/icons/coin.webp"),
    ("艾达-1 · 着色器", "assets/icons/glimmer.webp"),
)

PICK_CALC_WD = (
    ("tractor-cannon", "牵引器"),
    ("well-of-radiance", "光焰之井"),
    ("bait-and-switch", "诱导推销"),
)

PICK_CALC_DR = (
    ("woven-mail", "织造铠甲"),
    ("amplified", "增幅"),
    ("concussive", "震荡阻尼器"),
)


def guide_hrefs():
    """从 raid-guides.md 读出 副本中文名 → 站点相对攻略路径。"""
    out = {}
    src = os.path.join(shell.ROOT, "references", "docs", "raid-guides.md")
    with open(src, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line.startswith("攻略："):
                continue
            parts = [p.strip() for p in line[3:].split("|")]
            if len(parts) >= 3 and parts[2].endswith(".html"):
                out[parts[0]] = "raid-guides/" + parts[2]
    need(len(out) >= 20, "raid-guides.md 里只解析出 %d 条攻略路径" % len(out))
    return out


def hero_rota():
    """搜索带底栏的当前轮换与光尘商店快跳。轮换先写第 0 周与第 0 时段的那一组，由首页内联脚本按本机时钟更新。"""
    _, raids_, dungeons, chain = rota_data()
    guides = guide_hrefs()

    def unit(n, cls="", link=False):
        href = guides.get(n) if link else None
        inner = (
            '<img class="ri" src="rotation/icons/%s.webp" alt="" width="21" height="21" loading="lazy" decoding="async">'
            "<span>%s</span>" % (ROTA_ICONS[n], esc(n))
        )
        c = (" " + cls) if cls else ""
        if href:
            return '<a class="hr-unit%s" href="%s">%s</a>' % (c, esc(href), inner)
        return '<span class="hr-unit%s">%s</span>' % (c, inner)

    def ev_unit(name, icon, href=""):
        inner = (
            '<img class="ri ev-ri" src="%s" alt="" width="21" height="21" decoding="async">'
            "<span>%s</span>" % (esc(icon), esc(name))
        )
        if href:
            return '<a class="hr-unit" href="%s">%s</a>' % (esc(href), inner)
        return '<span class="hr-unit">%s</span>' % inner

    def group(href, tag, k, a, sep, b, tag_k="", split_links=False):
        tk = ' data-k="%s"' % tag_k if tag_k else ""
        body = '%s<i class="hr-sep">%s</i>%s' % (a, sep, b)
        if split_links:
            return (
                '<div class="hr-group"><a class="hr-tag"%s href="%s">%s</a>'
                '<span class="hr-items" data-k="%s">%s</span></div>'
                % (tk, href, esc(tag), k, body)
            )
        return (
            '<a class="hr-group" href="%s"><span class="hr-tag"%s>%s</span>'
            '<span class="hr-items" data-k="%s">%s</span></a>'
            % (href, tk, esc(tag), k, body)
        )

    div = '<span class="hr-div" aria-hidden="true"></span>'
    cut = '<span class="hr-cut" aria-hidden="true"></span>'
    portal = (
        '<a class="hr-portal" href="rotation/index.html">'
        '<svg class="hr-dial" viewBox="0 0 18 18" aria-hidden="true">'
        '<circle class="hr-dial-ring" cx="9" cy="9" r="6.8" fill="none" stroke="currentColor" stroke-width="1.15" stroke-dasharray="15 6.4"/>'
        '<path d="M9 5.5 12.5 9 9 12.5 5.5 9Z" fill="currentColor"/>'
        '<circle cx="15.8" cy="9" r="1.4" fill="currentColor"/>'
        "</svg>"
        "<span>轮换表</span>"
        "</a>"
    )
    return "%s%s%s%s%s%s%s%s" % (
        portal,
        group(
            "rotation/index.html",
            "突袭",
            "raid",
            unit(raids_[0], link=True),
            "·",
            unit(raids_[4], link=True),
            split_links=True,
        ),
        div,
        group(
            "rotation/index.html",
            "地牢",
            "dungeon",
            unit(dungeons[0], link=True),
            "·",
            unit(dungeons[4], link=True),
            split_links=True,
        ),
        div,
        group(
            "rotation/index.html",
            "每小时 扭曲",
            "chain",
            unit(chain[0]),
            "→",
            unit(chain[1], "is-next"),
            "chain-n",
        ),
        cut,
        group(
            "eververse/index.html",
            "光尘商店",
            "eververse",
            ev_unit("光尘优惠", "assets/icons/dust.webp", "eververse/index.html"),
            "·",
            ev_unit("仄", "assets/icons/coin.webp", "eververse/index.html#xur"),
            split_links=True,
        ),
    )


def rotation(_img):
    """周常轮换的三行。页面上先写顺序的前三站，由首页那段内联脚本按本机时钟换成
    当前那一格；算法与 assets/rota.js 同一套，数据取自轮换页，不在首页另存一份。"""
    t0, raids_, dungeons, chain = rota_data()
    icons = "|".join(ROTA_ICONS[n] for n in raids_ + dungeons + chain)
    all_guides = guide_hrefs()
    guides = {n: all_guides[n] for n in raids_ + dungeons if n in all_guides}

    def line(k, label, names, note):
        return (
            '<small>%s</small><span class="pv-rv" data-k="%s">%s</span><em data-k="%s-n">%s</em>'
            % (
                label,
                k,
                "<i>→</i>".join(
                    '<span class="pv-chip">%s</span>' % esc(n) for n in names
                ),
                k,
                note,
            )
        )

    return (
        '<span class="pv pv-rota" data-t0="%s" data-raids="%s" data-dungeons="%s" data-chain="%s" data-icons="%s" data-guides="%s">%s%s%s</span>'
        % (
            esc(t0),
            esc("|".join(raids_)),
            esc("|".join(dungeons)),
            esc("|".join(chain)),
            esc(icons),
            esc(json.dumps(guides, ensure_ascii=False, separators=(",", ":"))),
            line("raid", "突袭", raids_[:3], "每周"),
            line("dungeon", "地牢", dungeons[:3], "每周"),
            line("chain", "扭曲", chain[:3], "每小时"),
        )
    )


def buffs(img):
    pool = []
    for t in tables("buff-debuffs"):
        hd = heads(t)
        if "触发" in hd and "增伤" in hd:
            pool += [(hd, r) for r in rows("buff-debuffs", t)]
    items = []
    for name, trig, label, note in PICK_BUFFS:
        hit = [
            (hd, r)
            for hd, r in pool
            if name in r[0][0] and trig in r[hd.index("触发")][0]
        ]
        need(hit, "首页预览：增伤页找不到 %s / %s" % (name, trig))
        hd, r = hit[0]
        value = re.findall(
            r"\d+(?:\.\d+)?%", re.sub(r"\[[^\]]*\]", "", r[hd.index("增伤")][0])
        )[-1]
        if note is None:
            note = re.sub(r"\[[^\]]*\]", "", r[hd.index("时长")][0]).strip()
        elif note == "触发":
            note = r[hd.index("触发")][0]
        items.append(([r[1][1]], label, "<b>%s</b>%s" % (value, esc(note)), ""))
    return pv_items(img, items)


def mechanics(img):
    secs = dict(sections("game-mechanics"))
    stats = {
        r[0][0]: r[1][1]
        for r in rows(
            "game-mechanics",
            re.findall(
                r"<table.*?</table>", find("游戏机制页的分节", secs, "护甲属性"), re.S
            )[0],
        )
    }

    def first(title, row):
        sec = find("游戏机制页的分节", secs, title)
        body = re.findall(r"<tbody.*?</tbody>", sec, re.S)
        need(body or not row, "首页预览：游戏机制页「%s」一节没有表" % title)
        src = re.findall(r'<img[^>]+src="([^"]+)"', "".join(body) if row else sec)
        need(src, "首页预览：游戏机制页「%s」一节没有图" % title)
        return near("game-mechanics", src[0])

    items = [
        ([find("角色属性表", stats, "超能")], "护甲属性", "", ""),
        ([first("活动修改器", True)], "活动修改器", "", ""),
        ([first("战斗人员祸因", True)], "祸因", "", ""),
        ([first(c, False) for c in CHAMPIONS], "勇士", "", ""),
    ]
    return pv_items(img, items)


def ammo(_img):
    t = tables("ammo")[0]
    return pv_table(
        [""] + heads(t)[1:], [[c for c, _ in r[:4]] for r in rows("ammo", t)[:2]]
    )


def delta(_img):
    t = tables("power-delta")[0]
    val = {
        int(r[0][0].replace("−", "-")): float(r[1][0]) for r in rows("power-delta", t)
    }
    pts = [(x, find("压光伤害页", val, x)) for x in DELTA_AT]

    def sign(x):
        return ("−%d" % -x) if x < 0 else ("+%d" % x if x else "0")

    return pv_curve(
        pts,
        "光等差 %s → %s" % (sign(DELTA_AT[0]), sign(DELTA_AT[-1])),
        "×%.3f → ×%.3f" % (pts[0][1], pts[-1][1]),
        [(x, val[x], "%s ×%g" % (sign(x), val[x])) for x in DELTA_MARK],
    )


def scalars(_img):
    t = tables("combatant-scalars")[0]
    hd = heads(t)
    body = {r[0][0]: r for r in rows("combatant-scalars", t)}
    return pv_table(
        [""] + list(SCALAR_COLS),
        [
            [n]
            + [
                "×" + find("战斗人员倍率页", body, n)[hd.index(c)][0]
                for c in SCALAR_COLS
            ]
            for n in PICK_SCALARS
        ],
    )


def seasons(_img):
    html = read("seasons/index.html")
    found = re.findall(
        r'<span class="ch-num">([^<]+)</span>'
        r'<span class="ch-date">([^<]+)</span>.*?'
        r'<h3 class="ch-name">(.*?)</h3>',
        html,
        re.S,
    )
    need(len(found) >= 2, "首页预览：历代赛季编年史条目不足")
    recent = found[-2:][::-1]
    return pv_table(
        ["赛季", "名称", "起止日期"],
        [[num, text(nm), dt.replace(" — ", " – ")] for num, dt, nm in recent],
    )


def patches_pv(img):
    gz = os.path.join(shell.SITE, "patches", "data.json.gz")
    need(os.path.isfile(gz), "首页预览：找不到 site/patches/data.json.gz，先跑 build-patches.py")
    data = io_util.read_json_gz(gz)
    picked = []
    # Pick top exotic armor + exotic weapon with icons for a rich balanced 4-item preview
    by_name = {row[2]: row for row in (data.get("entities") or ()) if row[4]}
    for pref in ("合成感受器", "虫神爱抚", "狂飙", "碎愿者"):
        row = by_name.get(pref)
        if row:
            picked.append(([row[4]], row[2], "%d 版" % row[9], ""))
    if len(picked) < 4:
        for row in data.get("entities") or ():
            if row[4] and all(x[1] != row[2] for x in picked):
                picked.append(([row[4]], row[2], "%d 版" % row[9], ""))
                if len(picked) >= 4:
                    break
    return pv_items(img, picked)


def emblems_pv(img):
    gz = os.path.join(shell.SITE, "emblems", "data.json.gz")
    need(os.path.isfile(gz), "首页预览：找不到 site/emblems/data.json.gz，先跑 build-emblems.py")
    data = io_util.read_json_gz(gz)
    pool = {row[0]: "emblems/icons/%s" % row[6] for row in (data.get("items") or ())}
    cards = []
    for name in PICK_EMBLEMS:
        icon = find("名片图鉴", pool, name)
        cards.append(
            "<span>%s<small>%s</small></span>"
            % (img(icon, (192, 39), name), esc(name))
        )
    return '<span class="pv pv-emblems">%s</span>' % "".join(cards)


def armor_rng(_img):
    t = tables("armor-rng")[0]
    return pv_table(
        ["原型", "+30", "+25", "+20"],
        [[r[1][0], r[3][0], r[4][0], r[5][0]] for r in rows("armor-rng", t)[:2]],
    )


def changelog(_img):
    """最新两条：日期、类型、页面、条目名（「：」之前那一截）"""
    out = []
    for date, sec in sections("changelog"):
        for li in re.findall(r"<li[^>]*>(.*?)</li>", sec, re.S):
            m = re.match(
                r'<span class="act[^"]*">([^<]*)</span><a [^>]*>([^<]*)</a>(.*)',
                li,
                re.S,
            )
            if m:
                out.append(
                    (
                        "%s %s %s %s"
                        % (
                            date,
                            m.group(1),
                            m.group(2),
                            text(m.group(3)).split("：")[0],
                        )
                    ).rstrip()
                )
            if len(out) == 2:
                return '<span class="pv pv-lines">%s</span>' % "".join(
                    "<span>%s</span>" % esc(x) for x in out
                )
    markup.die("首页预览：更新日志取不到两条")


def notices(_img):
    """首页「站内公告」卡片预览：最新两期日期与标题。"""
    issues = _notice_issues()
    need(bool(issues), "首页预览：站内公告里找不到期号")
    lines = ["%s · %s" % (x["date"], x["title"]) for x in issues[:2]]
    if len(lines) == 1 and issues[0]["items"]:
        lines.append(issues[0]["items"][0]["title"])
    return '<span class="pv pv-lines">%s</span>' % "".join(
        "<span>%s</span>" % esc(x) for x in lines[:2]
    )


def sources(_img):
    names = {r[0][0] for r in rows("sources", tables("sources")[0])}
    for n in PICK_SOURCES:
        need(n in names, "首页预览：数据源页里找不到「%s」" % n)
    return pv_chips([(n, "") for n in PICK_SOURCES])


def open_source(_img):
    ts = tables("open-source")
    need(len(ts) >= 2, "首页预览：开源与数据页缺少协议/数据树表格")
    dirs = [r[0][0] for r in rows("open-source", ts[1])]
    picks = [d for d in ("data/catalog/", "data/authored/", "references/docs/") if d in dirs]
    picks.append("llms.txt")
    return pv_chips([(x, "") for x in picks])


def palette(_img):
    return '<span class="pv pv-swatch">%s</span>' % "".join(
        '<i style="background:var(--%s)" title="--%s"></i>' % (c, c) for c in PALETTE
    )


def build_forge(_img):
    """配装工具：六枚战术槽位线描印章（超能 · 技能 · 星相 · 武器 · 神器 · 护甲）"""
    slots = (
        ("超能", "M8 1.5 9.6 6.4 14.5 8 9.6 9.6 8 14.5 6.4 9.6 1.5 8 6.4 6.4Z"),
        ("技能", "M4 6.5 8 3l4 3.5M4 10 8 6.5l4 3.5M4 13.5 8 10l4 3.5"),
        ("星相", "M8 1.5 14.5 8 8 14.5 1.5 8Z"),
        ("武器", "M1.6 6.2h12.8v2.4h-3.1l-1.3 2.6H7.5L7 8.6H5v3.5H3.2V8.6H1.6Z"),
        (
            "神器",
            "M8 1.5 14 5v6l-6 3.5L2 11V5Zm0 4.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z",
        ),
        ("护甲", "M3 3.5h10l-1.5 9h-7Zm5 0v9"),
    )
    cells = []
    for name, path in slots:
        cells.append(
            '<span class="pv-slot">'
            '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="%s"/></svg>'
            "<b>%s</b></span>" % (path, name)
        )
    return '<span class="pv pv-forge">%s</span>' % "".join(cells)


def set_forge(_img):
    """合集工具：三阶遭遇战切装轨道（01 清怪 → 02 机制 → 03 爆发）"""
    stages = (
        ("01", "清怪推进", "util"),
        ("02", "机制破盾", "mech"),
        ("03", "首领爆发", "dps"),
    )
    nodes = []
    for i, (idx, label, rk) in enumerate(stages):
        if i:
            nodes.append('<i class="pv-st-link" aria-hidden="true"></i>')
        nodes.append(
            '<span class="pv-st-node" data-rk="%s">'
            "<b>%s</b><span>%s</span></span>" % (rk, idx, label)
        )
    return '<span class="pv pv-stages">%s</span>' % "".join(nodes)


def eververse(_img):
    out = []
    for name, icon in EVERVERSE_ITEMS:
        out.append(
            '<span class="pv-it"><span class="pv-ic">'
            '<img src="%s" alt="" width="28" height="28" loading="lazy" decoding="async">'
            '</span><span class="pv-tx"><span class="pv-nm">%s</span></span></span>'
            % (esc(icon), esc(name))
        )
    return (
        '<span class="pv pv-items" style="grid-template-columns: repeat(2, max-content)">%s</span>'
        % "".join(out)
    )


def calc_payload(mode):
    gz_path = os.path.join(shell.SITE, "calc", "%s.json.gz" % mode)
    need(
        os.path.isfile(gz_path),
        "首页预览：找不到 site/calc/%s.json.gz，先跑 build-calc.py" % mode,
    )
    return io_util.read_json_gz(gz_path)


def _wd_val(src):
    if src.get("weakenGrant"):
        return float(src["weakenGrant"]) / 100.0
    formula = src.get("formula") or {}
    need("val" in formula, "首页预览：增伤来源 %s 缺少公式数值" % src.get("id"))
    return float(formula["val"])


def _dr_val(src):
    formula = src.get("formula") or {}
    ftype = formula.get("type")
    if ftype == "const":
        return float(formula["val"])
    if ftype == "superSwitch":
        return float(formula["normal"])
    if ftype == "modPoly":
        return 0.15
    markup.die("首页预览：减伤来源 %s 的公式类型不支持：%r" % (src.get("id"), ftype))


def pv_calc(img, terms, op, result_text):
    parts = []
    for i, (icon, label, tag) in enumerate(terms):
        if i:
            parts.append('<i class="pv-cf-op">%s</i>' % esc(op))
        parts.append(
            '<span class="pv-cf-term">%s<span>%s</span><b>%s</b></span>'
            % (img(icon, 24), esc(label), esc(tag))
        )
    parts.append('<i class="pv-cf-op">=</i>')
    parts.append('<span class="pv-cf-res">%s</span>' % esc(result_text))
    return '<span class="pv pv-calc">%s</span>' % "".join(parts)


def _calc_sample(mode):
    is_wd = mode == "wd"
    picks = PICK_CALC_WD if is_wd else PICK_CALC_DR
    pool = {s["id"]: s for s in calc_payload(mode).get("sources") or ()}
    terms = []
    acc = 1.0
    for sid, short in picks:
        src = find("计算器 %s 载荷" % mode, pool, sid)
        need(src.get("icon"), "首页预览：计算器 %s 缺少图标" % sid)
        val = _wd_val(src) if is_wd else _dr_val(src)
        if is_wd:
            mult = 1.0 + val
            acc *= mult
            tag = "×%.2f" % mult
        else:
            acc *= 1.0 - val
            tag = "%g%%" % round(val * 100, 1)
        terms.append((src["icon"], short, tag))
    op = "×" if is_wd else "+"
    res = ("×%.2f" % acc) if is_wd else ("%.1f%%" % ((1.0 - acc) * 100))
    return terms, op, res


def calc_wd_pv(img):
    return pv_calc(img, *_calc_sample("wd"))


def calc_dr_pv(img):
    return pv_calc(img, *_calc_sample("dr"))


def tier_pool():
    p = os.path.join(shell.SITE, "tier", "pool.json.gz")
    need(os.path.isfile(p), "首页预览：找不到 site/tier/pool.json.gz，先跑 tools/build-tier.py")
    return io_util.read_json_gz(p)


def _tier_sample_rows(err_prefix):
    data = tier_pool()
    cat_by_idx = {i: c["id"] for i, c in enumerate(data.get("cats") or ())}
    by_cat = {}
    for row in data.get("items") or ():
        cid = cat_by_idx.get(row[3], "")
        if not cid:
            continue
        raw_ico = row[4]
        ico = raw_ico.lstrip("/") if raw_ico.startswith("/") else ("assets/icons/%s.webp" % raw_ico)
        by_cat.setdefault(cid, []).append((row[1], ico))
    out = []
    for label, color_var, cid in (
        ("夯", "g-1", "exotic-weapon"),
        ("顶级", "g-3", "exotic-armor"),
        ("人上人", "g-5", "artifact-mod"),
    ):
        picks = by_cat.get(cid) or []
        need(len(picks) >= 3, "%s：T 级表素材池分类 %s 条目不足 3 枚" % (err_prefix, cid))
        out.append((label, color_var, picks[:3]))
    return out


def tier_pv(img):
    rows_html = [
        '<span class="pv-tr"><b style="background:var(--%s)">%s</b>'
        '<span class="pv-tr-ic">%s</span></span>'
        % (color_var, esc(label), "".join(img(ico, 24, nm) for nm, ico in picks))
        for label, color_var, picks in _tier_sample_rows("首页预览")
    ]
    return '<span class="pv pv-tier">%s</span>' % "".join(rows_html)


def poster_pv(_img):
    """公告图生成器：四枚能力印章（卡片 · 简报 · 海报 · 着色）"""
    slots = (
        ("卡片", "M2.5 3h11v4H2.5Zm0 6h11v4H2.5Z"),
        ("简报", "M3 3h10M3 7h10M3 11h7"),
        ("海报", "M2.5 2.5h11v11h-11ZM2.5 6.5h11"),
        ("着色", "M8 2 13 8 8 14 3 8Z"),
    )
    cells = [
        '<span class="pv-slot"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="%s"/></svg><b>%s</b></span>'
        % (path, name)
        for name, path in slots
    ]
    return '<span class="pv pv-slots">' + "".join(cells) + "</span>"


PREVIEW = {
    "weapons/index.html": weapons,
    "builds/index.html": builds,
    "builds/sets/index.html": build_sets,
    "builds/new/index.html": build_forge,
    "builds/new/set/index.html": set_forge,
    "calc/index.html?m=wd": calc_wd_pv,
    "calc/index.html?m=dr": calc_dr_pv,
    "tier/index.html": tier_pv,
    "poster/index.html": poster_pv,
    "weapon-perks/index.html": perks,
    "weapon-frames/index.html": frames,
    "armor-mods/index.html": armor_mods,
    "armor-sets/index.html": armor_sets,
    "exotic-weapon/index.html": exotic_weapon,
    "exotic-armor/index.html": exotic_armor,
    "elements/index.html": elements,
    "artifact-mods/index.html": artifact,
    "ability-cooldown/index.html": cooldown,
    "boss-hp/index.html": boss_hp,
    "seasons/index.html": seasons,
    "emblems/index.html": emblems_pv,
    "patches/index.html": patches_pv,
    "pve-farming/index.html": farming,
    "raid-guides/index.html": raids,
    "dps-ranking/index.html": ranking("dps-ranking", "核心 DPS"),
    "dps/index.html": ranking("dps", "DPS"),
    "swap-dps/index.html": ranking("swap-dps", "切枪 DPS"),
    "skill-damage/index.html": ranking("skill-damage", "200 属性"),
    "rotation/index.html": rotation,
    "eververse/index.html": eververse,
    "buff-debuffs/index.html": buffs,
    "game-mechanics/index.html": mechanics,
    "ammo/index.html": ammo,
    "power-delta/index.html": delta,
    "combatant-scalars/index.html": scalars,
    "armor-rng/index.html": armor_rng,
    "changelog/index.html": changelog,
    "notices/index.html": notices,
    "sources/index.html": sources,
    "open-source/index.html": open_source,
    "palette/index.html": palette,
}


def _compact_vis(href, img, prefix="", fallback_title=""):
    """把目标页的实时数据压成橱窗/公告页共用的图文缩略块（不引入静态截图）。"""
    def im(rel, w, h=None, alt=""):
        need(
            os.path.exists(os.path.join(shell.SITE, rel)),
            "公告预览：图不存在 %s" % rel,
        )
        hh = w if h is None else h
        return '<img src="%s%s" alt="%s" width="%d" height="%d" loading="lazy" decoding="async">' % (
            prefix,
            rel,
            esc(alt),
            w,
            hh,
        )

    if href == "emblems/index.html":
        gz = os.path.join(shell.SITE, "emblems", "data.json.gz")
        need(os.path.isfile(gz), "公告预览：找不到 site/emblems/data.json.gz")
        pool = {row[0]: "emblems/icons/%s" % row[6] for row in (io_util.read_json_gz(gz).get("items") or ())}
        imgs = "".join(im(find("名片图鉴", pool, nm), 192, 39, nm) for nm in PICK_EMBLEMS)
        return "is-emblems", imgs

    if href == "seasons/index.html":
        s_html = read("seasons/index.html")
        eras = len(re.findall(r'<section class="block ch-era"', s_html))
        nums = re.findall(r'<span class="ch-num">([^<]+)</span>', s_html)
        need(eras >= 1 and len(nums) >= 2, "公告预览：历代赛季编年史结构不足")
        bars = "".join("<span></span>" for _ in range(eras))
        first_s, last_s = nums[0], nums[-1]
        return (
            "is-season",
            '<span class="npv-line"><b>%s</b><i></i><span>%d 纪元 · %d 赛季</span><i></i><b>%s</b></span>'
            '<span class="npv-eras">%s</span>'
            '<span class="npv-line"><span>2017.9</span><i></i><span>进行中</span></span>'
            % (esc(first_s), eras, len(nums), esc(last_s), bars),
        )

    if href == "tier/index.html":
        rows_html = [
            '<span class="npv-tier-row"><b style="background:var(--%s)">%s</b>%s</span>'
            % (color_var, esc(label), "".join(im(ico, 24, 24, nm) for nm, ico in picks))
            for label, color_var, picks in _tier_sample_rows("公告预览")
        ]
        return "is-tier", "".join(rows_html)

    if href in ("calc/index.html?m=wd", "calc/index.html?m=dr"):
        mode = "wd" if href.endswith("wd") else "dr"
        terms, op, res = _calc_sample(mode)
        parts = []
        for i, (icon, _short, _tag) in enumerate(terms[:2]):
            if i:
                parts.append('<i class="npv-calc-op">%s</i>' % esc(op))
            parts.append('<span class="npv-calc-t">%s</span>' % im(icon, 26))
        parts.append('<i class="npv-calc-op">=</i><span class="npv-calc-res">%s</span>' % esc(res))
        return "is-calc", "".join(parts)

    if href == "builds/new/index.html":
        return "is-chips", "".join(
            '<span class="npv-chip">%s</span>' % esc(x)
            for x in ("超能", "技能", "武器", "神器", "护甲")
        )

    if href == "shopping-primary/index.html":
        return "is-fallback", "<span>20 个长页</span><small>最高减九成体积</small>"

    if href in PREVIEW:
        frag = PREVIEW[href](img)
        if prefix:
            frag = re.sub(
                r'src="(?!https?:|data:|\.\./)([^"]+)"',
                lambda m: 'src="%s%s"' % (prefix, m.group(1)),
                frag,
            )
        if "pv-shots" in frag:
            shots = re.findall(r'(<img [^>]+>)<small>([^<]+)</small>', frag)
            if shots:
                return "is-shots", "".join(
                    '<span class="npv-shot">%s<span>%s</span></span>' % (im_tag, nm)
                    for im_tag, nm in shots[:2]
                )
        if "pv-rank" in frag:
            rks = re.findall(
                r'<span class="pv-rn">(\d+)</span>(<img [^>]+>|<i></i>)'
                r'<span class="pv-rname">([^<]+)<s style="width:([^"]+)"></s></span><b>([^<]+)</b>',
                frag,
            )
            if rks:
                return "is-rank", "".join(
                    '<span class="npv-rk"><em>%s</em>%s<span class="npv-rk-n">%s<s style="width:%s"></s></span><b>%s</b></span>'
                    % (rn, pic if pic.startswith("<img") else "<i></i>", nm, wd, val)
                    for rn, pic, nm, wd, val in rks[:3]
                )
        if "pv-curve" in frag:
            svg_m = re.search(r"<svg[^>]*>.*?</svg>", frag, re.S)
            ax_m = re.search(r'<span class="pv-ax">(.*?)</span>', frag, re.S)
            if svg_m:
                ax_html = '<span class="npv-ax">%s</span>' % ax_m.group(1) if ax_m else ""
                return "is-curve", svg_m.group(0) + ax_html
        if "pv-chips" in frag:
            chips = re.findall(r'<span class="pv-chip[^"]*">([^<]+)</span>', frag)
            if chips:
                return "is-chips", "".join(
                    '<span class="npv-chip">%s</span>' % c for c in chips[:6]
                )
        if "pv-table" in frag:
            m_cols = re.search(r"grid-template-columns:\s*([^;\"]+)", frag)
            inner = re.sub(r"^.*?>(.*)</span>$", r"\1", frag, flags=re.S)
            inner = inner.replace('class="pv-th"', "")
            cols = m_cols.group(1) if m_cols else "auto auto auto"
            return "is-table", '<span class="npv-tbl" style="grid-template-columns:%s">%s</span>' % (
                cols,
                inner,
            )
        if "pv-items" in frag:
            its = re.findall(
                r'<span class="pv-ic">(<img [^>]+>).*?</span><span class="pv-tx"><span class="pv-nm">([^<]+)</span>',
                frag,
                re.S,
            )
            if its:
                return "is-items", "".join(
                    '<span class="npv-it">%s<span>%s</span></span>' % (pic, nm)
                    for pic, nm in its[:4]
                )
        pics = re.findall(r"<img [^>]+>", frag)
        if pics:
            return "is-icons", "".join(pics[:4])
        if "pv-rota" in frag:
            return "is-chips", "".join(
                '<span class="npv-chip">%s</span>' % esc(x)
                for x in ("周常突袭", "周常地牢", "每小时扭曲")
            )

    return "is-fallback", "<span>%s</span>" % esc(fallback_title or href)


def _notice_issues():
    import editorial

    path = shell.source_path("notices")
    if not path or not os.path.isfile(path):
        return []
    with open(path, encoding="utf-8") as f:
        return editorial.parse_notices(f.read())


def _plain_short(md_text, limit=48):
    t = markup.text_of(markup.inline(md_text, rich=True), collapse=True).strip()
    t = t.split("。", 1)[0].split("；", 1)[0].strip()
    return (t[:limit] + "…") if len(t) > limit else t


def build_shelf(issues, img):
    """生成首页「近期上新」3 卡橱窗 HTML，以及应标「新」的目标页 href 集合。"""
    if not issues:
        return "", set()
    latest_id = issues[0]["id"]
    y, m = issues[0]["date"].split(".")[:2]
    month = "%s.%02d" % (y, int(m))
    newest_feat = next((x for x in issues if x["kind"] == "功能上新"), None)
    new_hrefs = {
        it["href"]
        for it in (newest_feat["items"] if newest_feat else ())
        if it.get("href")
    }

    cards = []
    if issues[0]["kind"] == "重要公告":
        ops = issues[0]
        ops_text = ops["lead_md"] + " " + " ".join(it["desc_md"] for it in ops["items"])
        peak_m = re.search(r"(\d+\s*万次)", ops["lead_md"])
        ms_m = re.search(r"(\d+–\d+\s*ms)", ops_text)
        if peak_m:
            vis_html = "<strong>%s</strong><small>%s</small>" % (
                esc(peak_m.group(1).replace(" ", "")),
                esc(("响应 %s" % ms_m.group(1)) if ms_m else "starside.work"),
            )
        elif "GitHub" in ops_text:
            gh_svg = (
                '<svg class="ops-gh" viewBox="0 0 16 16" aria-hidden="true">'
                '<path fill="currentColor" d="M8 0a8 8 0 0 0-2.53 15.59c.4.07.55-.17.55-.38'
                'v-1.49c-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52'
                '-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07'
                '-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12'
                ' 0 0 .67-.21 2.2.82a7.42 7.42 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1'
                '.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73'
                '.54 1.48v2.2c0 .21.15.46.55.38A8 8 0 0 0 8 0Z"/></svg>'
            )
            code_svg = (
                '<svg viewBox="0 0 16 16" aria-hidden="true">'
                '<path d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5" fill="none"'
                ' stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>'
            )
            doc_svg = (
                '<svg viewBox="0 0 16 16" aria-hidden="true">'
                '<path d="M3.5 2.5h6l3 3v8h-9Z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>'
                '<path d="M5.8 8.5h4.4M5.8 11h3" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>'
            )
            vis_html = (
                '<span class="ops-brand">%s<strong>GitHub</strong></span>'
                '<span class="ops-tags"><span>%sMIT</span><span>%sllms.txt</span></span>'
                % (gh_svg, code_svg, doc_svg)
            )
        else:
            vis_html = "<strong>starside</strong><small>starside.work</small>"
        cards.append(
            '<a class="shelf-card is-ops" href="notices/index.html#%s">'
            '<span class="shelf-vis is-ops">%s</span>'
            '<span class="shelf-tx">'
            '<span class="shelf-top"><span class="shelf-badge is-ops">公告</span><h3>%s</h3></span>'
            "<p>%s</p>"
            "</span></a>"
            % (
                ops["sec_id"],
                vis_html,
                esc(ops["summary"] or ops["title"]),
                esc(_plain_short(ops["lead_md"], 46)),
            )
        )

    slots_left = 3 - len(cards)
    for issue in issues:
        if issue["kind"] != "功能上新" or slots_left <= 0:
            continue
        for it in issue["items"]:
            if not it.get("href") or slots_left <= 0:
                continue
            cls, inner = _compact_vis(it["href"], img, prefix="", fallback_title=it["title"])
            cards.append(
                '<a class="shelf-card" href="%s">'
                '<span class="shelf-vis %s">%s</span>'
                '<span class="shelf-tx">'
                '<span class="shelf-top"><span class="shelf-badge">新</span><h3>%s</h3></span>'
                "<p>%s</p>"
                "</span></a>"
                % (
                    esc(it["href"]),
                    cls,
                    inner,
                    esc(it["title"]),
                    esc(_plain_short(it["desc_md"], 46)),
                )
            )
            slots_left -= 1

    html_out = (
        '<section class="recent-shelf" id="recent-updates" data-nid="%s" aria-label="近期上新">'
        '<div class="shelf-hd">'
        '<h2 class="shelf-title">近期上新</h2>'
        '<span class="shelf-date">%s</span>'
        '<span class="shelf-rule" aria-hidden="true"></span>'
        '<span class="shelf-ops">'
        '<a href="notices/index.html">全部公告 →</a>'
        '<button type="button" class="shelf-fold" aria-expanded="true">收起</button>'
        "</span>"
        "</div>"
        '<div class="shelf-cards">%s</div>'
        "</section>"
        '<script>(function(){try{var s=document.getElementById("recent-updates");if(!s)return;'
        'var b=s.querySelector(".shelf-fold"),id=s.dataset.nid||"";'
        'function set(off){s.classList.toggle("is-folded",off);if(b){b.textContent=off?"展开":"收起";b.setAttribute("aria-expanded",off?"false":"true")}}'
        'var saved="";try{saved=localStorage.getItem("sn")||""}catch(_){}'
        'if(id&&saved===id)set(true);'
        'if(b)b.addEventListener("click",function(){var off=!s.classList.contains("is-folded");set(off);'
        'try{if(off)localStorage.setItem("sn",id);else localStorage.removeItem("sn")}catch(_){}})'
        "}catch(_){}})()</script>"
        % (esc(latest_id), esc(month), "".join(cards))
    )
    return html_out, new_hrefs


def render_notices_page(src):
    """把公告页里的 <!--npv:href--> 槽位填成目标页实时缩略块，返回新 HTML。"""
    img = Imgs()

    def repl(m):
        href = m.group(1).strip()
        fallback = markup.text_of(m.group(2), collapse=True) or href
        cls, inner = _compact_vis(href, img, prefix="../", fallback_title=fallback)
        return '<span class="nt-feat-vis %s"><!--npv:%s-->%s<!--/npv--></span>' % (
            cls,
            href,
            inner,
        )

    return re.sub(
        r'<span class="nt-feat-vis [^"]*"><!--npv:([^>]+)-->(.*?)<!--/npv--></span>',
        repl,
        src,
        flags=re.S,
    )


def fill_notices_page():
    """把 site/notices/index.html 里的 <!--npv:href--> 槽位填成目标页实时缩略块。"""
    path = os.path.join(shell.SITE, "notices", "index.html")
    if not os.path.isfile(path):
        return False
    src = shell.read_page(path)
    new = render_notices_page(src)
    if new != src:
        io_util.atomic_write(path, new)
        return True
    return False


def render(home):
    """把首页每张卡的预览换成现取的那一份，返回新的首页。纯函数：测试与 main() 共用。"""
    img = Imgs()
    seen = []
    need(
        len(ROTA_MARK.findall(home)) == 1, "首页要有且只有一对 <!--rota--><!--/rota-->"
    )
    out = ROTA_MARK.sub(lambda _: "<!--rota-->%s<!--/rota-->" % hero_rota(), home)
    out = ENTRY_NEW_RE.sub("", out)
    issues = _notice_issues()
    shelf_html, new_hrefs = build_shelf(issues, img)
    if SHELF_MARK.search(out):
        need(
            len(SHELF_MARK.findall(out)) == 1,
            "首页要有且只有一对 <!--shelf--><!--/shelf-->",
        )
        out = SHELF_MARK.sub(lambda _: "<!--shelf-->%s<!--/shelf-->" % shelf_html, out)

    def fill(m):
        href = m.group(1)
        card = m.group(0)
        need(
            href in PREVIEW,
            "首页 %s 那张卡没有预览，在 build-home.py 的 PREVIEW 里加一条" % href,
        )
        need(
            len(MARK.findall(card)) == 1,
            "首页 %s 那张卡要有且只有一对 <!--pv--><!--/pv-->" % href,
        )
        seen.append(href)
        card = MARK.sub(lambda _: "<!--pv-->%s<!--/pv-->" % PREVIEW[href](img), card)
        if href in new_hrefs:
            card = re.sub(
                r"<h3>(.*?)</h3>",
                lambda hm: '<h3>%s<span class="entry-new">新</span></h3>' % hm.group(1),
                card,
                count=1,
            )
        return card

    out = re.sub(r'<a class="entry" href="([^"]+)">.*?</a>', fill, out, flags=re.S)
    extra = sorted(set(PREVIEW) - set(seen))
    need(
        not extra,
        "首页已经没有这些卡，从 build-home.py 的 PREVIEW 里删掉：%s" % "、".join(extra),
    )
    if issues and "notices/index.html" in seen:
        out = shell.sync_card(out, "notices/index.html", ("公告", len(issues)))
    cl_path = shell.source_path("changelog")
    if cl_path and os.path.isfile(cl_path) and "changelog/index.html" in seen:
        with open(cl_path, encoding="utf-8") as f:
            cl_md = f.read()
        cl_dates = len(re.findall(r"^## \d{4}\.\d{1,2}\.\d{1,2}\s*$", cl_md, re.M))
        cl_items = len(re.findall(r"^- \{act\|", cl_md, re.M))
        out = shell.sync_card(out, "changelog/index.html", ("条目", cl_items))
        out = shell.sync_card(out, "changelog/index.html", ("日期", cl_dates))
    if os.path.isfile(os.path.join(shell.SITE, "weapons", "index.json.gz")) and "weapons/index.html" in seen:
        widx = weapons_index()
        w_n = sum(1 for i, w in enumerate(widx.get("w") or ()) if w[15] == i)
        a_n = sum(1 for i, a in enumerate(widx.get("a") or ()) if a[10] == i)
        t_n = len(widx.get("t") or ())
        out = shell.sync_card(out, "weapons/index.html", ("武器", w_n))
        out = shell.sync_card(out, "weapons/index.html", ("异域护甲", a_n))
        out = shell.sync_card(out, "weapons/index.html", ("护甲套装", t_n))
    if os.path.isfile(os.path.join(shell.SITE, "calc", "index.html")):
        if "calc/index.html?m=wd" in seen:
            wd_n = len(calc_payload("wd").get("sources") or ())
            out = shell.sync_card(out, "calc/index.html?m=wd", ("增伤", wd_n))
        if "calc/index.html?m=dr" in seen:
            dr_n = len(calc_payload("dr").get("sources") or ())
            out = shell.sync_card(out, "calc/index.html?m=dr", ("减伤", dr_n))
    if os.path.isfile(os.path.join(shell.SITE, "tier", "pool.json.gz")) and "tier/index.html" in seen:
        tier_n = len(tier_pool().get("items") or ())
        out = shell.sync_card(out, "tier/index.html", ("素材", tier_n))
    emblems_gz = os.path.join(shell.SITE, "emblems", "data.json.gz")
    if os.path.isfile(emblems_gz) and "emblems/index.html" in seen:
        emblems_n = len(io_util.read_json_gz(emblems_gz).get("items") or ())
        out = shell.sync_card(out, "emblems/index.html", ("名片", emblems_n))
    patches_gz = os.path.join(shell.SITE, "patches", "data.json.gz")
    if os.path.isfile(patches_gz) and "patches/index.html" in seen:
        pdata = io_util.read_json_gz(patches_gz)
        out = shell.sync_card(out, "patches/index.html", ("补丁", pdata.get("totalPatches") or len(pdata.get("patches") or ())))
        out = shell.sync_card(out, "patches/index.html", ("条目", len(pdata.get("entities") or ())))
    if os.path.isfile(os.path.join(shell.SITE, "seasons", "index.html")) and "seasons/index.html" in seen:
        s_n = len(re.findall(r'<span class="ch-num">', read("seasons/index.html")))
        out = shell.sync_card(out, "seasons/index.html", ("赛季", s_n))
    if os.path.isfile(os.path.join(shell.SITE, "game-mechanics", "index.html")) and "game-mechanics/index.html" in seen:
        gm_secs = dict(sections("game-mechanics"))
        mod_n = len(re.findall(r'<th scope="row"', gm_secs.get("活动修改器", "")))
        bane_n = len(re.findall(r'<th scope="row"', gm_secs.get("战斗人员祸因", "")))
        out = shell.sync_card(out, "game-mechanics/index.html", ("修改器", mod_n))
        out = shell.sync_card(out, "game-mechanics/index.html", ("祸因", bane_n))
    if os.path.isfile(os.path.join(shell.SITE, "ability-cooldown", "index.html")) and "ability-cooldown/index.html" in seen:
        cd_secs = dict(sections("ability-cooldown"))
        cd_n = len(re.findall(r'<th scope="row"', cd_secs.get("PvE 冷却", "")))
        out = shell.sync_card(out, "ability-cooldown/index.html", ("技能", cd_n))
    if os.path.isfile(os.path.join(shell.SITE, "open-source", "index.html")) and "open-source/index.html" in seen:
        os_ts = tables("open-source")
        if len(os_ts) >= 2:
            out = shell.sync_card(out, "open-source/index.html", ("目录", len(rows("open-source", os_ts[1]))))
    return out


SITE_ORIGIN = "https://starside.work"
REPO_URL = "https://github.com/20XIJI/destiny2-starside"
LLMS_TXT = os.path.join(shell.SITE, "llms.txt")


def sync_llms_txt(home_html):
    """按首页分组目录与开源页数据树同步写出 site/llms.txt。"""
    lines = [
        "# Starside",
        "",
        "> 《命运 2》（Destiny 2）简体中文桌面资料台（%s），项目已开源：%s。"
        "军械库、计算器、改动轨迹、名片图鉴与长卷资料页由前端加载 `.json.gz` 渲染，"
        "批量读取原始数据请直接访问 GitHub 仓库对应目录。" % (SITE_ORIGIN, REPO_URL),
        "",
        "## 开源与授权",
        "",
        "- 仓库地址：%s" % REPO_URL,
        "- 开源与数据说明：%s/open-source/index.html" % SITE_ORIGIN,
        "- 站点代码（`tools/`、`site/**/*.{js,css}`、`functions/`）：MIT License",
        "- 自编文档与整理数据（`references/`、`data/authored/`）：CC BY-NC-SA 4.0（署名、非商业性使用、相同方式共享）",
        "- 上游实测数据与游戏素材：不纳入本站开源授权，出处见 %s/sources/index.html；游戏内名称、图标与素材归 Bungie, Inc. 所有"
        % SITE_ORIGIN,
    ]

    if os.path.isfile(os.path.join(shell.SITE, "open-source", "index.html")):
        os_ts = tables("open-source")
        if len(os_ts) >= 2:
            lines += ["", "## 数据树（GitHub）", ""]
            for r in rows("open-source", os_ts[1]):
                path_label = r[0][0].strip()
                desc = r[1][0].strip()
                tree_path = path_label.strip("/")
                lines.append("- [%s](%s/tree/main/%s): %s" % (path_label, REPO_URL, tree_path, desc))
            lines.append("- 不入库产物：`data/index/`（本地 `npm run build` 生成）、`site/rotation/*.json`（线上云函数实时刷新）")

    lines += ["", "## 站内页面索引", ""]
    if 'href="weapons/index.html"' in home_html:
        lines.append("- [军械库](%s/weapons/index.html): 全量武器、异域护甲与护甲套装词条模拟、TTK 与评级" % SITE_ORIGIN)
    parts = re.split(r'(?=<h2 class="group-label")', home_html)[1:]
    for part in parts:
        gm = re.search(r'<h2 class="group-label"[^>]*>(.*?)</h2>', part, re.S)
        if not gm:
            continue
        gname = text(gm.group(1))
        entries = []
        for href, body in re.findall(r'<a class="entry" href="([^"]+)">(.*?)</a>', part, re.S):
            tm = re.search(r"<h3>(.*?)</h3>", body, re.S)
            if not tm:
                continue
            title = re.sub(r"新$", "", text(tm.group(1))).strip()
            entries.append((title, href))
        if not entries:
            continue
        lines += ["", "### %s" % gname, ""]
        for title, href in entries:
            lines.append("- [%s](%s/%s)" % (title, SITE_ORIGIN, href))

    content = "\n".join(lines).rstrip() + "\n"
    old = open(LLMS_TXT, encoding="utf-8").read() if os.path.isfile(LLMS_TXT) else ""
    if content != old:
        io_util.atomic_write(LLMS_TXT, content)
        return True
    return False


def sync_rota():
    """把 raid-guides.md 里的攻略路径写回 assets/rota.js 的 ROTA_GUIDES。"""
    guides = guide_hrefs()
    literal = json.dumps(guides, ensure_ascii=False, separators=(",", ":"))
    with open(ROTA_JS, encoding="utf-8") as f:
        src = f.read()
    new, n = re.subn(
        r"var ROTA_GUIDES = \{[^;]*\};",
        lambda _: "var ROTA_GUIDES = %s;" % literal,
        src,
        count=1,
    )
    need(n == 1, "assets/rota.js 里找不到 ROTA_GUIDES")
    if new != src:
        io_util.atomic_write(ROTA_JS, new)


def main():
    sync_rota()
    notices_changed = fill_notices_page()
    with open(HOME, encoding="utf-8") as f:
        home = f.read()
    new = render(home)
    if new != home:
        io_util.atomic_write(HOME, new)
    llms_changed = sync_llms_txt(new)
    print(
        "首页预览：%d 张卡%s%s%s"
        % (
            len(PREVIEW),
            "，已改写" if new != home else "，无变化",
            "（已填充公告页预览）" if notices_changed else "",
            "（已更新 llms.txt）" if llms_changed else "",
        )
    )


if __name__ == "__main__":
    main()
