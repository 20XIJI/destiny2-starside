#!/usr/bin/env python3
"""图标按主键取官方图：一件东西一张图，落 assets/icons/。

图由 data/ 实体表里那件东西的 icon 字段定，官方原图 96×96 拉回来按版式转 WebP，
文件名即官方图名换扩展名（Bungie 图名本身是内容哈希，改内容必然换名）。

用法：
    python3 tools/icons.py            # 只报要拉多少、缺什么，不下载
    python3 tools/icons.py --pull     # 拉取并转换，已在盘上的沿用
"""

import argparse
import html
import http.client
import json
import os
import sys
import urllib.error
import urllib.request

import io_util
import markup
import resolve
import shell

HOST = 'https://www.bungie.net'
BASE = HOST + markup.ICON_BASE

# 叠在武器图标上的那几张，路径写在 DestinyInventoryItemConstantsDefinition 里。
# 它们不按主键取——是一套固定的装饰层，每张都是整幅、把图案画在自己那一侧的
# 透明区上，所以摆位不用这边定，原样叠满即可。
#
# 阶级那五张按档位递增（2 阶两颗菱形……5 阶五颗金菱形，1 阶是空图）。定义表里
# 查不到某一把现在是几阶——那是掉落实例上的 DestinyItemInstanceComponent.gearTier。
# 这里取第五张：吃阶级的枪，它的升级插槽里恒是「2 阶到 5 阶」五条，所以「最高
# 可升到 5 阶」是定义层面的事实，角标画的就是这一件事。
# 锻造那两层整体镜像到右侧（红条到右缘、四点到右下角），与阶级角标分居两边。
#
# 强化 Perk 不在这里：那是画在 48px 圆图标上的，官方那张 enhanced-item-overlay
# 是给方形物品图准备的，圆图标上用 CSS 画一道内环加一枚箭头更锐利，也少一次请求。
# 三种破盾的官方图标，路径取自 DestinyBreakerTypeDefinition 的 displayProperties.icon
# （enum 1/2/3 ＝ 贯穿护盾／干扰／眩晕）。这张表只有三条、不按物品主键走，所以写在
# 这里；路径若随 manifest 变了，--pull 会当场 404 报出来，不会静默用旧图。
# 勇士那三档。站内写法是「反屏障／反过载／反势不可挡」，不是 manifest 的效果名
# （贯穿护盾／干扰／眩晕）——按站内出现频次定，见 .agents/rules/weapons.md。
# **一处定义**：武器库按它画标签，实体层按它把表格里那一格的破盾图标解成档位。
BREAKER = markup.BREAKER_NAMES
CHAMP = resolve.CHAMP

# 六个元素的官方图标，路径取自 DestinyDamageTypeDefinition 的 displayProperties.icon
# （键是 defaultDamageType 那个枚举）。5 是「突袭」，库里没图，站内也用不到。
ELEM = {
    1: '/common/destiny2_content/icons/DestinyDamageTypeDefinition_3385a924fd3ccb92c343ade19f19a370.png',
    2: '/common/destiny2_content/icons/DestinyDamageTypeDefinition_092d066688b879c807c3b460afdd61e6.png',
    3: '/common/destiny2_content/icons/DestinyDamageTypeDefinition_2a1773e10968f2d088b97c22b22bba9e.png',
    4: '/common/destiny2_content/icons/DestinyDamageTypeDefinition_ceb2f6197dccf3958bb31cc783eb97a0.png',
    6: '/common/destiny2_content/icons/DestinyDamageTypeDefinition_530c4c3e7981dc2aefd24fd3293482bf.png',
    7: '/common/destiny2_content/icons/DestinyDamageTypeDefinition_b2fe51a94f3533f97079dfa0d27a4096.png',
}

ELEM_ORDER = ('棱镜', '动能', '电弧', '烈日', '虚空', '冰影', '缚丝')
ELEM_ICON_ID = {'动能': 1, '电弧': 2, '烈日': 3, '虚空': 4, '冰影': 6, '缚丝': 7}
CHAMP_ORDER = ('屏障', '过载', '势不可挡')
CHAMP_ICON_ID = {'屏障': 1, '过载': 2, '势不可挡': 3}
CLS_ORDER = ('猎人', '泰坦', '术士', '多职业')
PRISM_SVG = (
    '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">'
    '<path d="M12 3.2 5.4 14.2h13.2L12 3.2Z" fill="none" stroke="var(--c-prism)"'
    ' stroke-width="1.75" stroke-linejoin="round"/>'
    '<path d="M12 7.4 8.8 12.9h6.4L12 7.4Z" fill="var(--c-prism)"/>'
    '<path d="M8.3 16.1 5.2 20.6M10.6 16.1 9.2 20.9M13.4 16.1l1.4 4.8'
    'M15.7 16.1l3.1 4.5" stroke="var(--c-prism)" stroke-width="1.65"'
    ' stroke-linecap="round"/></svg>'
)

CHROME = {
    'mw': '/img/destiny_content/items/masterwork-overlay.png',
    'tier': '/img/destiny_content/items/inventory-item-tier5.png',
    'craft': '/img/destiny_content/items/crafted-icon-overlay.png',
    'craft-bg': '/img/destiny_content/items/crafted-icon-background.png',
}

OUT_DIR = os.path.join(shell.SITE, 'assets', 'icons')


def file_of(path):
    """官方图路径 → 站内文件名。Bungie 的图名本身是内容哈希，只换扩展名。"""
    return os.path.splitext(os.path.basename(path))[0] + '.webp'


