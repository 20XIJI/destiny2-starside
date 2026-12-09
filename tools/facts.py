#!/usr/bin/env python3
"""事实层：从 Bungie manifest 蒸馏出五张实体表与 data/lookup/ 三份构建期字典。

manifest 是冻结快照——不会再有新赛季，所以这里跑一次、产物提交进仓库，不留自动
抓取代码。原始 component 文件不入库，手工下载到 SRC 指的目录，缺哪个当场报出。

用法：
    python3 tools/facts.py --distill              # 五张实体 + 三份字典
    python3 tools/facts.py --distill --src <目录>  # manifest_raw 在别处
    python3 tools/facts.py --link                  # 只跑由记录推记录那一步

产出落 `data/`。实体表键是裸十进制 hash 串，文件即命名空间：

    inventory-items.json      DestinyInventoryItemDefinition
    sandbox-perks.json        DestinySandboxPerkDefinition
    traits.json               DestinyTraitDefinition
    stats.json                DestinyStatDefinition
    equipable-item-sets.json  DestinyEquipableItemSetDefinition

构建期字典落 `data/lookup/`，不是实体：没有页面或配装指向它们，而且 hash 空间
与实体撞号（plug-sets 最小号是 1，socket-types 里有 0）：

    plug-sets.json            DestinyPlugSetDefinition
    socket-types.json         DestinySocketTypeDefinition
    stat-groups.json          DestinyStatGroupDefinition

minted.json 手写，不走蒸馏：Bungie 表里没有的机制、来源、模组族、组合、枪型、
职业。18 条借别的定义表的号，其余从 2^32 起。

## 取哪些字段、怎么写

**取哪些**是一张白名单：站内页面引用得到的那几类物品、用得上的那些字段。丢掉的
是截图、奖励表、悬赏目标这些站内一个读者都没有的。

**怎么写只有一条：manifest 上有这个键，就把它的值原样写下来。**不按值筛——
`classType: 0` 是泰坦、`defaultDamageType: 0` 是无元素、`breakerType: 0` 是不破盾，
都是值域里的合法成员，丢掉等于让读者把「泰坦专属」读成「无限制」。

形状上只做三种改写，各有理由：

1. **`displayProperties` 这个壳拆开**：`name` 与 `description` 进 `i18n`，`icon`
   上根。壳里只剩一个成员时留着是残骸，还会让同一件事在两层两个名字。
   Bungie 的 `description` 进 `i18n` 时改叫 `database_details`——它在实体层与
   我们实测的那一条并排摆着，叫 `description` 分不出谁是谁。
2. **语言文本一律住进 `i18n`**，形状恒为 `i18n -> <语言> -> <英文字段名>`，
   `en` 省略与 `zh-CN` 逐字相同的字段。语言边界因此只有一处形状，闸门是一句话：
   事实那一侧任何深度出现键 `zh-CN`／`en` 而外层不叫 `i18n`，即不合法。
3. **跨表引用写成 `[表名, 主键]` 二元组**。裸 hash 不唯一：`inventory-items` 与
   `sandbox-perks` 撞了 6 个号，且是同名插件与效果。

键是裸十进制 hash 串，文件即命名空间——不写 `perk:` `trait:` `stat:` `set:` 前缀，
剥出来的东西只会落回这张表，那一位不携带信息。

**这一层不挑版本**。复刻使同一件东西有多个 itemHash（站内 658 把武器里 417 把同名
多 hash），每个版本在这里各占一条，带着 `index`（manifest 序号，即发布顺序）、
`iconWatermark`、`collectibleHash` 与 `derived.release` 消歧。挑哪个是「当前版本」
是 resolve.py 的事，蒸馏这一步不猜。

**这一层也不切栏**。整份 `sockets` 原样存下，切栏归 `resolve.Facts.pool()` 一处，
两边（资料页戳主键、武器库画栏）读同一份。
"""

import argparse
import bisect
import collections
import decimal
import gc
import glob
import json
import os
import re
import sys
from typing import Any, TypedDict

import io_util
import shell
from markup import REC_ROW, die

OUT_DIR = os.path.join(shell.ROOT, 'data')
LOOKUP_DIR = os.path.join(OUT_DIR, 'lookup')
SRC = os.path.join(os.path.dirname(shell.ROOT), '..', 'github',
                   'Destiny-item-list', 'manifest_raw')

DIRS = {'zh': 'zh-chs', 'en': 'en'}

# 站内页面引用得到的那几类。19 是插件（词条、护甲模组、碎片、星相、超能、手雷、
# 近战、职业技能、神器特性），2 是护甲，3 是武器。
#
# **光按 itemType 收会漏**：棱镜手雷（「雹火尖刺」）的 itemType 是 20（Dummy），
# 状态提示（「覆盖护盾」）也是 20，而 20 这一类里另外 4428 条是额外悬赏。所以
# 判据是「itemType 在名单里，**或者**带 plug 块」——带 plug 就是可装配的东西，
# 站内引用得到的正是这一类。多收 346 条，19010 → 19356。
KEEP_TYPES = frozenset({2, 3, 19})

# 子职业（itemType 16）。配装导出 DIM 要它的 hash 与插槽：超能、技能、星相、碎片
# 各插在第几栏、每栏收哪些插件，都只在子职业自己的插槽上。manifest 里 35 条，带插槽
# 的 18 条是真正装得上的那几个（三职业 × 六分支），另 17 条是旧版的空壳。
SUBCLASS = 16


def is_subclass(item):
    return (item.get('itemType') == SUBCLASS
            and bool((item.get('sockets') or {}).get('socketEntries')))

# 与 iconWatermark 并排的那张「本季主打」水印。manifest 里还有一位
# iconWatermarkShelved（日落版），实测 13904 条**与 Featured 逐字节相同**，
# Bungie 两位填的是同一个值，所以只收一张。
WATERMARKS = ('iconWatermark', 'iconWatermarkFeatured')

EXOTIC_TIER = 6
ORNAMENT = 21


def is_exotic(item):
    return (item.get('inventory') or {}).get('tierType') == EXOTIC_TIER

DROPPED = frozenset({
    'action', 'tooltipNotifications', 'tooltipStyle', 'backgroundColor',
    'uiItemDisplayStyle', 'allowActions', 'equippable', 'nonTransferrable',
    'isWrapper', 'isFeaturedItem', 'specialItemType',
    'doesPostmasterPullHaveSideEffects', 'acquireRewardSiteHash', 'acquireUnlockHash',
    'screenshot', 'preview', 'secondaryIcon', 'iconWatermarkShelved',
    'damageTypes', 'damageTypeHashes', 'defaultDamageTypeHash', 'traitHashes',
    'breakerTypeHash', 'seasonHash', 'quality', 'translationBlock',
    'loreHash', 'objectives', 'talentGrid', 'sack', 'metrics', 'value',
})

RESHAPED = DROPPED | frozenset({
    'hash', 'redacted', 'blacklisted', 'displayProperties',
    'itemTypeDisplayName', 'itemTypeAndTierDisplayName', 'flavorText', 'displaySource',
    'iconWatermark', 'iconWatermarkFeatured',
    'inventory', 'equippingBlock', 'plug', 'perks', 'investmentStats', 'sockets', 'stats',
})

ICON_PREFIX = '/common/destiny2_content/icons/'

FLAG_SOCKETS = {'craftable': ('crafting.plugs.frame_identifiers',),
                'tierable': ('weapon_tiering.plugs.mods.enhancers',
                             'crafting.plugs.weapons.mods.transfusers.level')}

# 勇士克制不在武器的 breakerType 上——全 manifest 只有 18 条非 0。Bungie 把它编码在
# 固有框架插件所挂的 SandboxPerk 上，那些 perk 的名字以 Destiny 符号字体的私有区
# 码位开头。按这条推导覆盖 2208 把武器，与 destiny.report 实时数据 2205/2207 一致。
BREAKER_GLYPH = {'': 1, '': 2, '': 3}

ARTIFACT_TIER = '传说 神器'
ARTIFACT_BODY = 28

SOCKET_KIND = {
    'intrinsics': 'intrinsic',
    'frames': 'trait',
    'origins': 'origin',
    'barrels': 'stat', 'magazines': 'stat', 'magazines_gl': 'stat', 'scopes': 'stat',
    'tubes': 'stat', 'batteries': 'stat', 'stocks': 'stat', 'blades': 'stat',
    'guards': 'stat', 'bowstrings': 'stat', 'arrows': 'stat', 'hafts': 'stat',
    'grips': 'stat',
}
LOADOUT_KIND = {
    'supers': 'super', 'class_abilities': 'class_ability', 'movement': 'movement',
    'melee': 'melee', 'grenades': 'grenade', 'aspects': 'aspect', 'totems': 'aspect',
    'fragments': 'fragment', 'trinkets': 'fragment', 'transcendence': 'transcendence',
    'prism_grenade': 'transcendence', 'artifact_perks': 'artifact',
}
SUBCLASS_OWNERS = ('hunter.', 'titan.', 'warlock.', 'shared.')
TRACKER_KIND = 'v400.plugs.weapons.masterworks.trackers'
MOD_KINDS = ('v400.weapon.mod', 'v460.weapon.mod', 'v900.weapon.mod')
MASTERWORK_MARK = 'masterwork'
COSMETIC_MARKS = ('skins', 'shader', 'ornament')


