"""配装推荐：references/builds/<赛季>/<slug>.json → builds/{catalog,shards,view,index,sets,new}。

用法：python3 tools/convert-build.py [slug]，省略 slug 即全部。

源稿只写名字，图标、链接与着色由 tools/vocab.py 从已生成的资料页现查——所以这个
生成器必须排在三个资料生成器之后、build-search.py 之前。查不到的名字当场中止：
错别字与站内改名因此暴露在构建时，而不是让页面上出现一个没图没链接的格子。

赛季走目录：references/builds/s29-凯旋纪念碑/ 里的配装编进 builds/shards/s29.json.gz，
由统一详情壳 builds/view/index.html?id=s29/<slug> 渲染；「凯旋纪念碑」直接落成面包屑
与徽章文字。SEASON 是当前赛季，只有它的配装进目录索引页与全站搜索；旧赛季照常打进
各自赛季分片，手里已有链接的人仍打得开。
"""

import gzip
import hashlib
import json
import os
import re
import sys
from html import escape
from urllib.parse import quote

import dim
import icons
import items
import migrate
import resolve
import rows
import shell
import vocab
from markup import (
    BRANCH,
    CLASSES,
    CO_SCENES,
    REVIEW_SCENES,
    SCENE_TAGS,
    SCENES,
    TIERS,
    die,
    inline,
    must,
    source_context,
    strip_pua,
    text_of,
    uncolor,
)

SRC_DIR = shell.BUILD_DIR
OUT_DIR = "builds"
SEASON = shell.SEASON  # 当前赛季只有一处定义，见 shell.py

# 六维恒为六格，顺序钉死：游戏内就是这个顺序，配装之间横着比才对得上位置。
STATS = ("生命", "近战", "手雷", "超能", "职业", "武器")
# 合集：一份源稿装 N 套可切换的配装，`# ` 分隔。头部写整份共有的那几个键
# （推荐人、描述、更新、场景、强度、核心），每套各写描述、标签、分支、核心与职业
# ——描述与标签正是它们互相区分的地方，写在头部就成了一排全选，什么也没说。
# 游戏内能存 20 套，站上收到 12：再多左栏那列比右栏还长，而一个角色常用的就五六套。
SET_MAX = 12
# 一队人各穿一套那种合集的职业格。索引页拿它当小节标题，与三个职业并列。
MIXED = "多职业"
PARTS = ("头盔", "护臂", "胸甲", "腿部", "职业物品")
PART_LABEL = {
    "头盔": "头盔",
    "护臂": "臂铠",
    "胸甲": "胸部护甲",
    "腿部": "腿部护甲",
    "职业物品": "职业物品",
}
# 职业、分支与配装三轴（场景·强度·标签）的表在 markup.py：那三样是源稿的词汇，而 build-terms.py
# 要把它们导给编辑台（审核台左栏按场景与职业建树、列表按分支上色），本文件的
# 名字带短横，import 不进去。分支同时决定同名条目查哪一页（星相「地狱火」在
# 烈日页与棱镜页各有一条，棱镜配装该链到棱镜页）。
# 元素名走全站那一份编码，徽章上照样着色——素着等于这一页自己开了个例外。
ELEMENT_TOKEN = {b: "el-%s" % slug for b, slug in BRANCH.items()}
# 一格一个名字的槽位：键即槽位名，源稿一行写完，值之间用「、」隔开。
# 「移动：」不查表——跳跃与瞬移这类移动手段站内还没有资料页，落成纯文本。


def must_title(rec, msg):
    title = (rec or {}).get("标题", "").strip()
    if not title:
        die(msg)
    return title


def guns(rec) -> "list[dict]":
    """这一套的传说武器：`[{名字, 词条}]`，值都取成「名字#主键」那一段。

    记录里本来就是切好的一对；这里只把主键接回名字后面，让下游与别的槽位同形。
    """
    return [
        {
            "名字": migrate.show(g),
            "词条": [migrate.show(p) for p in g.get("词条") or ()],
        }
        for g in migrate.flat(rec).get("传说武器") or []
    ]


def where(rec):
    """报错里的定位：这是哪一套配装。合集一个文件里五套，不说哪一套没法改。"""
    title = (rec or {}).get("标题", "")
    return "（配装/合集：%s）" % title if title else ""


def meta(rec, key, required=True):
    """记录里的一个值，取成字符串。多值键按源稿的写法用「、」接回去。

    **「键在但值空」与「键不在」是两回事**：源稿写着「星相：」而后面没有内容时，
    这一行是在的，只是这一套没有星相。required 判的是键在不在，不是值空不空。"""
    got = migrate.flat(rec)
    if key not in got:
        if required:
            die("源稿缺「%s：」一行%s" % (key, where(rec)))
        return ""
    v = got[key]
    # 值是 `{名字, 主键}` 一对，取成「名字#主键」那一段：查表按主键，显示要名字，
    # 两者在同一段里，取用的人按 vocab.cut() 分开。切法只有 migrate.show() 一处。
    if key == migrate.SETS:
        return " × ".join(migrate.show_set(x) for x in v)
    return (
        "、".join(migrate.show(x) for x in v)
        if isinstance(v, list)
        else (migrate.show(v) or "")
    )


def names(rec, key, required=True):
    """记录里的一个多值键。记录里本来就是数组，不必再切。"""
    got = migrate.flat(rec)
    if key not in got:
        if required:
            die("源稿缺「%s：」一行%s" % (key, where(rec)))
        return []
    v = got[key]
    if isinstance(v, list):
        return [migrate.show(x) for x in v]
    return [x.strip() for x in migrate.show(v).split("、") if x.strip()]


def query(text):
    """?q= 的值。汉字原样写进 href：浏览器导航时按页面编码（UTF-8）自己转成百分号，
    目标页 location.search 读到的与 quote() 那一份逐字相同，而一个汉字原样 3 字节、
    百分号写法 9 字节。ASCII 仍走 quote()：空格、&、#、+ 在查询串里各有意思，
    原样写会被读成分隔符（URLSearchParams 把 + 读成空格）。"""
    return "".join(c if ord(c) > 127 else quote(c) for c in text)


# 面板与六维的小图标：站内没有部位与属性的图，这两套自己画。图形语义一律 CSS/SVG
# 绘制，不借字形（design.md 二节：⯁ 与 ◈ 在中文字体栈下无字形）。
# 16×16 视框、1.4 描边、currentColor——颜色跟着标题走，不引入新色相。
GLYPH = {
    # 技能：三道叠起来的尖角，读作「一组技能」。与近战那把刀、手雷那颗弹都不撞。
    "技能": "M4 6.5 8 3l4 3.5M4 10 8 6.5l4 3.5M4 13.5 8 10l4 3.5",
    "星相": "M8 1.5 14.5 8 8 14.5 1.5 8Z",
    "碎片": "M8 2 14 12.5H2Z",
    "头盔": "M3 9a5 5 0 0 1 10 0v4H10v-2H6v2H3Z",
    "护臂": "M4.5 2h7l-1 5 1.5 7h-8L5.5 7Z",
    "胸甲": "M3 3.5h10l-1.5 9h-7Zm5 0v9",
    "腿部": "M6 2h4v7l3 5H6Z",
    "职业物品": "M4 2h8l-1.5 12h-5Zm4 0v12",
    "神器": "M8 1.5 14 5v6l-6 3.5L2 11V5Zm0 4.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z",
    "生命": "M6.5 2h3v4.5H14v3H9.5V14h-3V9.5H2v-3h4.5Z",
    # 近战是一把短刃：菱形（星相）与三角（碎片）已经占了几何形，刀有握柄与刃尖，
    # 16px 下仍分得出朝向。
    "近战": "M2.6 13.4 6.9 9.1M5.7 7.7 9.4 4l3.7 3.7-3.7 3.7Z",
    "手雷": "M8 5.5a4.2 4.2 0 1 1 0 8.4 4.2 4.2 0 0 1 0-8.4ZM6.5 4h3v1.6h-3ZM10 2.5l2.5 2",
    "超能": "M8 1.5 9.6 6.4 14.5 8 9.6 9.6 8 14.5 6.4 9.6 1.5 8 6.4 6.4Z",
    "职业": "M8 2a6 6 0 1 1 0 12A6 6 0 0 1 8 2Zm0 3.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6Z",
    # 武器是一把枪的侧影。
    # 不用弹壳：站内「弹药」是另一个概念，有自己的 --ammo-* 与四张购物清单页。
    "武器": "M1.6 6.2h12.8v2.4h-3.1l-1.3 2.6H7.5L7 8.6H5v3.5H3.2V8.6H1.6Z",
}


def glyph(key):
    """面板标题前那一枚。没登记就不画，标题照旧只有文字。

    这里只出一个 <use>，图形本身由 finish() 收进页首的 sprite、每种一份：合集页一页
    一百多枚，其实只有十四种，逐枚内联一页就多出二三十 KB。"""
    if key not in GLYPH:
        return ""
    return '<svg class="gl" aria-hidden="true"><use href="#gl%d"/></svg>' % list(
        GLYPH
    ).index(key)


USE = re.compile(r'<use href="#gl(\d+)"/>')


def sprite(out):
    """这一页 glyph() 引到的每种图形各出一个 <symbol>，收进一张不显示的 <svg>。

    外层 .gl 的宽高由样式表给，<use> 缺省占满它，symbol 的 16×16 视框随之缩进那
    14px 或 16px。描边（currentColor、1.4、圆角）写在 builds/style.css 的 .gl 上，
    从外层穿过 <use> 继承下来，path 上只留形状：五项描边写在每条 path 上时，十四种
    图形各用一次的单套页比逐枚内联还大 300 字节。"""
    keys = list(GLYPH)
    return '<svg aria-hidden="true" style="display:none">%s</svg>' % "".join(
        '<symbol id="gl%d" viewBox="0 0 16 16"><path d="%s"/></symbol>'
        % (i, GLYPH[keys[i]])
        for i in sorted({int(n) for n in USE.findall(out)})
    )


# 站内没有图的两类：位移技能连资料页都没有，神器在站内只是分节标题一行字。
# 两张表都由 tools/mods.py 从官方物品表蒸馏，图标放 builds/icons/。
EXTRAS = {"移动": ("moves.json", "--moves"), "神器本体": ("artifacts.json", "--arts")}


def extra(kind):
    """{名字: 图标路径}。查不到图标就中止——没图的格子在页面上看不出是漏了。"""
    fname, flag = EXTRAS[kind]
    path = os.path.join(shell.ROOT, "tools", fname)
    if not os.path.exists(path):
        die("缺 tools/%s，跑一次 python3 tools/mods.py %s" % (fname, flag))
    with open(path, encoding="utf-8") as f:
        table = json.load(f)
    for name, meta in table.items():
        if not meta.get("icon"):
            die("%s 还没有图标，跑一次 tools/mods.py --icons" % name)
    return {n: "builds/icons/%s" % m["icon"] for n, m in table.items()}


def group(title, cells, key=None, cols=None, tool="", head=""):
    """填表页的一个面板：标题 + 若干格。"""
    n = len(cells) if cols is None else cols
    if head:
        bar = ["<h3>%s</h3>" % head]
    elif title:
        bar = ["<h3>%s<span>%s</span>%s</h3>" % (glyph(key or title), title, tool)]
    else:
        bar = []
    return (
        ['<div class="slot" style="--n:%d">' % n]
        + bar
        + ['<ul class="cells">']
        + cells
        + ["</ul>", "</div>"]
    )


def row(panels, cls=""):
    """一行面板。行宽恒为版心：左右两缘落在同一条垂直线上，那是这一页的脊柱。

    cls='lead' 的行不拉满——主角行最多三格，拉满会让一格宽到 500px。
    """
    return (
        ['<div class="slot-row%s">' % (" " + cls if cls else "")] + panels + ["</div>"]
    )


def rig_of(cells, tool=""):
    """一把枪与它的 Perk 包成一组，供填表页武器行使用。"""
    live = [c for c in cells if " hidden" not in c]
    guns_n = sum(1 for c in live if "item gun" in c)
    return '<div class="rig" style="--n:%d;--c:%d">%s%s</div>' % (
        guns_n * 15 + (len(live) - guns_n) * 10,
        len(live),
        "".join(cells),
        tool,
    )


def solo_strip_data(idx, md):
    """单套卡片底部三格核心装备数据：[(图标路径, 名称, token, cls), ...]。"""
    branch = branch_of(md)
    prefer = "elements/%s" % BRANCH[branch]
    ex_armor = exotic_armor(md)
    ex_gun, _ = exotic_gun(md)
    leg_guns = guns(md)
    supers = names(md, "超能", required=False)

    def cell(e, token="", cls=""):
        return (e["icon"] or "", e["name"], token, cls)

    cells = []
    if ex_armor:
        cells.append(
            cell(vocab.pick(idx, ex_armor[0], "异域护甲", prefer=prefer), "exotic")
        )
    if ex_gun:
        cells.append(cell(vocab.pick(idx, ex_gun, "异域武器", prefer=prefer), "exotic"))
    elif leg_guns:
        cells.append(
            cell(vocab.pick(idx, leg_guns[0]["名字"], "传说武器", prefer=prefer), "leg")
        )
    if not ex_armor:
        rest = leg_guns if ex_gun else leg_guns[1:]
        if rest:
            cells.append(
                cell(vocab.pick(idx, rest[0]["名字"], "传说武器", prefer=prefer), "leg")
            )
    if supers:
        cells.append(
            cell(
                vocab.pick(idx, supers[0], "超能", prefer=prefer),
                cls="b-%s" % BRANCH[branch],
            )
        )
    return cells[:3]


def set_stages_data(idx, scenes, members, mixed=False):
    """合集卡片底部三行阶段数据：[(branch_slug, 核心图路径, 阶段名, [rk, cls, text], [[cls, name], ...]), ...]。"""
    rows_out = []
    for m in members[:3]:
        mb = branch_of(m)
        prefer = "elements/%s" % BRANCH[mb]
        mt = must_title(m, "合集里每一套都要有「标题」")
        roles = tags_of(m, scenes)
        role_raw = roles[0] if roles else ""
        if role_raw:
            rk = (
                "dps"
                if "输出" in role_raw
                else ("mech" if "机制" in role_raw else "util")
            )
            badge = [rk, "", role_raw]
        elif mixed:
            badge = ["", "", class_of(m)]
        else:
            badge = ["", ELEMENT_TOKEN[mb], mb]
        gear = []
        ea = exotic_armor(m)
        if ea:
            gear.append(
                ["exotic", vocab.pick(idx, ea[0], "异域护甲", prefer=prefer)["name"]]
            )
        eg, _ = exotic_gun(m)
        lg = guns(m)
        if eg:
            gear.append(
                ["exotic", vocab.pick(idx, eg, "异域武器", prefer=prefer)["name"]]
            )
        elif lg:
            gear.append(
                [
                    "st-leg",
                    vocab.pick(idx, lg[0]["名字"], "传说武器", prefer=prefer)["name"],
                ]
            )
        sp = names(m, "超能", required=False)
        if sp:
            gear.append(
                [
                    ELEMENT_TOKEN[mb],
                    vocab.pick(idx, sp[0], "超能", prefer=prefer)["name"],
                ]
            )
        rows_out.append(
            (
                BRANCH[mb],
                core_of(idx, m)["icon"] or "",
                mt,
                badge,
                gear[:3],
            )
        )
    return rows_out


