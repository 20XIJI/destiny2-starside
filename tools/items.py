#!/usr/bin/env python3
"""官方物品表 → 站内术语表：着色该落在哪个 token 上，由查表定，不由人判断。

Bungie 的事实层表（`data/inventory-items.json`）里 `itemTypeAndTierDisplayName` 已经按元素
给技能分好类（「烈日碎片」「电弧星相」「缚丝手雷」），`inventory.tierType` 与 `itemType`
分好异域武器与护甲。三桶蒸馏进 tools/items.json：

  元素   碎片／星相／手雷／近战／超能  → el-arc … el-prismatic
  异域   异域稀有度的武器与护甲        → exotic
  神器   类型名为「传说 神器特性」     → art-perk

两个消费者：

  --suggest   列出源稿里还没着色的裸出现与建议标记，只打印不改文件。
              全自动铺色不可行——库里 6738 个模组名与中文常用词大量同形
              （充能 618 次、爆炸 413 次、霰弹枪 65 次都是物品名），
              按词表铺开会把正文里的普通动词染成专名。所以出建议交人裁决。
  --builds    配装源稿的散文（描述、注解与审核意见）就地着色，构建时自动跑。投稿的人不写
              着色标记，逐条手补是把构建变成一串「某某没着色」的报错。资料页的
              源稿不走这条：那些是自己写的长文，铺色前该先 --suggest 看一眼。
  check_terms.py 的 G3  已着色的术语，token 必须与库里的归属一致。
              --el-solar 与 --deb-solar 渲染色相同，着成哪个眼睛查不出来。

改赛季重蒸 `data/inventory-items.json` 后跑一次 --distill 同步术语表。

用法：
    python3 tools/items.py --distill [data/inventory-items.json]
    python3 tools/items.py --suggest [slug]
    python3 tools/items.py --apply   [slug]
    python3 tools/items.py --builds
"""

import functools
import json
import os
import re
import sys
import stat
import tempfile

import io_util
import markup
import migrate
import resolve
import shell

OUT = "tools/items.json"
PERKS = "tools/perks.json"
DEFAULT_SRC = os.path.join(shell.ROOT, "data", "inventory-items.json")

EL = {
    "电弧": "el-arc",
    "烈日": "el-solar",
    "虚空": "el-void",
    "缚丝": "el-strand",
    "冰影": "el-stasis",
    "棱镜": "el-prismatic",
}
KINDS = ("碎片", "星相", "手雷", "近战", "超能")

N_EL, N_EXOTIC, N_ARTPERK = 233, 282, 124

STOP = {
    "重击",
    "爆炸范围",
    "同调",
    "恢复",
    "转移",
    "复仇",
    "命运",
    "诅咒怨魂",
    "二象性",
    "全知之眼",
    "入侵者",
    "超新星",
    "冲击核心",
    "快速治疗",
    "弹跳手雷",
    "投弹手",
    "迷惑",
    "审判",
}

MECH = {
    "电弧": "el-arc",
    "烈日": "el-solar",
    "虚空": "el-void",
    "缚丝": "el-strand",
    "冰影": "el-stasis",
    "棱镜": "el-prismatic",
    "动能": "el-kinetic",
    "增幅": "el-arc",
    "电光充能": "el-arc",
    "离子轨迹": "el-arc",
    "致盲": "deb-arc",
    "震颤": "deb-arc",
    "治愈": "el-solar",
    "焕光": "el-solar",
    "恢复": "el-solar",
    "焰灵": "el-solar",
    "灼烧": "deb-solar",
    "点燃": "deb-solar",
    "吞食": "el-void",
    "隐身": "el-void",
    "虚空覆盖护盾": "el-void",
    "虚空裂口": "el-void",
    "覆盖护盾": "pickup",
    "压制": "deb-void",
    "不稳定": "deb-void",
    "虚弱": "deb-void",
    "冰霜护甲": "el-stasis",
    "冰影碎片": "el-stasis",
    "减速": "deb-stasis",
    "冻结": "deb-stasis",
    "碎裂": "deb-stasis",
    "织造铠甲": "el-strand",
    "缠结": "el-strand",
    "割裂": "deb-strand",
    "悬停": "deb-strand",
    "瓦解": "deb-strand",
    "超凡": "el-prismatic",
}

LOOSE = {"恢复", "爆破专家"}


GUARD = [
    "千语魅痕",
    "冻结计时",
    "层数冻结",
    "治愈裂痕",
    "迷惑爆发",
    "守护者游戏",
    "动能震颤",
    "震颤反馈",
    "不稳定弹药",
    "不稳定炮弹",
    "势不可挡射击",
    "二象性地牢",
    "快速启动模组",
    "计时会冻结",
    "逐渐减速",
    "减速飞行",
    "落地减速",
    "准星悬停",
    "权利的真相",
]


