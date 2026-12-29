#!/usr/bin/env python3
"""data/ 物品名 → 拼音与英文检索表。

构建时按物品、套装、护甲模组族的中文名里出现过的汉字，从 data/upstream/pinyin.json
裁出一份，写成 site/assets/pinyin-dict.json.gz（词典 d + 物品白名单 w + 英文名 e + 副本别名表 a），
并同步刷新 site/assets/pinyin-match.js 顶部的版本戳。
介绍、正文、首领名不进表；副本名不进物品拼音白名单 w，仅通过独立别名表 a 供
首页、资料页工具条与军械库展开检索。全表来自 mozillazg/pinyin-data（MIT），
换表才跑 --distill。

用法：
    python3 tools/pinyin.py --distill     # 从 GitHub 重蒸 data/upstream/pinyin.json
    python3 tools/pinyin.py               # 按 data/ 物品名写出 pinyin-dict.json.gz
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import re
import subprocess

import io_util
import markup
import shell
from resolve import EN, norm, shared, text

ROOT = shell.ROOT
TABLE = os.path.join(ROOT, 'data', 'upstream', 'pinyin.json')
OUT_DICT = os.path.join(shell.SITE, 'assets', 'pinyin-dict.json.gz')
OUT_MATCH = os.path.join(shell.SITE, 'assets', 'pinyin-match.js')
_VER_LINE = re.compile(r'^window\.starsidePyVer\s*=\s*"[^"]*";\r?\n')
HAN = re.compile(r'[\u4e00-\u9fff]')
TONES = str.maketrans({
    'ā': 'a', 'á': 'a', 'ǎ': 'a', 'à': 'a',
    'ē': 'e', 'é': 'e', 'ě': 'e', 'è': 'e',
    'ī': 'i', 'í': 'i', 'ǐ': 'i', 'ì': 'i',
    'ō': 'o', 'ó': 'o', 'ǒ': 'o', 'ò': 'o',
    'ū': 'u', 'ú': 'u', 'ǔ': 'u', 'ù': 'u',
    'ü': 'v', 'ǘ': 'v', 'ǚ': 'v', 'ǜ': 'v', 'ǖ': 'v',
    'ń': 'n', 'ň': 'n', 'ǹ': 'n', 'ñ': 'n',
    'ḿ': 'm',
})
PINYIN_LINE = re.compile(r'U\+([0-9A-F]+):\s*(\S+)')


def load() -> dict[str, str]:
    with open(TABLE, encoding='utf-8') as f:
        data = json.load(f)
    if not isinstance(data, dict) or not data:
        markup.die('data/upstream/pinyin.json 不是一份汉字→拼音表')
    return data


def used_chars(names: list[str]) -> list[str]:
    seen: set[str] = set()
    for name in names:
        seen.update(HAN.findall(name))
    return sorted(seen)


WEAPON_UI_LABELS = (
    '异域传说稀有罕见普通可锻造可强化可升阶专家全息复刻已钉选'
    '独一档工具枪特殊用途输出高难清怪割草跑图'
)

SEARCH_ALIASES: dict[str, tuple[str, ...]] = {
    '突袭': ('raid',),
    '最后一愿': ('遗愿', '最后遗愿', 'lw'),
    '救赎花园': ('花园', 'gos'),
    '深岩墓室': ('墓室', '地窖', '深石地窖', 'dsc'),
    '玻璃拱顶': ('宝库', '玻璃宝库', '拱顶', 'vog'),
    '门徒誓约': ('门徒', 'vow', 'votd'),
    '国王的陨落': ('王陨', 'kf'),
    '梦魇根源': ('梦魇', '根源', 'ron'),
    '克洛塔的末日': ('克罗塔', 'ce'),
    '救赎的边缘': ('救赎边缘', 'se'),
    '永恒沙漠': ('沙漠', 'dp'),
    '永恒沙漠（史诗）': ('史诗沙漠', 'edp'),
    '众神殿': ('万神殿', 'pantheon'),
    '破碎王座': ('王座', 'st'),
    '异端深渊': ('深渊', '深坑', '异端深坑', 'poh'),
    '预言': ('prophecy',),
    '贪婪之握': ('贪婪', 'goa'),
    '二象性': ('duality',),
    '守望者尖塔': ('尖塔', 'sotw', 'spire'),
    '深渊机灵': ('机灵', 'gotd'),
    '战争领主的废墟': ('废墟',),
    '晚星之主': ('晚星', 'vh'),
    '分离教义': ('分离', '教义', 'sd'),
    '平衡': ('equilibrium', 'eq'),
}


def weapon_extra_texts() -> list[str]:
    """军械库查询与补全用到的结构化中文词（来源、套装效果、类型、属性等）。

    这些词只补进汉字拼音字典 window.starsidePinyin，不进首页/资料页的物品白名单
    window.starsidePyItems，避免扩大首页拼音匹配范围。
    """
    out: list[str] = [WEAPON_UI_LABELS]
    wpn_dir = os.path.join(shell.SITE, 'weapons')
    idx_path = os.path.join(wpn_dir, 'index.json.gz')
    if os.path.isfile(idx_path):
        idx = io_util.read_json_gz(idx_path)
        v = idx.get('v') or {}
        out.extend(v.get('src') or ())
        out.extend(v.get('slot') or ())
        out.extend(v.get('cls') or ())
        out.extend(v.get('part') or ())
        for key in ('ty', 'el', 'am', 'br'):
            for entry in (v.get(key) or {}).values():
                if entry:
                    out.append(str(entry[0]))
        for entry in v.get('qt') or ():
            if entry:
                out.append(str(entry[0]))
        for entry in v.get('fr') or ():
            if entry:
                out.append(str(entry[0]))
        for row in idx.get('t') or ():
            if len(row) > 4:
                out.append(str(row[3] or ''))
                out.append(str(row[4] or ''))
            if len(row) > 7:
                for fx in row[7] or ():
                    if fx:
                        out.append(str(fx[0]))
    pool_path = os.path.join(wpn_dir, 'pool.json.gz')
    if os.path.isfile(pool_path):
        pool = io_util.read_json_gz(pool_path)
        for stat in pool.get('s') or ():
            if len(stat) > 1:
                out.append(str(stat[1]))
    return out


def calc_extra_texts() -> list[str]:
    """增伤与减伤计算器条目、分类及神器名中的中文词，仅补进拼音字典。"""
    out: list[str] = []
    calc_dir = os.path.join(shell.SITE, 'calc')
    for fname in ('dr.json.gz', 'wd.json.gz'):
        path = os.path.join(calc_dir, fname)
        if not os.path.isfile(path):
            continue
        data = io_util.read_json_gz(path)
        for val in data.values():
            if not isinstance(val, list):
                continue
            for row in val:
                if not isinstance(row, dict):
                    continue
                for fld in ('name', 'artifact'):
                    text_val = row.get(fld)
                    if text_val:
                        out.append(str(text_val))
    return out


def emblems_extra_texts() -> list[str]:
    """名片图鉴中英名与获取来源中的中文词，仅补进拼音字典。"""
    path = os.path.join(shell.SITE, 'emblems', 'data.json.gz')
    if not os.path.isfile(path):
        return []
    data = io_util.read_json_gz(path)
    out: list[str] = list(data.get('cats') or ())
    for row in data.get('items') or ():
        if isinstance(row, list) and len(row) > 4:
            if row[0]:
                out.append(str(row[0]))
            if row[4]:
                out.append(str(row[4]))
    return out


_CATALOG: tuple[list[str], list[str]] | None = None


def item_catalog() -> tuple[list[str], list[str]]:
    """中文名与一一对应的英文名。英文与中文相同或库里没有的写空串。

    机制、来源、枪型、职业、组合不收：副本名（最后一愿）与机制名（恢复）
    不是一件装备，收进去首页搜拼音或英文会把首领页、机制页一并带上。
    原文与 resolve.norm 之后各收一次，站内消歧括注与排版空格在客户端剥掉后
    仍能对上。
    """
    global _CATALOG
    if _CATALOG is not None:
        return _CATALOG
    facts = shared()[0]
    seen: set[str] = set()
    en_of: dict[str, list[str]] = {}

    def add_en(key: str, en: str) -> None:
        bucket = en_of.setdefault(key, [])
        if en not in bucket:
            bucket.append(en)

    def add(rec: dict) -> None:
        zh = text(rec)
        if not zh:
            return
        seen.add(zh)
        folded = norm(zh)
        if folded:
            seen.add(folded)
        en = text(rec, lang=EN)
        if en and en != zh:
            add_en(zh, en)
            if folded:
                add_en(folded, en)

    for rec in facts.items.values():
        add(rec)
    for rec in facts.sets.values():
        add(rec)
        for sp in rec.get('setPerks') or ():
            pref = sp.get('perk') if isinstance(sp, dict) else None
            ps = str(pref) if pref else ''
            pref_ref = ps if ':' in ps else ('perk:' + ps if ps else '')
            perk = facts.at(pref_ref) if pref_ref else None
            if perk:
                add(perk)
    for rec in facts.minted.values():
        if rec.get('kind') == 'mod_family':
            add(rec)
    names = sorted(seen)
    _CATALOG = (names, ['\t'.join(en_of.get(n, ())) for n in names])
    return _CATALOG


def patches_extra_texts() -> list[str]:
    """改动轨迹页按拼音检索会用到的条目中文名与赛季中文名（从 patches/data.json.gz 现取）。"""
    path = os.path.join(shell.SITE, 'patches', 'data.json.gz')
    if not os.path.isfile(path):
        return []
    data = io_util.read_json_gz(path)
    out: list[str] = []
    for row in data.get('entities') or ():
        if isinstance(row, list) and len(row) > 6:
            if row[2]:
                out.append(str(row[2]))
            if row[6]:
                out.append(str(row[6]))
    for row in data.get('patches') or ():
        if isinstance(row, list) and len(row) > 4 and row[4]:
            out.append(str(row[4]))
    return out


def dict_chars() -> list[str]:
    """写入 window.starsidePinyin 字典的全部汉字（物品名 + 军械库、计算器、名片与改动轨迹中文词）。"""
    return used_chars(
        item_catalog()[0]
        + weapon_extra_texts()
        + calc_extra_texts()
        + emblems_extra_texts()
        + patches_extra_texts()
    )


def _parts() -> tuple[dict[str, str], list[str], list[str], str]:
    names, ens = item_catalog()
    table = load()
    used = dict_chars()
    missing = [ch for ch in used if ch not in table]
    if missing:
        markup.die('拼音表缺这些字：%s。跑 python3 tools/pinyin.py --distill'
                   % ''.join(missing))
    data = {ch: table[ch] for ch in used}
    with open(OUT_MATCH, encoding='utf-8') as f:
        match = _VER_LINE.sub('', f.read(), count=1)
    if not match.lstrip().startswith('(function'):
        markup.die('site/assets/pinyin-match.js 形状不对')
    return data, names, ens, match


def build_split() -> tuple[bytes, str, str]:
    """拆分产出：pinyin-dict.json.gz（确定性 gzip）与 pinyin-match.js。"""
    data, names, ens, match = _parts()
    aliases = {k: list(v) for k, v in SEARCH_ALIASES.items()}
    raw_inner = json.dumps(
        {'d': data, 'w': names, 'e': ens, 'a': aliases},
        ensure_ascii=False,
        separators=(',', ':'),
    ).encode('utf-8')
    ver = hashlib.md5(raw_inner).hexdigest()[:8]
    gz = io_util.dump_json_gz({'ver': ver, 'd': data, 'w': names, 'e': ens, 'a': aliases})
    match_out = 'window.starsidePyVer = %s;\n%s' % (json.dumps(ver), match)
    return gz, match_out, ver


DISTILL_TIMEOUT = 30


def emit(dest: str = OUT_DICT) -> bytes:
    gz, match_out, _ = build_split()
    io_util.atomic_write(dest, gz)
    if os.path.abspath(dest) == os.path.abspath(OUT_DICT):
        io_util.atomic_write(OUT_MATCH, match_out)
    return gz


def distill() -> None:
    """从 pinyin-data 蒸一份无声调、带 ü→v/u/yu 的全表。要联网。"""
    try:
        raw = subprocess.check_output(
            ['gh', 'api', 'repos/mozillazg/pinyin-data/contents/pinyin.txt',
             '--jq', '.content'],
            text=True,
            timeout=DISTILL_TIMEOUT,
        )
    except subprocess.TimeoutExpired:
        raise SystemExit(
            f"拉取 pinyin-data 超时（>{DISTILL_TIMEOUT}s），请检查网络或 gh 登录状态"
        ) from None
    src = base64.b64decode(''.join(raw.split())).decode('utf-8')
    table: dict[str, str] = {}
    for line in src.splitlines():
        if not line or line.startswith('#'):
            continue
        m = PINYIN_LINE.match(line)
        if not m:
            continue
        cp = int(m.group(1), 16)
        if not (0x4E00 <= cp <= 0x9FFF):
            continue
        ch = chr(cp)
        pys: list[str] = []
        seen: set[str] = set()
        for p in m.group(2).split(','):
            p = p.translate(TONES)
            p = re.sub(r'[^a-zA-ZüÜvV]', '', p).lower().replace('ü', 'v')
            alts = [p]
            if 'v' in p:
                alts.append(p.replace('v', 'u'))
                alts.append(p.replace('v', 'yu'))
            for a in alts:
                if a and a not in seen:
                    seen.add(a)
                    pys.append(a)
        if pys:
            table[ch] = ','.join(pys)
    if len(table) < 10000:
        markup.die('拼音全表只有 %d 个字，蒸馏失败' % len(table))
    with open(TABLE, 'w', encoding='utf-8') as f:
        json.dump(table, f, ensure_ascii=False, sort_keys=True, separators=(',', ':'))
    print('data/upstream/pinyin.json —— %d 个字，%.1f KB' % (len(table), os.path.getsize(TABLE) / 1024))


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    ap.add_argument('--distill', action='store_true',
                    help='从 pinyin-data 重蒸 data/upstream/pinyin.json（要联网）')
    args = ap.parse_args()
    if args.distill:
        distill()
        return 0
    names, ens = item_catalog()
    gz = emit()
    print('assets/pinyin-dict.json.gz —— %.1f KB，%d 个物品名 %d 个汉字 %d 个英文名'
          % (len(gz) / 1024, len(names), len(dict_chars()),
             sum(1 for e in ens if e)))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
