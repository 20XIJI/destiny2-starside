#!/usr/bin/env python3
"""从事实层蒸馏两张配装页要用的表，并取回它们的图标。

用法：
    python3 tools/mods.py --distill   # 护甲模组变体，顺带报缺口
    python3 tools/mods.py --moves     # 位移技能
    python3 tools/mods.py --arts      # 七件赛季神器
    python3 tools/mods.py --icons                       # 按两张表下载图标并转 WebP

**位移技能与神器本体站内都没有图**：位移技能（跳跃、滑翔、瞬移）连资料页都没有；
神器在站内只是神器模组页的分节标题，一行文字。两者的名字与图标都只能从官方物品表来，
按 `typeName_zh` 认（「位移技能」十条、「传说 神器」七件），去重后各写一张表。

站内的护甲模组页把一个族收成一行（「虹吸」一行盖住 16 枚元素虹吸），行上写的是
族的机制与三档数值。配装要指到具体那一枚（电弧虹吸而不是虹吸），所以这里从官方
物品表把变体名蒸馏出来，**每个变体指回它所属的那一行**：跳转仍然落在复合行上，
那里才有说明。

归族靠名字，不靠人记：多数变体的名字里整段包含行名（电弧虹吸 ⊃ 虹吸），包含不到
的两族写在 PATTERN 里，各带一行判定依据。都归不进去的当场列出来——那是站内缺的
条目，补不补由人定，脚本不猜。
"""

import hashlib
import json
import os
import re
import sys
import urllib.request

import io_util
import items
import resolve
import pagedex
import shell
import vocab
from markup import ICON_BASE as _ICON_PATH, die, img_size

OUT = os.path.join(shell.ROOT, 'data', 'derived', 'mod-variants.json')
MOVES = os.path.join(shell.ROOT, 'data', 'derived', 'moves.json')
ARTS = os.path.join(shell.ROOT, 'data', 'derived', 'artifact-icons.json')
EXTRA_ICON_DIR = os.path.join(shell.SITE, 'builds', 'icons')
ICON_DIR = os.path.join(shell.SITE, 'armor-mods', 'icons')

PART = {'普通 头盔护甲模组': '头盔', '普通 手臂护甲模组': '护臂',
        '普通 胸部护甲模组': '胸甲', '普通 腿部护甲模组': '腿部',
        '普通 职业物品护甲模组': '职业物品',
        '普通 玻璃拱顶护甲模组': '玻璃拱顶', '玻璃拱顶护甲模组': '玻璃拱顶',
        '普通 深岩墓室突袭模组': '深岩墓室', '普通 门徒誓约突袭模组': '门徒誓约',
        '普通 救赎花园突袭模组': '救赎花园', '普通 最后一愿突袭模组': '最后一愿',
        '国王的陨落模组': '国王的陨落', '克洛塔的末日模组': '克洛塔的末日',
        '梦魇根源护甲模组': '梦魇根源', '救赎的边缘护甲模组': '救赎的边缘',
        '普通 梦魇模组': '梦魇狩猎'}

PATTERN = {
    '稳定瞄准': re.compile(r'^稳定.+瞄准$'),
    '回收利用': re.compile(r'^.+回收器$'),
}

ALIAS = {
    '震荡阻尼器': '抗性',
}

SKIP = ('已锁定护甲模组', '空模组插槽', '空调整模组插槽', '追踪模组插槽')

# 官方物品表留着已从游戏里移除的条目（manifest 不删历史），但拿不到的东西列进填表页
# 只会让人选出一份挂不上站的配装。双元素虹吸（电弧/冰影双虹吸、电弧/缚丝虹吸组合…）
# 已被移除；这一族里带斜杠的名字只有它们，判据因此写成「虹吸族且名字里有斜杠」，
# 不另抄一份五条的名单。
GONE_NAMES = (
    '动能混乱虹吸', '动能电荷虹吸', '动能热量虹吸',
)


def gone(row, name):
    return name in GONE_NAMES or (row == '虹吸' and '/' in name)


def row_keys(part, base):
    if part == '梦魇狩猎':
        return {re.sub(r'\s+普通／强化／至高$', '', k): v for k, v in base.items()}
    return base


def rows_of():
    """站内护甲模组页的行：{部位: {行名: 锚点}}。索引即清单，不另存一份名单。"""
    out = {}
    for e in pagedex.must_read('armor-mods')['entries']:
        out.setdefault(e['kind'], {})[e['name']] = e['anchor']
    return {part: row_keys(part, base) for part, base in out.items()}


ICON_BASE = 'https://www.bungie.net' + _ICON_PATH