BOUND = re.compile(r"(?<=[一-鿿])(?=[A-Za-z0-9])|(?<=[A-Za-z0-9])(?=[一-鿿])")
GAPS = ("", " ", "\u00a0")


def pattern(word):
    """表里的名字 → 匹配式：中英之间允许有那个排版空格。

    表的键是归一化过的（库里就没有空格），源稿按 design.md 三节在汉字与拉丁
    之间补一个空格（半角或不折行空格）。拿键去字面匹配，「Vex 揭秘者」这类
    中英混排的名字一个都对不上。
    """
    return BOUND.sub("[ \u00a0]?", re.escape(word))


def variants(word):
    """这个名字在源稿里写得出的全部形状，含原样那一种。

    浏览器那侧按字面比对，不跑正则（1400 条现编译会拖垮编辑台的逐行提示）。
    所以把 pattern() 允许的写法在这里展开成几行数据送过去——**规则留在
    Python，浏览器只认数据**。中英混排的只有 38 条，展开后多 166 行。
    """
    parts = BOUND.split(word)
    if len(parts) == 1:
        return [word]
    out = [""]
    for i, part in enumerate(parts):
        out = [
            head + (gap if i else "") + part
            for head in out
            for gap in (GAPS if i else ("",))
        ]
    return out


# 词表 1400 条、源稿两万行：现拼模式串会把 re 那 512 条的缓存冲垮，每行每词重编译
# 一次。编译一次留着，扫描本身不变。
@functools.lru_cache(maxsize=None)
def rx(word):
    return re.compile(pattern(word))


GUARD_RX = [re.compile(re.escape(g)) for g in GUARD]


TERMS = [
    ("填装", None, ["装填"]),
    ("星界之火", None, ["天界之火"]),
    ("传说", None, ["传奇"]),
    ("回复倍率", None, ["技能块"]),
    ("疲惫", None, ["力竭"]),
    ("起源特性", None, ["源头特性", "起源 Perk"]),
    ("终结技", "enemy", []),
    ("冰霜护甲", "el-stasis", ["冰霜铠甲"]),
    ("红血", "bar-red", ["杂兵", "普通士兵", "普通敌人", "普通战斗人员"]),
    ("橙血", "bar-orange", ["精英"]),
    ("初级首领", "bar-yellow", ["黄血", "小头目"]),
    ("战斗人员", "enemy", ["敌人"]),
    ("威能弹药", "ammo-heavy", ["重型弹药"]),
    ("虚弱", "deb-void", ["削弱"]),
    ("震颤", "deb-arc", ["感电"]),
    ("精准命中", "stack", ["精密命中"]),
    ("精准击杀", None, ["精密击杀"]),
    ("精准伤害", None, ["精确伤害"]),
    ("直击伤害", None, ["接触伤害"]),
    ("势不可挡勇士", "enemy", ["不屈勇士"]),
    ("过载勇士", "enemy", ["超载勇士"]),
    ("屏障勇士", "enemy", ["壁垒勇士"]),
    ("特技闪身", None, ["杂技闪身"]),
    ("裂痕", None, ["裂缝"]),
    ("伏特子弹", None, ["福特子弹"]),
    (
        "嫉妒军械库",
        None,
        ["嫉妒军火库", "嫉妒军火"],
    ),
    ("战嚎炮管", None, ["战壕炮管"]),
    ("换挡", None, ["换档"]),
    ("精准工具", None, ["精装工具"]),
    (
        "终局螺旋钻",
        None,
        ["终极螺旋钻"],
    ),
    ("冰冻奇点", None, ["冰封奇点"]),
    ("层层不绝", None, ["层层不觉"]),
    ("最后一愿", None, ["最后遗愿"]),
    ("护甲充能", "armor-charge", []),
    ("焕光", "el-solar", []),
    ("恢复", "el-solar", []),
    ("虚空覆盖护盾", "el-void", []),
    ("覆盖护盾", "pickup", []),
    ("不稳定", "deb-void", []),
    ("压制", "deb-void", []),
    ("减速", "deb-stasis", []),
    ("点燃", "deb-solar", []),
    ("能量球", "orb", []),
    ("特殊弹药", "ammo-special", []),
    ("生命值", "health", []),
    ("首领", "bar-yellow", ["头目", "Boss", "boss"]),
    ("守护者", "bar-orange", []),
    ("自己", "enemy", []),
    ("施法者", "enemy", []),
    ("异域", "exotic", []),
    ("增益", "buff", []),
    ("减益", "debuff", []),
    ("烈焰火苗", None, ["鬼火", "幽灵手雷"]),
    ("束缚", None, ["系缚"]),
    ("狂啸", None, ["暴风雪"]),
    ("击败他们", None, ["击倒"]),
    ("速度加成", None, ["速度助推器", "速度增强"]),
    ("力量学派", None, ["力量教派"]),
    ("洞察学派", None, ["洞察教派"]),
    ("活力学派", None, ["活力教派"]),
    ("忧愁武器", None, ["悲叹武器"]),
    ("太阳黑子", None, ["日斑"]),
    ("恢复炮台", None, ["治疗炮台", "治疗炮塔"]),
    ("虚空灵魂", None, ["虚空之魂"]),
    ("高贵追踪弹", None, ["高尚追踪弹", "高尚弹药", "高尚追踪体"]),
    ("纳米蜂群", None, ["纳米机器人", "水银纳米机器"]),
    ("类虫机器人", None, ["昆虫机器人"]),
    ("闪烁重击", None, ["瞬移重击"]),
    ("遥测规律", None, ["遥测模块"]),
    ("压迫能量", None, ["压倒性力量"]),
    ("释放力量", None, ["释放能量"]),
    ("蜕变圆球", None, ["蜕变球体"]),
    ("活性放射体液", None, ["放射虫液", "放射虫池"]),
    ("先锋决心", None, ["先锋决绝"]),
    ("斥候步枪", None, ["侦察步枪"]),
    ("眩晕", None, ["击晕"]),
    ("迷失方向", None, ["迷乱"]),
    ("风暴怒吼", "el-stasis", ["冰川咆哮"]),
    ("区域拒止", None, ["区域拒绝"]),
    ("重伤", None, ["濒死生命值", "危急", "关键{health|生命值}"]),
    ("灼烧", "deb-solar", ["焦灼"]),
    ("残余", None, ["残存"]),
    ("玻璃拱顶", None, ["玻璃宝库"]),
    ("救赎的边缘", None, ["救赎边缘"]),
    ("众神殿", None, ["万神殿"]),
    ("幽梦之城", None, ["梦城"]),
    ("铁旗", None, ["铁骑"]),
    ("赛雀联赛", None, ["快雀竞赛", "快雀竞速"]),
    ("忧伤祭坛", None, ["月球祭坛"]),
    ("异端深渊", None, ["异端深坑"]),
    ("永恒沙漠（史诗）", None, ["史诗沙漠"]),
    ("至日", None, ["高塔二至点"]),
    ("守护者游戏", None, ["高塔运动会"]),
    ("克洛塔的末日", None, ["克洛塔末日"]),
    ("内欧姆那", None, ["内奥姆那", "内欧姆纳"]),
    ("仄", None, ["老九"]),
]


