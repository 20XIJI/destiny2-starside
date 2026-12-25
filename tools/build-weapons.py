#!/usr/bin/env python3
"""军械库（武器与异域护甲）：实体层 → weapons/ 下的三份载荷与页壳。

    weapons/index.json.gz   首屏要下：卡片墙、筛选、结果栏要的一切
    weapons/pool.json.gz    词条池、属性曲线、大师杰作与模组：详情与 perk:/stat: 查询要
    weapons/text.json.gz    描述、说明、站内实测、作者评语：详情与 perktext: 查询要
    weapons/index.html 外壳 + 查询栏 + 首屏骨架 + 类型小图标 sprite，内容由 weapons/app.js 画

只读实体层（resolve.Facts），不写任何数据。插件在载荷里存 hash 不存下标：地址栏里的
配置因此跨构建有效。三份载荷的字段表写在 .agents/rules/weapons.md。

用法：python3 tools/build-weapons.py
"""

import argparse
import collections
import hashlib
import json
import os
import re
import sys

import icons
import iconpacks
import io_util
import items
import markup
import pagedex
import resolve
import rows
import shell
import vocab

TYPE_ICONS = os.path.join(shell.ROOT, "data", "upstream", "type-icons.json")

AMMO = {
    1: ("主武器", "ammo-primary"),
    2: ("特殊", "ammo-special"),
    3: ("威能", "ammo-heavy"),
}
# itemSubType → type-icons.json 里那枚小图标（justrealmilk/destiny-icons，CC0）。
GLYPH = {
    6: "auto_rifle",
    7: "shotgun",
    8: "machinegun",
    9: "hand_cannon",
    10: "rocket_launcher",
    11: "fusion_rifle",
    12: "sniper_rifle",
    13: "pulse_rifle",
    14: "scout_rifle",
    17: "sidearm",
    18: "sword_heavy",
    22: "wire_rifle",
    23: "grenade_launcher",
    24: "smg",
    25: "trace_rifle",
    31: "bow",
    33: "glaive",
}
RARITY = {6: "异域", 5: "传说", 4: "稀有", 3: "罕见", 2: "普通"}

# is: 的英文写法 → 站内那个值。枪型与部位取 manifest 的英文类型名（build() 里现取），
# 这几组 manifest 里没有英文名可取，用 Bungie 的叫法。槽位不写 kinetic：那是元素。
IS_EN = {
    "动能": ("kinetic",),
    "电弧": ("arc",),
    "烈日": ("solar",),
    "虚空": ("void",),
    "冰影": ("stasis",),
    "缚丝": ("strand",),
    "主武器": ("primary",),
    "特殊": ("special",),
    "威能": ("heavy", "power", "powerslot"),
    "主手": ("kineticslot",),
    "副手": ("energy", "energyslot"),
    "异域": ("exotic",),
    "传说": ("legendary",),
    "稀有": ("rare",),
    "罕见": ("uncommon",),
    "普通": ("common",),
    "反屏障": ("antibarrier",),
    "反过载": ("overload",),
    "反势不可挡": ("unstoppable",),
    "战斗弓箭": ("bow",),
}
IS_EN_ARMOR = {
    "泰坦": ("titan",),
    "猎人": ("hunter",),
    "术士": ("warlock",),
    "职业物品": ("classitem",),
    "异域": ("exotic",),
}


def en_fold(s):
    """英文写法的比较键：不计大小写、空格与连字符。app.js 的 enFold() 同一条。"""
    return re.sub(r"[\s-]+", "", s).lower()


def is_aliases(weapons, armor, types):
    """`{范围: {英文比较键: 站内的值}}`。枪型按 itemSubType 落到 types 那个名字上，
    与 app.js 的 is: 表同一个键。同一个英文键落到两个值上即中止。"""
    out = {"wpn": {}, "armor": {}}

    def add(scope, en, zh):
        key = en_fold(en)
        if out[scope].setdefault(key, zh) != zh:
            markup.die(
                "is: 的英文写法 %s 同时指着 %s 与 %s" % (en, out[scope][key], zh)
            )

    for scope, table, zh_of in (
        ("wpn", weapons, lambda r: types[r["itemSubType"]][0]),
        ("armor", armor, lambda r: markup.ARMOR_PART_BY_BUCKET[r["inventory"]["bucketTypeHash"]]),
    ):
        for r in table.values():
            en = resolve.text(r, "itemTypeDisplayName", "en")
            if not en:
                markup.die("%s 没有英文类型名，is: 的英文写法落不下" % resolve.text(r))
            add(scope, en, zh_of(r))
    for scope, table in (("wpn", IS_EN), ("armor", IS_EN_ARMOR)):
        for zh, ens in table.items():
            for en in ens:
                add(scope, en, zh)
    return out


LABEL = {
    "intrinsics": "固有",
    "barrels": "枪管",
    "magazines": "弹匣",
    "magazines_gl": "弹匣",
    "origins": "起源特性",
    "scopes": "瞄准镜",
    "tubes": "发射器枪管",
    "batteries": "电池",
    "stocks": "枪托",
    "blades": "刀片",
    "guards": "刀剑格",
    "bowstrings": "弓弦",
    "arrows": "箭矢",
    "hafts": "把手",
    "grips": "握把",
    "rails": "导轨",
    "bolts": "弩弹",
    "v950.new.sword0.blades": "柄芯",
    "v950.new.sword0.guards": "握把",
}
TRAIT = "frames"
CATALYST_KIND = "v400.empty.exotic.masterwork"

SKIP_STAT = frozenset({"攻击", "能量"})
STAT_LABEL = {"每分钟发射数": "射速"}

# 大师杰作：冲击只给剑（类目 54），弓不给充能时间（类目 3317538576）。
# 这两条照 destiny.report。
IMPACT, CHARGE = 4043523819, 2961396640
SWORD_CAT, BOW_CAT = 54, 3317538576

MARK_COLS = {
    "Aegis": ("barrel", "magazine", "perk1", "perk2", "origin"),
    "LGpig": ("perk1", "perk2"),
}
MARK_BIT = {"Aegis": 1, "LGpig": 2}
MARK_MISS_BASELINE = 0

LETTER = {"S": 0, "A": 1, "B": 2, "C": 3, "D": 4, "E": 5, "F": 6}
UNRATED = 99

ADEPT_TAIL = re.compile(r"（[^（）]*）$")


def plain(s):
    """源稿方言剥成纯文字：{token|文字} 只留文字。"""
    return markup.uncolor(s or "").replace("~~", "")


def parts(s):
    """一格里用格内换行或真换行隔开的几段。"""
    return [
        x.strip()
        for x in plain(s).replace("\n", markup.CELL_BREAK).split(markup.CELL_BREAK)
        if x.strip()
    ]


def class_icons():
    got = pagedex.must_read("elements/class-abilities")
    out = {}
    for row in got["entries"]:
        if row["kind"] == "分节" and row["name"] in icons.CLS_ORDER and row.get("icon"):
            out[row["name"]] = row["icon"]
    missing = [c for c in ("猎人", "泰坦", "术士") if c not in out]
    if missing:
        raise SystemExit("elements/class-abilities 缺少职业图标：%s" % "、".join(missing))
    return out


def stem(path):
    """官方图路径 → 站内图标文件名去掉扩展名。盘上没有就中止：先跑 icons.py --pull。"""
    if not path:
        return ""
    name = icons.file_of(path)
    if not os.path.exists(os.path.join(icons.OUT_DIR, name)):
        markup.die("缺图标 %s（%s），先跑 python3 tools/icons.py --pull" % (name, path))
    return name[: -len(".webp")]