def is_cosmetic(entry, socket_types):
    """这一栏装的是外观（皮肤、着色器、饰纹）。"""
    return any(m in socket_kind(entry, socket_types) for m in COSMETIC_MARKS)

# 数值越低越好的那三项。**manifest 里推不出来**：它们与另外 23 项属性的
# statCategory 与 aggregationType 完全相同，没有任何一位把它们分开。所以这一份
# 是人记的，改了游戏才会变。destiny.report 也是硬编码同样三条。
LOWER_IS_BETTER = frozenset({447667954, 2961396640, 3481294762})

# 发布版本 → 赛季号。**不能算，只能查**：版本号跳跃不规则（420→450、540→600、
# 820→900→910→950→960→970），且 v500 起资料片本体（.annual/.core）与它的首季
# （.season）共用一个赛季。
#
# 这张表与 DIM 的 watermark-to-season 交叉验证过：可比的 2115 件里 1745 件逐条
# 相同，唯一的分歧是 DIM 那张表**停在第 28 季**，把第 29 季的 370 件错标成 28。
# 所以不要反过来抄它。
#
# 脏桶只有 v400.season：活动武器全塞在这一个 traitId 里，横跨六季，判不出就不写。
SEASON = {
    'v300.annual': 1,  'v310.season': 2,  'v320.season': 3,  'v400.annual': 4,
    'v410.season': 5,  'v420.season': 6,  'v450.season': 7,  'v460.season': 8,
    'v470.season': 9,  'v480.season': 10, 'v490.season': 11,
    'v500.annual': 12, 'v500.season': 12, 'v510.season': 13, 'v520.season': 14,
    'v530.season': 15, 'v540.season': 15, 'v600.annual': 16, 'v600.season': 16,
    'v610.season': 17, 'v620.season': 18, 'v630.season': 19,
    'v700.annual': 20, 'v700.season': 20, 'v710.season': 21, 'v720.season': 22,
    'v730.season': 23, 'v800.annual': 24, 'v800.season': 24, 'v810.season': 25,
    'v820.season': 26, 'v900.core': 27, 'v900.dlc': 27, 'v910': 27, 'v910.core': 27,
    'v950': 28, 'v950.core': 28, 'v950.dlc': 28,
    'v960': 29, 'v960.core': 29, 'v970': 29, 'v970.core': 29,
}
# 没有后缀的 v910/v950/v960/v970 与各自的 .core 共用同一张赛季水印，逐件核对过
# （v960 那 30 件与 v960.core 那 28 件都是 e78fd9419f99464816…），所以同一季。
# 留空的只有两桶：v400.season 是活动武器，destiny.report 给的赛季号横跨第 4、8、
# 15、18、22、25 季，判不出；v350.season 那 45 件至日活动护甲自成一张水印、没有
# 同伴可比。

# 活动武器的赛季号。它们全塞在 `releases.v400.season` 这一个 traitId 里，横跨六季，
# 而 manifest 上再没有别的信号——`seasonHash` 是空的，赛季水印十六件共用同一张。
# 这一档抄 destiny.report：两边都有赛季号的 2190 件逐条相同，所以它那一份可信，
# 这十六件只是我们查不到、它查得到。
SEASON_BY_ITEM = {
    177568179: 22,
    413901114: 22,
    425681240: 25,
    528834068: 8,
    689294985: 25,
    1280894514: 18,
    2261046232: 15,
    2477980485: 25,
    2603335652: 18,
    2869466318: 18,
    3103255595: 22,
    3325463374: 4,
    3558681245: 25,
    3649985571: 25,
    3829285960: 4,
    3871226707: 22,
}

RPM = '4284893193'

RATE = {
    (7, 3983457027): 60,
    (7, 3468089894): 60,
    (7, 1636108362): 70,
    (7, 895140517): 70,
    (7, 918679156): 70,
    (7, 1458010786): 90,
    (7, 407573255): 95,
    (7, 3923638944): 150,
    (10, 3468089894): 25,
    (10, 3419274965): 25,
    (10, 216781713): 25,
    (10, 1294026524): 25,
    (10, 1019291327): 25,
    (12, 1019291327): 35,
    (13, 2928496916): 55,
    (23, 1759472859): 30,
    (23, 3758615625): 35,
    (23, 1395789926): 40,
    (23, 474269988): 35,
    (25, 1294026524): 900,
    (31, 1019291327): 30,
    (33, 1986105578): 60,
    (33, 1316753551): 65,
    (33, 1956005708): 85,
}

ZH, EN = 'zh-CN', 'en'


def src_path(src, lang, name):
    p = os.path.join(src, DIRS[lang], name + '.json')
    if not os.path.exists(p):
        die('manifest 缺 %s：\n  %s\n'
            '静态 component 文件不需要 API key，从 /Destiny2/Manifest/ 的\n'
            '  jsonWorldComponentContentPaths["%s"]["%s"]\n'
            '取路径后 curl --compressed 下载到上面那个位置。' % (name, p, DIRS[lang], name))
    return p


def load(src, lang, name):
    with open(src_path(src, lang, name), encoding='utf-8') as f:
        return json.load(f)


def i18n_of(*fields):
    """语言优先的文本块。fields 是 (英文字段名, zh 文本, en 文本) 三元组。

    `en` 只写与 `zh-CN` 逐字相同之外的那几个字段——同值省略是契约定的，两种语言
    各存一份会让物品表白涨一截。除此之外不做取舍：有什么写什么。
    """
    zh, en = {}, {}
    for field, z, e in fields:
        # 空串不是值，是「这一条没有这个字段」。manifest 里到处是空串占位
        # （10418 条物品的 database_details、10255 条的 flavorText），存下来
        # 只是让每个消费方都得再写一次 `or ''`。
        if z:
            zh[field] = z
        if e and e != z:
            en[field] = e
    out = {}
    if zh:
        out[ZH] = zh
    if en:
        out[EN] = en
    return out


def icon_of(url):
    """Bungie 图的路径，固定前缀剥掉，其余原样。"""
    s = url or ''
    return s[len(ICON_PREFIX):] if s.startswith(ICON_PREFIX) else s


SKIP = ('hash', 'redacted', 'blacklisted', 'displayProperties')


def plain(key, zh, en, extra=None):
    """sandbox-perks / traits / stats 三张表共用的一条。

    `displayProperties` 拆成 `icon` 与 `i18n`（图与语言各归各的），其余字段原样照抄。
    """
    dp = zh.get('displayProperties') or {}
    od = (en or {}).get('displayProperties') or {}
    out: dict[str, object] = {f: v for f, v in zh.items() if f not in SKIP}
    if 'icon' in dp:
        out['icon'] = icon_of(dp['icon'])
    text = i18n_of(('name', dp.get('name'), od.get('name')),
                   ('database_details', dp.get('description'), od.get('description')))
    if text:
        out['i18n'] = text
    if extra:
        out.update(extra)
    return out