def extract_item_keys(rec):
    """提取配装（或合集所有成员）槽位中的全部去重主键，供装备库「用过它的配装」索引。"""
    got = set()

    def walk(node):
        if isinstance(node, dict):
            if node.get("主键"):
                got.add(str(node["主键"]))
            for v in node.values():
                walk(v)
        elif isinstance(node, list):
            for v in node:
                walk(v)

    for block in migrate.blocks(rec):
        walk(block)
    return sorted(got)


# 三个分类轴的显示名。取值在 markup.py 一处定义（build-terms.py 要把同一批表
# 导给审核台，而带连字符的文件名 import 不进来）。受控词表：让人自由填会写出
# 「宗师」「大师终极」「终极难度」三种说法，索引页的筛选就分不出来了。
#
# 标签那一维的取值不在这里——它随场景变，见 markup.SCENE_TAGS。
FACETS = (("场景", "适用环境", SCENES), ("强度", "强度", TIERS))


def facet_picks(key, label, tags, single=False, co=(), review=()):
    """填表页的一栏标签。与详情页 facet() 同形（小标签 + 一排标签框），只是标签
    可点。值收在同一段里的隐藏 input 上，源稿的键不变——val() 照旧按 data-key 读
    一个 .value，不必为这几格另开一条取值路径。

    single 那一栏一次只选一个（场景、强度），标在容器上让 form.js 现读。
    co 是 single 的唯一豁免：写在容器上的那几个值彼此之间可以同时按下（raid 与
    地牢）。豁免写成数据而不是 form.js 里的一个 if——SCENES 那张表改了，这里
    自动跟着改。

    review 里的那几个值照样出按钮，但带 hidden，由 form.js 的 review() 在审核态
    掀开。**出而藏，不是不出**：不出的话 pressTags() 找不到按钮，审核台打开一份
    已经是这个值的稿子再存回去，那一行会被 sumTags() 重算成空。
    """
    return (
        '<div><p class="by-label">%s</p><span class="tags tagset"%s%s>%s</span>'
        '<input type="hidden" data-key="%s"></div>'
        % (
            label,
            ' data-single=""' if single else "",
            ' data-co="%s"' % TAB.join(co) if co else "",
            "".join(
                '<button type="button" aria-pressed="false"%s>%s</button>'
                % (' data-review="" hidden' if t in review else "", t)
                for t in tags
            ),
            key,
        )
    )


def tag_picks():
    """填表页的标签那一栏。取值随场景变，所以**把所有场景的标签一次全排出来**，
    每枚各带一个 data-for（拥有它的那些场景），由 form.js 按当前场景显示与隐藏。

    映射写在 DOM 上而不是 form.js 里：SCENE_TAGS 改一行，填表页跟着改，前端不必
    知道有几个场景、哪个场景有哪些标签。同一枚标签被两个场景共用时（raid 与地牢
    的那五枚）只出一次，data-for 里写两个场景。
    """
    owners = {}
    for scene in SCENES:
        for t in SCENE_TAGS[scene]:
            owners.setdefault(t, []).append(scene)
    return (
        '<div><p class="by-label">标签</p><span class="tags tagset" data-scoped="场景">'
        '%s</span><input type="hidden" data-key="标签"></div>'
        % "".join(
            '<button type="button" aria-pressed="false" data-for="%s"'
            " hidden>%s</button>" % (TAB.join(v), t)
            for t, v in owners.items()
        )
    )


# 卡片上那几个多值 data-* 的分隔符。制表符在属性里写成 &#9;，源码里看得见，
# 与 data-d 那一处同一条约定；分隔符不能是「、」，标签值本身不含制表符。
TAB = "&#9;"


SPIRIT = "之灵"

# 神器盘七个插槽各自的档位上限，顺序即插槽顺序。
ART_TIERS = (1, 1, 2, 2, 2, 3, 3)


def exotic_gun(md):
    """异域武器：(名字, [词条…])。没配就是 ('', [])。

    可 roll 的异域（零号修订、死亡信使这些）两列词条与传说枪一样能挑，源稿因此
    也写 `名字 | 词条、词条`；固定词条的异域仍是一个裸名字。
    """
    got = migrate.flat(md).get("异域武器")
    if isinstance(got, dict):
        return migrate.show(got), [migrate.show(p) for p in got.get("词条") or ()]
    return (got or ""), []


EX_IDX = None


def ex_perk_slot(name):
    """异域的词条查哪个槽：先看异域武器详解页上它自己那一条，没有再落回武器 PERK
    页。零号修订那一列可 roll 的词条在后一处，故我在的固有在前一处。

    源稿写了主键就按主键判：同名的两条（故我在的狼群弹药与加拉尔号角的那一条）
    各在各的槽，按名字判会判到先登记的那一条上去。"""
    bare, key = vocab.cut(name)
    if key:
        return "异域词条" if vocab.by_key(key, "异域词条") else "Perk"
    got = (EX_IDX or {}).get(vocab.key_of(bare)) or ()
    return "异域词条" if any(e.get("kind") == "异域词条" for e in got) else "Perk"


def exotic_armor(md):
    """异域护甲：一件，或者异域职业物品加它的一到两条之灵。

    异域职业物品一件装备带两条异域词条，两条各从它自己的一栏里开（一栏 8 条），
    所以源稿写职业物品本身，再跟「…之灵」。只写一条的是另一栏随意：填表页与审核
    都放行这种写法（「坚忍克己、噬星者之灵」）。别的异域护甲一次只能穿一件。
    """
    got = names(md, "异域护甲", required=False)
    if len(got) > 3:
        die("「异域护甲：」最多三项，源稿写的是 %r" % "、".join(got))
    if len(got) > 1 and not all(vocab.bare(n).endswith(SPIRIT) for n in got[1:]):
        die(
            "「异域护甲：」写两三项只有异域职业物品那一种，第一项之后都得是「…%s」，"
            "源稿写的是 %r" % (SPIRIT, "、".join(got))
        )
    return got


def page_items(md):
    """源稿配过的每一件东西：(名字, 槽位, kind)。

    核心从这里挑，闸门与填表页的候选是同一份。**顺序即同名时的优先级**：主角在前
    （异域、传说枪、套装），配料在后——「全知之眼」既是异域护甲也是一把传说狙，
    两格都配了时那枚 96px 的图该是主角那一件。位移技能不在内：站内没有它的资料页，
    查不到图。
    """
    out = []
    got, ex_perks = exotic_gun(md)
    if got:
        out.append((got, "异域武器", None))
    out += [(p, ex_perk_slot(p), None) for p in ex_perks]
    out += [(n, "异域护甲", None) for n in exotic_armor(md)]
    for gun in guns(md):
        out.append((gun["名字"], "传说武器", None))
        out += [(p, "Perk", None) for p in gun["词条"]]
    for seg in meta(md, "套装", required=False).split("×"):
        m = re.match(r"^(.+?)\s*([24])\s*件$", seg.strip())
        if m:
            out.append((m.group(1).strip(), "套装", "%s 件" % m.group(2)))
    for key in ("超能", "手雷", "近战", "职业技能", "星相", "碎片"):
        out += [(n, key, None) for n in names(md, key, required=False)]
    for part in PARTS:
        out += [(n, "护甲模组", part) for n in names(md, part, required=False)]
    art = meta(md, "神器", required=False)
    if art:
        out += [(n, "神器", art) for n in names(md, "模组", required=False)]
    return out


def core_pick(idx, md, prefer):
    """核心那枚 96px 的图。可以是本页配过的任一件东西，不限异域。"""
    core = meta(md, "核心")
    # **核心不戳主键**：它是一个指回本页某一格的引用，不是独立的一件东西，
    # 所以按名字回查那一格，主键从那一格上拿。
    hit = [x for x in page_items(md) if vocab.bare(x[0]) == core]
    if not hit:
        die("「核心：」要等于本页配过的某一件东西，源稿写的是 %r" % core)
    # 交那一格的「名字#主键」，不交光名字：同名的几条（「极高反射」既是手枪也是
    # 火箭手枪）按名字分不出来，而那一格的主键早就钉死了是哪一条。
    return vocab.pick(idx, hit[0][0], hit[0][1], kind=hit[0][2], prefer=prefer)


def section_of(rec, name):
    """取一个散文分节的正文。记录里它就是一个字段，不必再切边界。"""
    return ((rec.get("节") or {}).get(name) or "").strip()


def prose(text):
    """空行分段、段内换行落成 <br>。注解、合集介绍与审核意见共用这一份。"""
    return [
        "<p>%s</p>" % inline("<br>".join(b.strip().split("\n")), rich=True)
        for b in re.split(r"\n\s*\n", text)
        if b.strip()
    ]


def branch_of(md):
    branch = meta(md, "分支")
    if branch not in BRANCH:
        die(
            "「分支：」要写六个分支之一（%s），源稿写的是 %r"
            % ("、".join(BRANCH), branch)
        )
    return branch


def class_of(md):
    who = vocab.bare(meta(md, "职业"))
    if who not in CLASSES:
        die("「职业：」要写猎人、泰坦、术士之一，源稿写的是 %r" % who)
    return who


def tier_of(md):
    tier = meta(md, "强度")
    if tier not in TIERS:
        die("「强度：」要写 %s 之一，源稿写的是 %r" % ("、".join(TIERS), tier))
    return tier


def stamp_of(md):
    stamp = meta(md, "更新")
    if not re.fullmatch(r"\d{4}\.\d{1,2}\.\d{1,2}", stamp):
        die("「更新：」要写成 YYYY.M.D，源稿写的是 %r" % stamp)
    return stamp


def split_set(rec):
    """记录 → (头部, [每套的记录, …])。`成员` 非空即合集，首个记录是头部。

    单套配装成员为空、头部即整份——两条路因此共用一个入口。
    成员记录内部就是单套配装的形状，blocks_of() 按条原样复用。

    「合集：是」与 `成员` 互为断言，缺一即中止。
    """
    head, members = rec, list(rec.get("成员") or ())
    flag = meta(head, "合集", required=False)
    if flag and flag != "是":
        die("「合集：」只认「是」；不是合集就把整行删掉，源稿写的是 %r" % flag)
    if bool(members) != bool(flag):
        die(
            "「合集：是」与第二个「# 」要么都在要么都不在：现在标记%s、成员 %d 套"
            % ("在" if flag else "不在", len(members))
        )
    if members and not 2 <= len(members) <= SET_MAX:
        die("一个合集要 2 到 %d 套，源稿写了 %d 套" % (SET_MAX, len(members)))
    return head, members


def scene_of(md):
    """「场景：」。**必填、且只能写一个**，唯一放行的多值组合是 raid + 地牢。

    单选这一条撑着标签那一维：标签的取值随场景变（SCENE_TAGS），一套配装同时
    落在 raid 与 PVP 两个场景里就没有一个确定的标签集。raid 与地牢共用同一套
    标签，所以那一个组合放得过去。
    """
    got = names(md, "场景")
    for x in got:
        if x not in SCENES:
            die("「场景：」要写 %s 之中的，源稿写的是 %r" % ("、".join(SCENES), x))
    if len(got) > 1 and set(got) != CO_SCENES:
        die(
            "「场景：」只能写一个，唯一的例外是「%s」；源稿写的是 %r"
            % ("、".join(sorted(CO_SCENES, key=SCENES.index)), "、".join(got))
        )
    # **按 SCENES 归序，不留源稿的书写顺序。**索引页拿 scene[0] 定这张卡落在哪
    # 一节，写「地牢、raid」的稿子会掉进地牢那一节，与「raid、地牢」的同伴分家，
    # 而两种写法都合法、闸门都放行、页面上也看不出。
    return sorted(got, key=SCENES.index)


def tags_of(md, scenes):
    """「标签：」。取值随场景，见 markup.SCENE_TAGS。

    没有标签集的那三个场景（宗师/终极、日常、功能性）**整行必须不写**：写了也
    没有筛选入口，卡片上却会多出一枚点不动的标签。有标签集的场景可写可不写：
    标签说的是这套在队伍里干什么，说不出分工的那些不该被逼着挑一个凑数。
    """
    vocab = SCENE_TAGS[scenes[0]]
    got = names(md, "标签", required=False)
    if not vocab:
        if got:
            die(
                "「%s」这个场景没有标签，「标签：」整行删掉；源稿写的是 %r"
                % (scenes[0], "、".join(got))
            )
        return []
    for x in got:
        if x not in vocab:
            die("「%s」的标签只有 %s，源稿写的是 %r" % (scenes[0], "、".join(vocab), x))
    return got


# 合集那枚图最多拼四枚：五枚起每一块就小到认不出是什么，而一份合集常用的
# 也就四五套。
SET_TILES = 4


def core_of(idx, md):
    """这一套的核心那一条词表记录。"""
    return core_pick(idx, md, "elements/%s" % BRANCH[branch_of(md)])


def set_facts(idx, head, members):
    """一份合集摊平之后的四件事：强调色取哪个分支、拼图那几枚核心、职业、标签。

    详情页与索引页的卡片都要它们，算法只此一处。
    """
    # 页面级的强调色取第一套的分支：一份合集常在同一个分支里换装，换了也总得挑
    # 一个，第一套是作者摆在最前面的那一套。每套自己那一层另戴 b-<分支>。
    branch = branch_of(members[0])
    # **合集头部不写「核心：」**：那枚图由各套的核心拼出来，再让人挑一个就是
    # 同一件事的第二个来源——它还会随着某一套换装变陈旧，而源稿上看不出来。
    cores, seen = [], set()
    for m in members:
        e = core_of(idx, m)
        if e["name"] not in seen and len(cores) < SET_TILES:
            seen.add(e["name"])
            cores.append(e)
    who = [c for c in CLASSES if c in {class_of(m) for m in members}]
    # 标签每套一个、并起来去重。场景写在合集头部（整份一个），所以每套的标签
    # 都按同一套词表验。
    scenes = scene_of(head)
    roles = []
    for m in members:
        for r in tags_of(m, scenes):
            if r not in roles:
                roles.append(r)
    return branch, cores, who, roles