class Build:
    """一次构建的全部中间量。按实体层算，不读任何页面产出。"""

    def __init__(self, facts):
        self.f = facts
        self.plugs = {}
        self.plug_text = {}
        self.plug_site = {}
        self.stats = {}
        self.groups = {}
        self.mw_opts = {}
        self.mark_miss = []
        self.orphans = []

    def text(self, rec, field="name", lang=resolve.ZH):
        return resolve.text(rec, field, lang) or ""

    def say(self, body):
        body, _ = items.rename(body)
        return body

    def site_html(self, t):
        return markup.render_prose(t)

    def kind(self, entry):
        st = self.f.socket_types.get(str(entry.get("socketTypeHash"))) or {}
        return (st.get("derived") or {}).get("kind")

    def plug(self, h):
        h = str(h)
        if h in self.plugs:
            return h
        r = self.f.items[h]
        st = [
            [x["statTypeHash"], x["value"]]
            for x in r.get("investmentStats") or ()
            if not x.get("isConditionallyActive")
        ]
        cd = [
            [x["statTypeHash"], x["value"]]
            for x in r.get("investmentStats") or ()
            if x.get("isConditionallyActive")
        ]
        self.plugs[h] = [
            self.text(r),
            stem(r.get("icon")),
            self.text(r, "itemTypeDisplayName"),
            st,
            cd,
        ]
        desc = self.text(r, "database_details")
        if desc:
            self.plug_text[h] = self.say(desc)
        head_ref = self.f.canonical("item:" + str(h))
        site = self.f.mechanic(head_ref).get("details", "")
        if site:
            self.plug_site[h] = self.site_html(site)
        return h

    def base_name(self, h):
        c = self.f.canonical("item:" + str(h))
        return self.f.name(c) if c.startswith("item:") else self.f.name("item:" + str(h))

    def is_enh(self, h, tiers):
        r = self.f.items[str(h)]
        return self.text(r, "itemTypeDisplayName").startswith("强化") or (
            r["inventory"]["tierType"] == 3 and 2 in tiers
        )

    def cells(self, plugs, where, allow_enh=True):
        groups = collections.OrderedDict()
        for p in dict.fromkeys(plugs):
            groups.setdefault(self.base_name(p), []).append(p)
        out = []
        for name, ps in groups.items():
            tiers = {self.f.items[str(p)]["inventory"]["tierType"] for p in ps}
            base = [p for p in ps if not self.is_enh(p, tiers)]
            enh = [p for p in ps if self.is_enh(p, tiers)]
            if enh and not base:
                self.orphans.append("%s：%s" % (where, name))
            head = (base or enh)[0]
            out.append(
                [
                    int(self.plug(head)),
                    int(self.plug(enh[0])) if allow_enh and enh and base else 0,
                ]
            )
        return out

    def columns(self, h):
        d = (self.f.items[h].get("derived") or {})
        is_tiered = bool(d.get("tierable"))
        is_enh_wpn = bool(d.get("enhanceable"))
        cols, trait = [], 0
        for col in self.f.pool("item:" + str(h)):
            if col.get("gear") or col["kind"] == CATALYST_KIND:
                continue
            role = (
                (self.f.socket_types.get(str(col["type"])) or {}).get("derived") or {}
            ).get("kind")
            if role == "intrinsic" and not col.get("rand"):
                continue
            if col["kind"] == TRAIT:
                trait += 1
                label = "Perk %d" % trait
                role = "trait"
            else:
                label = LABEL.get(col["kind"])
                if not label:
                    markup.die(
                        "%s 有一栏认不出：%s，补进 build-weapons.LABEL"
                        % (h, col["kind"])
                    )
                if role not in ("intrinsic", "origin"):
                    role = "stat"
            plugs = list(col.get("plugs") or ()) or (
                [col["init"]] if col.get("init") else []
            )
            allow_enh = is_tiered or (is_enh_wpn and role == "trait")
            cells = self.cells(plugs, h, allow_enh=allow_enh)
            if cells:
                cols.append([label, role, cells])
        return cols

    def gear(self, h):
        rec = self.f.items[h]
        mw = []
        for en in rec["sockets"]["socketEntries"]:
            if self.kind(en) == "masterwork":
                ps = en.get("reusablePlugSetHash") or en.get("randomizedPlugSetHash")
                mw = list(self.f.plug_sets.get(str(ps)) or ())
                break
        mods = {}
        for col in self.f.pool("item:" + str(h)):
            if col.get("gear") and not col["kind"].startswith(resolve.MASTERWORK_KIND):
                for p in col.get("plugs") or ():
                    pr = self.f.items[str(p)]
                    key = (
                        self.f.name("item:" + str(p)),
                        self.text(pr, "itemTypeDisplayName").startswith("强化"),
                    )
                    if key not in mods:
                        mods[key] = int(self.plug(p))
        return mw, list(mods.values())

    def masterwork(self, h, have):
        rec = self.f.items[h]
        cats = set(rec.get("itemCategoryHashes") or ())
        mw, _ = self.gear(h)
        key = (tuple(mw), SWORD_CAT in cats, BOW_CAT in cats, frozenset(have))
        if key in self.mw_opts:
            return self.mw_opts[key]
        opts = collections.OrderedDict()
        for p in mw:
            name = self.f.name("item:" + str(p))
            if "：" not in name:
                continue
            r = self.f.items[str(p)]
            st = r.get("investmentStats") or []
            main = [x for x in st if not x.get("isConditionallyActive") and x["value"]]
            if not main:
                continue
            sh = main[0]["statTypeHash"]
            if (sh == IMPACT and SWORD_CAT not in cats) or (
                sh == CHARGE and BOW_CAT in cats
            ):
                continue
            if str(sh) not in have:
                continue
            o = opts.setdefault(
                name.split("：", 1)[1], [name.split("：", 1)[1], sh, 0, 0, []]
            )
            cond = [x for x in st if x.get("isConditionallyActive")]
            if name.startswith("大师杰作"):
                if cond and all(x["value"] == 0 for x in cond):
                    o[2] = int(self.plug(p))
                else:
                    o[3] = int(self.plug(p))
            elif main[0]["value"] not in o[4]:
                o[4].append(main[0]["value"])
        for o in opts.values():
            if not o[2]:
                o[2], o[3] = o[3], 0
            o[4].sort()
        self.mw_opts[key] = list(opts.values())
        return self.mw_opts[key]

    def marks(self, h, authors, cols, opts):
        bits = collections.Counter()
        for who, keys in MARK_COLS.items():
            block = authors.get(who) or {}
            for k in keys:
                for name in parts(block.get(k)):
                    got = resolve.perk_key(self.f, ["item:" + str(h)], name)
                    if got is None:
                        continue
                    if not got:
                        self.mark_miss.append("%s %s %s：%s" % (h, who, k, name))
                        continue
                    for p in got:
                        bits[str(p)] |= MARK_BIT[who]
        for col in cols:
            for cell in col[2]:
                got = 0
                for p in cell[:2]:
                    if p:
                        got |= bits[str(p)]
                cell.append(got)
        wants = parts((authors.get("Aegis") or {}).get("masterwork") or "")
        return [o[0] for w in wants for o in opts if o[0].startswith(w)][: len(wants)]

    def stat_group(self, gh):
        gh = str(gh)
        if gh not in self.groups:
            got = []
            for s in self.f.groups[gh].get("scaledStats") or ():
                st = self.f.stats.get(str(s["statHash"]))
                name = self.text(st) if st else ""
                if not name or name in SKIP_STAT:
                    continue
                self.stats[str(s["statHash"])] = [
                    STAT_LABEL.get(name, name),
                    1 if s["displayAsNumeric"] else 0,
                    1 if (st.get("derived") or {}).get("lowerIsBetter") else 0,
                ]
                curve = [
                    v
                    for p in s["displayInterpolation"]
                    for v in (p["value"], p["weight"])
                ]
                got.append(
                    [
                        s["statHash"],
                        s["maximumValue"],
                        curve,
                        1 if s["displayAsNumeric"] else 0,
                    ]
                )
            self.groups[gh] = got
        return self.groups[gh]


def grades(authors):
    out = []
    a = (authors.get("Aegis") or {}).get("tier")
    if a and plain(a).strip():
        out.append(plain(a).strip())
    else:
        out.append("")
    lg = (authors.get("LGpig") or {}).get("tier")
    out.append(" ".join(parts(lg)).replace("：", "") if lg else "")
    return out if any(out) else 0


def rank_of(authors):
    best = UNRATED
    a = plain((authors.get("Aegis") or {}).get("tier") or "").strip()
    if a[:1] in LETTER:
        best = min(best, LETTER[a[:1]])
    for m in re.finditer(
        r"T(\d+(?:\.\d+)?)", plain((authors.get("LGpig") or {}).get("tier") or "")
    ):
        best = min(best, float(m.group(1)))
    return best


def sources_of(f_or_b, h, authors):
    """来源列表：Aegis 写的 > LGpig 写的 > manifest 收藏条目那一句。"""
    for who in ("Aegis", "LGpig"):
        val = (authors.get(who) or {}).get("source") or ""
        if val:
            tags = re.findall(r"\{src\|([^}]*)\}", val)
            res = []
            for t in tags:
                for p in t.split("\\\\"):
                    p = plain(p).strip()
                    if p and p not in res:
                        res.append(p)
            if res:
                return res
            p = plain(val).strip()
            if p and not p.startswith("{"):
                return [p]
    f = getattr(f_or_b, "f", f_or_b)
    got = plain(f.source("item:" + str(h)) or "").strip()
    if got.startswith("来源："):
        got = got[3:].strip()
        return [got] if got else []
    return []


BRICK_ROWS = {
    ("特殊弹药", "霰弹枪"): (7, 2),
    ("特殊弹药", "榴弹发射器"): (23, 2),
    ("特殊弹药", "融合步枪"): (11, 2),
    ("特殊弹药", "狙击枪"): (12, 2),
    ("特殊弹药", "追踪步枪"): (25, 2),
    ("特殊弹药", "偃月"): (33, 2),
    ("特殊弹药", "火箭手枪"): (17, 2),
    ("特殊弹药", "火箭脉冲"): (13, 2),
    ("威能弹药", "刀剑"): (18, 3),
    ("威能弹药", "榴弹发射器"): (23, 3),
    ("威能弹药", "火箭发射器"): (10, 3),
    ("威能弹药", "线性融合步枪"): (22, 3),
    ("威能弹药", "机枪"): (8, 3),
    ("威能弹药", "重型弩箭"): (31, 3),
}
BRICK_PAGE = os.path.join(shell.ROOT, "references", "docs", "ammo.md")
FRAME_FIELDS = (
    "tier",
    "add_score",
    "boss_score",
    "ads_falloff_range",
    "true_rpm",
    "base_reload",
    "typical_mdps",
    "typical_bdps",
    "minor_brick",
    "boss_brick",
    "crit_multi",
)