def banned_pairs():
    """禁用写法 → 正名，摊平成一张对照表。

    TERMS 的元组形状（`t[0]` 正名、`t[2]` 禁用写法）只由这一个函数知道。
    """
    return [(w, t[0]) for t in TERMS for w in t[2]]


KEEP = [
    "削弱清敌",
    "Destiny 2: Boss Damage",
    "吞食裂缝",
    "卡巴尔：焦灼大地",
    "残存回声",
    "结晶残花",
    "重型弹药搜寻者",
    "重型弹药斥候",
    "双重装填",
    "种群削弱",
    "能量装填",
]


MANAGED = set(EL.values()) | {"exotic", "orb"} | set(MECH.values())


class Names(list):
    """词表的名字，长词在前（先认长的），另带首字索引。

    首字必然字面出现——空格只允许插在中英交界处，插不到词首。hits_in() 每行只试
    首字在这一行里出现过的那些词：逐词判 `word[0] in line` 本身就是一趟 1400 次的
    Python 循环，占正查的大半。
    """

    def __init__(self, words):
        super().__init__(sorted(words, key=len, reverse=True))
        self.first = {}
        for k, word in enumerate(self):
            self.first.setdefault(word[0], []).append(k)

    def within(self, line):
        """首字在 line 里出现过的词，顺序与整张表相同。"""
        return [
            self[k] for k in sorted(k for c in set(line) for k in self.first.get(c, ()))
        ]


def norm(s):
    """比对前归一化：去中英之间的排版空格，去站内自加的消歧后缀。

    源稿按 design.md 三节在汉字与拉丁之间补空格（Vex 揭秘者），库里没有；
    同名的几件东西站内加括号区分（故我在（电弧元素）、精密框架（手炮）），
    库里是同一个名字。两条都归一化掉才对得上。
    """
    return io_util.norm_text(s)