def finish(o, scripts):
    """收尾：把 <script defer> 接在 </body> 之前。shell.foot() 已经吐了
    </body></html>，直接往后接会让它跑到文档外面去。scripts 里一项是路径，
    或（路径, 附加属性）。

    页里有 glyph() 的 <use> 时，sprite 接在 <main> 的开标签后面：放到文末的话，
    大页面还没下完时前面那些 <use> 指着一个还不存在的 symbol，标题前是空的。"""
    out = "\n".join(x for x in o if x != "") + "\n"
    if USE.search(out):
        at = must(
            re.search(r"<main\b[^>]*>", out),
            "页里有面板图标却没有 <main>，sprite 无处可放",
        ).end()
        out = out[:at] + "\n" + sprite(out) + out[at:]
    tags = "".join(
        '<script src="%s"%s defer></script>\n'
        % (s if isinstance(s, tuple) else (s, ""))
        for s in scripts
    )
    return out.replace("\n</body>\n", "\n" + tags + "</body>\n")


def page_url(season, slug):
    return "%s/%s/view/index.html?id=%s/%s" % (shell.SITE_URL, OUT_DIR, season, slug)


TIP_SW_CHIP = (
    '<button id="tipsw" class="toggle" type="button" data-tip-sw>详情开关</button>'
)
SHOT_CHIP = (
    '<button id="shot" class="op" type="button" data-shot="#sheet">截图</button>'
)


SITE_SECTION = "配装推荐"
# 合集索引页在首页「配装」组里就叫这个名字，面包屑与标题跟着它，一处定义。
SETS_SECTION = "配装合集"
SETS_DESC = (
    "Destiny 2 配装合集：同一角色的多套配装按场景切换使用，"
    "按场景分节、职业分组，逐套列出技能、武器、护甲与神器模组。"
)
# 填表页在首页「攻略与工具」里就叫这个名字，面包屑与标题跟着它，一处定义。
# 它不挂在配装推荐下面：首页直接进得来，读者也不必先看过配装才来填一份。
FORM_NAME = "配装工具"
# 合集那一页的名字。它挂在配装工具下面（面包屑 Starside / 配装工具 / 合集工具），
# 入口在合集索引页标题右边。
SET_FORM_NAME = "合集工具"
INDEX_DESC = "按场景分节的 Destiny 2 配装推荐：职业、武器、护甲、神器模组与六维属性，每一格都链回站内资料页。"


def season_dirs():
    """references/builds/ 下的赛季目录，返回 (s29, 凯旋纪念碑) 一串。"""
    out = []
    for name in sorted(os.listdir(SRC_DIR)):
        if not os.path.isdir(os.path.join(SRC_DIR, name)):
            continue
        m = must(
            re.match(r"^(s\d+)-(.+)$", name),
            "赛季目录要写成「s29-赛季名」，现在叫 %r" % name,
        )
        out.append((name, m.group(1), m.group(2)))
    if not out:
        die("references/builds/ 下没有赛季目录")
    return out


def gear_terms(md, members):
    """提取配装（或合集所有成员）用到的武器、金装、套装、超能、技能、星相、碎片、神器与模组名，供索引页检索。"""
    sources = members if members else [md]
    seen = []
    seen_set = set()
    for rec in sources:
        raw = [vocab.bare(name) for name, _, _ in page_items(rec)]
        raw += [vocab.bare(n) for n in names(rec, "移动", required=False)]
        art = meta(rec, "神器", required=False)
        if art:
            raw.append(vocab.bare(art))
        for item in raw:
            if item and item not in seen_set:
                seen_set.add(item)
                seen.append(item)
    return seen


def _parse_by(rec):
    out = []
    for line in rec.get("推荐人") or ():
        parts = [x.strip() for x in line.split("|")]
        name, url = parts[0], parts[1] if len(parts) > 1 else ""
        if not name:
            die("「推荐人：」的名字不能空")
        if len(parts) > 2:
            die("「推荐人：」最多两段（名字 | 链接），源稿写的是 %r" % line)
        out.append([name, url] if url else [name])
    if not out:
        die("源稿缺「推荐人：」一行")
    return out


def validate_prose(slug, frags):
    """散文着色与残留标记闸门：覆盖描述、注解、合集介绍与审核意见。"""
    if not frags:
        return
    naked = items.naked_text(frags)
    mech_names = items.Names(w for w in items.MECH if w not in items.LOOSE)
    left = sorted(
        {w for _, _, w in items.hits_in(naked, items.MECH, mech_names, keys=False)}
    )
    if left:
        die(
            "%s 的描述或注解里这些术语没着色：%s\n"
            "  写成 {token|词}，token 见 items.py 的 MECH" % (slug, "、".join(left))
        )
    for frag in frags:
        if "{" in frag:
            die("%s 有没转换的着色标记" % slug)


def validate_member(idx, descs, mv, arts_raw, rec, scenes, url, slug):
    """单套（或合集内成员）全量构建校验：词表、移动、神器、套装、六维、DIM 与悬停说明覆盖。"""
    must_title(rec, "配装源稿必须有「标题」")
    branch = branch_of(rec)
    who = class_of(rec)
    prefer = "elements/%s" % BRANCH[branch]
    tags_of(rec, scenes)
    core_pick(idx, rec, prefer)

    used_entries = [
        vocab.pick(idx, who, "职业", kind="分节"),
        vocab.pick(idx, who, "元素", kind="分节", prefer=prefer),
    ]
    for key in ("超能", "星相", "碎片"):
        for n in names(rec, key):
            used_entries.append(vocab.pick(idx, n, key, prefer=prefer))
    for key in ("手雷", "近战", "职业技能"):
        for n in names(rec, key, required=False):
            used_entries.append(vocab.pick(idx, n, key, prefer=prefer))
    mv_val = meta(rec, "移动", required=False)
    if mv_val and mv_val not in mv:
        die(
            "「移动：%s」不在位移技能表里。官方叫法见 tools/moves.json：%s"
            % (mv_val, "、".join(sorted(mv)))
        )

    ex_g, ex_p = exotic_gun(rec)
    if ex_g:
        used_entries.append(vocab.pick(idx, ex_g, "异域武器", prefer=prefer))
        for p in ex_p:
            used_entries.append(vocab.pick(idx, p, ex_perk_slot(p), prefer=prefer))
    for g in guns(rec):
        used_entries.append(vocab.pick(idx, g["名字"], "传说武器", prefer=prefer))
        for p in g["词条"]:
            used_entries.append(vocab.pick(idx, p, "Perk", prefer=prefer))

    for n in exotic_armor(rec):
        used_entries.append(vocab.pick(idx, n, "异域护甲", prefer=prefer))

    sets_spec = meta(rec, "套装", required=False)
    if sets_spec:
        segs = sets_spec.split("×")
        if len(segs) not in (1, 2):
            die("「套装：」最多两段，源稿写的是 %r" % sets_spec)
        for seg in segs:
            m = must(
                re.match(r"^(.+?)\s*([24])\s*件$", seg.strip()),
                "「套装：」要写「套装名 N 件」，N 是 2 或 4，源稿写的是 %r" % seg,
            )
            used_entries.append(
                vocab.pick(idx, m.group(1).strip(), "套装", kind="%s 件" % m.group(2), prefer="")
            )

    for part in PARTS:
        for n in names(rec, part, required=False):
            used_entries.append(vocab.pick(idx, n, "护甲模组", prefer=prefer, kind=part))

    art = meta(rec, "神器", required=False)
    picked = names(rec, "模组", required=False)
    if art and picked:
        if items.norm(art) not in arts_raw:
            die("「神器：%s」不在神器表里" % art)
        for n in picked:
            used_entries.append(vocab.pick(idx, n, "神器", prefer=prefer, kind=art))
    elif picked:
        die("写了「模组：」却没写「神器：」，模组归属定不下来%s" % where(rec))

    stat_parts = [x.strip() for x in meta(rec, "六维").split("｜")]
    if len(stat_parts) != len(STATS):
        die("「六维：」要写六格、用「｜」隔开，源稿写的是 %d 格" % len(stat_parts))
    for want, cell in zip(STATS, stat_parts):
        if not cell.startswith(want):
            die(
                "「六维：」第 %d 格要以「%s」开头，源稿写的是 %r"
                % (STATS.index(want) + 1, want, cell)
            )

    dim.loadout(rec, url)

    keys = {
        "%s\t%s\t%s" % (e["page"], e["name"], e["kind"])
        for e in used_entries
        if e.get("desc")
    }
    lost = [k.replace("\t", " / ") for k in sorted(keys) if k not in descs]
    if lost:
        die("%s 有 %d 格的悬停说明不在说明表里：%s" % (slug, len(lost), "、".join(lost[:6])))
    return keys


def build(idx, descs, mv, arts_raw, dirname, season, slug):
    src = os.path.join(SRC_DIR, dirname, slug + ".json")
    with source_context(os.path.relpath(os.path.realpath(src), shell.ROOT)):
        md = migrate.load(src)
        head, members = split_set(md)
        title = must_title(
            head, "合集源稿里必须有「标题」" if members else "源稿里必须有「标题」"
        )
        stamp = stamp_of(head)
        tier = tier_of(head)
        scenes = scene_of(head)
        by_pairs = _parse_by(head)
        base_url = page_url(season, slug)

        prose_frags = []
        h_desc = meta(head, "描述", required=False)
        if h_desc:
            prose_frags.append(inline(h_desc, rich=True))
        h_verdict = section_of(head, "审核意见")
        if h_verdict:
            prose_frags.append("\n".join(prose(h_verdict)))
        if members:
            h_intro = section_of(head, "合集介绍")
            if h_intro:
                prose_frags.append("\n".join(prose(h_intro)))

        desc_keys = set()
        for i, rec in enumerate(members or [md], 1):
            m_url = "%s#set-%d" % (base_url, i) if members else base_url
            desc_keys |= validate_member(idx, descs, mv, arts_raw, rec, scenes, m_url, slug)
            if members:
                m_desc = meta(rec, "描述", required=False)
                if m_desc:
                    prose_frags.append(inline(m_desc, rich=True))
            m_note = section_of(rec, "注解")
            if m_note:
                prose_frags.append("\n".join(prose(m_note)))
        validate_prose(slug, prose_frags)

        if members:
            branch, cores, who, roles = set_facts(idx, head, members)
            cls = who[0] if len(who) == 1 else MIXED
            core_icons = [c["icon"] or "" for c in cores]
            tags = roles
            strip_data = []
            stages_data = set_stages_data(idx, scenes, members, mixed=(cls == MIXED))
        else:
            branch = branch_of(md)
            core_icons = [core_pick(idx, md, "elements/%s" % BRANCH[branch])["icon"] or ""]
            cls = class_of(md)
            tags = tags_of(md, scenes)
            strip_data = solo_strip_data(idx, md)
            stages_data = []
        return {
            "t": title,
            "season": season,
            "slug": slug,
            "stamp": stamp,
            "desc": text_of(inline(h_desc, rich=True), collapse=True),
            "class": cls,
            "tags": tags,
            "scene": scenes,
            "tier": tier,
            "branch": BRANCH[branch],
            "branch_cn": branch,
            "verdict": text_of(
                inline(" ".join(h_verdict.split()), rich=True),
                collapse=True,
            ),
            "authors": [pair[0] for pair in by_pairs],
            "core_icons": core_icons,
            "strip_data": strip_data,
            "stages_data": stages_data,
            "gear": gear_terms(md, members),
            "item_keys": extract_item_keys(md),
            "set": len(members),
            "desc_keys": sorted(desc_keys),
            "md": md,
        }