def brick_table():
    """`(枪型, 弹药) → [常规, 常规+回收利用, 强化, 强化+回收利用]`。

    数值现读弹药生成机制那一页的「弹药块拾取量」表，不在这里抄第二份：那张表是
    实测结果，会随版本改。行名对应表见 BRICK_ROWS，对不上的行当场中止。
    """
    with open(BRICK_PAGE, encoding="utf-8") as fh:
        body = fh.read().split("## 弹药块拾取量", 1)
    if len(body) != 2:
        markup.die("%s 里找不到「弹药块拾取量」一节" % BRICK_PAGE)
    out, lane = {}, ""
    for line in body[1].split("\n"):
        if not line.startswith("|"):
            if line.startswith("##"):
                break
            continue
        spans = markup.cells(line)
        if spans is None:
            continue
        cells = [line[a:b].strip() for a, b in spans]
        head = markup.text_of(markup.inline(cells[0]), collapse=True).strip("= ")
        if len(cells) == 1:
            lane = head or lane
            continue
        if head in ("武器", "---") or set(head) <= {"-"}:
            continue
        key = BRICK_ROWS.get((lane, head))
        if key is None:
            markup.die(
                "弹药块拾取量表里「%s · %s」没有对应的枪型，补进 BRICK_ROWS"
                % (lane, head)
            )
        out["%d,%d" % key] = [
            markup.text_of(markup.inline(c), collapse=True).replace(
                markup.CELL_BREAK, " "
            )
            for c in cells[1:]
        ]
    return out


SCOPE_KEYS = frozenset(
    {"itemSubType", "defaultDamageType", "tierType", "archetype", "precision"}
)


def precise_types():
    """`(能打精准伤害的枪型, 武器框架页上有的枪型)`，枪型是 itemSubType。

    按武器框架页那一列精准倍率（crit_multi）认：融合步枪、榴弹发射器、偃月、火箭
    发射器、刀剑五类整列留空，其余枪型每一行都有。同一枪型有的行有、有的行空即
    中止：那是表里缺了数，不是这类枪有一半打不出精准。
    """
    got = collections.defaultdict(set)
    for row in rows.frame_rows().values():
        got[row["itemSubType"]].add(row.get("crit_multi") is not None)
    mixed = sorted(k for k, v in got.items() if len(v) > 1)
    if mixed:
        markup.die("武器框架页上枪型 %s 的精准倍率有的行写了、有的行空着" % mixed)
    return {k for k, v in got.items() if True in v}, set(got)


def traits_of(F, h, r, precise):
    """一把武器在 weapon-meta.weapons 那几个键上的值。"""
    d = r.get("derived") or {}
    own = F.mechanic("item:" + str(h)).get("precision")
    if own is not None and not isinstance(own, bool):
        markup.die(
            "%s 的 precision 只能写 true 或 false，现在是 %r"
            % (resolve.text(r), own)
        )
    arch = d.get("archetype")
    arch_ref = (arch if isinstance(arch, str) and ":" in arch else "item:%s" % arch) if arch else ""
    return {
        "itemSubType": r["itemSubType"],
        "defaultDamageType": r["defaultDamageType"],
        "tierType": r["inventory"]["tierType"],
        "archetype": F.name(arch_ref) if arch_ref else "",
        "precision": r["itemSubType"] in precise if own is None else own,
    }


def fits(scope, w):
    """weapon-meta.weapons 上写的每个键都要对上才算能用：极寒凝视写着冰影与精准，冰影刀剑
    不算。一个键写几个值是其一即可（远距填装：狙击枪或弓）。"""
    return all(w[k] is v if k == "precision" else w[k] in v for k, v in scope.items())


def artifact_mods(F):
    """写了 weapon-meta.weapons 的神器模组：`(模组表, 神器表, {主键: 适用范围})`。

    模组表一枚一行 `[名字, 图标, [[神器下标, 档位]…], 通用, 说明 HTML, 适用范围]`，
    神器表 `[[神器名, 锚点]…]`，顺序照神器模组页。`weapon-meta.weapons` 写成 `{}` 的是
    通用：任何武器都触发得了（「武器击杀」那一类）。适用范围里的框架换成名字，
    与 traits_of() 同一种比法。

    名字、图标、归属与说明现读神器模组页的索引：同一枚模组可以挂在几件神器上（群敌
    飞梭在好奇之器与废墟石板上是同一个 hash）；图标由那一页源稿的「图标」行定，可以与记录上的官方图不同（乘胜追击）；
    说明用那一页渲染好的一份，那一页的方言不开富文本（见 AGENTS.md），这里再渲染一遍
    会各渲各的。
    """
    import pagedex

    arts, art_at, mods, at = [], {}, [], {}
    for e in pagedex.must_read("artifact-mods")["entries"]:
        raw_key = str(e["keys"][0])
        key = raw_key.partition(":")[2] if ":" in raw_key else raw_key
        key_ref = raw_key if ":" in raw_key else "item:" + raw_key
        scope = F.weapon_meta(key_ref).get("weapons")
        if scope is None:
            continue
        art = vocab.bare_kind(e["kind"])
        if art not in art_at:
            art_at[art] = len(arts)
            arts.append([art, e["anchor"]])
        if key not in at:
            icon = os.path.normpath(e["icon"])
            if not (icon.startswith("assets/icons/") and icon.endswith(".webp")):
                markup.die(
                    "神器模组页上 %s 的图标不在站内图库里：%s" % (key, e["icon"])
                )
            names = {}
            for h in scope.get("archetype") or ():
                h_ref = h if isinstance(h, str) and ":" in h else "item:%s" % h
                names[h] = F.name(h_ref)
                if not names[h]:
                    markup.die("%s 的 weapon-meta.weapons 写的框架 %s 库里没有名字" % (key, h))
            at[key] = len(mods)
            mods.append(
                [
                    e["name"],
                    os.path.basename(icon)[: -len(".webp")],
                    [],
                    1 if scope == {} else 0,
                    e["desc"].strip(),
                    dict(scope, archetype=sorted(set(names.values())))
                    if names
                    else scope,
                ]
            )
        mods[at[key]][2].append([art_at[art], int(e["pos"].split(",")[1])])
    for ref, wm in F.armory["weapon-meta"].items():
        if "weapons" not in wm:
            continue
        h = ref.partition(":")[2] if ":" in ref else ref
        if h not in at:
            markup.die("%s 写了 weapons，神器模组页上却没有这一枚" % h)
        bad = set(wm["weapons"]) - SCOPE_KEYS
        if bad:
            markup.die(
                "%s 的 weapons 有认不出的键 %s，补进 SCOPE_KEYS"
                % (h, sorted(bad))
            )
    return mods, arts, {key: mods[k][5] for key, k in at.items()}


def set_author(authors):
    """套装效果上的作者评语：`[[作者, [], [段落 HTML…]], …]`。"""
    out = []
    for who in ("Aegis", "LGpig"):
        got = (authors.get(who) or {}).get("notes")
        if got and got.strip():
            out.append(
                [
                    who,
                    [],
                    [markup.inline(got.replace(markup.CELL_BREAK, "<br>"), rich=True)],
                ]
            )
    return out


def set_rows(b, htmls):
    """56 套护甲套装：索引行与详情正文。

    一套两条效果（2 件与 4 件），效果各是一枚 SandboxPerk，实测与作者评语写在它
    身上。图取效果自己的官方图——套装本身在库里没有图。

    主键写成 `set:<hash>`，与站内别处对套装的寻址同一种（配装源稿也是这一种），
    「用过它的配装」因此查得到。
    """
    import pagedex

    art = {}
    for e in pagedex.must_read("armor-sets")["entries"]:
        for key in e["keys"]:
            if e["icon"]:
                art.setdefault((str(key), e["kind"]), "../" + e["icon"])
    rows_, texts = [], []
    order = sorted(
        b.f.sets.items(),
        key=lambda kv: (
            b.f.mechanic("set:%s" % kv[0]).get("source")
            or b.f.mechanic("set:%s" % kv[0]).get("kind", ""),
            b.text(kv[1]),
        ),
    )
    for h, rec in order:
        sm = b.f.mechanic("set:%s" % h)
        effects, detail = [], []
        for one in rec.get("setPerks") or ():
            pref = one["perk"]
            ph = pref[5:] if isinstance(pref, str) and pref.startswith("perk:") else str(pref[1])
            pk = b.f.perks.get(ph) or {}
            pm = b.f.mechanic("perk:" + ph)
            icon = art.get(("set:%s" % h, "%d 件" % one["requiredSetCount"]), "")
            pname = b.text(pk)
            effects.append([pname, one["requiredSetCount"], icon])
            detail.append(
                [
                    pname,
                    one["requiredSetCount"],
                    icon,
                    htmls.of(b.site_html(pm.get("details", "")))
                    if pm.get("details")
                    else -1,
                    b.say(b.text(pk, "database_details")),
                    set_author(rows.authors_of("perk:" + ph)),
                ]
            )
        rows_.append(
            [
                "set:%s" % h,
                b.text(rec),
                resolve.text(rec, "name", "en") or "",
                sm.get("source", ""),
                sm.get("kind", ""),
                sm.get("season", ""),
                sm.get("tags", ""),
                effects,
            ]
        )
        texts.append(detail)
    return rows_, texts


def builds_by_key():
    """读取 convert-build.py 产出的 data/index/builds-catalog.json，返回 ({主键: [配装下标…]}, catalog_ver)。"""
    path = os.path.join(shell.ROOT, "data", "index", "builds-catalog.json")
    if not os.path.isfile(path):
        markup.die("找不到 data/index/builds-catalog.json，先跑一次 convert-build.py")
    with open(path, encoding="utf-8") as f:
        cat = json.load(f)
    by_key = cat.get("byKey")
    ver = cat.get("ver")
    if not isinstance(by_key, dict) or not ver:
        markup.die("data/index/builds-catalog.json 缺少 byKey 或 ver，先重跑 convert-build.py")
    return by_key, ver