def _facet_img(up, path, size=17):
    return '<img src="%sassets/icons/%s" alt="" width="%d" height="%d">' % (
        '../' * up,
        file_of(path),
        size,
        size,
    )


def elem_facet_icons(up, names=ELEM_ORDER, size=17):
    out = {}
    for name in names:
        if name == '棱镜':
            out[name] = PRISM_SVG
        else:
            out[name] = _facet_img(up, ELEM[ELEM_ICON_ID[name]], size)
    return out


def champ_facet_icons(up, names=CHAMP_ORDER, size=17):
    return {name: _facet_img(up, CHAMP[CHAMP_ICON_ID[name]], size) for name in names}


def facet_icons_attr(mapping):
    return html.escape(
        json.dumps(mapping, ensure_ascii=False, separators=(',', ':')),
        quote=True,
    )


def icon_of(facts, key):
    """一个主键在库里的官方图路径。查不到的返回 None。

    套装自己没有图，图挂在它的 setPerks 指向的那条 SandboxPerk 上——一个套装的
    2 件与 4 件效果各有一张，取第一张。
    """
    row = facts.at(key)
    got = resolve.icon_path(row)
    if got:
        return got
    for bonus in (row or {}).get('setPerks') or ():
        got = resolve.icon_path(facts.ref(bonus['perk']))
        if got:
            return got
    return None


def wanted():
    """{官方图路径: 档宽}。范围是**站内寻址得到的一切**：

    全部武器、异域护甲及它们各栏的插件、催化剂与神器本体的官方图。
    """
    import rows
    facts = resolve.Facts()
    need = {}

    def add(key, wide):
        got = icon_of(facts, key)
        if got:
            need.setdefault(got, wide)

    for key, row in facts.items.items():
        if row.get('itemType') not in (2, 3):
            continue
        kref = 'item:' + key
        add(kref, 64)
        for field in ('iconWatermark', 'iconWatermarkFeatured'):
            if row.get(field):
                need.setdefault(row[field], 96)
        for c in (row.get('derived') or {}).get('catalyst') or ():
            add('item:%s' % c, 64)
        if row.get('itemType') == 2:
            for e in (row.get('sockets') or {}).get('socketEntries') or ():
                kind = ((facts.socket_types.get(str(e.get('socketTypeHash'))) or {})
                        .get('derived') or {}).get('kind')
                if kind in ('intrinsic', 'trait') and e.get('singleInitialItemHash'):
                    add('item:%s' % e['singleInitialItemHash'], 64)
            continue
        for col in facts.pool(kref):
            for one in list(col.get('plugs') or ()) + ([col['init']] if col.get('init') else []):
                add('item:%s' % one, 64)
        for group in rows.option_plugs(row):
            for one in group:
                add(one if ':' in str(one) else 'item:%s' % one, 64)
    for key, row in facts.items.items():
        if 'tiers' in (row.get('derived') or {}):
            add('item:' + key, 64)
    for path in CHROME.values():
        need.setdefault(path, 96)
    for path in list(CHAMP.values()) + list(ELEM.values()):
        need.setdefault(path, 64)
    return need


def fetch(path):
    req = urllib.request.Request((HOST + path) if path.startswith('/') else BASE + path,
                                 headers={'User-Agent': 'starside-build'})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read()


def convert(raw, path, wide):
    """官方原图 → webp。编码参数与站内其余图标一致（mods.icons 同一套）。

    **文件名就是官方图的名字**，只换扩展名。Bungie 的图名本身是内容哈希，所以
    「改内容必然换名」成立，且从主键的 `icon` 字段直接推得出文件名，不需要映射表。
    """
    ext = os.path.splitext(path)[1]
    name = file_of(path)
    io_util.to_webp(
        raw,
        os.path.join(OUT_DIR, name),
        ext=ext,
        quality=82,
        alpha_quality=100,
        resize=(wide, 0),
    )
    return name


def pull(need):
    """缺哪张拉哪张。判据是「盘上有没有这个名字」，不再要一张映射表。"""
    os.makedirs(OUT_DIR, exist_ok=True)
    done = failed = 0
    for path, wide in sorted(need.items()):
        if os.path.exists(os.path.join(OUT_DIR, file_of(path))):
            continue
        try:
            raw = fetch(path)
        except (urllib.error.URLError, OSError, http.client.HTTPException) as why:
            print('  拉不到 %s：%s' % (path, why))
            failed += 1
            continue
        convert(raw, path, wide)
        done += 1
        if done % 200 == 0:
            print('  已拉 %d / %d' % (done, len(need)))
    return done, failed


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--pull', action='store_true', help='拉取并转换，已在盘上的沿用')
    a = ap.parse_args()

    need = wanted()
    missing = [p for p in need if not os.path.exists(os.path.join(OUT_DIR, file_of(p)))]
    print('站内寻址得到的官方图 %d 张（64 档 %d、96 档 %d），盘上已有 %d，还缺 %d'
          % (len(need), sum(1 for w in need.values() if w == 64),
             sum(1 for w in need.values() if w == 96),
             len(need) - len(missing), len(missing)))
    if not a.pull:
        return 0
    done, failed = pull(need)
    print('新拉 %d 张，失败 %d 张，%s 共 %d 张'
          % (done, failed, os.path.relpath(OUT_DIR, shell.SITE),
             len(os.listdir(OUT_DIR))))
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