def render_shards(idx, descs, made):
    """按赛季写出详情数据包 site/builds/shards/<season>.json.gz 与本地 .js 兜底。"""
    mv = {n: os.path.normpath(p).replace("\\", "/") for n, p in extra("移动").items()}
    arts_raw = {
        items.norm(n): os.path.normpath(p).replace("\\", "/")
        for n, p in extra("神器本体").items()
    }
    by_season = {}
    for m in made:
        by_season.setdefault(m["season"], []).append(m)

    out_dir = os.path.join(shell.SITE, OUT_DIR, "shards")
    os.makedirs(out_dir, exist_ok=True)
    vers = {}
    all_live_keys = set()
    for dirname, season, name_cn in season_dirs():
        items_in = sorted(by_season.get(season, ()), key=lambda x: x["slug"])
        if not items_in:
            continue
        pool = {}
        pool_at = {}

        def pool_key(e, raw_show):
            q_val = query(e["q"]) if e["q"] and vocab.searchable(e["page"]) else ""
            ic = os.path.normpath(e["icon"]).replace("\\", "/") if e.get("icon") else ""
            d_kind = e["kind"] if e.get("desc") else None
            tup = (
                e["name"],
                e["page"],
                e["anchor"],
                q_val,
                ic,
                e["token"],
                e.get("sub", ""),
                d_kind,
                raw_show,
            )
            k = pool_at.get(tup)
            if k is None:
                k = "k%d" % len(pool)
                pool_at[tup] = k
                pool[k] = list(tup)
            return k

        cls_pool = {}
        elem_pool = {}
        used_moves = {}
        used_arts = {}

        def pack_member(rec, url, scenes):
            branch = branch_of(rec)
            prefer = "elements/%s" % BRANCH[branch]
            who = class_of(rec)
            if who not in cls_pool:
                cls_pool[who] = pool_key(vocab.pick(idx, who, "职业", kind="分节"), who)
            eb_key = "%s\t%s" % (who, branch)
            if eb_key not in elem_pool:
                elem_pool[eb_key] = pool_key(
                    vocab.pick(idx, who, "元素", kind="分节", prefer=prefer), who
                )
            sects = rec.get("节") or {}
            cls_sect = sects.get("职业") or {}
            wpn_sect = sects.get("武器") or {}
            arm_sect = sects.get("护甲") or {}
            art_sect = sects.get("神器") or {}
            stat_sect = sects.get("六维") or {}

            cls_raw = migrate.show(cls_sect["职业"])
            cls_k = pool_key(vocab.pick(idx, cls_raw, "职业", kind="分节"), cls_raw)
            core_e = core_pick(idx, rec, prefer)
            core_k = pool_key(core_e, core_e["name"])
            core_name = meta(rec, "核心")

            slots = {}
            for cn, en in (
                ("超能", "super"),
                ("星相", "aspect"),
                ("碎片", "fragment"),
                ("手雷", "grenade"),
                ("近战", "melee"),
                ("职业技能", "classAbility"),
            ):
                if cn in cls_sect:
                    slots[en] = [
                        pool_key(vocab.pick(idx, n, cn, prefer=prefer), n)
                        for n in names(rec, cn, required=False)
                    ]
            if "移动" in cls_sect:
                mv_names = names(rec, "移动", required=False)
                slots["move"] = mv_names
                for mn in mv_names:
                    if mn in mv:
                        used_moves[mn] = mv[mn]
            if "异域武器" in wpn_sect:
                ex_g, ex_p = exotic_gun(rec)
                gk = pool_key(vocab.pick(idx, ex_g, "异域武器", prefer=prefer), ex_g)
                pk = [
                    pool_key(vocab.pick(idx, p, ex_perk_slot(p), prefer=prefer), p)
                    for p in ex_p
                ]
                slots["exGun"] = [gk, pk] if pk else [gk]
            if "传说武器" in wpn_sect:
                g_list = []
                for g in guns(rec):
                    gk = pool_key(
                        vocab.pick(idx, g["名字"], "传说武器", prefer=prefer), g["名字"]
                    )
                    pk = [
                        pool_key(vocab.pick(idx, p, "Perk", prefer=prefer), p)
                        for p in g["词条"]
                    ]
                    g_list.append([gk, pk] if pk else [gk])
                slots["guns"] = g_list
            if "异域护甲" in arm_sect:
                slots["exArmor"] = [
                    pool_key(vocab.pick(idx, n, "异域护甲", prefer=prefer), n)
                    for n in exotic_armor(rec)
                ]
            if "套装" in arm_sect:
                s_list = []
                for x in arm_sect["套装"]:
                    raw_s = migrate.show(x)
                    cnt = x["件数"]
                    s_list.append(
                        [
                            pool_key(
                                vocab.pick(idx, raw_s, "套装", kind=cnt, prefer=""), raw_s
                            ),
                            cnt,
                        ]
                    )
                slots["sets"] = s_list
            parts_map = {}
            for part in PARTS:
                if part in arm_sect:
                    parts_map[part] = [
                        pool_key(
                            vocab.pick(idx, n, "护甲模组", prefer=prefer, kind=part), n
                        )
                        for n in names(rec, part, required=False)
                    ]
            if parts_map:
                slots["parts"] = parts_map
            if "神器" in art_sect:
                art_name = meta(rec, "神器", required=False)
                slots["art"] = art_name
                norm_art = items.norm(art_name)
                if norm_art in arts_raw:
                    used_arts[art_name] = arts_raw[norm_art]
                if "模组" in art_sect:
                    slots["artMods"] = [
                        pool_key(
                            vocab.pick(idx, n, "神器", prefer=prefer, kind=art_name), n
                        )
                        for n in names(rec, "模组", required=False)
                    ]

            mem = {
                "t": must_title(rec, "配装源稿必须有「标题」"),
                "cls": who,
                "clsKey": cls_k,
                "br": branch,
                "core": core_k,
                "slots": slots,
                "dim": dim.loadout(rec, url),
            }
            if core_name != core_e["name"]:
                mem["coreName"] = core_name
            mtags = tags_of(rec, scenes)
            if mtags:
                mem["tag"] = mtags
            if "描述" in rec:
                desc_raw = rec["描述"]
                if desc_raw:
                    mem["descHtml"] = inline(desc_raw, rich=True)
                mem["descMd"] = uncolor(desc_raw)
            if "六维" in stat_sect:
                s_parts = [x.strip() for x in stat_sect["六维"].split("｜")]
                mem["stats"] = [
                    cell[len(want) :].strip() for want, cell in zip(STATS, s_parts)
                ]
            if "注解" in sects:
                n_raw = sects["注解"]
                if n_raw.strip():
                    mem["notesHtml"] = "\n".join(prose(n_raw.strip()))
                mem["notesMd"] = uncolor(n_raw)
            empty_sects = [
                sn for sn, sv in sects.items() if isinstance(sv, dict) and not sv
            ]
            if empty_sects:
                mem["emptySects"] = empty_sects
            skipped = dim.skipped_mods(rec)
            if skipped:
                mem["skippedMods"] = skipped
            return mem

        builds_map = {}
        for m in items_in:
            md = m["md"]
            slug = m["slug"]
            head, members = split_set(md)
            scenes = scene_of(head)
            base_url = page_url(season, slug)
            foot_note = meta(head, "页脚", required=False)
            if members:
                _, cores, _, roles = set_facts(idx, head, members)
                entry = {
                    "t": must_title(head, "合集源稿里必须有「标题」"),
                    "u": meta(head, "更新"),
                    "by": _parse_by(head),
                    "sc": scenes,
                    "tr": tier_of(head),
                    "set": len(members),
                    "cores": [pool_key(c, c["name"]) for c in cores],
                    "members": [
                        pack_member(mem, "%s#set-%d" % (base_url, i), scenes)
                        for i, mem in enumerate(members, 1)
                    ],
                }
                if roles:
                    entry["tag"] = roles
                h_desc = meta(head, "描述", required=False)
                if h_desc:
                    entry["descHtml"] = inline(h_desc, rich=True)
                h_verdict = section_of(head, "审核意见")
                if h_verdict:
                    entry["verdictHtml"] = "\n".join(prose(h_verdict))
                h_intro = section_of(head, "合集介绍")
                if h_intro:
                    entry["introHtml"] = "\n".join(prose(h_intro))
            else:
                entry = {
                    "u": meta(md, "更新"),
                    "by": _parse_by(md),
                    "sc": scenes,
                    "tr": tier_of(md),
                    "set": 0,
                    "members": [pack_member(md, base_url, scenes)],
                }
                sects = md.get("节") or {}
                if "审核意见" in sects:
                    v_raw = sects["审核意见"]
                    if v_raw.strip():
                        entry["verdictHtml"] = "\n".join(prose(v_raw.strip()))
                    entry["verdictMd"] = uncolor(v_raw)
            if foot_note:
                entry["foot"] = foot_note
            builds_map[slug] = entry

        payload = {
            "season": season,
            "seasonCn": name_cn,
            "seasonDir": dirname,
            "pool": pool,
            "clsPool": cls_pool,
            "elemPool": elem_pool,
            "moves": used_moves,
            "arts": used_arts,
            "builds": builds_map,
        }
        gz_path = os.path.join(out_dir, "%s.json.gz" % season)
        ver, gz_len = write_gz(gz_path, payload)
        full = {"ver": ver, **payload}
        raw_json = json.dumps(
            full, ensure_ascii=False, separators=(",", ":"), sort_keys=True
        )
        with open(
            os.path.join(out_dir, "%s.js" % season), "w", encoding="utf-8"
        ) as f:
            f.write("window.starsideShard_%s = %s;\n" % (season, raw_json))
        shard_keys = {
            "%s\t%s\t%s" % (e[1], e[0], e[7])
            for e in pool.values()
            if e[7] is not None
        }
        lost = [k.replace("\t", " / ") for k in sorted(shard_keys) if k not in descs]
        if lost:
            die(
                "builds/shards/%s.json.gz 有 %d 格的悬停说明不在说明表里：%s"
                % (season, len(lost), "、".join(lost[:6]))
            )
        all_live_keys |= shard_keys
        vers[season] = ver
        print(
            "builds/shards/%s.json.gz —— %.1f KB（ver=%s，%d 套配装，pool %d 项）"
            % (season, gz_len / 1024, ver, len(builds_map), len(pool))
        )
    return vers, all_live_keys


VIEW_BUNDLE_SRCS = ("boot.js", "tip.js", "set.js", "likes.js", "render.js")
VIEW_BUNDLE = "view.bundle.js"


def build_view_bundle():
    """将 builds/view/ 使用的 5 个脚本按依赖顺序确定性合并为 site/builds/view.bundle.js。"""
    base = os.path.join(shell.SITE, OUT_DIR)
    parts = []
    for name in VIEW_BUNDLE_SRCS:
        with open(os.path.join(base, name), encoding="utf-8") as f:
            parts.append(f.read().rstrip())
    bundle = ";\n".join(parts) + "\n"
    with open(os.path.join(base, VIEW_BUNDLE), "w", encoding="utf-8") as f:
        f.write(bundle)


def render_view(stamp, shard_vers, live_ver=""):
    """统一配装详情薄壳：site/builds/view/index.html。

    <main> 后紧邻 3 行同步内联脚本按 ?id=s29/<slug> 立即挂接 data-src/data-kind/data-url，
    确保 shell.EDIT 与 admin/edit.js 无需任何修改即可识别就地编辑目标。
    """
    build_view_bundle()
    seasons_map = {sn: dn for dn, sn, _ in season_dirs()}
    seasons_js = json.dumps(seasons_map, ensure_ascii=False, separators=(",", ":"))
    shards_js = json.dumps(shard_vers, ensure_ascii=False, separators=(",", ":"))
    shards_attr = escape(shards_js, quote=True)
    seasons_attr = escape(seasons_js, quote=True)
    pre_shard = (
        '<script>(function(){if(location.protocol==="file:"||typeof DecompressionStream!=="function"||typeof fetch!=="function")return;'
        'var V=%s,p=(new URLSearchParams(location.search).get("id")||"").split("/");'
        'if(p.length!==2||!Object.prototype.hasOwnProperty.call(V,p[0])||!/^[a-z0-9][a-z0-9-]*$/.test(p[1]))return;'
        'var sv=V[p[0]],r=new URL("../shards/"+p[0]+".json.gz"+(sv?"?v="+encodeURIComponent(sv):""),document.baseURI).href,loc=location.hostname==="localhost"||location.hostname==="127.0.0.1";'
        '(window.__ssPre=window.__ssPre||{})[r]=(!loc&&typeof caches!=="undefined"?caches.open("starside-builds-v1").then(function(c){return c.match(r).then(function(x){return x?x.arrayBuffer().then(function(b){return{b:b,h:true}}):null})}).catch(function(){return null}):Promise.resolve(null)).then(function(hit){if(hit)return hit;return fetch(r,{priority:"high"}).then(function(x){if(!x.ok)throw Error("HTTP "+x.status+" "+r);return x.arrayBuffer().then(function(b){return{b:b,h:false}})})}).catch(function(e){return{e:e}})})()</script>'
        % shards_js
    )
    sync_boot = (
        "<script>(function(){\n"
        'var S=%s,m=document.getElementById("build-view"),p=(new URLSearchParams(location.search).get("id")||"").split("/");\n'
        'if(m&&p.length===2&&Object.prototype.hasOwnProperty.call(S,p[0])&&/^[a-z0-9][a-z0-9-]*$/.test(p[1])){m.dataset.src="builds/"+S[p[0]]+"/"+p[1];m.dataset.kind="build";m.dataset.url="/builds/"+p[0]+"/"+p[1]+"/index.html"}\n'
        "})()</script>" % seasons_js
    )
    o = [
        shell.head(
            "配装详情 · %s · Starside" % SITE_SECTION,
            INDEX_DESC,
            app_js=False,
            up=2,
            sheets=["../style.css"],
            pre_head=pre_shard,
        ),
        shell.nav(
            "配装详情",
            up=2,
            parent=[SITE_SECTION],
            parent_href="../index.html",
        ),
        '<main id="build-view" data-shards="%s" data-seasons="%s">'
        '<noscript><p class="empty">配装详情需启用 JavaScript 运行。</p></noscript>'
        "</main>" % (shards_attr, seasons_attr),
        sync_boot,
        "",
        shell.foot(stamp, ""),
    ]
    out = finish(
        o,
        [
            (
                "../" + VIEW_BUNDLE,
                ' data-live="%s" data-api="%s"' % (live_ver, shell.API),
            ),
        ],
    )
    outdir = os.path.join(shell.SITE, OUT_DIR, "view")
    os.makedirs(outdir, exist_ok=True)
    shell.emit(outdir, out, "配装详情")


def render_catalog(idx, made):
    """写出 site/builds/catalog.json.gz（含本地 .js 兜底）与构建中间态 data/index/builds-catalog.json。"""
    live = [m for m in made if m["season"] == SEASON]
    live.sort(
        key=lambda m: (
            TIERS.index(m["tier"]),
            tuple(-int(x) for x in m["stamp"].split(".")),
            m["slug"],
        )
    )
    icons_list = []
    icon_at = {}

    def icon_id(path):
        if not path:
            return -1
        norm = os.path.normpath(path).replace("\\", "/")
        if norm not in icon_at:
            icon_at[norm] = len(icons_list)
            icons_list.append(norm)
        return icon_at[norm]

    present = {m["class"] for m in live}
    need_cls = CLASSES if MIXED in present else tuple(c for c in CLASSES if c in present)
    cls_icons = {
        c: icon_id(vocab.pick(idx, c, "职业", kind="分节")["icon"]) for c in need_cls
    }
    seasons = {sn: dn for dn, sn, _ in season_dirs()}
    builds_list = []
    by_key = {}
    for b_idx, m in enumerate(live):
        builds_list.append(
            {
                "id": "%s/%s" % (m["season"], m["slug"]),
                "s": m["season"],
                "slug": m["slug"],
                "t": m["t"],
                "u": m["stamp"],
                "by": m["authors"],
                "cls": m["class"],
                "br": m["branch_cn"],
                "sc": m["scene"],
                "tr": m["tier"],
                "tag": m["tags"],
                "set": m["set"],
                "d": m["desc"],
                "v": m["verdict"] or None,
                "core": [icon_id(p) for p in m["core_icons"] if p],
                "strip": [
                    [icon_id(ic), nm, tok, cls]
                    for ic, nm, tok, cls in m["strip_data"]
                ],
                "st": [
                    [br_slug, icon_id(ic), mt, badge, gear]
                    for br_slug, ic, mt, badge, gear in m["stages_data"]
                ],
                "q": m["gear"],
            }
        )
        for k in m["item_keys"]:
            by_key.setdefault(k, []).append(b_idx)

    payload = {
        "season": SEASON,
        "seasons": seasons,
        "scenes": list(SCENES),
        "classes": list(CLASSES),
        "clsIcons": cls_icons,
        "icons": icons_list,
        "builds": builds_list,
        "byKey": by_key,
    }
    out_dir = os.path.join(shell.SITE, OUT_DIR)
    os.makedirs(out_dir, exist_ok=True)
    ver, _ = write_gz(os.path.join(out_dir, "catalog.json.gz"), payload)
    full = {"ver": ver, **payload}
    raw_json = json.dumps(
        full, ensure_ascii=False, separators=(",", ":"), sort_keys=True
    )
    with open(os.path.join(out_dir, "catalog.js"), "w", encoding="utf-8") as f:
        f.write("window.starsideCatalog = %s;\n" % raw_json)
    idx_dir = os.path.join(shell.ROOT, "data", "index")
    os.makedirs(idx_dir, exist_ok=True)
    with open(
        os.path.join(idx_dir, "builds-catalog.json"), "w", encoding="utf-8"
    ) as f:
        f.write(raw_json + "\n")
    return ver


def stamp_key(s):
    return tuple(int(x) for x in s.split("."))