def rank_key_of(authors):
    ranks = []
    a = plain((authors.get("Aegis") or {}).get("tier") or "").strip()
    if a[:1] in LETTER:
        ranks.append(float(LETTER[a[:1]]))
    for m in re.finditer(
        r"T(\d+(?:\.\d+)?)", plain((authors.get("LGpig") or {}).get("tier") or "")
    ):
        ranks.append(float(m.group(1)))
    ranks.sort()
    ranks.append(float(UNRATED))
    return tuple(ranks)


def rolls_of(F, h):
    """挂在这件装备的组合记录上的评级，好的在前。

    故我在的评级不在本体名下：一条评级说的是「哪一枚固有配哪一种框架」，所以写在
    组合记录上（`kind: 组合`，`members` 第一位是装备本身）。本体那一行因此没有评级，
    要把这几条搬回来才看得见。
    """
    out = []
    for mk, rec in F.minted.items():
        got = [str(m) for m in rec.get("members") or ()]
        if rec.get("kind") != "combo" or not got or got[0] != "item:" + str(h):
            continue
        au = rows.authors_of(mk)
        if any(au.values()):
            out.append({"parts": got[1:], "au": au})
    out.sort(key=lambda r: (rank_key_of(r["au"]), tuple(r["parts"])))
    return out


def tier_pairs(raw):
    """评级那一格 → [[维度, 档位]…]。

    小棒猪给异域按标签维度分档，一格里写着「高难：T0.5\\\\输出：T1」。拼成一行
    「高难T0.5 输出T1」交给页面，26px 的窄栏会从「高」「难」之间断开，读者也看不出
    哪一档属于哪个维度。没写维度的（「T0」「特殊用途」，314 条里 232 条）维度留空。
    """
    out = []
    for seg in parts(raw):
        dim, sep, tier = seg.partition("：")
        out.append([dim, tier] if sep else ["", dim])
    return out


def one_author_block(b, who, au, parts_=None):
    """一位作者一块：[作者, [[维度, 档位]…], [段落 HTML…]]，组合的那几块多一位成员图标。"""
    if who == "Aegis":
        texts = [au.get("note")]
        grade = tier_pairs(au.get("tier") or "")
    else:
        texts = [
            au.get(k)
            for k in (
                "tier_reason",
                "notes",
                "reason_1",
                "reason_2",
                "reason_3",
            )
        ]
        grade = tier_pairs(au.get("tier") or au.get("role") or "")
    paras = [
        markup.inline(t.replace(markup.CELL_BREAK, "<br>"), rich=True)
        for t in texts
        if t and t.strip()
    ]
    if not (grade or paras):
        return None
    block = [who, grade, paras]
    if parts_:
        block.append(
            [[b.f.name(m), stem((b.f.at(m) or {}).get("icon"))] for m in parts_]
        )
    return block


def author_blocks(b, authors, rolls=()):
    """作者评语：[[作者, [[维度, 档位]…], [段落 HTML…], [[成员名, 图标]…]], …]。
    末一位只有组合有。"""
    out = [
        one_author_block(b, who, authors[who])
        for who in ("Aegis", "LGpig")
        if authors.get(who)
    ]
    for roll in rolls:
        out += [
            one_author_block(b, who, roll["au"][who], roll["parts"])
            for who in ("Aegis", "LGpig")
            if roll["au"].get(who)
        ]
    return [x for x in out if x]


def exotic_block(b, h):
    """异域的站内详情：[[名字, 图标]…] 与正文 HTML。与异域武器、异域护甲两页那一格
    是同一份正文，取法只在 rows.py 一处。"""
    h_ref = h if isinstance(h, str) and ":" in h else "item:%s" % h
    got = rows.exotic_perks(h_ref)
    of = {n: i for i, group in enumerate(got.picks) for n in group}
    chips = [
        [n, stem((b.f.at(got.icons[n]) or {}).get("icon"))]
        + ([of[n]] if n in of else [])
        for n in got.names
    ]
    text = rows.exotic_text(h_ref, b.f.mechanic(h_ref).get("details", ""))
    return [chips, b.site_html(text)] if text else [chips, ""]


def quick_types(wrows, types):
    """快速检索枪型：[名字, 图标, itemSubType, 多数弹药, 槽位限定]。

    组内顺序现读武器框架页；弹药按代表卡片计数，不让专家／全息副本多算。
    榴弹按槽位拆成两项，其他跨弹药枪型仍只占一项。
    """
    facets = {}
    by_sub = {}
    for sub, (name, icon) in types.items():
        if sub == 23:
            entries = [
                ["后膛榴弹发射器", "grenade_launcher-field_forged", sub, 0, [0, 1]],
                ["弹鼓榴弹发射器", "grenade_launcher", sub, 0, [2]],
            ]
        else:
            entries = [[name, icon, sub, 0, None]]
        by_sub[sub] = entries
        for entry in entries:
            facets[entry[0]] = entry

    counts = {name: collections.Counter() for name in facets}
    for i, row in enumerate(wrows):
        if row[15] != i:
            continue
        for entry in by_sub[row[2]]:
            if entry[4] is None or row[5] in entry[4]:
                counts[entry[0]][row[4]] += 1
    for name, entry in facets.items():
        entry[3] = max(AMMO, key=lambda a: (counts[name][a], -a))

    path = shell.source_path("weapon-frames")
    if path is None:
        markup.die("找不到武器框架页源稿")
    with open(path, encoding="utf-8") as fh:
        body = fh.read().split("## 全部框架", 1)
    if len(body) != 2:
        markup.die("武器框架页里找不到「全部框架」一节")
    aliases = {
        "冲锋枪": "微型冲锋枪",
        "弓箭": "战斗弓箭",
        "后膛榴弹": "后膛榴弹发射器",
        "弹鼓榴弹": "弹鼓榴弹发射器",
    }
    order = {}
    for line in body[1].splitlines():
        if line.startswith("##"):
            break
        spans = markup.cells(line)
        if spans is None or len(spans) < 2:
            continue
        a, b = spans[0]
        name = line[a:b].strip()
        if not name or name == "武器" or set(name) <= {"-"}:
            continue
        name = aliases.get(name, name)
        if name not in facets:
            markup.die("武器框架页枪型「%s」没有对应的快速检索项" % name)
        order.setdefault(name, len(order))
    missing = facets.keys() - order.keys()
    if missing:
        markup.die("武器框架页缺少快速检索枪型：%s" % "、".join(sorted(missing)))
    return sorted(facets.values(), key=lambda entry: (entry[3], order[entry[0]]))


def _intern_sources(srcs, sources, source_idx):
    src_ids = []
    for s in srcs:
        if s not in source_idx:
            source_idx[s] = len(sources)
            sources.append(s)
        src_ids.append(source_idx[s])
    return src_ids[0] if len(src_ids) == 1 else (src_ids if len(src_ids) > 1 else -1)