def bucket(item):
    """一件事实层物品落在哪个桶里，返回 (token, 分类名)；不属于三桶即 None。"""
    tn = resolve.text(item, "itemTypeAndTierDisplayName").strip()
    if not tn:
        return None
    if tn == "传说 神器特性":
        return "art-perk", tn
    for el, token in EL.items():
        if tn.startswith(el):
            for k in KINDS:
                if k in tn:
                    return token, tn
            return None
    tier = (item.get("inventory") or {}).get("tierType")
    if tier == 6 and item.get("itemType") in (2, 3):
        return "exotic", tn
    return None


def distill(src=None):
    path = DEFAULT_SRC if src is None else src
    with open(path, encoding="utf-8") as f:
        items = json.load(f)

    seen: dict[str, dict[str, set]] = {}
    for item in items.values():
        name = norm(resolve.text(item))
        if len(name) < 2:
            continue
        hit = bucket(item)
        if hit:
            seen.setdefault(name, {}).setdefault(hit[0], set()).add(hit[1])

    counts = {"el": 0, "exotic": 0, "art-perk": 0}
    for kinds in seen.values():
        for token in kinds:
            counts[
                "exotic"
                if token == "exotic"
                else "art-perk"
                if token == "art-perk"
                else "el"
            ] += 1
    markup.eq("元素术语", counts["el"], N_EL)
    markup.eq("异域装备", counts["exotic"], N_EXOTIC)
    markup.eq("神器模组", counts["art-perk"], N_ARTPERK)

    terms, skipped = {}, {}
    for name, kinds in seen.items():
        label = " / ".join(sorted(k for ks in kinds.values() for k in ks))
        if name in STOP:
            skipped[name] = "停用词：" + label
        elif len(kinds) > 1:
            skipped[name] = "同名冲突：" + label
        else:
            terms[name] = [next(iter(kinds)), label]

    body = ",\n".join(
        "  %s: %s"
        % (json.dumps(k, ensure_ascii=False), json.dumps(v, ensure_ascii=False))
        for k, v in sorted(terms.items())
    )
    skip = ",\n".join(
        "  %s: %s"
        % (json.dumps(k, ensure_ascii=False), json.dumps(v, ensure_ascii=False))
        for k, v in sorted(skipped.items())
    )
    with open(os.path.join(shell.ROOT, OUT), "w", encoding="utf-8") as f:
        f.write('{\n "terms": {\n%s\n },\n "skipped": {\n%s\n }\n}\n' % (body, skip))

    print(
        "%s：库里 %d 条（元素 %d、异域 %d、神器 %d），入表 %d 条，剔出 %d 条"
        % (
            OUT,
            sum(counts.values()),
            counts["el"],
            counts["exotic"],
            counts["art-perk"],
            len(terms),
            len(skipped),
        )
    )
    for name, why in sorted(skipped.items()):
        print("  剔出 %s —— %s" % (name, why))


PERK_DOCS = ("exotic-armor.md", "exotic-weapon.md")


@functools.cache
def exotic_perks():
    """异域两页「异域 PERK」那一格上的名字 → (全部, 那一格只写着一个名字的)。

    **格子怎么排就怎么取**：名字由 `rows.exotic_perks()` 一处给，与页面同一份实现。
    去掉 `perk_names()` 里已有的：那一格也列催化剂给的效果与特征栏里随枪滚出来的
    Perk（玉兔的「边打边劫」、狼毒催化剂的「羸弱能量球」），那些是通用 Perk 名，
    购物清单与配装散文里一律写 `{perk|…}`。

    分出「单名格」是为了正查，见 no_forward()。
    """
    import rows

    whole, solo = set(), set()
    for page in PERK_DOCS:
        for head in rows.heads(page[: -len(".md")]):
            got = [norm(n.lstrip("\u2191")) for n in rows.exotic_perks(head)[0]]
            got = [n for n in got if len(n) > 1 and "[" not in n]
            whole |= set(got)
            if len(got) == 1:
                solo.add(got[0])
    known = set(perk_names())
    return whole - known, solo - known


def perks():
    return exotic_perks()[0]


PERK_SRC = "weapon-perks.md"
PERK_SECTS = ("武器 PERK", "武器模组", "重型弩机制", "起源特性")
PERK_PAGES = (
    "shopping-primary.md",
    "shopping-special.md",
    "shopping-heavy.md",
    "shopping-other.md",
)
PERK_CELL = re.compile(r"\{perk\|([^{}]*)\}")

PERK_MIN = 3