ELEM_ORDER = ("棱镜", "烈日", "电弧", "虚空", "冰影", "缚丝")
ELEM_ICON_ID = {"电弧": 2, "烈日": 3, "虚空": 4, "冰影": 6, "缚丝": 7}
PRISM_SVG = (
    '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">'
    '<path d="M12 3.2 5.4 14.2h13.2L12 3.2Z" fill="none" stroke="var(--c-prism)"'
    ' stroke-width="1.75" stroke-linejoin="round"/>'
    '<path d="M12 7.4 8.8 12.9h6.4L12 7.4Z" fill="var(--c-prism)"/>'
    '<path d="M8.3 16.1 5.2 20.6M10.6 16.1 9.2 20.9M13.4 16.1l1.4 4.8'
    'M15.7 16.1l3.1 4.5" stroke="var(--c-prism)" stroke-width="1.65"'
    ' stroke-linecap="round"/></svg>'
)
SEARCH_SVG = (
    '<svg class="facet-s-ico" viewBox="0 0 20 20" width="15" height="15"'
    ' fill="none" stroke="currentColor" stroke-width="1.6"'
    ' stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    '<circle cx="8.8" cy="8.8" r="5.6"/><path d="m13.1 13.1 4 4"/></svg>'
)


def facet_icons(idx, live, up, sets):
    """生成索引页职业与属性图标映射，直接复用官方图标路径。"""
    prefix = "../" * up
    present = {m["class"] for m in live}
    need_cls = CLASSES if (sets and MIXED in present) else tuple(c for c in CLASSES if c in present)
    cls_map = {}
    tri = []
    for cls in need_cls:
        src = prefix + vocab.pick(idx, cls, "职业", kind="分节")["icon"]
        cls_map[cls] = '<img src="%s" alt="" width="16" height="16">' % src
        tri.append('<img src="%s" alt="" width="13" height="13">' % src)
    if sets and MIXED in present:
        cls_map[MIXED] = '<span class="cls-tri">%s</span>' % "".join(tri)
    elem_map = {"棱镜": PRISM_SVG}
    for name, eid in ELEM_ICON_ID.items():
        src = "%sassets/icons/%s" % (prefix, icons.file_of(icons.ELEM[eid]))
        elem_map[name] = '<img src="%s" alt="" width="17" height="17">' % src
    return (
        escape(json.dumps(cls_map, ensure_ascii=False, separators=(",", ":")), quote=True),
        escape(json.dumps(elem_map, ensure_ascii=False, separators=(",", ":")), quote=True),
    )


def render_index(idx, made, sets=False, catalog_ver=""):
    """配装的两张索引页薄壳：builds/index.html 与 builds/sets/index.html。

    卡片数据与分节网格由 boot.js → catalog.json.gz → card.js 在客户端渲染，
    渲染完毕后再动态加载 assets/app.js 与挂载 likes.js。
    """
    live = [m for m in made if m["season"] == SEASON and bool(m["set"]) == sets]
    if not live:
        die(
            "当前赛季 %s 一%s都没有，索引页会是空的"
            % (SEASON, "个合集" if sets else "套配装")
        )
    stamp = max((m["stamp"] for m in live), key=stamp_key)
    name = SETS_SECTION if sets else SITE_SECTION
    up = 2 if sets else 1
    n_solo = sum(1 for m in made if m["season"] == SEASON and not m["set"])
    n_sets = sum(1 for m in made if m["season"] == SEASON and m["set"])
    nav_cards = []
    if sets:
        nav_cards.append(
            '<a class="head-portal" href="../index.html">'
            '<svg class="hp-ico" viewBox="0 0 28 30" aria-hidden="true">'
            '<path d="M14 1.5 26.5 8.7v12.6L14 28.5 1.5 21.3V8.7Z"/>'
            '<path d="M8.5 11.5h11M8.5 15h11M8.5 18.5h7"/></svg>'
            '<span class="hp-txt"><b>单套配装</b><em>%d 套</em></span></a>' % n_solo
        )
        nav_cards.append(
            '<a class="head-portal is-forge" href="../new/set/index.html">'
            '<svg class="hp-ico" viewBox="0 0 28 30" aria-hidden="true">'
            '<path d="M14 1.5 26.5 8.7v12.6L14 28.5 1.5 21.3V8.7Z"/>'
            '<path d="M8 10h7.5v7.5H8ZM11.5 13.5H19V21h-7.5Z"/>'
            '<path d="m17 20.5 4.2-4.2 1.6 1.6-4.2 4.2-2 .4Z"/></svg>'
            '<span class="hp-txt"><b>投稿合集</b><em>合集工具 →</em></span></a>'
        )
    else:
        if n_sets:
            nav_cards.append(
                '<a class="head-portal" href="sets/index.html">'
                '<svg class="hp-ico" viewBox="0 0 28 30" aria-hidden="true">'
                '<path d="M14 1.5 26.5 8.7v12.6L14 28.5 1.5 21.3V8.7Z"/>'
                '<path d="M8.5 10.5h8v8h-8ZM12 14h8v8h-8Z"/></svg>'
                '<span class="hp-txt"><b>配装合集</b><em>%d 组</em></span></a>' % n_sets
            )
        nav_cards.append(
            '<a class="head-portal is-forge" href="new/index.html">'
            '<svg class="hp-ico" viewBox="0 0 28 30" aria-hidden="true">'
            '<path d="M14 1.5 26.5 8.7v12.6L14 28.5 1.5 21.3V8.7Z"/>'
            '<path d="M9 11h10M9 15h10M9 19h5.5"/>'
            '<path d="m17 20.5 4.2-4.2 1.6 1.6-4.2 4.2-2 .4Z"/></svg>'
            '<span class="hp-txt"><b>投稿配装</b><em>配装工具 →</em></span></a>'
        )
    aside = '<nav class="head-portals" aria-label="配装导航">%s</nav>' % "".join(
        nav_cards
    )
    cls_icons, elem_icons = facet_icons(idx, live, up, sets)
    has_aegis = any("Aegis" in m["authors"] for m in live)
    bp = "../" if sets else ""
    o = [
        shell.head(
            "%s · Starside" % name,
            SETS_DESC if sets else INDEX_DESC,
            app_js=False,
            up=up,
            sky=True,
            sheets=["../style.css", "../card.css"] if sets else ["style.css", "card.css"],
        ),
        shell.nav(
            name,
            up=up,
            parent=[SITE_SECTION] if sets else None,
            parent_href="../index.html",
        ),
        shell.page_head(name, aside=aside),
        '<div class="facet-block">',
        '<div class="facet-top">',
        '<div class="facet-search-box">',
        SEARCH_SVG,
        '<div class="toolbar" data-section=".block" data-item=".entries > li"'
        ' data-label="" data-noun="%s" data-hint="武器、金装、技能、超能、神器…"'
        ' data-facets="场景=scene:single:groups;强度=tier:single;'
        '职业=cls:single;属性=branch:single;标签=tag:single"></div>'
        % ("合集" if sets else "配装"),
        "</div>",
        (
            '<div class="facet-tuck">'
            '<button type="button" class="toggle" data-hide-by="Aegis"'
            ' aria-pressed="true" title="隐藏 Aegis 配装">隐藏 Aegis</button>'
            "</div>"
            if has_aegis
            else ""
        ),
        "</div>",
        '<div class="facet-dims">',
        '<button type="button" class="op is-quiet facet-reset" data-facet-reset disabled'
        ' title="清空搜索与筛选">重置</button>',
        '<span class="facet-sep" aria-hidden="true"></span>',
        '<nav class="facet-bar" data-facet="职业" data-no-all data-no-label'
        ' data-order="%s" data-icons="%s" aria-label="职业"></nav>'
        % (",".join(CLASSES + (MIXED,)), cls_icons),
        '<span class="facet-sep" aria-hidden="true"></span>',
        '<nav class="facet-bar" data-facet="属性" data-no-all data-no-label'
        ' data-order="%s" data-icons="%s" aria-label="属性"></nav>'
        % (",".join(ELEM_ORDER), elem_icons),
        '<span class="facet-sep" aria-hidden="true"></span>',
        '<nav class="facet-bar" data-facet="场景" data-no-all data-no-label aria-label="适用场景"></nav>',
        '<span class="facet-sep" aria-hidden="true"></span>',
        '<nav class="facet-bar" data-facet="标签" data-no-all data-no-label aria-label="标签"></nav>',
        '<span class="facet-sep" aria-hidden="true"></span>',
        '<nav class="facet-bar" data-facet="强度" data-no-all data-no-label aria-label="强度"></nav>',
        "</div>",
        "</div>",
        '<main data-catalog-ver="%s" data-sets="%d" data-up="%d">'
        '<section id="builds-list" aria-label="%s">'
        '<noscript><p class="empty">%s需启用 JavaScript 运行。</p></noscript>'
        "</section></main>" % (catalog_ver, 1 if sets else 0, up, name, name),
        "",
        shell.foot(stamp, "，配装由推荐人提供，随赛季更新。"),
    ]
    out = finish(
        o,
        [
            (bp + "boot.js", ""),
            (bp + "card.js", ""),
            (bp + "likes.js", ' data-api="%s"' % shell.API),
        ],
    )
    outdir = (
        os.path.join(shell.SITE, OUT_DIR, "sets")
        if sets
        else os.path.join(shell.SITE, OUT_DIR)
    )
    os.makedirs(outdir, exist_ok=True)
    shell.emit(outdir, out, "%d %s" % (len(live), "个合集" if sets else "套配装"))


# 三个武器槽位的 bucketTypeHash。一把枪只属于一个槽，与装备库的预选行同一份口径。
BUCKET = {"1498876634": "k", "2465295065": "e", "953998645": "h"}


def weapon_buckets(idx):
    """`{武器主键或武器名: 'k'|'e'|'h'}`：这把枪占哪个槽。

    主键键入在先，同名复刻枪各按自己的主键判槽；名称保留作旧稿无主键时的兜底。
    填表页靠它挡住「两把枪抢同一个槽」——异域选了能量枪，两把传说就只剩动能与
    威能可填。购物清单那四页按弹药分（主武器、特殊、威能），不是按槽位分：
    动能与能量两个槽都装得下主武器与特殊武器，按页面判会把半数选项判错。
    """
    facts = rows.facts()
    pages = set(vocab.SLOTS["传说武器"] + vocab.SLOTS["异域武器"])
    out = {}
    for hits in idx.values():
        for e in hits:
            if e.get("page") not in pages:
                continue
            keys = [str(k) for k in (e.get("keys") or ()) if k]
            rec = facts.items.get(keys[0]) if keys else None
            got = BUCKET.get(str(((rec or {}).get("inventory") or {}).get("bucketTypeHash")))
            if got:
                for k in keys:
                    out[k] = got
                out.setdefault(e["name"], got)
    return out


def real_weapons(idx):
    """异域武器那一栏里选得出来的：库里真有那件武器的名字。

    详解页上还有几条站内自发的组合行（「故我在（电弧元素）」「英勇利刃 2：冲击
    核心」），它们说的是同一把枪换一套固有之后的样子，不是另一把异域；摆进选择器
    就是故我在在清单里出现五遍。选哪一套固有归词条那两格管，见 exotic_columns()。
    """
    facts = rows.facts()
    return {
        e["name"]
        for hits in idx.values()
        for e in hits
        if e.get("page") == "exotic-weapon"
        and (facts.items.get(str((e.get("keys") or [None])[0])) or {}).get("itemType")
        == 3
    }


def wearable_armor(idx):
    """异域护甲那一栏里穿得上的名字：护甲件，加职业物品那两栏的 36 条之灵。

    异域护甲详解页上还列着「永劫教派」那三条，它们是 `itemType` 19 的模组
    （库里写「永劫教派模组 普通」），资料页上照列，配装里穿不上——摆进选择器
    只是三条选了也生成不出源稿的噪声。判据现取，不写名单。
    """
    facts = rows.facts()
    spirits = {
        str(h)
        for rec in facts.items.values()
        for col in rec.get("site_perkColumns") or ()
        for h in col
    }
    out = set()
    for hits in idx.values():
        for e in hits:
            if e.get("page") != "exotic-armor":
                continue
            key = str((e.get("keys") or [None])[0])
            rec = facts.items.get(key) or {}
            if rec.get("itemType") == 2 or key in spirits:
                out.add(e["name"])
    return out


def write_gz(path, payload):
    """写出确定性 .json.gz（compresslevel=9, mtime=0），返回 (10 位内容哈希 ver, 字节数)。"""
    seed = json.dumps(
        payload, ensure_ascii=False, separators=(",", ":"), sort_keys=True
    ).encode("utf-8")
    ver = hashlib.md5(seed).hexdigest()[:10]
    full = {"ver": ver, **payload}
    raw = json.dumps(
        full, ensure_ascii=False, separators=(",", ":"), sort_keys=True
    ).encode("utf-8")
    blob = gzip.compress(raw, compresslevel=9, mtime=0)
    with open(path, "wb") as f:
        f.write(blob)
    return ver, len(blob)