def build_weapons(b, F, sources, source_idx):
    weapons = {h: r for h, r in F.items.items() if r.get("itemType") == 3}
    info = {}
    for h, r in weapons.items():
        name = b.text(r)
        adept = bool(r.get("isAdept"))
        d = r.get("derived") or {}
        cols = b.columns(h)
        info[h] = {
            "name": name,
            "stripped": ADEPT_TAIL.sub("", name) if adept else name,
            "season": d.get("season") or 0,
            "adept": adept,
            "holo": bool(r.get("isHolofoil")),
            "cols": cols,
            "authors": rows.authors_of("item:" + str(h)),
            "rolls": rolls_of(F, h),
            "cells": sum(len(c[2]) for c in cols),
        }

    groups = collections.defaultdict(list)
    for h, x in info.items():
        groups[(x["stripped"], x["season"], weapons[h]["inventory"]["tierType"])].append(h)
    rep_of = {}
    reps = []
    for members in groups.values():
        plain_m = [
            h for h in members if not info[h]["adept"] and not info[h]["holo"]
        ] or members
        ordered_plain = sorted(
            plain_m,
            key=lambda h: (
                info[h]["cells"],
                bool(weapons[h].get("collectibleHash")),
                weapons[h]["index"],
            ),
            reverse=True,
        )
        rep = ordered_plain[0]
        merged = {}
        for h in members:
            for k, v in info[h]["authors"].items():
                merged.setdefault(k, v)
        for h in members:
            info[h]["group_authors"] = merged
            info[h]["rated"] = merged or (
                info[h]["rolls"][0]["au"] if info[h]["rolls"] else {}
            )
            rep_of[h] = rep
        reps.append(rep)
        covered = {
            b.base_name(c[0]) for col in info[rep]["cols"] for c in col[2]
        }
        for h in ordered_plain[1:]:
            if info[h]["adept"] or info[h]["holo"]:
                continue
            perks = {
                b.base_name(c[0]) for col in info[h]["cols"] for c in col[2]
            }
            if perks - covered:
                rep_of[h] = h
                reps.append(h)
                covered |= perks
    reps.sort(
        key=lambda h: (
            rank_of(info[h]["rated"]),
            weapons[h]["inventory"]["tierType"] != 6,
            -len(info[h]["rated"]),
            weapons[h]["itemSubType"],
            -info[h]["season"],
            info[h]["name"],
            -info[h]["cells"],
            -weapons[h]["index"],
        )
    )
    others = sorted(
        (h for h in weapons if rep_of[h] != h),
        key=lambda h: (reps.index(rep_of[h]), info[h]["adept"], info[h]["holo"]),
    )
    order = reps + others
    row_of = {h: i for i, h in enumerate(order)}

    fams = collections.defaultdict(list)
    for h in order:
        fams[info[h]["stripped"]].append(h)
    fam_list, fam_of = [], {}
    for _, members in fams.items():
        members.sort(
            key=lambda h: (
                -info[h]["season"],
                info[h]["adept"],
                info[h]["holo"],
                -weapons[h]["index"],
            )
        )
        for h in members:
            fam_of[h] = len(fam_list)
        fam_list.append([row_of[h] for h in members])

    frames, frame_idx = [], {}
    wrows, wpool, wtext_fl, wauthors, xs, cats_text, cats_info = [], {}, {}, {}, {}, {}, {}
    elements = set()
    amods, arts, _ = artifact_mods(F)
    precise, typed = precise_types()
    for h in order:
        r = weapons[h]
        x = info[h]
        d = r.get("derived") or {}
        if r["itemSubType"] not in typed:
            markup.die(
                "%s 的枪型 %d 在武器框架页上一行都没有，认不出它能不能打精准"
                % (h, r["itemSubType"])
            )
        traits = traits_of(F, h, r, precise)
        own = [k for k, m in enumerate(amods) if not m[3] and fits(m[5], traits)]
        fr_h = str(d["archetype"])
        if fr_h not in frame_idx:
            fr = F.items[fr_h]
            frame_idx[fr_h] = len(frames)
            frames.append(
                [
                    b.text(fr),
                    stem(fr.get("icon")),
                    (fr.get("derived") or {}).get("rate") or {},
                    int(b.plug(fr_h)),
                ]
            )
        authors = x.get("group_authors") or x["authors"]
        src_val = _intern_sources(sources_of(b, h, authors), sources, source_idx)
        b.stat_group(r["stats"]["statGroupHash"])
        have = {str(s[0]) for s in b.groups[str(r["stats"]["statGroupHash"])]}
        opts = b.masterwork(h, have)
        rec_mw = b.marks(h, authors, x["cols"], opts)
        _, mods = b.gear(h)
        tiered = bool(d.get("tierable"))
        enhanceable = bool(d.get("enhanceable"))
        seasons = {info[m]["season"] for m in fams[x["stripped"]]}
        flags = (
            1 * x["adept"]
            | 2 * x["holo"]
            | 4 * bool(d.get("craftable"))
            | 8 * tiered
            | 16 * bool(opts)
            | 32 * enhanceable
            | 64 * (len(seasons) > 1)
        )
        elements.add(r["defaultDamageType"])
        wrows.append(
            [
                h,
                x["name"],
                r["itemSubType"],
                r["defaultDamageType"],
                r["equippingBlock"]["ammoType"],
                list(markup.WEAPON_SLOTS).index(r["inventory"]["bucketTypeHash"]),
                d.get("breakerType") or 0,
                x["season"],
                r["inventory"]["tierType"],
                flags,
                stem(r.get("icon")),
                stem(r.get("iconWatermark")),
                frame_idx[fr_h],
                src_val,
                grades(x["rated"]) if rep_of[h] == h else 0,
                row_of[rep_of[h]],
                fam_of[h],
                resolve.text(r, lang="en") or "",
            ]
        )
        base = collections.Counter()
        present = []
        for s in r.get("investmentStats") or ():
            if s["statTypeHash"] not in present:
                present.append(s["statTypeHash"])
            if not s.get("isConditionallyActive"):
                base[s["statTypeHash"]] += s["value"]
        raw_cats = list(d.get("catalyst") or ())
        cat_effs = {}
        for c in raw_cats:
            effs = [
                F.perks[str(p["perkHash"])]
                for p in F.items[str(c)].get("perks") or ()
                if (F.perks.get(str(p["perkHash"])) or {}).get("isDisplayable")
            ]
            rows_e = []
            for e in effs:
                ic_stem = os.path.splitext(e.get("icon") or "")[0]
                has_ic = bool(
                    ic_stem
                    and os.path.exists(
                        os.path.join(shell.SITE, "assets", "icons", ic_stem + ".webp")
                    )
                )
                entry = [b.text(e), b.say(b.text(e, "database_details"))]
                if has_ic:
                    entry.append(ic_stem + ".webp")
                rows_e.append(entry)
            cat_effs[str(c)] = rows_e
        if len(raw_cats) > 1 and any(cat_effs[str(c)] for c in raw_cats):
            raw_cats = [c for c in raw_cats if cat_effs[str(c)]]
        dedup_cats, seen_cat_sig = [], set()
        for c in raw_cats:
            cr = F.items[str(c)]
            st_sig = tuple(
                sorted(
                    (s["statTypeHash"], s["value"], bool(s.get("isConditionallyActive")))
                    for s in (cr.get("investmentStats") or ())
                )
            )
            sig = (b.text(cr), tuple(tuple(x) for x in cat_effs[str(c)]), st_sig)
            if sig in seen_cat_sig:
                continue
            seen_cat_sig.add(sig)
            dedup_cats.append(c)
        catalysts = [int(b.plug(c)) for c in dedup_cats]
        for c in dedup_cats:
            cats_text[str(c)] = cat_effs[str(c)]
        ci = d.get("catalystInfo")
        if ci and (ci.get("source") or ci.get("progress")):
            cats_info[h] = [ci.get("source") or "", ci.get("progress") or ""]
        wpool[h] = [
            str(r["stats"]["statGroupHash"]),
            [[k, base[k]] for k in present],
            x["cols"],
            [1 if tiered else 0, rec_mw, opts],
            [int(m) for m in mods],
            catalysts,
            rows.frame_row(r),
            own,
        ]
        flavor = b.text(r, "flavorText")
        if flavor:
            wtext_fl[h] = flavor
        if rep_of[h] == h:
            blocks = author_blocks(b, authors, x["rolls"])
            if blocks:
                wauthors[h] = blocks
        if r["inventory"]["tierType"] == 6:
            xs[h] = exotic_block(b, h)

    return {
        "weapons": weapons,
        "order": order,
        "reps": reps,
        "rep_of": rep_of,
        "fam_list": fam_list,
        "frames": frames,
        "elements": elements,
        "amods": amods,
        "arts": arts,
        "wrows": wrows,
        "wpool": wpool,
        "wtext_fl": wtext_fl,
        "wauthors": wauthors,
        "xs": xs,
        "cats_text": cats_text,
        "cats_info": cats_info,
    }


def build_armor(b, F, sources, source_idx, xs):
    armor = {h: r for h, r in F.items.items() if r.get("itemType") == 2}
    agroups = collections.defaultdict(list)
    for h, r in armor.items():
        agroups[(b.text(r), (r.get("derived") or {}).get("season") or 0)].append(h)
    group_refs = collections.defaultdict(list)
    for gk, grecord in F.entities.items():
        if grecord.get("kind") == "group":
            for m in grecord.get("members") or ():
                group_refs[str(m)].append(gk)
    arep_of, areps, aauth = {}, [], {}
    for members in agroups.values():
        rep = max(
            members,
            key=lambda h: (bool(armor[h].get("collectibleHash")), armor[h]["index"]),
        )
        merged = {}
        for h in members:
            for k, v in (
                rows.authors_of("item:" + str(h))
            ).items():
                merged.setdefault(k, v)
            for gk in group_refs.get("item:" + str(h), ()):
                for k, v in rows.authors_of(gk).items():
                    merged.setdefault(k, v)
        aauth[rep] = merged
        for h in members:
            arep_of[h] = rep
        areps.append(rep)
    areps.sort(
        key=lambda h: (
            armor[h]["classType"],
            markup.ARMOR_PARTS.index(markup.ARMOR_PART_BY_BUCKET[armor[h]["inventory"]["bucketTypeHash"]]),
            -((armor[h].get("derived") or {}).get("season") or 0),
            b.text(armor[h]),
        )
    )
    aorder = areps + sorted(
        (h for h in armor if arep_of[h] != h), key=lambda h: areps.index(arep_of[h])
    )
    arow_of = {h: i for i, h in enumerate(aorder)}
    afams = collections.defaultdict(list)
    for h in aorder:
        afams[b.text(armor[h])].append(h)
    afam_list, afam_of = [], {}
    for members in afams.values():
        members.sort(
            key=lambda h: (
                -((armor[h].get("derived") or {}).get("season") or 0),
                -armor[h]["index"],
            )
        )
        for h in members:
            afam_of[h] = len(afam_list)
        afam_list.append([arow_of[h] for h in members])
    arows, aperks, atext_fl, aauthors = [], {}, {}, {}
    for h in aorder:
        r = armor[h]
        authors = aauth.get(arep_of[h]) or {}
        lg = authors.get("LGpig") or {}
        src_val = _intern_sources(sources_of(F, h, authors), sources, source_idx)
        names = rows.exotic_perks("item:" + str(h)).names
        perks = []
        for n, k in names.items():
            pr = F.at(k) or {}
            perks.append(
                [
                    n.lstrip("↑"),
                    stem(pr.get("icon")) if not k.startswith("perk:") else "",
                    b.say(b.text(pr, "database_details")),
                ]
            )
        aperks[h] = perks
        role = " ".join(parts(lg.get("role"))) if lg.get("role") else ""
        arows.append(
            [
                h,
                b.text(r),
                markup.ARMOR_PARTS.index(markup.ARMOR_PART_BY_BUCKET[r["inventory"]["bucketTypeHash"]]),
                r["classType"],
                (r.get("derived") or {}).get("season") or 0,
                stem(r.get("icon")),
                stem(r.get("iconWatermark")),
                "、".join(p[0] for p in perks),
                role if arep_of[h] == h else "",
                src_val,
                arow_of[arep_of[h]],
                afam_of[h],
                resolve.text(r, lang="en") or "",
            ]
        )
        flavor = b.text(r, "flavorText")
        if flavor:
            atext_fl[h] = flavor
        if arep_of[h] == h:
            blocks = author_blocks(b, authors)
            if blocks:
                aauthors[h] = blocks
        xs[h] = exotic_block(b, h)

    return {
        "armor": armor,
        "aorder": aorder,
        "areps": areps,
        "arep_of": arep_of,
        "afam_list": afam_list,
        "arows": arows,
        "aperks": aperks,
        "atext_fl": atext_fl,
        "aauthors": aauthors,
    }


