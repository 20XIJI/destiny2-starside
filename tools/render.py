#!/usr/bin/env python3
"""记录语义与公共上下文：种类判定、字段映射、悬停面板与作者元信息。

RecPack 编译器（tools/recpack.py）与资料生成器（tools/convert-doc.py）共用本模块。
"""

import html
import os
import re

import markup
import rows
from markup import CELL_BREAK as BR

BREAKER_SHORT = {1: "屏障", 2: "过载", 3: "势不"}

ABILITY_PLUGS = ("grenades", "melee", "class_abilities", "supers")

AUTHORS = (
    ("Aegis", "Aegis", "tier", "by-a"),
    ("LGpig", "小棒猪", "tier", "by-l"),
)

AU_LABEL = {
    "dps": "DPS",
    "total_damage": "总伤",
    "swap_dps": "切换 DPS",
    "notes": "备注",
}

AU_PARAS = (
    "note",
    "reason_1",
    "reason_2",
    "reason_3",
)

AU_SKIP = (
    "role",
    "tier",
    "tier_reason",
    "covers",
    "source",
    "name",
    "barrel",
    "magazine",
    "perk1",
    "perk2",
    "origin",
    "masterwork",
)

IMG = re.compile(r"!\[\]\(([^)]+)\)")


class Page:
    """一页的渲染上下文：图标登记、相对路径、页面索引。"""

    def __init__(self, page, where, img, dex=None, origins=None):
        self.page = page
        self.where = where
        self.img = img
        self.dex = dex
        self.origins = origins
        self.section = ""
        self.titles = {}
        self.matrix_rows = set()
        self.lines = {}
        self.panels = {}

    def zh(self, key):
        return rows.zh(rows.facts().at(key) or {})

    def name(self, key):
        """纯文本的名字，给索引与自检用。行标题以源稿为准，套装效果显示所属套装名。"""
        on_sets = rows.facts().on_sets(key)
        if on_sets:
            got = rows.zh(rows.facts().sets.get(str(on_sets[0])) or {}).get("name")
            if got:
                return got
        got = self.titles.get(key)
        if got:
            return markup.text_of(self.line(got), collapse=True)
        return markup.spaced(markup.strip_pua(rows.name_of(key) or "").strip())

    def path_icon(self, path, size="", sized=True):
        if not path or not os.path.exists(os.path.join(rows.shell.SITE, path)):
            return ""
        return self.img(rows.rel(path, self.where), size, sized)

    def spot(self, key, path, what):
        return (key, path, "%s · %s" % (self.name(key), what))

    def line(self, md):
        """一行源稿方言 → HTML。带图的不缓存，确保每次登记图标引用。"""
        if not md:
            return ""
        if md in self.lines:
            return self.lines[md]
        if "![" not in md:
            out = markup.inline(md.strip(), rich=True).replace(BR, "<br>")
            self.lines[md] = out
            return out
        md = IMG.sub(lambda m: "\x00%s\x00" % m.group(1), md)
        out = markup.inline(md.strip(), rich=True)
        out = re.sub(
            "\x00([^\x00]+)\x00", lambda m: self.path_icon(m.group(1), "inl"), out
        )
        return out.replace(BR, "<br>")

    def prose(self, text):
        """正文 → 段落，只在着色标记之外切分段落与列表。"""
        return markup.render_prose(text, self.line)


def kind(key):
    rec = rows.facts().at(key) or {}
    if key.startswith("trait:") or rec.get("kind") == "mechanism":
        return "trait"
    if rec.get("kind") in ("mod_family", "combo", "group"):
        return "family"
    if key.startswith("stat:"):
        return "stat"
    if key.startswith("perk:"):
        return "setperk" if rows.facts().on_sets(key) else "trait"
    if rec.get("itemType") in (2, 3):
        if (rec.get("inventory") or {}).get("tierType") == 6:
            return "exotic"
        return "armor" if rec["itemType"] == 2 else "weapon"
    tail = (rec.get("plug") or {}).get("plugCategoryIdentifier", "").rsplit(".", 1)[-1]
    if tail in ("fragments", "trinkets"):
        return "fragment"
    if tail in ("aspects", "totems"):
        return "aspect"
    if tail in ABILITY_PLUGS:
        return "ability"
    return "plug"


ELEM_OF_PCI = {
    "arc": "el-arc",
    "solar": "el-solar",
    "void": "el-void",
    "stasis": "el-stasis",
    "strand": "el-strand",
    "shared": "el-prismatic",
}