def render_vocab(idx):
    """builds/vocab.js：填表页的词表。

    与生成器查的是同一份词表，所以填表页列得出来的名字，生成器一定查得到；
    表只建一次，两处用。一条一行，git 存得下增量。

    一行八列 [名字, 分节, 页面, 图标, 着色, 副名, 位置, 主键]，尾部的空列剥掉。
    **主键是唯一真相**：填表页写出的源稿在名字后面接 `#主键`，生成器按它查表，
    站内改名不牵动源稿。
    位置只有神器模组给（'行,档'），填表页照它把选择器摆成 7 列 × 3 行。页面那一列是
    填表页收窄候选的依据：源稿一选「分支：棱镜」，五个技能槽就只留 elements/
    prismatic 那一页的条目——与生成器 vocab.pick(prefer=…) 同一条规则。

    五个技能槽指向同一组元素页，候选完全相同，所以只存一份、其余指过来：
    存五遍是把同一份 316 行抄了五次。
    """
    by_slot = {}
    pinned = set(vocab.SLOT_KIND.values())
    wear = wearable_armor(idx)
    guns = real_weapons(idx)
    for hits in idx.values():
        for e in hits:
            bare = vocab.bare_kind(e["kind"])
            for slot, pages in vocab.SLOTS.items():
                if slot == "异域护甲" and e["name"] not in wear:
                    continue
                if slot == "异域武器" and e["name"] not in guns:
                    continue
                # 钉了分节的槽位只收那一种，别的槽位反过来不收它们：异域武器详解页上
                # 武器行与它的词条同页，只按页面分会把 488 条词条并进异域武器那一栏。
                want = vocab.SLOT_KIND.get(slot)
                if bare != want if want else bare in pinned:
                    continue
                if e["page"] in pages:
                    by_slot.setdefault(slot, set()).add(
                        (
                            e["name"],
                            e["kind"],
                            e["page"],
                            e["icon"],
                            e["token"],
                            e.get("sub", ""),
                            e.get("pos", ""),
                            str((e.get("keys") or [""])[0]),
                        )
                    )
    # 页面集合相同的槽位共用一份列表，键取头一个用到它的槽位名。
    # 共用一份列表的判据是「页面集合 + 钉死的分节」都相同：异域武器与异域词条同页，
    # 只按页面并会让后者拿到前者那一份。
    owner, slots = {}, {}
    for slot in vocab.SLOTS:
        key = (vocab.SLOTS[slot], vocab.SLOT_KIND.get(slot))
        owner.setdefault(key, slot)
        slots[slot] = owner[key]
    # 位移技能不在 vocab.SLOTS 里——它没有来源页，名字与图标来自官方物品表。
    # 填表页照样要选得到，所以在这里并成一份普通的列表。
    for kind, tag in (("移动", "位移技能"), ("神器本体", "神器")):
        by_slot[kind] = {
            (n, tag, "", icon, "", "", "", "") for n, icon in extra(kind).items()
        }
        owner[("__%s__" % kind,)] = kind
        slots[kind] = kind
    rows = []
    lists_obj = {}
    perk_at = {}
    for key, slot in owner.items():
        cells = []
        parsed_rows = []
        for i, cols in enumerate(sorted(by_slot.get(slot, ()))):
            cols = list(cols)
            while cols and cols[-1] == "":
                cols.pop()
            parsed_rows.append(cols)
            cells.append(json.dumps(cols, ensure_ascii=False))
            if slot == "Perk":
                perk_at[cols[0]] = i
        lists_obj[slot] = parsed_rows
        rows.append("%s:[%s]" % (json.dumps(slot, ensure_ascii=False), ",".join(cells)))
    perks_obj = weapon_perks(idx, perk_at)
    spirits_obj = spirit_columns(idx)
    exotic_cols_obj = exotic_columns(idx)
    buckets_obj = weapon_buckets(idx)
    dim_obj = dim_lookup(by_slot)
    # **分节括注的切分符号是契约**：由 vocab.KIND_TAIL 一处定义并发给前端。
    body = (
        "window.starsideVocab = {\nsep: %s,\nlists: {\n%s\n},\nslots: %s,"
        "\nperks: %s,\nspirits: %s,\nexoticCols: %s,\nbuckets: %s,\ndim: %s\n};\n"
        % (
            json.dumps(vocab.KIND_TAIL, ensure_ascii=False),
            ",\n".join(rows),
            json.dumps(slots, ensure_ascii=False),
            json.dumps(perks_obj, ensure_ascii=False, sort_keys=True),
            json.dumps(spirits_obj, ensure_ascii=False, sort_keys=True),
            json.dumps(exotic_cols_obj, ensure_ascii=False, sort_keys=True),
            json.dumps(buckets_obj, ensure_ascii=False, sort_keys=True),
            json.dumps(dim_obj, ensure_ascii=False, sort_keys=True),
        )
    )
    path = os.path.join(shell.SITE, OUT_DIR, "vocab.js")
    with open(path, "w", encoding="utf-8") as f:
        f.write(body)
    gz_path = os.path.join(shell.SITE, OUT_DIR, "vocab.json.gz")
    vocab_ver, gz_len = write_gz(
        gz_path,
        {
            "sep": vocab.KIND_TAIL,
            "lists": lists_obj,
            "slots": slots,
            "perks": perks_obj,
            "spirits": spirits_obj,
            "exoticCols": exotic_cols_obj,
            "buckets": buckets_obj,
            "dim": dim_obj,
        },
    )
    print(
        "builds/vocab.js —— %.1f KB（vocab.json.gz %.1f KB，ver=%s），%d 个槽位共 %d 份列表"
        % (
            len(body.encode()) / 1024,
            gz_len / 1024,
            vocab_ver,
            len(slots),
            len(owner),
        )
    )
    return vocab_ver


def dim_lookup(by_slot):
    """DIM 反向导入查表：只补 vocab.js lists[*][7] 里没有的三类 Bungie hash。"""
    f = rows.facts()
    known = {cols[7] for entries in by_slot.values() for cols in entries if cols[7]}
    sub, art, plug = {}, {}, {}
    skill_kinds = set(dim.SKILLS.values())
    for cls in dim.CLASS_TYPE:
        for branch in BRANCH:
            h = dim.subclass_of(cls, branch)
            sub[str(h)] = [cls, branch]
            for _, kind, pool in dim.sockets(h):
                if kind not in skill_kinds:
                    continue
                for p in pool:
                    sp = str(p)
                    if sp in known or sp in plug:
                        continue
                    name = resolve.text(f.items.get(sp))
                    if name:
                        plug[sp] = name
    art_names = {items.norm(cols[0]): cols[0] for cols in by_slot.get("神器本体", ())}
    for r in f.items.values():
        shadow = (r.get("derived") or {}).get("socketed")
        if r.get("itemType") != 28 or not shadow:
            continue
        name = art_names.get(items.norm(resolve.text(r)))
        if not name:
            continue
        art[str(shadow)] = name
        for _, kind, pool in dim.sockets(shadow):
            if kind != "artifact":
                continue
            for p in pool:
                sp = str(p)
                if sp in known or sp in plug:
                    continue
                pname = resolve.text(f.items.get(sp))
                if pname:
                    plug[sp] = pname
    piece = {}
    for sh, srec in f.sets.items():
        for p in (srec.get("derived") or {}).get("pieces") or ():
            ih = p.get("itemHash")
            if ih:
                piece[str(ih)] = sh
    return {"sub": sub, "art": art, "plug": plug, "piece": piece}


def weapon_perks(idx, perk_at):
    """`{武器主键或武器名: [[Perk 一栏的下标…], [二栏…], [起源栏…]]}`：这把枪各栏开得出来的。

    主键键入在先，同名复刻枪各按自己的主键查池，不混并；名称保留作旧稿无主键时的兜底。
    整张武器 PERK 页（395 条）里选出来的组合，这把枪上多半开不出来；一栏的词条在
    另一栏上也开不出来。所以**栏序即下标**：第一格只列第一栏，第二格只列第二栏，
    起源特性那一格列起源栏。
    池走 `Facts.pool()`，与装备库同一份取法；主键取索引条目自己带的那一枚，不按名字
    反查——「隐士（冲锋枪）」这类带消歧括注的名字查不回去。

    只留在武器 PERK 页上有条目的那些：源稿写下的名字要由 `vocab.pick` 查得到图标与
    链接，页上没有的写进去，生成器当场中止。一栏都空的不进表，那一格照旧列整页——
    列不全好过列不出来。
    """
    facts = rows.facts()
    pages = set(vocab.SLOTS["传说武器"] + vocab.SLOTS["异域武器"])
    out, name_key = {}, {}
    for hits in idx.values():
        for e in hits:
            if e.get("page") not in pages:
                continue
            keys = [str(k) for k in (e.get("keys") or ()) if k]
            key = keys[0] if keys else None
            rec = facts.items.get(key) if key else None
            if not rec or rec.get("itemType") != 3:
                continue
            traits, origin = [], set()
            for col in facts.pool(key):
                kind = (
                    (facts.socket_types.get(str(col["type"])) or {}).get("derived")
                    or {}
                ).get("kind")
                if col.get("gear") or kind not in ("trait", "origin"):
                    continue
                got = {
                    at
                    for p in list(col.get("plugs") or ())
                    + ([col["init"]] if col.get("init") else [])
                    for at in [perk_at.get(facts.name(p))]
                    if at is not None
                }
                if kind == "origin":
                    origin |= got
                else:
                    traits.append(got)
            got = (traits + [set(), set()])[:2] + [origin]
            if not any(got):
                continue
            for k in keys:
                have = out.setdefault(k, [set(), set(), set()])
                for a, b in zip(have, got):
                    a |= b
            name_key.setdefault(e["name"], keys[0])
    res = {k: [sorted(c) for c in v] for k, v in out.items()}
    for name, k in name_key.items():
        res.setdefault(name, res[k])
    return res


def exotic_columns(idx):
    """`{异域武器名: [[[名字, 主键]…], [第二栏…]]}`：这把异域自己选得出来的几栏。

    **一栏至少两枚才算选得出来。**141 把异域里 18 把有得选，其余那些的词条掉落时
    就钉死了，一格都不出。

    按这个顺序取前两栏：特征栏（零号修订可 roll 的那一列、故我在的五种刀剑框架）、
    固有栏（故我在的八条异域固有）、催化剂（英勇利刃四选一，任务态那条不算，
    判据在 `rows.live_catalyst`）、异域选项栏（英勇利刃的三枚核心）。故我在因此是
    「框架 | 固有」，英勇利刃是「催化 | 核心」，两处都与游戏里的选法对得上。

    **每一枚带上这把枪自己那一枚的主键**：词表里同名的有好几条（故我在的狼群弹药
    与加拉尔号角的那一条各是一枚），填表页按名字收会把两条都列出来，选错了就写进
    另一把枪的主键。名字要在填表页那两份候选里查得到（异域词条与武器 PERK），否则
    选出来的那一条生成器落不到主键上。剩不到两枚的栏整栏丢掉。
    """
    facts = rows.facts()
    ok = {
        e["name"]
        for hits in idx.values()
        for e in hits
        if (
            e.get("page") == "exotic-weapon"
            and vocab.bare_kind(e.get("kind", "")) == "异域词条"
        )
        or (
            e.get("page") == "weapon-perks"
            and vocab.bare_kind(e.get("kind", "")) == "武器 PERK"
        )
    }

    def columns(key):
        rec = facts.at(key) or {}
        trait, intrinsic = [], []
        for col in facts.pool(key):
            kind = (
                (facts.socket_types.get(str(col["type"])) or {}).get("derived") or {}
            ).get("kind")
            if col.get("gear") or kind not in ("trait", "intrinsic"):
                continue
            (trait if kind == "trait" else intrinsic).append(
                [(facts.name(p), str(p)) for p in col.get("plugs") or ()]
            )
        # 催化那一栏按**催化剂的枚数**判，不按名字条数：一枚催化剂给几条效果
        # （条件终局那枚同时给治疗弹匣与霜华窃取者）不是「几选一」，与
        # rows.exotic_perks() 的 picks 同一条。主键是催化剂那件东西自己的。
        live = [
            str(c)
            for c in (rec.get("derived") or {}).get("catalyst") or ()
            if rows.live_catalyst(str(c))
        ]
        cat = (
            [
                (rows.name_of("perk:%s" % p["perkHash"]) or facts.name(c), c)
                for c in live
                for p in (facts.at(c) or {}).get("perks") or [{"perkHash": 0}]
            ]
            if len(live) > 1
            else []
        )
        got = (
            trait
            + intrinsic
            + [cat]
            + [[(facts.name(h), h) for h in g] for g in rows.option_plugs(rec)]
        )
        out = []
        for one in got:
            seen, col = set(), []
            for name, h in one:
                if name in ok and name not in seen:
                    seen.add(name)
                    col.append([name, h])
            if len(col) > 1:
                out.append(col)
        return out[:2]

    out = {}
    for hits in idx.values():
        for e in hits:
            if e.get("page") != "exotic-weapon" or e.get("kind") == "异域词条":
                continue
            key = str((e.get("keys") or [None])[0])
            rec = facts.at(key)
            if not rec or rec.get("itemType") != 3:
                continue
            got = columns(key)
            if got:
                out[e["name"]] = got
    return out


def spirit_columns(idx):
    """`{异域职业物品名: [[一栏的名字…], [另一栏的…]]}`。

    一件职业物品两栏各 8 条，掉落时一栏各开一条。
    """
    facts = rows.facts()
    out = {}
    for hits in idx.values():
        for e in hits:
            if e.get("page") != "exotic-armor":
                continue
            cols = (facts.items.get(str((e.get("keys") or [None])[0])) or {}).get(
                "site_perkColumns"
            )
            if cols:
                out[e["name"]] = [[facts.name(x) for x in col] for col in cols]
    return out


def desc_table(idx):
    """悬停面板的正文：「页面\t名字\t分节」→ 说明原文。

    **说明不进 vocab.js。**站内的说明文本合计二十万字上下，塞进词表会让填表页一
    打开就下将近一兆——只想导入一份源稿看一眼的人也得等。所以照 assets/search.js
    那条已有约定另出文件：不进首屏，页面加载完在空闲时预取，第一次悬停再兜一次。

    键里的分节那一段解决同名不同效果——「玻璃拱顶」的 2 件与 4 件是两条效果，名字
    一样。值是那一条在站内那一页上的说明原文，带着着色 span：那些类定义在
    assets/site.css，这一页已经引了它，带色不额外要钱。

    整份 builds/desc.js（填表页）与每个详情页自己那份都从这一张取，同一个键在两处
    因此逐字相同。它们与 search.js 同理是页面文本的第二份副本，但在另一个文件里、
    不进任何页面的 HTML，各生成器的逐字保真闸门因此照旧成立。
    """
    seen = {}
    for hits in idx.values():
        for e in hits:
            if not e.get("desc"):
                continue
            if not any(e["page"] in pages for pages in vocab.SLOTS.values()):
                continue
            seen["%s\t%s\t%s" % (e["page"], e["name"], e["kind"])] = strip_pua(e["desc"])
    return seen


def desc_js(table):
    rows = [
        "%s:%s" % (json.dumps(k, ensure_ascii=False), json.dumps(v, ensure_ascii=False))
        for k, v in sorted(table.items())
    ]
    return "window.starsideDesc = {\n%s\n};\n" % ",\n".join(rows)


def render_desc(table, live_keys):
    """builds/desc.js（兜底）+ builds/desc-live.json.gz / builds/desc-form.json.gz（两份键严格互斥）。"""
    body = desc_js(table)
    path = os.path.join(shell.SITE, OUT_DIR, "desc.js")
    with open(path, "w", encoding="utf-8") as f:
        f.write(body)
    live_table = {k: table[k] for k in sorted(live_keys) if k in table}
    form_table = {k: v for k, v in sorted(table.items()) if k not in live_keys}
    live_ver, live_gz = write_gz(
        os.path.join(shell.SITE, OUT_DIR, "desc-live.json.gz"),
        {"d": live_table},
    )
    form_ver, form_gz = write_gz(
        os.path.join(shell.SITE, OUT_DIR, "desc-form.json.gz"),
        {"d": form_table},
    )
    print(
        "builds/desc.js —— %.1f KB，%d 条说明（desc-live.json.gz %.1f KB/%d 条，desc-form.json.gz %.1f KB/%d 条）"
        % (
            len(body.encode()) / 1024,
            len(table),
            live_gz / 1024,
            len(live_table),
            form_gz / 1024,
            len(form_table),
        )
    )
    return live_ver, form_ver