def distill_perks():
    """两个来源 → tools/perks.json。"""
    import rows

    names = set()
    lines = read_source(PERK_SRC[: -len(".md")]).split("\n")
    sect = None
    inside = False
    for i, line in enumerate(lines):
        if line.startswith("## "):
            sect = line[3:].strip()
            inside = False
            continue
        if sect not in PERK_SECTS:
            continue
        if line.startswith("列："):
            inside = True
            continue
        if not line.strip():
            inside = False
            continue
        if inside and "  " in line and not line.strip().startswith("=="):
            title = line.strip().partition("  ")[2]
            name = norm(markup.uncolor(title).strip())
            if len(name) >= PERK_MIN:
                names.add(name)
        elif line.startswith("|") and not RULE_LINE.match(line.strip()):
            if i + 1 < len(lines) and RULE_LINE.match(lines[i + 1].strip()):
                continue
            cell = line[1 : markup.row_title_end(line)].rstrip("|")
            name = norm(markup.uncolor(cell).strip())
            if len(name) >= PERK_MIN:
                names.add(name)
    f = rows.facts()
    for page in PERK_PAGES:
        slug = page[: -len(".md")]
        if shell.source_path(slug) is None:
            continue
        for h in rows.heads(slug):
            rec = f.at(h) or {}
            aegis = (rows.zh(rec).get("site_authors") or {}).get("Aegis")
            entries = (
                aegis
                if isinstance(aegis, list)
                else ([aegis] if isinstance(aegis, dict) else [])
            )
            for entry in entries:
                for val in entry.values():
                    if not isinstance(val, str):
                        continue
                    for mo in PERK_CELL.finditer(val):
                        name = norm(mo.group(1).replace("~~", "").strip())
                        if len(name) >= PERK_MIN and name != "None":
                            names.add(name)
    names = sorted(n for n in names if n not in STOP and "|" not in n)
    with open(os.path.join(shell.ROOT, PERKS), "w", encoding="utf-8") as f:
        f.write(
            "[\n%s\n]\n"
            % ",\n".join("  " + json.dumps(n, ensure_ascii=False) for n in names)
        )
    print(
        "%s —— %d 条 Perk 名（来源：%s 与购物清单四页的 Perk 列）"
        % (PERKS, len(names), PERK_SRC)
    )


def perk_names():
    path = os.path.join(shell.ROOT, PERKS)
    if not os.path.exists(path):
        markup.die("%s 不存在，先跑 python3 tools/items.py --perks" % PERKS)
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def library():
    """tools/items.json 原样：物品专名与 token 的对应表。"""
    path = os.path.join(shell.ROOT, OUT)
    if not os.path.exists(path):
        markup.die("%s 不存在，先跑 python3 tools/items.py --distill <导出.json>" % OUT)
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def load():
    """{名字: (token, 分类名)}。check_terms.py 的 G3 与 --suggest 共用这一份。"""
    data = library()
    terms = {k: tuple(v) for k, v in data["terms"].items() if k not in STOP}
    for word, token in MECH.items():
        if word not in STOP:
            terms.setdefault(word, (token, "元素机制"))
    for word in perks():
        if word not in STOP:
            terms.setdefault(word, ("exotic", "异域 Perk"))
    for word in perk_names():
        if word not in STOP:
            terms.setdefault(word, ("perk", "武器 Perk"))
    for word, token, _ in TERMS:
        if token and word not in STOP and word not in LOOSE:
            terms.setdefault(word, (token, "站内术语"))
    return terms, data["skipped"]


def protected_spans(text):
    """G1 与自动正名共用：专名全文、链接目标及路径元信息不可改。"""
    return (
        [
            (m.start(), m.end())
            for k in KEEP
            if k in text
            for m in re.finditer(re.escape(k), text)
        ]
        + [(m.start(1), m.end(1)) for m in re.finditer(r"\]\(([^)]*)\)", text)]
        + [
            (m.start(1), m.end(1))
            for m in re.finditer(r"^(?:路径|上级路径)：(.*)$", text, re.M)
        ]
    )


def expected_token(token, text, terms):
    """完整术语的唯一归属；两份真相冲突时拒绝猜测。"""
    targets = {t for w, t, _ in TERMS if w == text and t}
    item = terms.get(norm(text))
    if item and item[0] in MANAGED:
        if targets and targets != {item[0]}:
            markup.die(
                "词表冲突「%s」：%s / %s" % (text, "、".join(sorted(targets)), item[0])
            )
        if token in MANAGED:
            targets.add(item[0])
    if len(targets) > 1:
        markup.die("词表冲突「%s」：%s" % (text, "、".join(sorted(targets))))
    want = next(iter(targets), None)
    return want if want != token else None


def check_token_targets(terms):
    """任何源稿落盘之前核对词表交集。"""
    for word, token, _ in TERMS:
        if token:
            expected_token(token, word, terms)


def read_source(page):
    """一篇源稿的全文。主键骨架在 references/keys/，散文与表在 docs/。"""
    path = shell.source_path(page)
    if path is None:
        markup.die("找不到源稿：%s" % page)
    with open(path, encoding="utf-8") as f:
        return f.read()