def project(key, item, other):
    """一条物品。字段名照 Manifest 拼全，**根上只放 Bungie 自己的字段**；
    本项目算出来的一律进 `derived`。边界因此是结构上的，不靠人记：问「这个字段是
    Bungie 的还是我们的」，看它在不在 `derived` 里就够了。
    """
    dp, od = item['displayProperties'], other['displayProperties']
    out: dict[str, object] = {f: v for f, v in item.items() if f not in RESHAPED}
    for field in WATERMARKS:
        if field in item:
            out[field] = icon_of(item[field])
    if 'icon' in dp:
        out['icon'] = icon_of(dp['icon'])
    text = i18n_of(
        ('name', dp.get('name'), od.get('name')),
        ('database_details', dp.get('description'), od.get('description')),
        ('displaySource', item.get('displaySource'), other.get('displaySource')),
        ('itemTypeDisplayName', item.get('itemTypeDisplayName'),
         other.get('itemTypeDisplayName')),
        ('itemTypeAndTierDisplayName', item.get('itemTypeAndTierDisplayName'),
         other.get('itemTypeAndTierDisplayName')),
        ('flavorText', item.get('flavorText'), other.get('flavorText')))
    if text:
        out['i18n'] = text
    inv = item.get('inventory') or {}
    inventory = {f: inv[f] for f in ('tierType', 'bucketTypeHash') if f in inv}
    if inventory:
        out['inventory'] = inventory
    eq = item.get('equippingBlock') or {}
    if 'ammoType' in eq:
        out['equippingBlock'] = {'ammoType': eq['ammoType']}
    src = item.get('plug') or {}
    plug = {f: src[f] for f in ('plugCategoryIdentifier',) if f in src}
    if 'energyCost' in src and 'energyCost' in src['energyCost']:
        plug['energyCost'] = src['energyCost']['energyCost']
    if plug:
        out['plug'] = plug
    if 'perks' in item:
        out['perks'] = [{'perkHash': p['perkHash']} for p in item['perks']]
    # 投资属性。这是**插值前**的原始值，与游戏里显示的那个数不是一回事：
    # 武器页要按「基线 + 选中的插件」重算，只能在投资值这一侧加。
    # **不做成按 statTypeHash 建的字典**：15 件物品在这个数组里重复同一个
    # statTypeHash（3513245618 大师杰作：稳定性等），做成字典会静默丢掉一半。
    if 'investmentStats' in item:
        stats = []
        for st in item['investmentStats']:
            one: dict[str, object] = {'statTypeHash': st['statTypeHash'],
                                      'value': st['value']}
            if st.get('isConditionallyActive'):
                one['isConditionallyActive'] = True
            stats.append(one)
        out['investmentStats'] = stats
    derived = {}
    rel = [t for t in item.get('traitIds') or () if t.startswith('releases.')]
    if rel:
        derived['release'] = rel[0][len('releases.'):]
        got = SEASON_BY_ITEM.get(int(key)) or SEASON.get(derived['release'])
        if got:
            derived['season'] = got
    foundry = [t for t in item.get('traitIds') or () if t.startswith('foundry.')]
    if foundry:
        derived['foundry'] = foundry[0][len('foundry.'):]
    if derived:
        out['derived'] = derived
    return out


def stats_of(item):
    """物品用哪一组插值曲线。**算出来的那几个显示值不存。**

    Bungie 在 `stats.stats` 上预先算好了每一项的显示值，但它 100% 可以由
    `investmentStats` 过这一组的 `displayInterpolation` 重建——实测 8246 条逐值
    相等，零出入。存下来是把同一条推导链的两端都记一遍，1720 KB。

    公式四个细节缺一不可：不加默认插件；先按 `scaledStats.maximumValue` 截断
    再插值；两端截断不外推；银行家舍入。
    """
    block = item.get('stats') or {}
    if 'statGroupHash' not in block:
        return None
    return {'statGroupHash': block['statGroupHash']}


def shown(row, group, stat):
    """一件东西某一项属性的显示值。算不出返回 None。

    公式四个细节缺一不可：不加默认插件；先按 `scaledStats.maximumValue` 截断
    再插值；两端截断不外推；银行家舍入。**属性组不缩放这一项时，投资值本身就是
    显示值**——刀剑的弹药生成、5 把枪的每分钟发射数与伤害走的是这一条。
    """
    seen = [s for s in row.get('investmentStats') or ()
            if str(s['statTypeHash']) == stat]
    if not seen:
        return None
    # 判据是「这一项在不在」，不是「值是不是 0」：投资值 0 过曲线出来可以是 55，
    # 攻击型霰弹枪与微型导弹手枪整批都是这样。
    base = sum(s['value'] for s in seen if not s.get('isConditionallyActive'))
    for s in (group or {}).get('scaledStats') or ():
        if str(s['statHash']) != stat:
            continue
        v = min(base, s['maximumValue'])
        pts = s['displayInterpolation']
        if not pts:
            return v
        xs = [p['value'] for p in pts]
        ys = [p['weight'] for p in pts]
        if v <= xs[0]:
            return ys[0]
        if v >= xs[-1]:
            return ys[-1]
        i = bisect.bisect_right(xs, v) - 1
        span = ys[i] + (v - xs[i]) * (ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i])
        return int(decimal.Decimal(span).quantize(0, rounding=decimal.ROUND_HALF_EVEN))
    return base


def rates_of(kept, groups):
    """射速写在框架那枚插件的 `derived.rate` 上，键是枪型。

    这个量由枪型与框架决定，一枚框架插件在一个枪型下只有一个值（210 组里 205 组的
    标称射速唯一，另 5 组取众数）。取值规矩见 `RATE`。
    """
    by = collections.defaultdict(collections.Counter)
    for h, row in kept.items():
        if row.get('itemType') != 3:
            continue
        arch = (row.get('derived') or {}).get('archetype')
        if not arch:
            continue
        got = shown(row, groups.get(str((row.get('stats') or {}).get('statGroupHash'))), RPM)
        if got:
            by[(row.get('itemSubType'), arch)][got] += 1
    for (sub, arch), seen in by.items():
        if str(arch) not in kept:
            die('框架 %s 不在物品表里，射速挂不上去' % arch)
        kept[str(arch)].setdefault('derived', {}).setdefault('rate', {})[str(sub)] = \
            RATE.get((sub, arch), seen.most_common(1)[0][0])


class SocketsPayload(TypedDict, total=False):
    socketEntries: list[dict[str, Any]]
    socketCategories: list[dict[str, Any]]


def sockets_of(item, socket_types, gone) -> SocketsPayload | None:
    """一把武器的插槽，原样存下：栏序即 `socketEntries` 的下标，不另记位置。

    `reusablePlugItems` 只在该条**没有任何 plugSet hash** 时写（548 条）。全写会让
    物品表从 24.8 MB 涨到 36.0 MB，而带 plugSet 的那些清单去 `plug-sets.json` 取，
    一份插件清单因此只存一遍。

    **外观那几栏只留 `socketTypeHash`。**皮肤（itemSubType 21）不入表，那几栏里的
    插件清单会因此全部悬空；整条删掉又会让后面几栏的下标前移，而栏序就是下标。
    留一个空栏两头都保住。
    """
    blk = item.get('sockets') or {}
    entries = []
    for e in blk.get('socketEntries') or ():
        one: dict[str, object] = {}
        if socket_kind(e, socket_types) and is_cosmetic(e, socket_types):
            if 'socketTypeHash' in e:
                one['socketTypeHash'] = e['socketTypeHash']
            entries.append(one)
            continue
        for field in ('socketTypeHash', 'reusablePlugSetHash', 'randomizedPlugSetHash'):
            if field in e:
                one[field] = e[field]
        # 指向皮肤的引用一律不写：栏位类型认不出外观的那 41 条「默认皮肤」就是
        # 从这里漏出去的，按栏位类别判漏得掉，按目标判漏不掉。
        if e.get('singleInitialItemHash') not in gone:
            if 'singleInitialItemHash' in e:
                one['singleInitialItemHash'] = e['singleInitialItemHash']
        if not (e.get('reusablePlugSetHash') or e.get('randomizedPlugSetHash')):
            inline = [{'plugItemHash': p['plugItemHash']}
                      for p in e.get('reusablePlugItems') or ()
                      if p['plugItemHash'] not in gone]
            if inline:
                one['reusablePlugItems'] = inline
        entries.append(one)
    cats = [{'socketCategoryHash': c['socketCategoryHash'],
             'socketIndexes': list(c['socketIndexes'])}
            for c in blk.get('socketCategories') or ()]
    out: SocketsPayload = {}
    if entries:
        out['socketEntries'] = entries
    if cats:
        out['socketCategories'] = cats
    return out or None


def socket_kind(entry, socket_types):
    """一个槽的类别标识，取 socket 类型白名单的首项。"""
    st = socket_types.get(str(entry.get('socketTypeHash')))
    wl = (st or {}).get('plugWhitelist') or []
    return wl[0].get('categoryIdentifier', '') if wl else ''


# 大师杰作槽里不算催化剂的那几档：击杀记录器、属性大师杰作、旧的通用大师杰作。
# 它们的 categoryIdentifier 都带 masterwork，按含不含 masterwork 认会把它们收进来。
NOT_CATALYST = ('.masterworks.stat', '.masterworks.generic', 'armor.masterworks')


def is_catalyst_socket(entry, socket_types):
    """这一栏是催化槽。"""
    ident = socket_kind(entry, socket_types)
    return (MASTERWORK_MARK in ident and not ident.startswith(TRACKER_KIND)
            and not any(m in ident for m in NOT_CATALYST))