def library():
    """事实层的物品表，摆成这个脚本原来那份导出的形状，外加主键。

    manifest 的蒸馏产物已经在 data/ 里入库，字段名保持原样，转换只在这一处。
    """
    path = os.path.join(shell.ROOT, 'data', 'catalog', 'items.json')
    if not os.path.exists(path):
        die('事实层还没蒸馏：先跑 python3 tools/facts.py --distill')
    with open(path, encoding='utf-8') as f:
        got = json.load(f)
    def one(h, v):
        art = resolve.icon_path(v) or ''
        return {'hash': h, 'name_zh': resolve.text(v),
                'typeName_zh': resolve.text(v, 'itemTypeAndTierDisplayName'),
                'icon': ICON_BASE + art if art else ''}

    return {h: one(h, v) for h, v in got.items()}


def distill():
    rows = rows_of()
    old = {}
    if os.path.exists(OUT):
        with open(OUT, encoding='utf-8') as f:
            old = json.load(f)
    items = library()
    table, gaps = {}, {}
    shared_facts = resolve.shared()[0]
    for v in items.values():
        part = PART.get(v.get('typeName_zh') or '')
        name = v.get('name_zh')
        if not part or not name or name in SKIP:
            continue
        base = rows.get(part, {})
        norm_base = {re.sub(r'\s+', '', k) for k in base}
        row_parts = {p for k in base if ' ' in k for p in k.split()}
        if name in base or re.sub(r'\s+', '', name) in norm_base or name in row_parts:
            continue
        hit = [b for b in base if b in name]
        hit += [b for b, pat in PATTERN.items() if b in base and pat.match(name)]
        if name in ALIAS and ALIAS[name] in base:
            hit.append(ALIAS[name])
        if not hit:
            perk_names = {
                resolve.text(shared_facts.at('perk:%s' % p['perkHash']))
                for p in (shared_facts.items.get(v['hash']) or {}).get('perks') or ()
            }
            if perk_names & set(base):
                continue
            gaps.setdefault(part, set()).add(name)
            continue
        row = max(hit, key=len)
        if gone(row, name):
            continue
        url = v.get('icon', '')
        was = old.get(name, {})
        table[name] = {'hash': v['hash'], 'row': row, 'part': part,
                       'anchor': base[row], 'url': url,
                       'icon': was.get('icon', '') if was.get('url') == url else ''}
    with open(OUT, 'w', encoding='utf-8') as f:
        json.dump(table, f, ensure_ascii=False, indent=0, sort_keys=True)
    fam = {}
    for meta in table.values():
        fam[meta['row']] = fam.get(meta['row'], 0) + 1
    print('%s —— %d 个变体，%d 个族' % (os.path.relpath(OUT, shell.ROOT), len(table), len(fam)))
    for row, n in sorted(fam.items(), key=lambda kv: -kv[1]):
        print('  %-10s %2d' % (row, n))
    if gaps:
        print('\n归不进任何一行的（站内没有这一条，补不补由人定）：')
        for part, names in gaps.items():
            print('  %-6s %s' % (part, '、'.join(sorted(names))))


def arts_of():
    """站内神器模组页的七个分节就是七件神器，{归一化的名字: 站内写法}。源稿即清单，
    不另存一份名单——官方物品表里躺着二十件历代神器，按名单硬筛会在换季时悄悄
    漏掉新的那一件。

    站内按 design.md 三节在汉字与拉丁之间写排版空格（NPA 斥力调节器），官方物品表
    里没有，所以键归一化、值留站内那个写法。"""
    return {items.norm(vocab.bare_kind(block['kind'])): vocab.bare_kind(block['kind'])
            for block in pagedex.must_read('artifact-mods')['entries']}


def arts():
    """七件神器本体 → data/derived/artifact-icons.json。

    神器的档位分组挂在本体那条物品记录的 derived.tiers 上，不单出一张表——那张表
    的键本来就是本体的 itemHash。本体是 itemType 28、没有 plug 块，本来落不进物品
    投影，是按「有 derived.tiers」补进去的。站内那个写法（「NPA 斥力调节器」中间有
    排版空格）由 arts_of() 从索引现取，配装源稿按它查。
    """
    facts = resolve.shared()[0]
    lib = {h: v for h, v in facts.items.items()
           if 'tiers' in (v.get('derived') or {})}
    old = {}
    if os.path.exists(ARTS):
        with open(ARTS, encoding='utf-8') as f:
            old = json.load(f)
    keep = arts_of()
    table = {}
    for h, v in lib.items():
        shown = keep.get(items.norm(resolve.text(v)))
        if not shown:
            continue
        art = resolve.icon_path(v) or ''
        url = ICON_BASE + art if art else ''
        if not url:
            die('%s 没有图标地址' % shown)
        was = old.get(shown, {})
        table[shown] = {'hash': str(h), 'url': url,
                        'icon': was.get('icon', '') if was.get('url') == url else ''}
    if len(table) != len(keep):
        die('神器应有 %d 件，实际 %d 件：%s'
            % (len(keep), len(table), '、'.join(sorted(set(keep.values()) - set(table)))))
    with open(ARTS, 'w', encoding='utf-8') as f:
        json.dump(table, f, ensure_ascii=False, indent=0, sort_keys=True)
    print('%s —— %d 件神器：%s'
          % (os.path.relpath(ARTS, shell.ROOT), len(table), '、'.join(sorted(table))))