def pages(slug=None):
    matched = False
    for name, path in shell.sources():
        if name in ("changelog", "notices", "palette", "armor-sets", "seasons"):
            continue
        if slug is not None and name != slug:
            continue
        matched = True
        yield os.path.relpath(path, shell.ROOT)
    if slug is not None and not matched:
        markup.die("没有可处理的资料源稿：%s；参数应为裸 slug，不含 .md 或路径" % slug)


KEY_LINE = re.compile(r"^[\u4e00-\u9fff]{1,6}(（[^）]*）)?：")

RULE_LINE = re.compile(r"^\|[-| ]+\|$")


def head_rows(lines):
    """表头行的下标集合。列名与标题同属「标签」，与行标题一样已有结构身份。"""
    return {
        i - 1 for i, line in enumerate(lines) if RULE_LINE.match(line.strip()) and i
    }


def hits_in(line, terms, names, keys=True):
    """这一行里该着色的裸出现，[(起, 止, 词)]，按位置倒序——就地替换从后往前改。

    六处跳过：标题行与行标题那一格（已有结构身份）、链接目标与图片路径（不是正文）、
    GUARD 里那些更长的专名、已经在某个 {token|…} 里面的（别人已经判过了）。
    表头行由调用方按 head_rows() 排除——那要看下一行是不是分隔行，一行看不出来。
    表里的词长词在前，先认长的。

    keys=False 时不认「键：值」行。配装源稿的注解是自由散文，推荐人写的
    「缺点：如果有其他术士用千语…」是正文不是键；按键行整行跳过，会让 check()
    要着色、这里拒绝着色，构建怎么跑都过不去。
    """
    if (keys and KEY_LINE.match(line)) or line.startswith("#"):
        return []
    head = markup.row_title_end(line)
    marks = markup.Markers(line)
    taken = [False] * len(line)
    for m in re.finditer(r"\]\([^)]*\)", line):
        for i in range(m.start(), m.end()):
            taken[i] = True
    for g, rex in zip(GUARD, GUARD_RX):
        if g not in line:
            continue
        for m in rex.finditer(line):
            for i in range(m.start(), m.end()):
                taken[i] = True
    out = []
    for word in names.within(line):
        for m in rx(word).finditer(line):
            if m.start() < head or any(taken[m.start() : m.end()]):
                continue
            if marks.at(m.start()):
                continue
            for i in range(m.start(), m.end()):
                taken[i] = True
            out.append((m.start(), m.end(), word))
    return sorted(out, reverse=True)


GAP = "\x01"


def naked_text(frags):
    """一组产出片段剥掉着色 span 之后的裸文本，供闸门反查漏着色。

    标签换成占位符，不是删掉：「覆盖{el-void|虚空}护盾」剥完直接拼起来就是
    「覆盖护盾」，那是词表里的另一个术语，闸门会报一条源稿里根本没有的漏着色，
    而源稿怎么改都过不去（着色标记本身就是那个隔断）。片段之间同理。
    """
    out = []
    for frag in frags:
        frag = re.sub(r'<span class="(?!cond")[^"]*">.*?</span>', GAP, frag, flags=re.S)
        out.append(re.sub(r"<[^>]+>", GAP, frag))
    return markup.text_of(GAP.join(out))


def no_forward():
    """只参与反查、不参与正查的词：LOOSE，加异域 PERK 那一格里连写的名字。

    一格写着好几个名字时（多数异域），那几个名字与散文里的普通词、别的装备名
    大量同形：大师、解构、救赎、不屈、集群猎人。要求全站给这些词着色会把「大师
    杰作」「解构完装备」染成装备名。一格只有一个名字的（光能盛宴、屏障手雷）照旧
    参与正查——站内散文里的这些词一直是着色的，不放行的话填表页擦掉颜色就补不回来。
    库侧认领了的（破冰者既是异域狙击枪也是它自己的固有 Perk）按装备名办，照旧正查。
    token 留着，G2 照旧管「着错了色」。
    """
    whole, solo = exotic_perks()
    return LOOSE | (whole - solo - set(library()["terms"]))


def forward_terms():
    """正查与自动补色共用的那份词表：load() 去掉只参与反查的那些。一处定义。"""
    terms, _ = load()
    skip_words = no_forward()
    return {k: v for k, v in terms.items() if k not in skip_words}


def scan(slug=None, files=None):
    """[(源稿路径, 行号, 起, 止, 词)]，按源稿顺序。"""
    targets = pages(slug) if files is None else list(files)
    if not targets:
        return []
    terms = forward_terms()
    names = Names(terms)
    out = []
    for rel in targets:
        with open(os.path.join(shell.ROOT, rel), encoding="utf-8") as f:
            lines = f.read().split("\n")
        skip = head_rows(lines)
        for n, line in enumerate(lines, start=1):
            if n - 1 in skip:
                continue
            for a, b, word in reversed(hits_in(line, terms, names)):
                out.append((rel, n, a, b, word))
    return out