def elem_token(key):
    pci = ((rows.facts().at(key) or {}).get("plug") or {}).get(
        "plugCategoryIdentifier", ""
    )
    parts = pci.split(".")
    return ELEM_OF_PCI.get(parts[1] if len(parts) > 2 else parts[0], "")


def iter_stats(p, key):
    """产出记录的数值条目元组，供 stats_of() 与 RecPack._compile_stats() 共用。"""
    f = rows.facts()
    rec = f.at(key) or {}
    if kind(key) in ("plug", "exotic", "weapon", "armor"):
        return
    m = f.mechanic(key)
    cost = (rec.get("plug") or {}).get("energyCost")
    if cost is None and m.get("cost"):
        yield ("cost_md", m["cost"])
    elif cost is not None:
        yield ("cost", "碎片消耗" if kind(key) == "fragment" else "费用", cost)
    if f.on_sets(key):
        got = rows.set_count(key)
        if got:
            yield ("set", got)
    if m.get("super_tier"):
        yield ("super", m["super_tier"])
    if m.get("cooldown") is not None:
        yield ("cd", m["cooldown"], m.get("cooldown_pvp"))
    if m.get("recovery") is not None:
        yield ("rec", m["recovery"])
    attributes = m.get("attr_delta")
    if attributes:
        yield ("attr", attributes)
    for s in rec.get("investmentStats") or ():
        name = rows.zh(f.stats.get(str(s["statTypeHash"])) or {}).get("name", "")
        if name == "星相能量容量":
            yield ("slots", int(s["value"]))
        elif not attributes and name and "消耗" not in name and s["value"]:
            yield ("stat", name, int(s["value"]))


def stats_of(p, key):
    """数值格 HTML，用于悬停面板与 RecPack 纯文本数值判定。"""
    out = []
    for item in iter_stats(p, key):
        if item[0] == "cost_md":
            out.append("<div>费用 %s</div>" % p.line(item[1]))
        elif item[0] == "cost":
            out.append('<div>%s <b class="cost">%s</b></div>' % (item[1], item[2]))
        elif item[0] == "set":
            out.append("<div><b>%s</b></div>" % item[1])
        elif item[0] == "super":
            out.append("<div><b>T%s</b> 级超能</div>" % item[1])
        elif item[0] == "cd":
            pvp = item[2]
            out.append(
                "<div>基础冷却 <b>%s</b>%s 秒</div>"
                % (item[1], ' <span class="pvp">[%s]</span>' % pvp if pvp is not None else "")
            )
        elif item[0] == "rec":
            out.append("<div>回复倍率 <b>%s×</b></div>" % item[1])
        elif item[0] == "attr":
            out.append(p.prose(item[1]))
        elif item[0] == "slots":
            out.append(
                '<div class="r-slots">碎片槽 %s</div>'
                % "".join("<i></i>" for _ in range(item[1]))
            )
        elif item[0] == "stat":
            out.append("<div>%s <b>%+d</b></div>" % (html.escape(item[1]), item[2]))
    return "".join(out)


def iter_member_text(p, key):
    """组合行的正文迭代：跳过第一位、本页已有行与重复正文，仅在 BODY 页面产出 (member_key, text)。"""
    rec = rows.facts().at(key) or {}
    if not rows.combo(rec) or p.page not in rows.BODY:
        return
    own = set(rows.heads(p.page))
    seen = set()
    for m in (rec.get("members") or ())[1:]:
        ms = str(m)
        got = rows.facts().mechanic(ms).get("details", "").strip()
        if got and ms not in own and got not in seen:
            seen.add(got)
            yield ms, got


def member_text(p, key):
    """组合行的正文：跳过第一位、本页已有行与重复正文，仅画在 BODY 页面。"""
    return "".join(p.prose(got) for _, got in iter_member_text(p, key))


def au_label(who, k):
    names = {v: c for c, v in rows.AUTHOR_FIELDS.get(who, {}).items()}
    return "%s %s" % (
        dict((x[0], x[1]) for x in AUTHORS).get(who, who),
        names.get(k) or AU_LABEL.get(k) or k,
    )


def au_spot(p, key, who, k):
    ref = rows.facts().canonical(key)
    return p.spot("reviews/%s/%s" % (who.lower(), ref), k, au_label(who, k))