def own_catalyst_cats(items, socket_types):
    """催化槽白名单里**只被一把异域武器引用**的类目。

    白名单里另有几个是好几把枪共用的（`exotic_weapon_masterwork_upgrade` 133 把、
    `v400.empty.exotic.masterwork` 115 把、`catalysts` 17 把）：它们说的是「这一档
    异域都有催化槽」，不是「这一枚是它的催化剂」，按它们查会把别人的催化剂收进来。
    """
    use = collections.Counter()
    for item in items.values():
        if item.get('itemType') != 3 or not is_exotic(item):
            continue
        for e in (item.get('sockets') or {}).get('socketEntries') or ():
            if not is_catalyst_socket(e, socket_types):
                continue
            st = socket_types.get(str(e.get('socketTypeHash'))) or {}
            for w in {x.get('categoryIdentifier', '') for x in st.get('plugWhitelist') or ()}:
                if not any(m in w for m in NOT_CATALYST):
                    use[w] += 1
    return {k for k, n in use.items() if n == 1}


CATALYST_NODE_SUBS = ('2538646043', '185103480', '3788273704')
_CAT_SKIP_OBJ = ('放入催化', '找到催化', '插入催化', '发现催化', '已找到催化')


def _cat_norm(s):
    return re.sub(r'[\s\u00a0·•・：:「」『』()（）\[\]]+', '', s).lower()


def catalyst_info_map(src):
    """异域催化来源与解锁进度：从 PresentationNode#2744330515 的 Record 与 Objective 蒸馏。"""
    pnodes = load(src, 'zh', 'DestinyPresentationNodeDefinition')
    records = load(src, 'zh', 'DestinyRecordDefinition')
    objectives = load(src, 'zh', 'DestinyObjectiveDefinition')
    out = {}
    for sub_h in CATALYST_NODE_SUBS:
        for r in ((pnodes.get(sub_h) or {}).get('children') or {}).get('records') or ():
            ro = records.get(str(r['recordHash'])) or {}
            dp = ro.get('displayProperties') or {}
            name = (dp.get('name') or '').strip()
            if not name:
                continue
            obs = ((ro.get('stateInfo') or {}).get('obscuredDescription') or '').strip()
            source = re.sub(r'^来源[：:]\s*', '', obs)
            source = re.sub(r'\s+', ' ', source).rstrip('。')
            parts = []
            for oh in ro.get('objectiveHashes') or ():
                oo = objectives.get(str(oh)) or {}
                pd = (oo.get('progressDescription') or '').strip()
                cv = oo.get('completionValue')
                if not pd or any(sk in pd for sk in _CAT_SKIP_OBJ):
                    continue
                parts.append(f'{pd} {cv}' if cv and cv > 1 else pd)
            if parts:
                progress = '；'.join(parts)
            else:
                desc = (dp.get('description') or '').strip()
                progress = re.sub(r'\s+', ' ', desc).rstrip('。')
            info = {'source': source, 'progress': progress}
            out[_cat_norm(name)] = info
            if name.endswith('催化'):
                out[_cat_norm(name[:-2])] = info
    return out


def catalysts_of(item, items, socket_types, plug_sets, by_cat):
    """这把枪的催化剂：催化槽里插得进去的那些。

    **两条路都要走。**槽里现成的清单（初始、内联、插件池）覆盖 105 把；另外 29 把
    老枪的催化剂只在「plugCategoryIdentifier 落在这个槽白名单上」那一侧，
    `1783582993 血色浪漫催化` 就是这么找回来的。

    留下来的判据是结构的：`tierType` 6，或者带 `perks`。剩下的是插槽状态——
    「可以将异域催化插入此插槽」与「将此武器升级为大师杰作」两条，名字跟着武器叫
    （同样叫「血色浪漫催化」），只看名字分不出来。

    一把枪不止一枚是常态：29 把是同一枚催化剂的重复版，12 把的催化槽本来就是
    一池多选（库尔之影四枚魂火、零号修订四个可制作改装），站内那一格因此写的是
    「可选 Perk」「可制作改装」这样的槽位说明词，不是某一个名字。

    **任务态不留。**同一枚催化剂在库里常有两条：解锁前那条叫「升级大师杰作」、
    品阶普通、说明写着「使用越橘消灭敌人可解锁此升级」，解锁后那条叫「越橘催化」、
    品阶异域。两条给的效果是同一批，前者是后者的子集。按「效果被品阶更高的那一枚
    全包住」丢掉前者——名字分不出来，它跟着武器叫。
    """
    got = []
    for e in (item.get('sockets') or {}).get('socketEntries') or ():
        if not is_catalyst_socket(e, socket_types):
            continue
        pool = []
        if e.get('singleInitialItemHash'):
            pool.append(str(e['singleInitialItemHash']))
        pool += [str(p['plugItemHash']) for p in e.get('reusablePlugItems') or ()]
        for field in ('reusablePlugSetHash', 'randomizedPlugSetHash'):
            if e.get(field):
                pool += [str(p['plugItemHash'])
                         for p in (plug_sets.get(str(e[field])) or {}).get(
                             'reusablePlugItems') or ()]
        st = socket_types.get(str(e.get('socketTypeHash'))) or {}
        for w in {x.get('categoryIdentifier', '') for x in st.get('plugWhitelist') or ()}:
            pool += by_cat.get(w, ())
        for key in pool:
            one = items.get(key)
            if not one or key in got:
                continue
            if (one.get('inventory') or {}).get('tierType') == 6 or one.get('perks'):
                got.append(key)

    def spec(key):
        one = items.get(key) or {}
        return (frozenset(p['perkHash'] for p in one.get('perks') or ()),
                (one.get('inventory') or {}).get('tierType') or 0)
    keep = []
    for key in got:
        mine, tier = spec(key)
        if mine and any(other != key and spec(other)[1] > tier and mine <= spec(other)[0]
                        for other in got):
            continue
        keep.append(key)
    return sorted({int(x) for x in keep})


def breaker_perks(src):
    """勇士克制的 SandboxPerk → breakerType。全库 19 条，按名字首字符的私有区码位认。

    这几条 perk 的名字是 `屏障` 这样的形状：一个 Destiny 符号字体的码位加
    一个词。按码位认不按词认——词在不同语言下不一样，码位不会变。
    """
    out = {}
    for h, v in load(src, 'zh', 'DestinySandboxPerkDefinition').items():
        name = ((v.get('displayProperties') or {}).get('name') or '')
        got = BREAKER_GLYPH.get(name[:1])
        if got:
            out[int(h)] = got
    if not out:
        die('一条勇士克制 perk 都没认出来，BREAKER_GLYPH 的码位对不上这份 manifest')
    return out


def breaker_of(item, socket_types, perk_breaker, items):
    """这把枪破哪种勇士。自身 breakerType 优先，其次看固有框架挂的 SandboxPerk。"""
    if item.get('breakerType'):
        return item['breakerType']
    for e in (item.get('sockets') or {}).get('socketEntries') or ():
        if socket_kind(e, socket_types) != 'intrinsics':
            continue
        heads = [e.get('singleInitialItemHash')]
        heads += [p.get('plugItemHash') for p in e.get('reusablePlugItems') or ()]
        for h in heads:
            frame = items.get(str(h)) if h else None
            for perk in (frame or {}).get('perks') or ():
                got = perk_breaker.get(perk.get('perkHash'))
                if got:
                    return got
    return 0


SITE_FIELDS = ('realgame_details', 'realgame_details#2', '效果', '异域 PERK', '右栏',
               '冷却与槽位', '基础冷却', '冷却', '属性变化', '碎片槽位', '来源')
LINK_FIELDS = frozenset({'icon_local', 'onItems', 'onSets', 'icon_from', 'covers'})


def link(tabs, icon_dir):
    """由记录推记录，跑几遍结果相同。两件事：

    **一、本地图。**`icon` 是 Bungie 原图的文件名（拉图要用它的扩展名），`icon_local`
    是站上发的那一张。两个都存：读图的不必换扩展名，拉图的不必重蒸 manifest。

    **二、SandboxPerk 那一侧。**站内的实测说明写在**插件**上（「雪上加霜」写在
    788178929 上），而 374284927 才是那枚效果本身。一枚效果名下的插件对同一个字段
    只有一种说法时抄过来；有好几种说法的（`3486450016` 有 41 种）那段文字属于各个
    插件、不属于这枚效果，不抄，靠 `onItems` 指回去。

    正文只在 `sameAs` 行首，成员用指针。不再按 `covers` 把说明抄到组员上。
    """
    items, perks, sets = tabs['inventory-items'], tabs['sandbox-perks'], tabs[
        'equipable-item-sets']
    for table in tabs.values():
        for row in table.values():
            row.pop('icon_from', None)
            if 'icon' not in row:
                continue
            row.pop('icon_local', None)
            name = os.path.splitext(os.path.basename(row['icon']))[0] + '.webp'
            if os.path.exists(os.path.join(icon_dir, name)):
                row['icon_local'] = 'assets/icons/' + name

    def site_of(row):
        zh = (row.get('i18n') or {}).get('zh-CN') or {}
        return {f: zh[f] for f in SITE_FIELDS if zh.get(f)}

    for row in perks.values():
        row.pop('onItems', None)
        row.pop('onSets', None)
    says = collections.defaultdict(lambda: collections.defaultdict(set))
    back = collections.defaultdict(set)
    for key, row in items.items():
        mine = site_of(row)
        for p in row.get('perks') or ():
            ph = str(p['perkHash'])
            back[ph].add(int(key))
            for f, v in mine.items():
                says[ph][f].add(v)
    for key, one in sets.items():
        for p in one.get('setPerks') or ():
            perks.setdefault(p['perk'][1], {}).setdefault('onSets', [])
            if int(key) not in perks[p['perk'][1]]['onSets']:
                perks[p['perk'][1]]['onSets'].append(int(key))
    for ph, fields in says.items():
        row = perks.get(ph)
        if row is None:
            continue
        zh = row.setdefault('i18n', {}).setdefault('zh-CN', {})
        for f, vals in fields.items():
            if len(vals) == 1 and not zh.get(f):
                zh[f] = next(iter(vals))
    for ph, owners in back.items():
        row = perks.get(ph)
        if row is not None:
            row['onItems'] = sorted(owners)