def suggest(slug=None):
    terms, _ = load()
    found = scan(slug)
    for rel in pages(slug):
        rows = [h for h in found if h[0] == rel]
        if not rows:
            continue
        print("\n%s —— %d 处" % (rel, len(rows)))
        lines = open(os.path.join(shell.ROOT, rel), encoding="utf-8").read().split("\n")
        for _, n, a, b, word in rows:
            token, kind = terms[word]
            text = lines[n - 1][a:b]
            print("  L%-5d %-14s → {%s|%s}  (%s)" % (n, text, token, text, kind))
    print("\n合计 %d 处待着色。--apply 落进源稿，再跑 npm run build。" % len(found))


def apply(slug=None):
    """把建议就地落进源稿。可重复跑——已经着色的那些下一趟自然跳过。"""
    terms, _ = load()
    names = Names(terms)
    total = 0
    for rel in pages(slug):
        path = os.path.join(shell.ROOT, rel)
        with open(path, encoding="utf-8") as f:
            lines = f.read().split("\n")
        n = 0
        skip = head_rows(lines)
        for i, line in enumerate(lines):
            if i in skip:
                continue
            line, count = color_text(line, terms, names)
            n += count
            lines[i] = line
        if n:
            with open(path, "w", encoding="utf-8") as f:
                f.write("\n".join(lines))
            print("%s —— 落了 %d 处" % (rel, n))
            total += n
    print("合计 %d 处。跑 npm run build，再看 git diff。" % total)


def build_pages():
    """配装源稿一串。清单现扫，与 check_terms.py 的那一份同形。"""
    root = shell.BUILD_DIR
    if not os.path.isdir(root):
        return
    for season in sorted(os.listdir(root)):
        d = os.path.join(root, season)
        if not os.path.isdir(d):
            continue
        for name in sorted(os.listdir(d)):
            if name.endswith(".json"):
                yield os.path.join(d, name)


def misspelled(text):
    """G1：禁用写法的出现 [(位置, 禁用写法, 正名)]，按 TERMS 的顺序。专名全文与链接
    目标不算（protected_spans()）。闸门报它，rename() 改它，判据只有这一份。"""
    keep = protected_spans(text)
    out = []
    for wrong, right in banned_pairs():
        if wrong not in text:
            continue
        for m in re.finditer(re.escape(wrong), text):
            if not any(a <= m.start() and m.end() <= b for a, b in keep):
                out.append((m.start(), wrong, right))
    return out


def rename(body):
    """一段散文里的禁用写法换成正名。返回改过的那一段与处数。

    长词先占位：「重型弹药」与「弹药」同时进禁用表时，按起点升序、长度降序挑一遍
    非重叠的命中，短的那条就落在长的里面被跳过，不会把已经换过的字再切一刀。
    """
    hits = [(at, at + len(wrong), right) for at, wrong, right in misspelled(body)]
    taken, end = [], -1
    for a, b, right in sorted(hits, key=lambda x: (x[0], -x[1])):
        if a >= end:
            taken.append((a, b, right))
            end = b
    for a, b, right in reversed(taken):
        body = body[:a] + right + body[b:]
    return body, len(taken)


def color_text(text, terms, names, *, keys=True):
    """补色只有这一处；包原文，保留中英排版空格。"""
    hits = hits_in(text, terms, names, keys=keys)
    for a, b, word in hits:
        text = text[:a] + "{%s|%s}" % (terms[word][0], text[a:b]) + text[b:]
    return text, len(hits)


def normalize_text(text, *, terms, names):
    """正名 → 完整叶标记纠色 → 裸词补色，每步重算坐标。"""
    text, fixed = rename(text)
    protected = protected_spans(text)
    tinted = 0
    for match in reversed(list(markup.LEAF.finditer(text))):
        if any(a <= match.start() and match.end() <= b for a, b in protected):
            continue
        token, word = match.groups()
        target = expected_token(token, word, terms)
        if target:
            text = text[: match.start(1)] + target + text[match.end(1) :]
            tinted += 1
    text, colored = color_text(" " + text, terms, names, keys=False)
    return text[1:], fixed, tinted, colored


def atomic_write(path, text):
    """同目录替换；失败保留旧文件，权限不变。"""
    mode = stat.S_IMODE(os.stat(path).st_mode)
    tmp = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            newline="",
            dir=os.path.dirname(path),
            delete=False,
        ) as f:
            tmp = f.name
            f.write(text)
            os.chmod(tmp, mode)
        os.replace(tmp, path)
    finally:
        if tmp and os.path.exists(tmp):
            os.unlink(tmp)