def panel_of(p, key):
    """配装填表页悬停面板 HTML：数值一行在上，正文在下。"""
    if key in p.panels:
        return p.panels[key]
    f = rows.facts()
    z = p.zh(key)
    m = f.mechanic(key)
    details = m.get("details", "")
    if not details and key.startswith("perk:"):
        owners = f.on_items(key)
        if owners:
            texts = {
                f.mechanic(f.canonical("item:" + str(ih))).get("details", "")
                for ih in owners
            } - {""}
            if len(texts) == 1:
                details = next(iter(texts))
            elif len(texts) > 1:
                pname = rows.name_of(key)
                if pname:
                    same = {
                        f.mechanic(f.canonical("item:" + str(ih))).get("details", "")
                        for ih in owners
                        if rows.name_of(str(ih)) == pname
                    } - {""}
                    if len(same) == 1:
                        details = next(iter(same))
    raw = markup.strip_pua(
        rows.exotic_text(key, details)
        if kind(key) == "exotic"
        else (details or z.get("database_details", ""))
    )
    body = p.prose(raw) + member_text(p, key)
    st = re.sub(
        r'<div class="r-slots">碎片槽 (?:<i></i>)*</div>',
        lambda m: "<div>碎片槽 %d</div>" % m.group(0).count("<i></i>"),
        stats_of(p, key),
    )
    parts = [
        markup.text_of(x, collapse=True)
        for x in re.split(r"</(?:div|p)>|<br>", st)
        if markup.text_of(x, collapse=True)
    ]
    val = " · ".join(parts)
    out = ('<p class="v">%s</p>' % html.escape(val) if val else "") + body
    if "<img" not in out:
        p.panels[key] = out
    return out


def _farm_tiers_scenes(tier_raw, role_raw):
    tiers, scenes, pairs = [], [], []
    for seg in (tier_raw or "").split(BR):
        seg = seg.strip()
        if not seg:
            continue
        m = re.match(r"^(输出|高难|清怪)[：:]\s*(T\d(?:\.\d)?)", seg)
        if m:
            sc, tr = m.group(1), m.group(2)
            scenes.append(sc)
            tiers.append(tr)
            pairs.append("%s:%s" % (sc, tr))
        elif "工具枪" in seg:
            tiers.append("工具枪")
            scs = ["输出", "工具"] if "输出" in seg else ["工具"]
            for sc in scs:
                scenes.append(sc)
                pairs.append("%s:工具枪" % sc)
    for sc in ("输出", "高难", "清怪", "工具"):
        if sc in (role_raw or "") and sc not in scenes:
            scenes.append(sc)
    return tiers, scenes, pairs


SLOTS = (
    ("枪管", "barrel"),
    ("弹匣", "magazine"),
    ("Perk 1", "perk1"),
    ("Perk 2", "perk2"),
    ("起源特性", "origin"),
)


def picks(raw):
    out = []
    for part in (raw or "").replace("\n", BR).split(BR):
        struck = "~~" in part
        name = markup.text_of(markup.inline(part.replace("~~", ""))).strip()
        if name:
            out.append((name, struck))
    return out


def masterwork_plug(key, stat):
    """作者写的属性名 → 这把枪大师杰作栏里满级那一枚。"""
    rec = rows.facts().at(key) or {}
    best = None
    for en in (rec.get("sockets") or {}).get("socketEntries") or ():
        ps = en.get("reusablePlugSetHash") or en.get("randomizedPlugSetHash")
        for x in (rows.facts().plug_sets.get(str(ps)) or {}).get(
            "reusablePlugItems"
        ) or ():
            h = str(x["plugItemHash"])
            n = rows.name_of(h) or ""
            if not n.startswith("大师杰作：") or not n.split("：", 1)[1].startswith(
                stat
            ):
                continue
            cond = [
                s
                for s in (rows.facts().at(h) or {}).get("investmentStats") or ()
                if s.get("isConditionallyActive")
            ]
            if all(s["value"] == 0 for s in cond):
                return h
            best = best or h
    return best


def stem(path):
    return "assets/icons/%s.webp" % os.path.splitext(os.path.basename(path))[0]


CLASS_ITEM_TYPES = ("猎人披风", "泰坦印记", "术士臂环")


def is_class_item(key):
    return (
        kind(key) == "exotic"
        and rows.zh(rows.facts().at(key) or {}).get("itemTypeDisplayName")
        in CLASS_ITEM_TYPES
    )


HEADS = {
    "r-farm-exo": [
        ("c", "异域装备"),
        ("l", "评级 · 实测数值 · 推荐理由（机制可展开）"),
    ],
    "r-farm-set": [("c", "护甲套装"), ("l", "应用场景 · 获取地点 · 套装效果")],
    "r-weapon": [
        ("c", "档位"),
        ("c", "武器"),
        ("c", "参数"),
        ("c", "枪管"),
        ("c", "弹匣"),
        ("c", "Perk 1"),
        ("c", "Perk 2"),
        ("c", "起源特性"),
        ("c", "大师杰作"),
    ],
    "r-plain": [("c", "名称"), ("l", "说明")],
}