def encode_pool(b, w_data, en_w, en_a):
    pidx = {h: i for i, h in enumerate(b.plugs)}
    sidx = {h: i for i, h in enumerate(b.stats)}

    def stat_pairs(pairs):
        return [[sidx[str(k)], v] for k, v in pairs if str(k) in sidx]

    ptypes, labels = Table(), Table()
    plist = [
        [int(h), v[0], v[1], ptypes.of(v[2]), stat_pairs(v[3]), stat_pairs(v[4])]
        for h, v in b.plugs.items()
    ]
    groups = {
        gh: [[sidx[str(x[0])]] + x[1:] for x in rows_] for gh, rows_ in b.groups.items()
    }
    cell_lists, mw_lists, mod_lists = Table(), Table(), Table()
    role_code = {"stat": 0, "trait": 1, "origin": 2, "intrinsic": 3}
    wp = []
    frame_rows, art_lists = Table(), Table()
    wpool = w_data["wpool"]
    for h in w_data["order"]:
        group, base, cols, (tiered, rec, opts), mods, cats, frame, own = wpool[h]
        enc_cols, bits = [], []
        for label, role, cells in cols:
            lst = [[pidx[str(c[0])], pidx[str(c[1])] if c[1] else -1] for c in cells]
            enc_cols.append([labels.of(label), role_code[role], cell_lists.of(lst)])
            bits += [[pidx[str(c[0])], c[2]] for c in cells if c[2]]
        enc_opts = [
            [
                o[0],
                sidx[str(o[1])],
                pidx[str(o[2])],
                pidx[str(o[3])] if o[3] else -1,
                o[4],
            ]
            for o in opts
        ]
        have = dict(base)
        base = [have.get(x[0]) for x in b.groups[group]]
        wp.append(
            [
                group,
                base,
                enc_cols,
                bits,
                tiered,
                rec,
                mw_lists.of(enc_opts) if opts else -1,
                mod_lists.of([pidx[str(m)] for m in mods]) if mods else -1,
                [pidx[str(c)] for c in cats],
                frame_rows.of([frame.get(k) for k in FRAME_FIELDS]) if frame else -1,
                art_lists.of(own) if own else -1,
            ]
        )
    fx = {}
    for h in b.plugs:
        spec = b.f.perk_fx("item:" + str(h))
        if spec:
            fx[h] = {
                (k[5:] if isinstance(k, str) and k.startswith("stat:") else k): v
                for k, v in spec.items()
            }
    pool = {
        "s": [[int(h)] + v for h, v in b.stats.items()],
        "g": groups,
        "p": plist,
        "pt": ptypes.items,
        "lb": labels.items,
        "L": cell_lists.items,
        "M": mw_lists.items,
        "D": mod_lists.items,
        "w": wp,
        "fr2": frame_rows.items,
        "brick": brick_table(),
        "am": [m[:4] for m in w_data["amods"]],
        "an": w_data["arts"],
        "AM": art_lists.items,
        "en": en_w,
        "aen": en_a,
        "fx": fx,
    }
    return pool, pidx


def encode_text(b, w_data, a_data, pidx):
    order = w_data["order"]
    aorder = a_data["aorder"]
    rep_of = w_data["rep_of"]
    arep_of = a_data["arep_of"]
    xs = w_data["xs"]
    htmls, flavors = Table(), Table()
    wrow = {h: i for i, h in enumerate(order)}
    arow = {h: i for i, h in enumerate(aorder)}
    text = {
        "pd": [b.plug_text.get(h, "") for h in b.plugs],
        "ps": [htmls.of(b.plug_site[h]) if h in b.plug_site else -1 for h in b.plugs],
        "fw": [flavors.of(w_data["wtext_fl"][h]) if h in w_data["wtext_fl"] else -1 for h in order],
        "fa": [flavors.of(a_data["atext_fl"][h]) if h in a_data["atext_fl"] else -1 for h in aorder],
        "au": {wrow[h]: v for h, v in w_data["wauthors"].items()},
        "aau": {arow[h]: v for h, v in a_data["aauthors"].items()},
        "xs": {wrow[h]: v for h, v in xs.items() if h in wrow and rep_of[h] == h},
        "axs": {arow[h]: v for h, v in xs.items() if h in arow and arep_of[h] == h},
        "cp": {pidx[h]: v for h, v in w_data["cats_text"].items()},
        "ci": {wrow[h]: v for h, v in w_data["cats_info"].items() if h in wrow},
        "ap": {arow[h]: v for h, v in a_data["aperks"].items() if arep_of[h] == h},
        "amd": [htmls.of(m[4]) if m[4] else -1 for m in w_data["amods"]],
    }
    pvps = {}
    for h in b.plugs:
        c = b.f.canonical("item:" + str(h))
        raw = b.f.pvp_summary(c)
        if raw:
            enh = b.f.is_enhanced("item:" + str(h))
            pvps[h] = re.sub(
                r"\[\[([^|\]]+)\|([^\]]+)\]\]",
                lambda m: m.group(2 if enh else 1),
                raw,
            )
    text["pvps"] = pvps
    srows, stexts = set_rows(b, htmls)
    text["st"] = stexts
    text["H"] = htmls.items
    text["FL"] = flavors.items
    live = set(order) | set(aorder) | {r[0] for r in srows}
    by_key, bdv = builds_by_key()
    text["bd"] = {h: v for h, v in by_key.items() if h in live}
    text["bdv"] = bdv
    return text, srows


def collect_site_fx_issues(pool, facts):
    pool_hashes = {str(p[0]) for p in pool["p"]}
    live_hashes = set(pool_hashes)
    for h in pool_hashes:
        c = facts.canonical("item:" + h)
        if c.startswith("item:"):
            live_hashes.add(c[5:])
    bad, stale = [], []
    for ref, spec in facts.armory["perk-fx"].items():
        h = ref.partition(":")[2] if ":" in ref else ref
        if not isinstance(spec, dict) or not spec:
            bad.append(h)
        if h not in live_hashes:
            stale.append(h)
    return sorted(bad), sorted(stale)


def variant_tags(b, F, w_data, a_data):
    """同名同季武器与多版本异域护甲的事实区分标签：{w: {hash: tag}, a: {hash: tag}}。"""
    w_tags = {}
    wpool = w_data["wpool"]
    w_groups = collections.defaultdict(list)
    for r in w_data["wrows"]:
        w_groups[(r[1], r[7], bool(r[9] & 2), r[8])].append(r)
    for members in w_groups.values():
        if len(members) < 2:
            continue
        crafts = {bool(r[9] & 4) for r in members}
        if len(crafts) > 1:
            for r in members:
                w_tags[r[0]] = "可锻造" if (r[9] & 4) else "非锻造"
            continue
        origs = {}
        all_perks = {}
        for r in members:
            h = r[0]
            o_set, p_set = set(), set()
            for col in wpool[h][2]:
                for cell in col[2]:
                    nm = b.base_name(cell[0])
                    p_set.add(nm)
                    if col[1] == "origin":
                        o_set.add(nm)
            origs[h] = o_set
            all_perks[h] = p_set
        has_empty = any(not all_perks[r[0]] for r in members)
        has_full = any(all_perks[r[0]] for r in members)
        if has_empty and has_full:
            for r in members:
                w_tags[r[0]] = "任务版" if not all_perks[r[0]] else "常规"
            continue
        common_o = set.intersection(*origs.values())
        if any(origs[r[0]] - common_o for r in members):
            for r in members:
                diff = sorted(origs[r[0]] - common_o)
                w_tags[r[0]] = diff[0] if diff else "常规"
            continue
        common_p = set.intersection(*all_perks.values())
        if any(all_perks[r[0]] - common_p for r in members):
            for r in members:
                diff = sorted(all_perks[r[0]] - common_p)
                w_tags[r[0]] = ("含" + diff[0]) if diff else "常规"

    a_tags = {}
    armor = a_data["armor"]
    arows = a_data["arows"]
    for fam in a_data["afam_list"]:
        if len(fam) < 2:
            continue
        for idx in fam:
            h = arows[idx][0]
            cats = set()
            for en in (armor[h].get("sockets") or {}).get("socketEntries") or ():
                st = F.socket_types.get(str(en.get("socketTypeHash"))) or {}
                for pw in st.get("plugWhitelist") or ():
                    cats.add(pw.get("categoryIdentifier", ""))
            if (
                "armor_archetypes" in cats
                or "core.gear_systems.armor_tiering.plugs.tuning.mods" in cats
            ):
                a_tags[h] = "护甲 3.0"
            elif (
                "enhancements.artifice.exotic" in cats
                or "enhancements.v2_general" in cats
            ):
                a_tags[h] = "护甲 2.0"
            else:
                a_tags[h] = "护甲 1.0"
    return {"w": w_tags, "a": a_tags}