PROSE_FIELDS = ("描述",)
PROSE_SECTIONS = ("审核意见", "注解", "合集介绍")


def normalize_record(rec, terms, names, path, reports, where=""):
    """一条配装记录里的散文就地纠正。逐行处理。"""
    totals = [0, 0, 0]

    def fix(text, label):
        out, counts = [], [0, 0, 0]
        for line in text.split("\n"):
            if line.lstrip().startswith("#"):
                out.append(line)
                continue
            body, *got = normalize_text(line, terms=terms, names=names)
            out.append(body)
            counts = [a + b for a, b in zip(counts, got)]
            if body != line:
                reports.append(
                    "%s %s [正名 %d，纠色 %d，补色 %d] %s → %s"
                    % (os.path.relpath(path, shell.ROOT), label, *got, line, body)
                )
        return "\n".join(out), counts

    for key in PROSE_FIELDS:
        if rec.get(key):
            rec[key], got = fix(rec[key], where + key)
            totals = [a + b for a, b in zip(totals, got)]
    for key in PROSE_SECTIONS:
        node = (rec.get("节") or {}).get(key)
        if node:
            rec["节"][key], got = fix(node, where + key)
            totals = [a + b for a, b in zip(totals, got)]
    for k, member in enumerate(rec.get("成员") or (), 1):
        got = normalize_record(member, terms, names, path, reports, where="第%d套·" % k)
        totals = [a + b for a, b in zip(totals, got)]
    return totals


def normalize_files(documents, builds):
    check_token_targets(load()[0])
    terms = forward_terms()
    names = Names(terms)
    totals = [0, 0, 0]
    changed = 0
    for path in builds:
        rec = migrate.load(path)
        reports = []
        counts = normalize_record(rec, terms, names, path, reports)
        if any(counts):
            totals = [a + b for a, b in zip(totals, counts)]
            atomic_write(path, migrate.dump(rec))
            changed += 1
            print("\n".join(reports))
    for p in documents:
        path = os.path.join(shell.ROOT, p)
        with open(path, encoding="utf-8", newline="") as f:
            original = f.read()
        lines = original.splitlines(keepends=True)
        skip = head_rows(lines)
        spans = {
            i: markup.row_title_end(line)
            for i, line in enumerate(lines)
            if i not in skip
            and not line.lstrip().startswith("#")
            and not KEY_LINE.match(line)
            and not RULE_LINE.match(line.strip())
        }
        reports = []
        for i, off in spans.items():
            old = lines[i]
            body, fixed, tinted, colored = normalize_text(
                old[off:], terms=terms, names=names
            )
            new = old[:off] + body
            if new == old:
                continue
            lines[i] = new
            counts = (fixed, tinted, colored)
            totals = [a + b for a, b in zip(totals, counts)]
            reports.append(
                "%s:%d [正名 %d，纠色 %d，补色 %d] %s → %s"
                % (
                    os.path.relpath(path, shell.ROOT),
                    i + 1,
                    *counts,
                    old.rstrip("\r\n"),
                    new.rstrip("\r\n"),
                )
            )
        result = "".join(lines)
        if result != original:
            atomic_write(path, result)
            changed += 1
            print("\n".join(reports))
    print("自动纠正：正名 %d，纠色 %d，补色 %d；改动 %d 个文件" % (*totals, changed))


def normalize(slug=None, *, builds=True):
    documents = list(pages(slug))
    normalize_files(documents, list(build_pages()) if builds else [])


def apply_builds():
    """独立运行时也只纠正配装散文，不碰槽位。"""
    normalize_files([], list(build_pages()))


def main() -> int:
    args = sys.argv[1:]
    if args[:1] == ["--distill"] and len(args) in (1, 2):
        distill(os.path.expanduser(args[1]) if len(args) == 2 else None)
    elif args == ["--perks"]:
        distill_perks()
    elif args == ["--builds"]:
        apply_builds()
    elif args[:1] == ["--normalize"] and len(args) <= 2:
        normalize(args[1], builds=False) if len(args) == 2 else normalize()
    elif args[:1] in (["--suggest"], ["--apply"]) and len(args) <= 2:
        (suggest if args[0] == "--suggest" else apply)(
            args[1] if len(args) == 2 else None
        )
    else:
        print(
            "用法：\n"
            "    python3 tools/items.py --distill [data/inventory-items.json]\n"
            "    python3 tools/items.py --perks\n"
            "    python3 tools/items.py --suggest [slug]\n"
            "    python3 tools/items.py --apply   [slug]\n"
            "    python3 tools/items.py --normalize [slug]\n"
            "    python3 tools/items.py --builds",
            file=sys.stderr,
        )
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