COSMETIC_PLUGS = ('emote', 'shader', 'hologram', 'ship.', 'events.', 'social.',
                  'v300.ghosts', 'v300.vehicles', 'plugs.ghosts', 'dawning_ship',
                  'emblem.', 'ghost.tracker', 'v500.ships', 'armor_skins',
                  'enhancements.ghosts', 'generic_all_vfx', 'weapon_tiering_kill_vfx',
                  'v900weapon', 'status_effect_tooltip')


def seeds(root):
    """源稿每一行点名的主键。行按生成器那一条认（markup.REC_ROW）：主键页里「主键
    [主键…]  行标题」的每一行，不管在不在「列：」表区里——异域护甲页「职业金」那一节
    没有表头，三件职业物品只写成这样三行。散文页（references/docs/）不写主键。"""
    got = set()
    for path in sorted(glob.glob(os.path.join(root, 'references', 'keys', '*.md'))):
        with open(path, encoding='utf-8') as fh:
            for line in fh:
                hit = REC_ROW.match(line.strip())
                if not hit:
                    continue
                for key in hit.group(1).split():
                    got.add(re.sub(r'^(perk|trait|stat|set):', '', key))
    for path in sorted(glob.glob(os.path.join(root, 'references', 'pages', '*.json'))):
        with open(path, encoding='utf-8') as fh:
            one = json.load(fh)
        for sec in one.get('matrix') or ():
            for cells in (sec.get('行') or {}).values():
                for cell in cells:
                    key = re.sub(r'^(perk|trait|stat|set):', '', str(cell or ''))
                    if key.isdigit():
                        got.add(key)
    if len(got) < 2000:
        die('源稿只点到 %d 枚主键，比预期少太多，裁剪会把库砍光' % len(got))
    return got


def site_links(path):
    """盘上记录的站内字段点名的别的记录：`{主键: [主键…]}`。这一轮蒸出来的记录还没
    带回站内字段（carry_site() 在裁剪之后），所以读盘上那一份。"""
    if not os.path.exists(path):
        return {}
    with open(path, encoding='utf-8') as f:
        old = json.load(f)
    return {k: [str(x) for col in v['site_perkColumns'] for x in col]
            for k, v in old.items() if v.get('site_perkColumns')}


def cheaper(kept):
    """护甲模组的降费版：同名、同类目、有一枚费用更高的，自己没有收藏条目。

    与标准版的 perks、图标、引用它们的护甲完全相同，16 组的描述少一句护甲充能说明；
    站内每一页都写标准版。它们挂在异域护甲的插件池里，顺插槽走得到。"""
    def cost(row):
        got = (row.get('plug') or {}).get('energyCost')
        return (got.get('energyCost') if isinstance(got, dict) else got) or 0
    peers = collections.defaultdict(list)
    for k, row in kept.items():
        cat = (row.get('plug') or {}).get('plugCategoryIdentifier')
        name = ((row.get('i18n') or {}).get('zh-CN') or {}).get('name')
        if cat and name:
            peers[(name, cat)].append(k)
    out = set()
    for group in peers.values():
        top = max(cost(kept[k]) for k in group)
        out |= {k for k in group
                if cost(kept[k]) < top and not kept[k].get('collectibleHash')}
    return out


def trim(kept, plugs, sets, root):
    """裁到站内用得上的那些，并把指向被裁掉那些的引用一并去掉。

    **判据是可达性，不是类型名单**：从源稿点名的主键出发，顺 `covers`（同一行写下的
    别的 hash）、插槽、插件池走一遍，走得到的留。换赛季重跑自动跟着变，不必维护名单。
    站内字段点名的也顺着走（site_links()）：异域职业物品两栏各有哪些之灵，manifest
    里每栏只记了初始那一枚，全表写在记录的 `site_perkColumns` 上。

    三条例外，都是人定的：

    - **武器全留。**武器库那一页列的是全部 2208 把，其中一千多把不在任何资料页上有行。
    - **护甲只留异域。**5681 件传说护甲站内没有一页按件列它们；护甲套装那 56 套的
      成员件也不留：站内只用套装本身、它的两条效果与各件的职业和部位，后者在
      套装的 `derived.pieces` 上，`setItems` 因此整个字段去掉。
    - **外观与往季神器模组不留。**前者见 COSMETIC_PLUGS，后者是别的赛季的神器特性：
      源稿点名的与七件神器影子条目的槽里插得进的留下，其余不要。后一批是配装导出
      DIM 要的——配装写的是当季原版，槽里有几枚是重发换过号的同名那一枚。
    - **护甲模组的降费版不留**，见 cheaper()。

    裁完把引用一起收干净：指向被裁掉那些的插槽初始值、内联插件、插件池成员、
    神器档位成员，写下来就是悬空。
    """
    seed = seeds(root)
    listed = site_links(os.path.join(root, 'data', 'inventory-items.json'))
    cheap = cheaper(kept)
    want = set()
    stack = [s for s in seed if s in kept]
    stack += [h for h, row in kept.items() if row.get('itemType') in (3, SUBCLASS)]
    while stack:
        key = stack.pop()
        if key in want or key not in kept:
            continue
        want.add(key)
        row = kept[key]
        stack += listed.get(key, ())
        for one in row.get('covers') or ():
            stack.append(str(one))
        for e in (row.get('sockets') or {}).get('socketEntries') or ():
            if e.get('singleInitialItemHash'):
                stack.append(str(e['singleInitialItemHash']))
            for p in e.get('reusablePlugItems') or ():
                stack.append(str(p['plugItemHash']))
            for field in ('reusablePlugSetHash', 'randomizedPlugSetHash'):
                if e.get(field):
                    for p in (plugs.get(str(e[field])) or {}).get('reusablePlugItems') or ():
                        stack.append(str(p['plugItemHash']))
        arch = (row.get('derived') or {}).get('archetype')
        if arch:
            stack.append(str(arch))
        for one in (row.get('derived') or {}).get('catalyst') or ():
            stack.append(str(one))
        if (row.get('derived') or {}).get('socketed'):
            stack.append(row['derived']['socketed'])
        for tier in (row.get('derived') or {}).get('tiers') or ():
            for m in tier.get('items') or ():
                stack.append(str(m['itemHash']))
    # 神器槽里插得进的每一枚都留：配装写的是那件神器当季的原版（own_copy()），而槽里
    # 有几枚是重发时换过号的同名那一枚，导出 DIM 要插的是槽里那一枚。
    slotted = {str(p['plugItemHash'])
               for row in kept.values() if (row.get('derived') or {}).get('socketed')
               for e in (kept[row['derived']['socketed']].get('sockets') or {})
               .get('socketEntries') or ()
               for p in (plugs.get(str(e.get('reusablePlugSetHash'))) or {})
               .get('reusablePlugItems') or ()}
    for key, row in list(kept.items()):
        cat = (row.get('plug') or {}).get('plugCategoryIdentifier') or ''
        if row.get('itemType') == 3:
            continue
        if row.get('itemType') == 2:
            if not is_exotic(row):
                del kept[key]
            continue
        if (key not in want
                or any(x in cat for x in COSMETIC_PLUGS)
                or ('artifact_perks' in cat and key not in seed and key not in slotted)
                or key in cheap):
            del kept[key]
    live = {int(k) for k in kept}
    for row in kept.values():
        for e in (row.get('sockets') or {}).get('socketEntries') or ():
            if e.get('singleInitialItemHash') not in live:
                e.pop('singleInitialItemHash', None)
            if 'reusablePlugItems' in e:
                e['reusablePlugItems'] = [p for p in e['reusablePlugItems']
                                          if p['plugItemHash'] in live]
                if not e['reusablePlugItems']:
                    del e['reusablePlugItems']
        for tier in (row.get('derived') or {}).get('tiers') or ():
            tier['items'] = [m for m in tier.get('items') or ()
                             if m['itemHash'] in live]
        cat = (row.get('derived') or {}).get('catalyst')
        if cat:
            row['derived']['catalyst'] = [c for c in cat if c in live]
            if not row['derived']['catalyst']:
                del row['derived']['catalyst']
        if 'covers' in row:
            row['covers'] = [c for c in row['covers'] if c in live]
            if not row['covers']:
                del row['covers']
    for h, one in list(plugs.items()):
        one['reusablePlugItems'] = [p for p in one.get('reusablePlugItems') or ()
                                    if p['plugItemHash'] in live]
    keep_sets = {str(e[f]) for row in kept.values()
                 for e in (row.get('sockets') or {}).get('socketEntries') or ()
                 for f in ('reusablePlugSetHash', 'randomizedPlugSetHash') if e.get(f)}
    for h in list(plugs):
        if h not in keep_sets:
            del plugs[h]