def build(facts):
    """{相对路径: 文本}。纯函数：测试与 main() 共用。"""
    b = Build(facts)
    F = facts
    with open(TYPE_ICONS, encoding="utf-8") as f:
        glyphs = json.load(f)

    sources, source_idx = [], {}
    w_data = build_weapons(b, F, sources, source_idx)
    a_data = build_armor(b, F, sources, source_idx, w_data["xs"])

    weapons = w_data["weapons"]
    wrows = w_data["wrows"]
    arows = a_data["arows"]
    types = {}
    for _, r in weapons.items():
        types.setdefault(
            r["itemSubType"],
            [b.text(r, "itemTypeDisplayName"), GLYPH[r["itemSubType"]]],
        )
    watermarks = Table()
    en_w, en_a = [], []
    for row in wrows:
        row[11] = watermarks.of(row[11]) if row[11] else -1
        en = row.pop()
        en_w.append("" if en == row[1] else en)
    for row in arows:
        row[6] = watermarks.of(row[6]) if row[6] else -1
        en = row.pop()
        en_a.append("" if en == row[1] else en)
    vocab = {
        "el": {
            e: [rows.ELEMENT[e][1], rows.ELEMENT[e][0], stem(icons.ELEM[e])]
            for e in sorted(w_data["elements"])
        },
        "br": {k: [v, stem(icons.CHAMP[k])] for k, v in icons.BREAKER.items()},
        "am": {k: list(v) for k, v in AMMO.items()},
        "ty": types,
        "qt": quick_types(wrows, types),
        "slot": list(markup.WEAPON_SLOTS.values()),
        "rar": RARITY,
        "fr": w_data["frames"],
        "src": sources,
        "wm": watermarks.items,
        "cls": [markup.CLASS_BY_TYPE[k] for k in sorted(markup.CLASS_BY_TYPE)],
        "part": list(markup.ARMOR_PARTS),
        "o": {"tier": stem(icons.CHROME["tier"]), "cls": class_icons()},
        "fam": w_data["fam_list"],
        "afam": a_data["afam_list"],
        "vtag": variant_tags(b, F, w_data, a_data),
        "isen": is_aliases(weapons, a_data["armor"], types),
    }

    pool, pidx = encode_pool(b, w_data, en_w, en_a)
    text, srows = encode_text(b, w_data, a_data, pidx)
    index = {"v": vocab, "w": wrows, "a": arows, "t": srows, "sp": sprite(glyphs)}
    ver = hashlib.md5(
        (
            json.dumps(index, ensure_ascii=False, separators=(",", ":"))
            + json.dumps(pool, ensure_ascii=False, separators=(",", ":"))
            + json.dumps(text, ensure_ascii=False, separators=(",", ":"))
        ).encode()
    ).hexdigest()[:10]
    index["ver"] = ver
    pool["ver"] = ver
    text["ver"] = ver
    fx_bad, fx_stale = collect_site_fx_issues(pool, F)
    stats = {
        "weapons": len(wrows),
        "cards": len(w_data["reps"]),
        "armor": len(arows),
        "armor_cards": len(a_data["areps"]),
        "sets": len(srows),
        "mark_miss": b.mark_miss,
        "orphans": b.orphans,
        "fx_bad": fx_bad,
        "fx_stale": fx_stale,
        "pool": pool,
    }
    pack_vers = iconpacks.weapons_pack_versions(index, pool, shell.SITE)
    out = {
        "weapons/index.json.gz": io_util.dump_json_gz(index),
        "weapons/pool.json.gz": io_util.dump_json_gz(pool),
        "weapons/text.json.gz": io_util.dump_json_gz(text),
        "weapons/index.html": page(stats, ver, pack_vers),
    }
    return out, stats


class Table:
    """去重表：同一个值只存一份，别处记下标。"""

    def __init__(self):
        self.items, self._at = [], {}

    def of(self, value):
        key = json.dumps(value, ensure_ascii=False, sort_keys=True)
        if key not in self._at:
            self._at[key] = len(self.items)
            self.items.append(value)
        return self._at[key]


DESC = (
    "Destiny 2 武器、异域护甲与护甲套装检索库：支持按名称、Perk、属性与条件表达式筛选，"
    "自选 Perk 实时计算属性与 PvP 击杀时间，附 Aegis 与小棒猪评级及推荐 Perk。"
)
AEGIS_SRC = (
    '<a href="https://docs.google.com/spreadsheets/d/'
    '1JM-0SlxVDAi-C6rGVlLxa-J1WGewEeL8Qvq4htWZHhY" target="_blank" rel="noopener">'
    "Destiny 2: Endgame Analysis</a>"
)
LGPIG_SRC = (
    '<a href="https://docs.google.com/spreadsheets/d/'
    '1qsKGrRzCePGaIM5gNtAQNh949d3OsMJ6qV6Fqtpj22k/htmlview" target="_blank" '
    'rel="noopener">刷取清单</a>'
)
LGPIG = (
    '<a href="https://space.bilibili.com/169548478" target="_blank" rel="noopener">'
    "小棒猪</a>"
)


def stamp():
    """页脚的更新时间：评级、站内正文与神器模组说明来自的那几页里最晚的一天。"""
    dates = []
    for page in sorted(set(rows.AUTHORED) | rows.EXOTIC | {"artifact-mods"}):
        with open(rows.src_path(page), encoding="utf-8") as f:
            got = markup.meta_of(f.read(), "更新")
        dates.append((tuple(int(x) for x in got.split(".")), got))
    return max(dates)[1]


def sprite(glyphs):
    """类型与弹药的小图标，内联成一张 sprite：<use href="#g-…"> 跟着文字变色。"""
    return (
        '<svg class="sprite" aria-hidden="true" style="display:none">%s</svg>'
        % "".join(
            '<symbol id="g-%s" viewBox="%s">%s</symbol>' % (k, box, body)
            for k, (box, body) in sorted(glyphs.items())
        )
    )


def scope_row():
    """标题下面的范围开关。不在粘性的查询条里：吸顶之后它随页面滚走，只留查询框贴在页眉下面。"""
    return (
        '<div class="wpn-scope tab-bar" role="group" aria-label="范围">'
        '<button type="button" class="toggle" data-act="scope" data-v="wpn">武器</button>'
        '<button type="button" class="toggle" data-act="scope" data-v="armor">异域护甲</button>'
        '<button type="button" class="toggle" data-act="scope" data-v="sets">护甲套装</button></div>'
    )


def toolbar():
    """查询条：计数、查询框、视图与语法。写在页壳里，首次绘制时就是真实高度；app.js 只接事件、
    填语法卡片。已选条件（药丸）不在这里，在快速检索下面那条常驻的条件条里，查询条的高度因此
    不随条件变。它是 body 的直接子元素：sticky 的活动范围是父元素，放进别的容器吸顶就只吸到
    那个容器的底。"""
    return (
        '<div class="wpn-bar"><div class="wpn-q">'
        '<p class="wpn-count" aria-live="polite"></p>'
        '<div class="wpn-field"><div class="wpn-box"><span class="wpn-chips"></span>'
        '<input class="wpn-input" type="text" autocomplete="off" spellcheck="false" '
        'role="combobox" aria-expanded="false" aria-controls="wpn-ac" aria-label="搜索装备" '
        'placeholder="名字、Perk，或 is:手炮 perk:萤火虫 breaker:反屏障 stat:射程:&gt;=60">'
        '<button type="button" class="wpn-clear" data-act="clear" aria-label="清空搜索" hidden>×</button></div>'
        '<div class="wpn-suggest" hidden><ul class="wpn-suggest-list" id="wpn-ac" role="listbox"></ul>'
        '<div class="hint" role="presentation"></div></div></div>'
        '<div class="wpn-views tab-bar">'
        '<button type="button" class="toggle" data-act="view" data-v="grid">卡片</button>'
        '<button type="button" class="toggle" data-act="view" data-v="list">列表</button>'
        '<button type="button" class="toggle" data-act="syntax" aria-expanded="false">语法</button></div>'
        '<div class="wpn-syntax" role="dialog" aria-label="查询语法" hidden></div></div></div>'
    )


N_SKEL = 30
# 骨架里占字的全角空格：它不是可折叠的空白，撑出与真文字同高的一行，行高仍由真卡片
# 那几条字体规则给。
FILL = "\u3000"


def skeleton():
    """首屏骨架：快速检索那一行与条件条的位置，加一屏卡片。类与真卡片同一套，高度由同一份样式
    算出，换上真内容时版面不动；词条池没到时 app.js 也拿这块卡片墙占位。"""
    card = (
        '<li><div class="wpn-card"><span class="gun"></span><div><p class="nm">%s</p>'
        '<div class="wpn-meta">%s</div><div class="wpn-frame">%s</div>'
        '<div class="wpn-grades">%s</div></div></div></li>' % ((FILL,) * 4)
    )
    return (
        '<div class="wpn-presets skel" aria-hidden="true"><div class="wpn-quick"></div></div>'
        '<div class="wpn-conds skel" aria-hidden="true"></div>'
        '<div class="wpn-body"><ol class="wpn-grid skel" aria-hidden="true">%s</ol></div>'
        % (card * N_SKEL)
    )