def slot_cell(
    slot,
    kind="",
    cls="item",
    label="",
    bare=False,
    hidden=False,
    addable="",
    col="",
    tier="",
):
    """填表页的空槽：点开就地展开图标网格，选中即落成与详情页一模一样的成品格。

    版面与候选范围写在这里一处，form.js 从 data-* 现读、不重抄一份——与 app.js
    从 .toolbar 的 data-* 读配置同一条约定。

    label 写在格子上当提示。面板标题已经说了这一格装什么的（碎片面板里的五个碎片
    格）只写一个加号；一个面板里几个格装的东西不一样时（技能面板里的手雷、近战、
    移动、职业技能）逐格写出来，不然填的人认不出该往哪一格填。

    bare 只出按钮本身，不套 <li>——rig 是 <div> 不是 <ul>，套了会多出一排项目符号。
    """
    # data-addable 是「这一格由某枚按钮叫出来」的记号，按钮上的 data-add 与它对上。
    # 记号落在最外层：不套 <li> 的（rig 里的格子）就落在按钮自己身上。
    mark = (' data-addable="%s"' % addable if addable else "") + (
        " hidden" if hidden else ""
    )
    # data-col 是栏序：候选只列这一栏开得出来的那几条。异域职业物品的两条之灵、
    # 异域武器的两栏词条、传说枪的 Perk 1 / Perk 2 / 起源特性都按它收窄。
    cell = (
        '<button type="button" class="%s empty" data-slot="%s"%s%s%s%s>'
        '<span class="nm">%s</span></button>'
        % (
            cls,
            slot,
            ' data-kind="%s"' % kind if kind else "",
            ' data-col="%s"' % col if col else "",
            ' data-tier="%s"' % tier if tier else "",
            mark if bare else "",
            label or "+",
        )
    )
    return cell if bare else "<li%s>%s</li>" % (mark, cell)


def new_blocks():
    """填表页的五个分节：与详情页同构的空槽版面。单套那一页与合集那一页共用。

    候选不写进 HTML：两千条选项写进来就是把词表抄了第二份，由 form.js 按
    builds/vocab.js 建。这里因此只有骨架，没有一个装备名。
    """
    o = []
    # 身份那两格就是职业与分支的选择器。**它们不走 fill()**：两格的内容由 state
    # 算出来（元素那一格用的是分支页上「那个职业」的分节图，换职业要跟着换），
    # 所以选中只改 state，画由 mirror() 一处负责。
    ident = [
        '<li><button type="button" class="item empty" data-mirror="职业" '
        'data-slot="职业" data-kind="分节" aria-expanded="false">'
        '<span class="nm">职业</span></button></li>',
        '<li><button type="button" class="item empty" data-mirror="元素" '
        'data-slot="元素" data-kind="分节" aria-expanded="false">'
        '<span class="nm">元素</span></button></li>',
    ]
    o += ['<section class="block" id="sec-1">', '<h2 class="sect-label">职业</h2>']
    o += row(
        group("职业", ident, key="职业")
        + group("超能", [slot_cell("超能")])
        + group(
            "技能",
            [
                slot_cell("手雷", label="手雷"),
                slot_cell("近战", label="近战"),
                slot_cell("职业技能", label="职业技能"),
                # 移动默认收起：绝大多数配装不指定跳跃方式，
                # 常驻一个空格子只是噪声。按钮叫出来才有。
                slot_cell("移动", label="移动", hidden=True, addable="移动"),
            ],
            cols=3,
            tool='<button type="button" class="op slot-tool" data-add="移动">'
            "＋ 移动</button>",
        )
    )
    # 碎片格数按配装变（棱镜五枚，别的分支可能少一枚或多到六枚），所以出满上限
    # 六格、默认显示五格，多的收起来，由标题右边那个计数器加减。
    o += row(
        group("星相", [slot_cell("星相")] * 2)
        + group(
            "碎片",
            [slot_cell("碎片", hidden=i >= 5) for i in range(6)],
            cols=5,
            tool='<span class="slot-count" data-count="碎片">'
            '<button type="button" class="op" data-step="-1" aria-label="减少一格">−</button>'
            "<b>5</b>"
            '<button type="button" class="op" data-step="1" aria-label="增加一格">+</button>'
            "</span>",
        )
    )
    o += ["</section>", ""]

    o += ['<section class="block" id="sec-2">', '<h2 class="sect-label">武器</h2>']

    def gun_rig(name):
        # Perk 那两格只列「武器 PERK」：一把枪的两列可选 Perk 就是这一类。起源特性
        # 是另一条线（一把枪固定带一个，随出处走），混在同一份候选里挑不出来，
        # 所以单给一格、默认收起，按 ＋ 才出来。
        return rig_of(
            [
                slot_cell(name, cls="item gun", label=name, bare=True),
                slot_cell(
                    "Perk",
                    kind="武器 PERK",
                    cls="item perk-cell",
                    label="Perk 1",
                    bare=True,
                    col="1",
                ),
                slot_cell(
                    "Perk",
                    kind="武器 PERK",
                    cls="item perk-cell",
                    label="Perk 2",
                    bare=True,
                    col="2",
                ),
                slot_cell(
                    "Perk",
                    kind="起源特性",
                    cls="item perk-cell",
                    label="起源特性",
                    bare=True,
                    hidden=True,
                    addable="起源特性",
                    col="3",
                ),
            ],
            tool='<button type="button" class="op slot-tool" data-add="起源特性"'
            ' title="加一个起源特性" aria-label="加一个起源特性">'
            "＋</button>",
        )

    # 异域那一组：枪在左，它选得出来的词条在右边竖排两行——与异域职业物品的两条
    # 之灵同一种读法。一栏一格，候选按 data-col 收到它自己那一栏；选不出词条的
    # 异域（141 把里 56 把）一格都不出。收放由 form.js 按词表判，不给按钮：
    # 那是游戏规则不是版面偏好。--n / --c 由 form.js 的 sizeExRig() 跟着改。
    ex = (
        '<div class="rig ex-rig" style="--n:15;--c:1">'
        + slot_cell("异域武器", cls="item gun", label="异域武器", bare=True)
        + '<div class="ex-perks" hidden>'
        + slot_cell(
            "异域词条",
            cls="item perk-cell",
            label="词条",
            bare=True,
            hidden=True,
            col="1",
        )
        + slot_cell(
            "异域词条",
            cls="item perk-cell",
            label="词条",
            bare=True,
            hidden=True,
            col="2",
        )
        + "</div></div>"
    )
    o += row([ex, gun_rig("传说武器"), gun_rig("传说武器")])
    o += ["</section>", ""]

    # 神器先选件，七个模组按它限定——「电介质」在加密数据盘与废墟石板下各有一条。
    # **选择器落在标题位，与详情页同构。**详情页把神器名写在面板标题上，这里就在
    # 同一个位置选它；单独占一行 lead 会让填表页比详情页多一行，且那一行只有一格
    # 宽，右缘上多出一个断口。
    pick = slot_cell("神器", kind="__art__", cls="item", label="选择神器", bare=True)
    o += ['<section class="block" id="sec-3">', '<h2 class="sect-label">神器模组</h2>']
    # 神器盘上七个插槽的档位上限：前两个只插得下一级，中间三个到二级，
    # 最后两个到三级。**这是游戏规则，不是版面偏好**，所以写在格子上，
    # 由 form.js 按它收候选，不给按钮。
    o += row(group("", [slot_cell("神器", tier=str(t)) for t in ART_TIERS], head=pick))
    o += ["</section>", ""]

    o += ['<section class="block" id="sec-4">', '<h2 class="sect-label">护甲</h2>']
    # 六维与详情页同一张卡、同一个形状，一格就是「图 + 名 + 值」。**值那一格是
    # 按钮**：写法与数值要四个 chip 加两个数值框，摆进格子里要三倍宽，摆进选择器
    # 里格子就还是详情页那个尺寸——与这一页别处「点空槽 → 就地展开选择器」同一
    # 套动作。
    stats = ['<div class="slot stats-card" style="--n:3">', '<ul class="stats">']
    stats += [
        '<li><button type="button" class="stat" data-stat="%s" data-mode="~" '
        'aria-expanded="false">%s<span class="nm">%s</span>'
        '<span class="val">~</span></button></li>' % (k, glyph(k), k)
        for k in STATS
    ]
    stats += ["</ul>", "</div>"]
    # 异域护甲那一格下面备着两个之灵槽：选中异域职业物品时它们自己冒出来，选别的
    # 异域时收回去。候选按 data-col 收到它自己那一栏的 8 条——一件职业物品两栏各
    # 开一条，从 36 条里随便挑两条在游戏里开不出来。收放由 form.js 按词表判，
    # 不给按钮：那是游戏规则不是版面偏好。
    armor = (
        '<li class="pair">'
        + slot_cell("异域护甲", cls="item gear", label="异域护甲", bare=True)
        + '<div class="spirits" hidden>'
        + slot_cell("异域护甲", cls="item gear", label="之灵", bare=True, col="1")
        + slot_cell("异域护甲", cls="item gear", label="之灵", bare=True, col="2")
        + "</div></li>"
    )
    o += row(
        group(
            "",
            [
                armor,
                slot_cell("套装", cls="item set", label="套装"),
                slot_cell("套装", cls="item set", label="套装（可选）"),
            ],
        )
        + stats,
        cls="lead",
    )
    o += row(
        [
            x
            for part in PARTS
            for x in group(
                PART_LABEL[part],
                [slot_cell("护甲模组", kind=part)] * 3,
                key=part,
                cols=1,
            )
        ]
    )
    o += ["</section>", ""]
    o += [
        '<section class="block" id="sec-5">',
        '<h2 class="sect-label">注解</h2>',
        '<textarea data-key="注解" rows="4" '
        'placeholder="备选装备、打法要点等补充说明" aria-label="注解"></textarea>',
        "</section>",
        "",
    ]
    return o


def set_form_head(name_cn):
    """合集那一页的页顶：合集头部、「合集介绍」、左栏目录，再开 .set-body。

    **不给合集自己的核心选择器**：核心那枚 96px 图取第一套的核心，作者把主力那一
    套摆在最前面，页顶那枚图就该是它。多一个选择器就要在六套的并集里挑，而那份
    并集只在切到每一套时才在手边。
    """
    return [
        '<header class="build-head" id="set-head">',
        '<div class="core">',
        # 核心那一格是**只读的镜子**，不是选择器：整份合集的核心取第一套的
        # （导入时保留源稿写的那一个）。有它这一列才与详情页同形——那一页
        # 左列就是 96px 的图加推荐者，少了它两列的高度与宽度全对不上。
        '<span class="item empty" id="f-set-core" aria-hidden="true">'
        '<span class="nm">核心</span></span>',
        '<p class="by-label">推荐者：</p>',
        '<input class="who-in" data-key="推荐人" placeholder="推荐人昵称或 ID" aria-label="推荐人">',
        "</div>",
        '<div class="build-id">',
        # h1 包进 .id-row：详情页的标题就在这一层里，不包的话上下间距差一截。
        '<div class="id-row"><h1><input data-key="合集名" placeholder="合集名称" '
        'aria-label="合集名称"></h1>'
        '<div class="head-acts"><button id="open-import" class="op" type="button">导入</button></div></div>',
        # 铭牌照着下面各套显示「职业 · N 套 · 强度」，与详情页逐段同形。
        '<p class="cls"><span class="cls-id" data-mirror="合集铭牌">'
        '<span class="hint">职业与元素在各套内选择</span></span>'
        '<span class="season">%s · %s</span></p>' % (SEASON.upper(), name_cn),
        '<p class="desc"><input data-key="描述" '
        'placeholder="一句话介绍这组配装" aria-label="描述"></p>',
        # 场景与强度是整份合集的；标签每套一个，写在下面那一套的头上。
        '<div class="facets">%s%s</div>'
        % (
            facet_picks(
                FACETS[0][0],
                FACETS[0][1],
                SCENES,
                single=True,
                co=sorted(CO_SCENES, key=SCENES.index),
                review=REVIEW_SCENES,
            ),
            facet_picks(*FACETS[1], single=True),
        ),
        # 整份合集一条审核意见，所以落在合集头部这一层，不进下面的 .set-body
        # ——那是「一套配装」那一层，form.js 的 resetAll() 切一套就清一次。
        "</div>",
        "</header>",
        "",
        VERDICT_BOX,
        "",
        '<section class="block" id="sec-0">',
        '<h2 class="sect-label">合集介绍</h2>',
        '<textarea id="set-why" data-key="合集介绍" rows="3" '
        'placeholder="介绍这组配装的用途，以及各套的切换时机" '
        'aria-label="合集介绍"></textarea>',
        "</section>",
        "",
        '<div class="set-wrap">',
        '<nav class="set-list">',
        '<p class="by-label"><b id="set-n">1 套</b></p>',
        # 目录由 form.js 按已填的那几套现建：套数是可变的，写进 HTML 就得
        # 出满上限再收起来，而这里没有「上限即版面」那个约束。
        # **移除一套的叉挂在每一行上**，不做成一枚「删掉当前这一套」的按钮：
        # 要删的多半不是正在编辑的那一套，先切过去再删是多一步。
        '<ol id="set-tabs"></ol>',
        # 加一套是一枚占满目录宽度的加号，接在列表下面——它是列表的延长，
        # 不是标题旁的控件。
        '<button type="button" class="set-add" data-set-add '
        'aria-label="新增一套">＋</button>',
        "</nav>",
        '<div class="set-body">',
        '<header class="one-head">',
        # 「复制这一套」挂在这一行的右端，与详情页 .one-head 的 .head-acts
        # 同一个位置：它是对这一套的操作，与这一套的名字同级。
        # 核心排在名字左边，与左栏目录那一行（图 + 名字 + 标签）同形，也与
        # 页顶那枚 96px 的图同一个读法。每一套各有自己的核心：它决定目录上
        # 那枚图，源稿里也是每套一行。
        '<div class="id-row">'
        '<button type="button" class="item empty one-core" id="f-core-art" '
        'data-slot="核心" data-size="32" aria-expanded="false">'
        '<span class="nm">核心</span></button>'
        '<h2><input data-key="配装名" '
        'placeholder="配装名称" aria-label="配装名称"></h2>'
        '<div class="head-acts">'
        '<button type="button" class="op" data-set-copy>创建副本</button></div></div>',
        '<p class="cls"><span class="cls-id" data-mirror="铭牌">'
        '<span class="hint">在下方「职业」区域选择职业与元素</span></span></p>',
        '<p class="desc"><input data-key="描述" placeholder="这套配装的使用场景" '
        'aria-label="这套配装的描述"></p>',
        # 每一套各有自己的核心：它决定左栏目录上那枚 32px 的图，源稿里也是
        # 每套一行。**格子是 32px 不是 96px**——96 的那一枚是整份合集的，
        # 在页顶；这里再摆一个同样大的，两枚图会打架。
        # 标签每套一个（整份合集共用页顶那个场景，所以取值也共用一套）。
        '<div class="facets">%s</div>' % tag_picks(),
        "</header>",
        "",
    ]