SOCKET_TYPE_UI = frozenset({
    'insertAction', 'visibility', 'isPreviewEnabled', 'overridesUiAppearance',
    'hideDuplicateReusablePlugs', 'avoidDuplicatesOnInitialization',
    'alwaysRandomizeSockets', 'currencyScalars',
})


def carry_site(path, payload):
    """把盘上那一份里**站内写的东西**带过来。

    站内写的与 manifest 字段住在同一条记录里（一个 hash 一条记录，关于它的一切
    挂在它名下），所以这里必须显式接住，否则 `--distill` 一跑就全冲掉。判据是
    结构上的、不靠列名单：**这一轮没蒸出来的键就是站内的**。

    盘上有、这次没蒸出来的记录：名下还挂着站内写的东西就当场报出。`LINK_FIELDS`
    那几个是 link() 推的，丢了下一轮照样能推回来，不中止。
    """
    if not os.path.exists(path):
        return
    with open(path, encoding='utf-8') as f:
        old = json.load(f)
    made = {k for row in payload.values() for k in row} | DROPPED | SOCKET_TYPE_UI
    made_text = {lang: {f for row in payload.values()
                        for f in (row.get('i18n') or {}).get(lang, ())}
                 for lang in ('zh-CN', 'en')}
    lost = []
    for key, row in old.items():
        mine = {k: v for k, v in row.items() if k != 'i18n' and k not in made}
        extra = {lang: {f: v for f, v in fields.items()
                        if f not in made_text.get(lang, ())}
                 for lang, fields in (row.get('i18n') or {}).items()}
        extra = {lang: v for lang, v in extra.items() if v}
        if not mine and not extra:
            continue
        if key not in payload:
            if (mine.keys() - LINK_FIELDS) or extra:
                lost.append(key)
            continue
        payload[key].update(mine)
        for lang, fields in extra.items():
            payload[key].setdefault('i18n', {}).setdefault(lang, {}).update(fields)
    if lost:
        die('%s 里这 %d 条记录名下挂着站内写的东西，这次却没蒸出来：%s'
            % (os.path.basename(path), len(lost), '、'.join(sorted(lost))))


def dump(path, payload):
    """一条记录一行。这几份随 manifest 重生成并入库，按行写让 git 存得下增量。

    **记录里不写 `hash`**：键就是它，30058 条逐条核对过零例外。写下来是同一个
    事实存两处，也是 1.1 MB。
    """
    rows = ',\n'.join(
        '  %s: %s' % (json.dumps(k), json.dumps(v, ensure_ascii=False, sort_keys=True))
        for k, v in sorted(payload.items(), key=lambda kv: int(kv[0])))
    io_util.atomic_write(path, '{\n%s\n}\n' % rows)
    return os.path.getsize(path)


TABLES = ('inventory-items', 'sandbox-perks', 'traits', 'stats', 'equipable-item-sets',
          'minted')

MANIFEST_TEXT = frozenset({'name', 'itemTypeDisplayName', 'itemTypeAndTierDisplayName',
                           'flavorText', 'sourceString', 'displaySource', 'database_details'})

SITE_ROOT = ('enhanced', 'weaponTypes', 'authors', 'variants')


def table_file(table):
    return os.path.join(OUT_DIR, table + '.json')


def site_text(table, row):
    """一条记录上站内写的文字：`{字段路径: 文字}`，只收字符串叶子。

    路径按层用 `/` 接，数组下标写十进制：`i18n/zh-CN/site_authors/LGpig/lgpig_tier`、
    `enhanced/0/realgame_details`。键名里没有 `/`，所以这一刀不会切错。
    """
    out = {}

    def walk(v, path):
        if isinstance(v, str):
            out['/'.join(path)] = v
        elif isinstance(v, dict):
            for k, x in v.items():
                walk(x, path + [k])
        elif isinstance(v, list):
            for i, x in enumerate(v):
                walk(x, path + [str(i)])

    for k, v in ((row.get('i18n') or {}).get('zh-CN') or {}).items():
        if table == 'minted' or k not in MANIFEST_TEXT:
            walk(v, ['i18n', 'zh-CN', k])
    for k in SITE_ROOT:
        if k in row:
            walk(row[k], [k])
    return out


def canon(flat):
    """扁平表的规范文本。库里存它、hash 算它；云函数那一侧的 canon() 与它逐字节相同。"""
    return json.dumps(flat, ensure_ascii=False, sort_keys=True, separators=(',', ':'))


NEW_LEAF = re.compile(
    r'^(?:'
    r'i18n/zh-CN/realgame_details'
    r'|i18n/zh-CN/site_authors/(?:LGpig|Aegis)/(?:role|lgpig_tier|lgpig_source|aegis_tier|aegis_source|dps|total_damage|barrel|magazine|perk1|perk2|origin|masterwork|notes|explanation_[1-3]|lgpig_tier_explanation)'
    r'|authors/LGpig/(?:评级|应用场景|获取地点|notes)'
    r')$'
)
NEW_LEAF_SET = re.compile(r'^i18n/zh-CN/(?:来源|赛季|更新|类型)$')


def is_new_leaf(table, path):
    return bool(
        NEW_LEAF.match(path)
        or (table == 'equipable-item-sets' and NEW_LEAF_SET.match(path))
    )


def _del_path(node, parts):
    if not parts or not isinstance(node, dict):
        return
    head = parts[0]
    if head not in node:
        return
    if len(parts) == 1:
        del node[head]
        return
    child = node[head]
    if isinstance(child, dict):
        _del_path(child, parts[1:])
        if not child:
            del node[head]


def put_site_text(table, row, flat):
    """把库里那一份站内文字写回记录。写完 site_text(row) 必须逐项等于 flat。

    线上的编辑只改已有的叶子、或新添 is_new_leaf() 白名单里的格，所以别的路径缺了父层即中止：
    那说明库里那一份与盘上的记录结构对不上，写下去就是凭空造结构。
    """
    now = site_text(table, row)
    for path in now:
        if path not in flat:
            if not is_new_leaf(table, path):
                die('%s：库里那一份少了 %s，这一层线上删不掉' % (table, path))
            _del_path(row, path.split('/'))
    for path, value in flat.items():
        if now.get(path) == value:
            continue
        parts = path.split('/')
        node = row
        for i, part in enumerate(parts[:-1]):
            if isinstance(node, list):
                node = node[int(part)]
                continue
            if part not in node:
                if not is_new_leaf(table, path):
                    die('%s：%s 在盘上的记录里没有 %s 这一层' % (table, path, '/'.join(parts[:i + 1])))
                node[part] = {}
            node = node[part]
        last = parts[-1]
        if isinstance(node, list):
            node[int(last)] = value
        else:
            node[last] = value
    if site_text(table, row) != flat:
        die('%s：写回之后的站内文字与库里那一份对不上' % table)


ARTIFACT_BODIES = (ARTIFACT_TIER, '传说 赛季神器')


def own_season(items):
    """每件神器当季的原版模组：`{神器名: {模组名: [hash…]}}`。

    manifest 的 index 是发布顺序：一季的神器本体（「神器」与「赛季神器」两条）之后
    紧跟着那一季全部的神器特性，直到下一件神器本体，按 index 切段即得。唯一有官方
    定义的那一件（DestinyArtifactDefinition，35 枚）与切出来的那一段逐枚相等。
    """
    marks = sorted((it['index'], it['displayProperties']['name']) for it in items.values()
                   if it.get('itemType') == 28
                   and it.get('itemTypeAndTierDisplayName') in ARTIFACT_BODIES)
    at = [i for i, _ in marks]
    out = {}
    for h, it in items.items():
        if (it.get('plug') or {}).get('plugCategoryIdentifier') != 'artifact_perks':
            continue
        i = bisect.bisect_left(at, it['index']) - 1
        if i < 0 or it.get('redacted'):
            continue
        out.setdefault(marks[i][1], {}).setdefault(
            it['displayProperties']['name'], []).append(int(h))
    return out