def pull(type_zh, out_path, want):
    """官方物品表里某一类 → {名字: {url, icon}}。位移技能共用这一份。"""
    old = {}
    if os.path.exists(out_path):
        with open(out_path, encoding='utf-8') as f:
            old = json.load(f)
    table_in = library()
    cand = {}
    for v in table_in.values():
        if v.get('typeName_zh') != type_zh or not v.get('name_zh'):
            continue
        name = v['name_zh']
        if not v.get('icon'):
            die('%s 没有图标地址' % name)
        cand.setdefault(name, []).append(v)
    table = {}
    for name, got in cand.items():
        was = old.get(name, {})
        pick = next((x for x in got if x['icon'] == was.get('url')), None)
        pick = pick or min(got, key=lambda x: int(x['hash']))
        table[name] = {'hash': pick['hash'], 'url': pick['icon'],
                       'icon': was.get('icon', '') if was.get('url') == pick['icon'] else ''}
    if len(table) != want:
        die('「%s」应有 %d 条，实际 %d 条：%s'
            % (type_zh, want, len(table), '、'.join(sorted(table))))
    with open(out_path, 'w', encoding='utf-8') as f:
        json.dump(table, f, ensure_ascii=False, indent=0, sort_keys=True)
    print('%s —— %d 条「%s」：%s'
          % (os.path.relpath(out_path, shell.ROOT), len(table), type_zh,
             '、'.join(sorted(table))))


def fetch(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'starside-build'})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read()


def icons(table_path=None, icon_dir=None):
    """按表下载图标并转 WebP。两张表共用这一份：编码参数、按内容 md5 命名、
    已下好的沿用，三件事只有一处定义。"""
    table_path = table_path or OUT
    icon_dir = icon_dir or ICON_DIR
    if not os.path.exists(table_path):
        die('还没有 %s，先跑一次蒸馏' % os.path.relpath(table_path, shell.ROOT))
    with open(table_path, encoding='utf-8') as f:
        table = json.load(f)
    os.makedirs(icon_dir, exist_ok=True)
    got = 0
    for name, meta in sorted(table.items()):
        if meta.get('icon') and os.path.exists(os.path.join(icon_dir, meta['icon'])):
            continue
        if not meta['url']:
            die('%s 没有图标地址' % name)
        raw = fetch(meta['url'])
        data = io_util.to_webp(
            raw,
            ext=os.path.splitext(meta['url'])[1],
            quality=82,
            alpha_quality=100,
            resize=(64, 0),
        )
        final = hashlib.md5(data).hexdigest()[:10] + '.webp'
        io_util.atomic_write(os.path.join(icon_dir, final), data)
        meta['icon'] = final
        got += 1
    with open(table_path, 'w', encoding='utf-8') as f:
        json.dump(table, f, ensure_ascii=False, indent=0, sort_keys=True)
    sizes = set()
    for m in table.values():
        if m.get('icon'):
            with open(os.path.join(icon_dir, m['icon']), 'rb') as f:
                sizes.add(img_size(f.read()))
    print('%s —— 新取 %d 枚，图标合计 %d 枚，尺寸 %s'
          % (os.path.relpath(icon_dir, shell.SITE), got,
             len({m['icon'] for m in table.values() if m.get('icon')}),
             '、'.join('%dx%d' % s for s in sorted(sizes))))


def main():
    if len(sys.argv) == 2 and sys.argv[1] == '--distill':
        distill()
    elif len(sys.argv) == 2 and sys.argv[1] == '--moves':
        pull('位移技能', MOVES, 10)
    elif len(sys.argv) == 2 and sys.argv[1] == '--arts':
        arts()
    elif len(sys.argv) == 2 and sys.argv[1] == '--icons':
        icons()
        icons(MOVES, EXTRA_ICON_DIR)
        icons(ARTS, EXTRA_ICON_DIR)
    else:
        die(__doc__)


if __name__ == '__main__':
    main()