def solo_form_head(name_cn):
    """单套填表页的页头。

    与详情页逐块同形：左列是核心那枚 96px 的图加推荐者，右列是配装名、铭牌、
    描述与两栏标签。可填的那几处换成输入位，其余照详情页的类名写，版式因此由
    同一份规则管，不为填表页另写一套。
    """
    return [
        '<header class="build-head">',
        '<div class="core">',
        '<button type="button" class="item empty" id="f-core-art" data-slot="核心" '
        'aria-expanded="false"><span class="nm">核心</span></button>',
        '<p class="by-label">推荐者：</p>',
        '<input class="who-in" data-key="推荐人" placeholder="推荐人昵称或 ID" aria-label="推荐人">',
        "</div>",
        '<div class="build-id">',
        '<div class="id-row"><h1><input data-key="配装名" placeholder="配装名称" '
        'aria-label="配装名称"></h1>'
        '<div class="head-acts"><button id="open-import" class="op" type="button">导入</button></div></div>',
        # 铭牌照着下面「职业」那两格显示，本身不可点——身份在那两格上选。
        '<p class="cls"><span class="cls-id" data-mirror="铭牌">'
        '<span class="hint">在下方「职业」区域选择职业与元素</span></span>'
        '<span class="season">%s · %s</span></p>' % (SEASON.upper(), name_cn),
        '<p class="desc"><input data-key="描述" placeholder="一句话介绍这套配装" '
        'aria-label="描述"></p>',
        # 场景排在最前：它决定标签那一栏能选什么（tag_picks 的 data-for），
        # 也是这套配装的第一层身份。「功能性」不在这一排——那一档由审核员
        # 指定，它与标签「机制」的边界要看正文才判得出。
        '<div class="facets">%s%s%s</div>'
        % (
            facet_picks(
                FACETS[0][0],
                FACETS[0][1],
                SCENES,
                single=True,
                co=sorted(CO_SCENES, key=SCENES.index),
                review=REVIEW_SCENES,
            ),
            facet_picks(*FACETS[1], single=True),
            tag_picks(),
        ),
        # 审核意见落在页头之外，与详情页同一位置。默认收起，审核台按
        # starsideForm.review() 立起来——投稿的人因此看不到这一栏。
        "</div>",
        "</header>",
        "",
        VERDICT_BOX,
        "",
    ]


VERDICT_BOX = (
    '<aside class="verdict" id="f-verdict" hidden>'
    '<p class="by-label">审核意见</p>'
    '<textarea data-key="审核意见" rows="4" placeholder="审核者意见" '
    'aria-label="审核意见"></textarea></aside>'
)


def render_new(stamp, name_cn, sets=False, vocab_ver="", live_ver="", form_ver=""):
    """填表页。sets 为真时出 builds/new/set/，否则出 builds/new/。

    产出的是**与详情页同构的空槽版面**——同一套 group()/row()/glyph()，同一批
    CSS 类。填的人看着成品的形状往里填，填完页面就是成品。

    **两页共用同一份 form.js**，模式由 #sheet 上的 data-set 声明，与 app.js 从
    .toolbar 的 data-* 读配置同一条约定：格子、选择器、导入导出完全一样，抄第二份
    只会让两边各自漂。合集那一页多出来的只有页顶那一层合集头部与左边那列目录，
    中间那块空槽版面逐字相同（new_blocks()）。

    候选不写进 HTML：两千条选项写进来就是把词表抄了第二份，由 form.js 按
    builds/vocab.js 建。这两页因此只有骨架，没有一个装备名。
    """
    up = 3 if sets else 2
    name = SET_FORM_NAME if sets else FORM_NAME
    desc = (
        "填写配装合集：逐套选择技能、武器、护甲与神器模组，"
        "页面直接生成标准格式的合集文本。"
        if sets
        else "在线编写配装方案：选定技能、武器、护甲与神器模组，实时生成配装长图与标准文本，支持直接投稿上站。"
    )
    # 外壳两页共用，页头各写各的。**不切片**：按下标取前几项时，将来在
    # shell.nav() 与 <main> 之间插一行就会静默丢掉 <main>，而填表页不跑 check()，
    # 没有闸门接得住。
    o = [
        shell.head(
            "%s · Starside" % name, desc, up=up, sheets=["../" * (up - 1) + "style.css"]
        ),
        shell.nav(
            name,
            up=up,
            parent=[FORM_NAME] if sets else [SITE_SECTION],
            parent_href="../index.html",
            aside='<a class="nav-aside" href="%s">%s →</a>'
            % (("../index.html", FORM_NAME) if sets else ("set/index.html", SET_FORM_NAME)),
        ),
        '<main id="sheet"%s>' % (" data-set" if sets else ""),
    ]
    o += set_form_head(name_cn) if sets else solo_form_head(name_cn)
    o += new_blocks()
    if sets:
        # 只收 .set-body。**「配装文本」那一节与底部那条出口留在 .set-wrap 里**、
        # 占右边那一列：它们的宽度要跟着配装那一列走，左边 268px 是目录的地方。
        o += ["</div>", ""]
    o += [
        # 类名给预览用：按 sec-N 认会在增删分节时静默指错一节，
        # 与 check() 里改掉的那处同一个理由。
        '<section class="block src-block" id="sec-6">',
        '<h2 class="sect-label">配装文本</h2>',
        '<details id="src"><summary>展开配装文本</summary>',
        '<textarea id="out" readonly rows="28" spellcheck="false"></textarea>',
        "</details>",
        "</section>",
        "",
        '<dialog id="imp-dlg" class="imp-dlg" aria-labelledby="imp-title">',
        '<div class="imp-head">'
        '<span class="imp-mark" aria-hidden="true"><i></i><i></i></span>'
        '<h3 id="imp-title">导入配装</h3>'
        '<span class="imp-rule" aria-hidden="true"></span>'
        '<button type="button" class="imp-x" data-imp-close aria-label="关闭">✕</button></div>',
        '<div class="imp-body">',
        '<p class="imp-note">粘贴本站配装文本，或 <code>dim.gg</code> / DIM 分享链接；导入将覆盖当前已填内容。</p>',
        '<textarea id="in" rows="7" spellcheck="false" '
        'placeholder="粘贴配装文本、dim.gg 链接或 DIM 导出 URL" aria-label="待导入内容"></textarea>',
        "</div>",
        '<div class="imp-bar"><p id="imp-tip" role="status"></p>'
        '<button type="button" class="op" data-imp-close>取消</button>'
        '<button id="do-import" class="op is-primary" type="button">导入</button></div>',
        "</dialog>",
        "",
        # 这一页的出口横排一条，落在正文末尾。**预览不另建一套 DOM**：它给 #sheet
        # 加一个类，把空槽、控件与源稿那一节收起来，剩下的就是成品；那时这一条
        # 也得够得着，所以它不在被收起的那一节里。
        '<div class="src-tools">',
        '<button id="preview" class="toggle" type="button" aria-pressed="false">预览配装</button>',
        TIP_SW_CHIP,
        '<span class="tool-sep" aria-hidden="true"></span>',
        '<button id="copy" class="op" type="button">复制配装</button>',
        SHOT_CHIP,
        '<span id="copy-tip" role="status"></span>',
        # 投稿直接把配装文本发到后端的待审队列。**接口地址由生成器写在
        # data-api 上**，form.js 现读——与 app.js 从 .toolbar 的 data-* 读配置
        # 同一条约定，地址仍只有 shell.API 一处定义。
        '<button id="send" class="op is-primary" type="button" data-api="%s">投稿</button>'
        % shell.API,
        "</div>",
        "",
    ]
    if sets:
        o += ["</div>", ""]  # 收 .set-wrap
    o += ["</main>", "", shell.foot(stamp, "，候选条目与站内资料共用词表。")]
    o = [x for x in o if x != ""]
    # boot.js 与 tip.js 在 builds/ 下，form.js 在 builds/new/ 下——
    # 两处深浅差一层，前缀因此各算各的。form.js 经 boot.js 异步拉 vocab.json.gz，
    # 读源稿形状走 builds/source.js、判读着色标记走 admin/dialect.js，两份都排在它前面。
    back = "../" * (up - 1)
    out = finish(
        o,
        [
            back + "boot.js",
            (back + "tip.js", ' data-live="%s" data-form="%s"' % (live_ver, form_ver)),
            back + "source.js",
            "../" * up + "admin/dialect.js",
            ("../" * (up - 2) + "form.js", ' data-vocab="%s"' % vocab_ver),
        ],
    )
    outdir = (
        os.path.join(shell.SITE, OUT_DIR, "new", "set")
        if sets
        else os.path.join(shell.SITE, OUT_DIR, "new")
    )
    os.makedirs(outdir, exist_ok=True)
    shell.emit(outdir, out, name)


def sync_home(counts):
    """首页那三张配装卡的更新时间与套数随投稿漂，构建时按产出改写。
    时间从各自的产出页脚现读——那正是 check_shell.py 拿来比对的值。
    counts 是 {href: (小标题, 数)}，一张卡的改写在 shell.sync_card()。"""
    path = os.path.join(shell.SITE, "index.html")
    with open(path, encoding="utf-8") as f:
        home = f.read()
    for href in (
        "builds/index.html",
        "builds/sets/index.html",
        "builds/new/index.html",
        "builds/new/set/index.html",
    ):
        # 变量名不能叫 path：外层那个指着 index.html，收尾要写回它。
        src = os.path.join(shell.SITE, href)
        here = os.path.exists(src)
        card = re.search(
            r'<a class="entry" href="%s".*?</a>' % re.escape(href), home, re.S
        )
        # 当前赛季一个合集都没有时那一页不出，首页那张卡也该跟着撤掉。**两样都
        # 没有就是一致的**，跳过；只少一样才是错——页在卡没了，读者进不去；
        # 卡在页没了，首页上多一个点开 404 的入口。
        if not here and not card:
            continue
        if not here:
            die(
                "首页还挂着 %s 那张卡，可那一页没生成：当前赛季没有合集时它不出，"
                "卡要一并从 index.html 里撤掉" % href
            )
        home = shell.sync_card(home, href, counts.get(href))
    with open(path, "w", encoding="utf-8") as f:
        f.write(home)


def main():
    if len(sys.argv) > 2:
        die(__doc__)
    only = sys.argv[1] if len(sys.argv) == 2 else None
    if not only:
        shell.hush_emit(True)
    if only:
        print("配装词表读取已生成的资料页；资料源稿也有修改时先运行 npm run build")
    idx = vocab.build()
    global EX_IDX
    EX_IDX = idx
    vocab.check_landing(idx)  # 链接落地不许滤成空页
    descs = desc_table(idx)
    mv = {n: os.path.normpath(p).replace("\\", "/") for n, p in extra("移动").items()}
    arts_raw = {
        items.norm(n): os.path.normpath(p).replace("\\", "/")
        for n, p in extra("神器本体").items()
    }
    made = []
    for dirname, season, _ in season_dirs():
        for f in sorted(os.listdir(os.path.join(SRC_DIR, dirname))):
            if not f.endswith(".json") or (only and f[:-5] != only):
                continue
            made.append(build(idx, descs, mv, arts_raw, dirname, season, f[:-5]))
    if not made:
        die("没有配装源稿可生成" + ("：找不到 %s.json" % only if only else ""))
    if not only:
        catalog_ver = render_catalog(idx, made)
        render_index(idx, made, catalog_ver=catalog_ver)
        # 没有合集就不出那一页：出一张空索引不如不出。shell.pages() 用同一条
        # 判据，两处因此不会一个出页一个不收。
        if any(m["set"] for m in made if m["season"] == SEASON):
            render_index(idx, made, sets=True, catalog_ver=catalog_ver)
        vocab_ver = render_vocab(idx)
        shard_vers, live_keys = render_shards(idx, descs, made)
        live_ver, form_ver = render_desc(descs, live_keys)
        here = [n for _, sn, n in season_dirs() if sn == SEASON]
        if not here:
            die(
                "references/builds/ 下没有 %s- 开头的赛季目录，填表页写不出赛季名。"
                "换季时先建目录再改 shell.SEASON" % SEASON
            )
        latest_stamp = max((m["stamp"] for m in made), key=stamp_key)
        render_view(latest_stamp, shard_vers, live_ver=live_ver)
        render_new(
            latest_stamp,
            here[0],
            vocab_ver=vocab_ver,
            live_ver=live_ver,
            form_ver=form_ver,
        )
        render_new(
            latest_stamp,
            here[0],
            sets=True,
            vocab_ver=vocab_ver,
            live_ver=live_ver,
            form_ver=form_ver,
        )
        live = [m for m in made if m["season"] == SEASON]
        if not any(m["set"] for m in live):
            old_sets = os.path.join(shell.SITE, OUT_DIR, "sets", "index.html")
            if (
                os.path.isfile(old_sets)
                and not os.path.islink(old_sets)
                and not os.path.islink(os.path.dirname(old_sets))
            ):
                os.remove(old_sets)
        sync_home(
            {
                "builds/index.html": ("配装", len([m for m in live if not m["set"]])),
                "builds/sets/index.html": ("合集", len([m for m in live if m["set"]])),
            }
        )
    live = [m for m in made if m["season"] == SEASON]
    print(
        "配装 %d 套，当前赛季 %s %d 套（其中 %d 个合集）"
        % (len(made), SEASON, len(live), len([m for m in live if m["set"]]))
    )
    # 源稿写的名字与主键那一条对不上：按主键那一条画，这里报出来——站内改了名字，
    # 源稿跟着改一次即可。不中止：主键已经把它落到了正确的一条上。
    drift = sorted(set(vocab.NAME_DRIFT))
    if drift:
        print("源稿的名字与主键那一条对不上 %d 处（按主键那一条画）：" % len(drift))
        for slot, name, got, key in drift[:12]:
            print("  %s：%s → 库里叫 %s（%s）" % (slot, name, got, key))
        if len(drift) > 12:
            print("  …另 %d 处" % (len(drift) - 12))
    if only:
        print(
            "单篇模式仅校验匹配的源稿，未重写分片、目录、首页、搜索与关联词表。发布前运行 npm run build"
        )
    shell.hush_emit(False)


if __name__ == "__main__":
    main()