def own_copy(x, own, items):
    """槽里的一枚模组 → 这件神器自己的那一枚（见 artifacts_of()）。"""
    mine = own.get(items[str(x)]['displayProperties']['name']) or []
    if x in mine or not mine:
        return x
    if len(mine) > 1:
        die('神器模组 %s 在这件神器当季有 %d 枚同名的（%s），分不出是哪一枚'
            % (x, len(mine), '、'.join(map(str, mine))))
    return mine[0]


def artifacts_of(items, plug_sets, socket_types):
    """七件神器，每件按档位列出它自己那批模组：`{本体 hash: (档位, 影子 hash)}`。

    带槽的那一条是 itemType 0 的影子条目（真正的 itemType 28 那条没有 socket），
    槽按档位分组。槽里的池是**累积**的：二档那一池包含一档全部，相邻作差才是这一档
    真正新开的那七个。末尾那一池只剩占位（「空神器模组」），整池丢掉。

    **槽里的模组不全是这件神器自己的。**影子条目是后来重发的版本，同名模组在几件
    神器上指向同一枚：女王兰香炉的「群敌飞梭」槽里是废墟石板那一枚（2596646301），
    而女王兰香炉当季有自己的 1328115224，图也不同。所以槽里那一枚不在这件神器当季
    那一段（own_season()）里、而那一段有同名的一枚时，换成它；那一段没有同名的，
    是重发时从别件神器借来的，留着槽里那一枚。

    官方的 DestinyArtifactDefinition 只有当前那一件，覆盖不了站内文档的七件，
    所以这一张是派生表、不照定义表命名。
    """
    seasons = own_season(items)
    arts = {}
    for item in items.values():
        if item.get('itemType') != 0 or item.get('redacted'):
            continue
        entries = (item.get('sockets') or {}).get('socketEntries') or []
        if not entries:
            continue
        if not any('artifact' in socket_kind(e, socket_types) for e in entries):
            continue
        stacks, seen = [], set()
        for e in entries:
            key = e.get('reusablePlugSetHash') or e.get('randomizedPlugSetHash')
            if not key or key in seen:
                continue
            seen.add(key)
            pool = []
            for p in (plug_sets.get(str(key)) or {}).get('reusablePlugItems') or ():
                mod = items.get(str(p['plugItemHash']))
                if not mod:
                    continue
                if (mod.get('plug') or {}).get('plugCategoryIdentifier') != 'artifact_perks':
                    continue
                if mod['displayProperties']['name'].startswith(('空', '重置')):
                    continue
                pool.append(p['plugItemHash'])
            if pool:
                stacks.append(pool)
        own = seasons.get(item['displayProperties']['name']) or {}
        tiers, had = [], set()
        for pool in stacks:
            fresh = [x for x in pool if x not in had]
            had |= set(pool)
            if fresh:
                tiers.append({'items': [{'itemHash': own_copy(x, own, items)} for x in fresh]})
        if tiers:
            arts[item['displayProperties']['name']] = {'tiers': tiers,
                                                       'shadow': str(item['hash'])}
    out = {}
    for item in items.values():
        if (item.get('itemType') != ARTIFACT_BODY
                or item.get('itemTypeAndTierDisplayName') != ARTIFACT_TIER):
            continue
        got = arts.get(item['displayProperties']['name'])
        if got is not None and 'hash' not in got:
            got['hash'] = item['hash']
            out[str(item['hash'])] = (got['tiers'], got['shadow'])
    missing = sorted(k for k, v in arts.items() if 'hash' not in v)
    if missing:
        die('这几件神器找不到本体那一条（itemTypeAndTierDisplayName 为「%s」），'
            '主键建不起来：%s' % (ARTIFACT_TIER, '、'.join(missing)))
    return out


def _distill_items(src):
    items = load(src, 'zh', 'DestinyInventoryItemDefinition')
    other = load(src, 'en', 'DestinyInventoryItemDefinition')
    if set(items) != set(other):
        die('两种语言的物品表 hash 集合不一致，manifest 版本对不上：'
            'zh %d 条、en %d 条' % (len(items), len(other)))

    kept = {}
    gone = set()
    for h, item in items.items():
        if item.get('redacted') or item.get('blacklisted'):
            continue
        if (item.get('itemType') not in KEEP_TYPES and not item.get('plug')
                and not is_subclass(item)):
            continue
        if item.get('itemSubType') == ORNAMENT:
            gone.add(int(h))
            continue
        kept[h] = project(h, item, other[h])
    art_en = {h: other[h] for h, v in items.items()
              if v.get('itemTypeAndTierDisplayName') == ARTIFACT_TIER}
    del other
    gc.collect()

    for h, row in kept.items():
        got = None if is_subclass(items[h]) else stats_of(items[h])
        if got:
            row['stats'] = got

    socket_types = load(src, 'zh', 'DestinySocketTypeDefinition')
    plug_sets = load(src, 'zh', 'DestinyPlugSetDefinition')
    cat_info = catalyst_info_map(src)
    perk_breaker = breaker_perks(src)
    own_cats = {}
    for cat in own_catalyst_cats(items, socket_types):
        own_cats[cat] = [h for h, v in items.items()
                         if (v.get('plug') or {}).get('plugCategoryIdentifier') == cat]
    want_sets, want_types = set(), set()
    for h, row in kept.items():
        item = items[h]
        if item.get('breakerType'):
            row.setdefault('derived', {})['breakerType'] = item['breakerType']
        if (item.get('itemType') == 3 or (item.get('itemType') == 2 and is_exotic(item))
                or is_subclass(item)):
            got = sockets_of(item, socket_types, gone)
            if got:
                row['sockets'] = got
            entries = got.get('socketEntries', []) if got else []
            for e in entries:
                if 'socketTypeHash' in e:
                    want_types.add(str(e['socketTypeHash']))
                for field in ('reusablePlugSetHash', 'randomizedPlugSetHash'):
                    if e.get(field):
                        want_sets.add(str(e[field]))
        if item.get('itemType') != 3:
            continue
        derived = row.setdefault('derived', {})
        for e in (item.get('sockets') or {}).get('socketEntries') or ():
            if socket_kind(e, socket_types) != 'intrinsics':
                continue
            head = e.get('singleInitialItemHash')
            if not head:
                pool = e.get('reusablePlugItems') or []
                head = pool[0]['plugItemHash'] if pool else None
            if head:
                derived['archetype'] = head
            break
        if is_exotic(item):
            got = catalysts_of(item, items, socket_types, plug_sets, own_cats)
            if got:
                derived['catalyst'] = got
                cname = ((items.get(str(got[0])) or {}).get('displayProperties') or {}).get('name') or ''
                wname = (item.get('displayProperties') or {}).get('name') or ''
                cinfo = (cat_info.get(_cat_norm(cname))
                         or cat_info.get(_cat_norm(wname))
                         or cat_info.get(_cat_norm(wname + '催化')))
                if cinfo:
                    derived['catalystInfo'] = cinfo
        breaker = breaker_of(item, socket_types, perk_breaker, items)
        if breaker:
            derived['breakerType'] = breaker
        kinds = {socket_kind(e, socket_types)
                 for e in (item.get('sockets') or {}).get('socketEntries') or ()}
        for flag, want in FLAG_SOCKETS.items():
            if kinds.intersection(want):
                derived[flag] = True
        if not derived:
            del row['derived']

    arts = artifacts_of(items, plug_sets, socket_types)
    for key, (tiers, shadow) in arts.items():
        if key not in kept:
            kept[key] = project(key, items[key], art_en[key])
        kept[key].setdefault('derived', {})['tiers'] = tiers
        kept[key]['derived']['socketed'] = shadow
        kept[shadow] = project(shadow, items[shadow], art_en[shadow])
        got = sockets_of(items[shadow], socket_types, gone)
        if not got:
            die('神器 %s 的影子条目 %s 没有插槽' % (key, shadow))
        kept[shadow]['sockets'] = got
        for e in got.get('socketEntries', ()):
            if 'socketTypeHash' in e:
                want_types.add(str(e['socketTypeHash']))
            for field in ('reusablePlugSetHash', 'randomizedPlugSetHash'):
                if e.get(field):
                    want_sets.add(str(e[field]))

    return items, kept, gone, socket_types, plug_sets, want_sets, want_types