def boot_script(ver, pack_vers):
    """首屏异步并行载入 index.json.gz 与首包图标 .bin（校验通过后写入 Cache API，坏缓存自愈），就绪后拉起 app.js。"""
    pv_json = json.dumps(pack_vers, ensure_ascii=False, separators=(",", ":"))
    return (
        "<script>(function(){"
        'var V="%s",C="starside-wpn-v1",PC="starside-packs-v1",PV=%s,'
        'L=location.hostname==="localhost"||location.hostname==="127.0.0.1";'
        "function ok(d){return !!(d&&d.ver===V&&d.v&&Array.isArray(d.v.qt)&&Array.isArray(d.w)&&Array.isArray(d.a)&&Array.isArray(d.t)&&typeof d.sp===\"string\")}"
        "function fail(e){if(e)console.error(e);var show=function(){var r=document.getElementById(\"find\");if(r)r.innerHTML='<p class=\"empty\">武器数据载入失败，请刷新重试。</p>'};if(document.getElementById(\"find\"))show();else if(document.addEventListener)document.addEventListener(\"DOMContentLoaded\",show,{once:true})}"
        "function parsePack(b){var u=new Uint8Array(b);if(u.byteLength<8||u[0]!==83||u[1]!==83||u[2]!==73||u[3]!==80)throw Error(\"pack magic\");"
        "var h=new DataView(b).getUint32(4,true);if(8+h>u.byteLength)throw Error(\"pack hdr\");"
        'var es=JSON.parse(new TextDecoder().decode(u.subarray(8,8+h))),off=8+h,m=Object.create(null);'
        "for(var i=0;i<es.length;i++){var n=es[i][1];if(off+n>u.byteLength)throw Error(\"pack body\");m[es[i][0]]=[off,n];off+=n}"
        "return {u8:u,map:m}}"
        "var WP=typeof fetch!==\"function\"?null:{ver:PV,cache:PC,loaded:{},inflight:{},failed:{},parse:parsePack};"
        "window.WPN_PACKS=WP;"
        "if(WP){WP.load=function(id,hi){"
        "if(WP.loaded[id])return Promise.resolve(WP.loaded[id]);"
        "if(WP.inflight[id])return WP.inflight[id];"
        "var pv=PV[id];if(!pv){WP.failed[id]=1;return Promise.reject(Error(\"pack skip\"))}"
        'var u=new URL("../assets/packs/"+id+".bin?v="+pv,location.href).href,hit=false,'
        'useC=!L&&typeof caches!=="undefined";'
        "var p=(useC?caches.open(PC).then(function(c){return c.match(u).then(function(r){return r?r.arrayBuffer():null})}):Promise.resolve(null))"
        ".catch(function(){return null})"
        ".then(function(b){if(b){hit=true;return b}return fetch(u,hi?{priority:\"high\"}:undefined).then(function(r){"
        "if(!r.ok)throw Error(r.status+\" \"+id);return r.arrayBuffer()})})"
        ".then(function(b){var d=parsePack(b);"
        "if(useC&&!hit){caches.open(PC).then(function(c){return c.put(u,new Response(b)).then(function(){return c.keys()}).then(function(ks){"
        'var needle="/"+id+".bin?v=";'
        "return Promise.all(ks.filter(function(k){return k.url.indexOf(needle)!==-1&&k.url!==u}).map(function(k){return c.delete(k)}))})}).catch(function(){})}"
        "WP.loaded[id]=d;delete WP.inflight[id];return d})"
        ".catch(function(e){if(useC&&hit){caches.open(PC).then(function(c){return c.delete(u)}).catch(function(){})}"
        "WP.failed[id]=1;delete WP.inflight[id];throw e});"
        "WP.inflight[id]=p;return p}}"
        "var sc=(new URLSearchParams(location.search)).get(\"s\")||\"wpn\";"
        'var bootIds=sc==="sets"?["sets"]:sc==="armor"?["wpn-armor","wpn-boot"]:["wpn-boot"];'
        "var bootWait=!WP?Promise.resolve():Promise.all(bootIds.map(function(id){return WP.load(id,true).catch(function(){})}));"
        "function run(){var go=function(){var s=document.createElement(\"script\");s.src=\"app.js\";s.onerror=function(){fail(Error(\"app.js\"))};document.head.appendChild(s)};if(document.readyState===\"loading\"&&document.addEventListener)document.addEventListener(\"DOMContentLoaded\",go,{once:true});else go()}"
        "function launch(){Promise.race([bootWait,new Promise(function(r){setTimeout(r,220)})]).then(run)}"
        "function dec(b){var h=new Uint8Array(b,0,2);if(h[0]!==31||h[1]!==139)return Promise.resolve(new TextDecoder().decode(b));"
        'return new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream("gzip"))).text()}'
        'if(typeof DecompressionStream!=="function"||typeof fetch!=="function"){fail(Error("DecompressionStream"));return}'
        'var u=new URL("index.json.gz?v="+V,location.href).href,hit=false;'
        'var useC=!L&&typeof caches!=="undefined";'
        "(useC?caches.open(C).then(function(c){return c.match(u).then(function(r){return r?r.arrayBuffer():null})}):Promise.resolve(null))"
        ".catch(function(){return null})"
        ".then(function(b){if(b){hit=true;return b}return fetch(u,{priority:\"high\"}).then(function(r){"
        "if(!r.ok)throw Error(r.status);return r.arrayBuffer()})})"
        ".then(function(b){return dec(b).then(function(t){var d=JSON.parse(t);if(!ok(d))throw Error(\"shape\");"
        "if(useC&&!hit){caches.open(C).then(function(c){return c.put(u,new Response(b)).then(function(){return c.keys()}).then(function(ks){"
        'return Promise.all(ks.filter(function(k){return k.url.indexOf("index.json.gz")!==-1&&k.url!==u}).map(function(k){return c.delete(k)}))})})'
        ".catch(function(){})}return d})})"
        ".catch(function(e){if(useC&&hit){caches.open(C).then(function(c){return c.delete(u)}).catch(function(){})}throw e})"
        ".then(function(d){window.WPN=d;launch()},fail)})()</script>"
    ) % (ver, pv_json)


def page(stats, ver, pack_vers):
    head = shell.head(
        "军械库 · Starside",
        DESC,
        sky=True,
        sheets=["../builds/card.css", "../assets/controls.css", "style.css"],
        pre_head='<link rel="preload" href="app.js" as="script">\n'
        + boot_script(ver, pack_vers),
    )
    nav = shell.nav("军械库")
    first = (
        "面板属性随 Perk 与阶级实时计算；方括号内为 PvP 数值。"
        + shell.unsure_note()
    )
    source = (
        "%s（Aegis）与 %s（小棒猪）；异域详情同"
        '<a href="../exotic-weapon/index.html">异域武器</a>与'
        '<a href="../exotic-armor/index.html">异域护甲</a>两页' % (AEGIS_SRC, LGPIG_SRC)
    )
    body = [
        head,
        nav,
        shell.page_head("军械库", attrs=' data-sky-end=".wpn-scope"'),
        scope_row(),
        '<div class="wpn-sentinel" aria-hidden="true"></div>',
        toolbar(),
        '<main class="wpn">',
        '<section id="find" aria-label="军械库"><noscript><p class="empty">军械库需启用 '
        "JavaScript 运行（共收录 %d 把武器、%d 件异域护甲）。</p></noscript>%s</section>"
        % (stats["weapons"], stats["armor"], skeleton()),
        "</main>",
        shell.foot(
            stamp(),
            first,
            source=source,
            thanks="Aegis 整理评级与推荐 Perk；%s 整理评级与评语" % LGPIG,
        ),
    ]
    return "\n".join(body)


def self_check(stats):
    if stats["orphans"]:
        markup.die("强化版找不到基础版：%s" % "；".join(stats["orphans"][:8]))
    miss = len(stats["mark_miss"])
    if miss > MARK_MISS_BASELINE:
        markup.die(
            "作者推荐里 %d 个词条名落不到池里（基线 %d）：\n  %s"
            % (miss, MARK_MISS_BASELINE, "\n  ".join(stats["mark_miss"]))
        )
    if stats.get("fx_bad"):
        markup.die(
            "data/authored/armory/perk-fx.json 中 %d 条 fx 不是非空对象：%s"
            % (len(stats["fx_bad"]), "、".join(stats["fx_bad"][:10]))
        )
    if stats.get("fx_stale"):
        markup.die(
            "data/authored/armory/perk-fx.json 中 %d 条 fx 对应哈希不在 pool.p 中：%s"
            % (len(stats["fx_stale"]), "、".join(stats["fx_stale"][:10]))
        )


def main() -> int:
    argparse.ArgumentParser(
        description=__doc__,
        allow_abbrev=False,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    ).parse_args()
    out, stats = build(rows.facts())
    self_check(stats)
    for rel, body in out.items():
        path = os.path.join(shell.SITE, rel)
        if rel.endswith("index.html"):
            shell.emit(
                os.path.dirname(path),
                body,
                "%d 把武器（%d 张卡）、%d 件异域护甲"
                % (stats["weapons"], stats["cards"], stats["armor"]),
            )
            continue
        io_util.atomic_write(path, body)
        print("%s —— %.0f KB" % (rel, len(body) / 1024))
    print(
        "作者推荐落不到池里的词条名 %d 个（基线 %d）"
        % (len(stats["mark_miss"]), MARK_MISS_BASELINE)
    )
    home = os.path.join(shell.SITE, shell.HOME)
    with open(home, encoding="utf-8") as f:
        src = f.read()
    io_util.atomic_write(
        home, shell.sync_card(src, "weapons/index.html", ("武器", stats["cards"]))
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