def _distill_lookups(src, kept, gone, socket_types, plug_sets, want_sets, want_types):
    plugs = {}
    for h in want_sets:
        rows = []
        for p in (plug_sets.get(h) or {}).get('reusablePlugItems') or ():
            if p['plugItemHash'] in gone:
                continue
            one: dict[str, object] = {'plugItemHash': p['plugItemHash']}
            if not p.get('currentlyCanRoll'):
                one['currentlyCanRoll'] = False
            rows.append(one)
        one = {f: v for f, v in plug_sets[h].items() if f not in SKIP}
        one['reusablePlugItems'] = rows
        plugs[h] = one
    types = {}
    for h in want_types:
        st = socket_types.get(h) or {}
        one = {f: v for f, v in st.items() if f not in SKIP and f not in SOCKET_TYPE_UI}
        wl = [{'categoryHash': w['categoryHash'],
               'categoryIdentifier': w['categoryIdentifier']}
              for w in st.get('plugWhitelist') or ()]
        one['plugWhitelist'] = wl
        ident = wl[0]['categoryIdentifier'] if wl else ''
        if ident.startswith(TRACKER_KIND):
            kind = 'tracker'
        elif MASTERWORK_MARK in ident:
            kind = 'masterwork'
        elif ident.startswith(MOD_KINDS):
            kind = 'mod'
        elif any(m in ident for m in COSMETIC_MARKS):
            kind = 'cosmetic'
        elif ident == 'artifact_perks' or (ident.startswith(SUBCLASS_OWNERS)
                                           and ident.count('.') == 2):
            kind = LOADOUT_KIND.get(ident.rsplit('.', 1)[-1], 'other')
        else:
            kind = SOCKET_KIND.get(ident, 'other')
        one['derived'] = {'kind': kind}
        types[h] = one

    want_groups = {str((r.get('stats') or {}).get('statGroupHash'))
                   for r in kept.values() if r.get('stats')}
    groups = {}
    for h, g in load(src, 'zh', 'DestinyStatGroupDefinition').items():
        if h not in want_groups:
            continue
        one = {f: v for f, v in g.items() if f not in SKIP}
        one['scaledStats'] = [{
            'statHash': s['statHash'],
            'maximumValue': s['maximumValue'],
            'displayAsNumeric': s['displayAsNumeric'],
            'displayInterpolation': [{'value': pt['value'], 'weight': pt['weight']}
                                     for pt in s.get('displayInterpolation') or ()],
        } for s in g.get('scaledStats') or ()]
        groups[h] = one

    rates_of(kept, groups)

    coll_zh = load(src, 'zh', 'DestinyCollectibleDefinition')
    coll_en = load(src, 'en', 'DestinyCollectibleDefinition')
    for row in kept.values():
        h = str(row.get('collectibleHash') or '')
        c = coll_zh.get(h)
        if not c:
            continue
        if c.get('sourceHash'):
            row['sourceHash'] = c['sourceHash']
        for lang, text in i18n_of(('sourceString', c.get('sourceString'),
                                   (coll_en.get(h) or c).get('sourceString'))).items():
            row.setdefault('i18n', {}).setdefault(lang, {}).update(text)
    return plugs, types, groups


def _distill_sets_perks(src, items):
    sets_zh = load(src, 'zh', 'DestinyEquipableItemSetDefinition')
    sets_en = load(src, 'en', 'DestinyEquipableItemSetDefinition')
    perks_zh = load(src, 'zh', 'DestinySandboxPerkDefinition')
    perks_en = load(src, 'en', 'DestinySandboxPerkDefinition')
    sets = {}
    for h, s in sets_zh.items():
        bonuses = []
        for p in s.get('setPerks') or ():
            ph = str(p['sandboxPerkHash'])
            if ph not in perks_zh:
                die('套装 %s 的 %d 件效果 %s 不在 SandboxPerk 表里'
                    % (h, p['requiredSetCount'], ph))
            bonuses.append({'requiredSetCount': p['requiredSetCount'],
                            'perk': ['sandbox-perks', ph]})
        one: dict[str, object] = {'setPerks': bonuses}
        pieces = []
        for ih in s.get('setItems') or ():
            it = items.get(str(ih))
            if it is None:
                die('套装 %s 的成员件 %s 不在物品表里' % (h, ih))
            pieces.append({'itemHash': ih, 'classType': it['classType'],
                           'bucketTypeHash': it['inventory']['bucketTypeHash']})
        if pieces:
            one['derived'] = {'pieces': pieces}
        text = i18n_of(('name', (s.get('displayProperties') or {}).get('name'),
                        (sets_en[h].get('displayProperties') or {}).get('name')))
        if text:
            one['i18n'] = text
        sets[h] = one

    perks = {
        h: plain(h, v, perks_en.get(h))
        for h, v in perks_zh.items()
        if not v.get('redacted')
    }

    traits_zh = load(src, 'zh', 'DestinyTraitDefinition')
    traits_en = load(src, 'en', 'DestinyTraitDefinition')
    traits = {}
    for h, v in traits_zh.items():
        if v.get('redacted'):
            continue
        dp = v.get('displayProperties') or {}
        if not (dp.get('name') or '').strip():
            continue
        extra = {'displayHint': v['displayHint']} if v.get('displayHint') else None
        traits[h] = plain(h, v, traits_en.get(h), extra)

    stats_zh = load(src, 'zh', 'DestinyStatDefinition')
    stats_en = load(src, 'en', 'DestinyStatDefinition')
    stats = {}
    for h, v in stats_zh.items():
        if v.get('redacted'):
            continue
        one = plain(h, v, stats_en.get(h))
        if int(h) in LOWER_IS_BETTER:
            one['derived'] = {'lowerIsBetter': True}
        stats[h] = one
    return sets, perks, traits, stats


def _write_tables(out):
    lookups = ('plug-sets.json', 'socket-types.json', 'stat-groups.json')
    for name, payload, _ in out:
        carry_site(os.path.join(LOOKUP_DIR if name in lookups else OUT_DIR, name), payload)
    link({n[:-5]: p for n, p, _ in out}, os.path.join(shell.SITE, 'assets', 'icons'))
    total = 0
    for name, payload, unit in out:
        where = LOOKUP_DIR if name in lookups else OUT_DIR
        size = dump(os.path.join(where, name), payload)
        total += size
        print('%-38s %6d %s  %9.1f KB'
              % (os.path.relpath(os.path.join(where, name), shell.ROOT),
                 len(payload), unit, size / 1024))
    print('%-38s %9.1f KB' % ('合计', total / 1024))


def distill(src):
    items, kept, gone, socket_types, plug_sets, want_sets, want_types = _distill_items(src)
    plugs, types, groups = _distill_lookups(
        src, kept, gone, socket_types, plug_sets, want_sets, want_types)
    del socket_types, plug_sets
    gc.collect()
    sets, perks, traits, stats = _distill_sets_perks(src, items)
    del items
    gc.collect()
    trim(kept, plugs, sets, shell.ROOT)
    _write_tables((
        ('inventory-items.json', kept, '条'),
        ('sandbox-perks.json', perks, '条'),
        ('traits.json', traits, '条'),
        ('stats.json', stats, '条'),
        ('equipable-item-sets.json', sets, '套'),
        ('plug-sets.json', plugs, '份'),
        ('socket-types.json', types, '种'),
        ('stat-groups.json', groups, '组'),
    ))


def relink():
    """只跑 link()。改了记录里站内写的那些字段之后跑它，不必重蒸 manifest。"""
    names = ('inventory-items.json', 'sandbox-perks.json', 'traits.json', 'stats.json',
             'equipable-item-sets.json')
    tabs = {}
    for name in names:
        with open(os.path.join(OUT_DIR, name), encoding='utf-8') as f:
            tabs[name[:-5]] = json.load(f)
    link(tabs, os.path.join(shell.SITE, 'assets', 'icons'))
    for name in names:
        size = dump(os.path.join(OUT_DIR, name), tabs[name[:-5]])
        print('%-38s %6d 条  %9.1f KB'
              % (os.path.relpath(os.path.join(OUT_DIR, name), shell.ROOT),
                 len(tabs[name[:-5]]), size / 1024))


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--distill', action='store_true', help='从 manifest 重蒸五张实体表与三份字典')
    ap.add_argument('--link', action='store_true',
                    help='只跑由记录推记录那一步：本地图、效果补齐')
    ap.add_argument('--src', default=SRC, help='manifest_raw 目录')
    a = ap.parse_args()
    if a.distill:
        distill(os.path.realpath(a.src))
    elif a.link:
        relink()
    else:
        ap.error('要做什么？--distill 或 --link')


if __name__ == '__main__':
    sys.exit(main())
