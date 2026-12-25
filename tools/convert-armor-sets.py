#!/usr/bin/env python3
"""护甲套装效果页生成器：references/keys/armor-sets.md → armor-sets/index.html。

源稿是 Flamia 的中文人工翻译稿，按 7 个分类重排过，数值已逐条对照英文原表
（Destiny Data Compendium 的 Google 表格导出）订正。**改这一页的文案就改
markdown 源稿，改结构就改 render()，两种情况都要重跑本脚本。**

英文原表 21 MB、大半体积是内嵌字体，不入库。它只提供两样中文稿没有的东西：
112 枚效果图标，以及比中文稿新的数值。图标已抽好落在 armor-sets/icons/，
需要重抽时把本地导出文件指给 --icons。

与 convert-artifact-mods.py 的差别：那边的源是嵌套 span 的乱麻，必须有逐字保真
闸门；这边的源是干净 markdown，转换本身即保真，因此只留结构断言。
"""

from __future__ import annotations

import argparse
import html
import io
import os
import re
from typing import NamedTuple

import editmap
import items
import markup
import mods
import pagedex
import resolve
import shell
from markup import (OPEN, Markers, die, eq, loading_attr, meta_of,
                    no_nested_span, plain, src_hash, strip_pua, text_of, typeset, uncolor)

SRC = os.path.join(shell.KEY_DIR, 'armor-sets.md')
OUT_DIR = os.path.join(shell.SITE, 'armor-sets')


set_key = resolve.set_of


N_CATEGORIES = 7
N_SETS = 56
N_BONUSES = 112
N_ICONS = 112

N_EAGER = 2

ICON_BASE = 'https://www.bungie.net' + markup.ICON_BASE
ICON_PX = 56
ICON_DISPLAY = 40
ALPHA_BITS = 4

PAGE_TERMS: list[tuple[str, str]] = [
    ('线虫', 'el-strand'),
    ('超能', 'orb'),
    ('快速启动', 'armor-charge'),
    ('治疗', 'health'),
    ('濒死', 'health'),
]


class Bonus:
    def __init__(self, piece: str, name: str, blocks: list) -> None:
        self.piece = piece
        self.name = name
        self.blocks = blocks
        self.icon: str | None = None
        self.key = ''


class Set:
    def __init__(self, name: str, meta: list[tuple[str, str]], tags: list[str]) -> None:
        self.name = name
        self.meta = meta
        self.tags = tags
        self.bonuses: list[Bonus] = []
        self.key = ''


class Category:
    def __init__(self, name: str) -> None:
        self.name = name
        self.sets: list[Set] = []


def parse_blocks(raw: str, base: int = 0) -> list:
    """效果正文 → 段落与列表，每一行带上它在源稿里的行号。

    源稿里同一段内的每一行都以两个空格结尾（硬换行），跨段靠空行。
    这一点由 check() 复核，不在这里静默兼容别的写法。

    行号供就地编辑反查源稿：段落按整段给（几行合成一个 <p>），列表项一行一条。
    """
    blocks: list = []
    para: list = []
    items: list = []

    def flush() -> None:
        nonlocal para, items
        if para:
            blocks.append(('p', para))
            para = []
        if items:
            blocks.append(('ul', items))
            items = []

    for n, line in enumerate(raw.split('\n')):
        line = line.rstrip()
        if not line.strip():
            flush()
        elif line.startswith('- '):
            if para:
                flush()
            items.append((base + n, line[2:].strip()))
        else:
            if items:
                flush()
            para.append((base + n, line.strip()))
    flush()
    return blocks


SKEL_ROW = re.compile(r'^(\s*)((?:set|perk):\d+)  (.+)$')


def is_skeleton(md: str) -> bool:
    return any(SKEL_ROW.match(ln) for ln in md.split('\n'))


def expand(md: str) -> tuple[str, list, list[int]]:
    """主键骨架 → 这一页原来的源稿形状，外加 `[(套装主键, [效果主键…])]` 与展开行号映射。

    来源、标签与两条效果的正文都在记录上（i18n.zh-CN 的「来源」「标签」与
    realgame_details），源稿只留主键与顺序。展开之后交给 parse()，解析与渲染
    一个字不改；主键按出现顺序交出，由 keyed() 挂回解析出来的套装与效果上。
    """
    import rows
    out: list[str] = []
    line_map: list[int] = []
    order: list = []

    def emit_lines(lines: list[str], src_no: int) -> None:
        for text in lines:
            for part in text.split('\n'):
                out.append(part)
                line_map.append(src_no)

    for src_no, line in enumerate(md.split('\n')):
        hit = SKEL_ROW.match(line)
        if not hit:
            emit_lines([line], src_no)
            continue
        indent, key, title = hit.group(1), hit.group(2), hit.group(3).strip()
        rec = rows.facts().at(key)
        if rec is None:
            die('主键 %s 落不到记录上（%s）' % (key, title))
        zh = rows.zh(rec)
        m = rows.facts().mechanic(key)
        if not indent:
            order.append((key, []))
            chunk = ['### %s' % zh.get('name', title), '']
            for field, mk in (('来源', 'source'), ('赛季', 'season'), ('更新', 'update'),
                              ('类型', 'kind'), ('标签', 'tags')):
                if m.get(mk):
                    chunk.append('- **%s：** %s' % (field, m[mk]))
            chunk.append('')
            emit_lines(chunk, src_no)
            continue
        count, _, name = title.partition('｜')
        order[-1][1].append(key)
        emit_lines([
            '#### %s｜%s' % (count.strip(), name.strip() or zh.get('name', '')),
            '',
            strip_pua(m.get('details') or zh.get('database_details') or '').strip(),
            '',
        ], src_no)
    return '\n'.join(out), order, line_map


def keyed(cats: list[Category], order: list) -> None:
    """expand() 交出的主键挂回套装与效果上。两边都按源稿顺序走，条数对不上即中止。"""
    sets = [st for c in cats for st in c.sets]
    eq('展开的套装数', len(order), len(sets))
    for st, (key, perks) in zip(sets, order):
        eq('%s 的效果数' % st.name, len(perks), len(st.bonuses))
        st.key = key
        for b, pk in zip(st.bonuses, perks):
            b.key = pk


def parse(md: str, line_map: list[int] | None = None) -> list[Category]:
    cats: list[Category] = []
    body = md[md.index('## '):]
    at = md.count('\n', 0, md.index('## '))

    def real_line(n: int) -> int:
        if line_map is None:
            return n
        return line_map[min(n, len(line_map) - 1)] if line_map else n

    for chunk in re.split(r'^(?=## |### |#### )', body, flags=re.M):
        head, _, rest = chunk.partition('\n')
        here, at = at, at + chunk.count('\n')
        if head.startswith('## '):
            cats.append(Category(head[3:].strip()))
        elif head.startswith('### '):
            if not cats:
                die('套装 %s 出现在任何分类之前' % head)
            fields = re.findall(r'^- \*\*(.+?)：\*\*[ \t]*(.*)$', rest, re.M)
            meta = [(k, v.strip()) for k, v in fields if k != '标签']
            tags = [t.strip() for k, v in fields if k == '标签'
                    for t in re.split(r'[、，,]', v) if t.strip()]
            if not tags:
                die('套装 %s 没有标签' % head[4:].strip())
            cats[-1].sets.append(Set(head[4:].strip(), meta, tags))
        elif head.startswith('#### '):
            m = re.match(r'#### ([24]) 件｜(.+)$', head)
            if not m:
                die('效果标题不合口径：%r' % head)
            if not cats or not cats[-1].sets:
                die('效果 %s 出现在任何套装之前' % head)
            raw = re.split(r'^---$', rest, flags=re.M)[0]
            blocks = parse_blocks(raw, here + 1)
            if line_map is not None:
                blocks = [
                    (kind, [(real_line(ln), txt) for ln, txt in content])
                    for kind, content in blocks
                ]
            cats[-1].sets[-1].bonuses.append(
                Bonus(m.group(1), m.group(2).strip(), blocks))
    return cats


def merge():
    """共用正查词表与归属，仅补本页特有的语义；长词在前。"""
    merged = {w: tok for w, (tok, _cat) in items.forward_terms().items()}
    merged.update(dict(PAGE_TERMS))
    return sorted(merged.items(), key=lambda kv: -len(kv[0]))


PAGE_WORDS = {w for w, _ in PAGE_TERMS}
_GUARDS = items.GUARD_RX

INLINE_TOKENS = {'term', 'unsure', 'pvp'}

class _InlineState(NamedTuple):
    glossary: list[tuple[str, str]]
    glossary_words: list[str]
    token: dict[str, str]
    quoted_token: dict[str, str]
    inline: re.Pattern[str]


_STATE: _InlineState | None = None


def _ensure_inline() -> _InlineState:
    global _STATE
    if _STATE is not None:
        return _STATE
    glossary: list[tuple[str, str]] = merge()
    terms_pat = '|'.join(items.pattern(w) for w, _ in glossary)
    quoted_token = {w: tok for w, (tok, _cat) in items.load()[0].items()}
    quoted_token.update(dict(PAGE_TERMS))
    rx = re.compile(
        r'(?P<explicit>' + OPEN.pattern + r')'
        r'|(?P<strong>\*\*(?P<strong_t>.+?)\*\*)'
        r'|(?P<code>`(?P<code_t>[^`]+)`)'
        r'|(?P<buff>“(?P<buff_t>[^”]+)”)'
        r'|(?P<unsure>\[\?[^\]]*\])'
        r'|(?P<pvp>\[[^\]]*\d[^\]]*\])'
        r'|(?P<qm>[\d.]*\?%?)'
        r'|(?P<guard>' + '|'.join(r.pattern for r in _GUARDS) + r')'
        r'|(?P<term>(?:(?<![除而])非)?(?:' + terms_pat + r'))'
    )
    _STATE = _InlineState(
        glossary=glossary,
        glossary_words=[w for w, _ in glossary],
        token={w: t for w, t in glossary},
        quoted_token=quoted_token,
        inline=rx,
    )
    return _STATE


def __getattr__(name: str):
    if name in ('GLOSSARY', 'GLOSSARY_WORDS', 'INLINE'):
        return getattr(_ensure_inline(), name.lower())
    raise AttributeError(f'module {__name__!r} has no attribute {name!r}')


ADJACENT = re.compile(r'<span class="([\w-]+)">([^<]*)</span><span class="\1">')

hits: dict[str, int] = {}


def inline(text: str) -> str:
    state = _ensure_inline()
    inline_rx = state.inline
    tok_map = state.token
    quoted_tok = state.quoted_token
    markers = Markers(text)
    closes = {start: (token, end) for token, start, end in markers.frames if token}

    def paint(raw: str, token: str | None) -> str:
        if not raw:
            return ''
        escaped = html.escape(raw)
        return '<span class="%s">%s</span>' % (token, escaped) if token else escaped

    def fragment(start: int, end: int, token: str | None = None,
                 literal_quotes: bool = False) -> str:
        out: list[str] = []
        pos = start
        for m in inline_rx.finditer(text, start, end):
            if m.start() < pos:
                continue
            out.append(paint(text[pos:m.start()], token))
            pos = m.end()
            if m.group('explicit') is not None:
                target, close = closes[m.end()]
                if close >= end or text[close] != '}':
                    die('着色标记未闭合：%r' % text[m.start():end])
                out.append(fragment(m.end(), close, target, literal_quotes))
                pos = close + 1
            elif m.group('strong') is not None or m.group('code') is not None:
                group, tag = ('strong_t', 'strong') if m.group('strong') else ('code_t', 'code')
                out.append('<%s>%s</%s>' %
                           (tag, fragment(*m.span(group), token,
                                          literal_quotes or tag == 'code'), tag))
            elif m.group('buff') is not None:
                word = items.norm(m.group('buff_t'))
                target = token or quoted_tok.get(word, 'term')
                if literal_quotes:
                    out.append(paint('“', token))
                out.append(fragment(*m.span('buff_t'), target, literal_quotes))
                if literal_quotes:
                    out.append(paint('”', token))
                hits['“”'] = hits.get('“”', 0) + 1
                if target:
                    hits[word] = hits.get(word, 0) + 1
            elif m.group('unsure') is not None or m.group('qm') is not None:
                out.append(paint(m.group(0), 'unsure'))
                hits['?'] = hits.get('?', 0) + 1
            elif m.group('pvp') is not None:
                out.append(paint(m.group(0), 'pvp'))
                hits['[pvp]'] = hits.get('[pvp]', 0) + 1
            elif m.group('guard') is not None:
                out.append(paint(m.group(0), token))
            else:
                raw = m.group(0)
                word = items.norm(raw.removeprefix('非'))
                target = token or tok_map[word]
                if raw.startswith('非') and target in ('exotic', 'perk', 'art-perk'):
                    out.append(paint('非', token))
                    raw = raw[1:]
                out.append(paint(raw, target))
                if target:
                    hits[word] = hits.get(word, 0) + 1
        out.append(paint(text[pos:end], token))
        return ''.join(out)

    merged = fragment(0, len(text))
    while True:
        once = ADJACENT.sub(r'<span class="\1">\2', merged)
        if once == merged:
            return merged
        merged = once


def render_blocks(blocks: list, finish=lambda html: html) -> str:
    """finish 作用在每一段、每一条上：页面传 markup.typeset，索引不传。"""
    out: list[str] = []
    for kind, content in blocks:
        if kind == 'p':
            text = '<br>'.join(inline(line) for _, line in content)
            note = content[0][1].startswith(('译注：', '注：'))
            cls = ' class="note"' if note else ''
            text = text if note else finish(text)
            out.append('<p%s>%s</p>' % (cls, text))
        else:
            items = ''.join('<li>%s</li>' % finish(inline(i)) for _, i in content)
            out.append('<ul>%s</ul>' % items)
    return ''.join(out)


def render(cats: list[Category], md: str, digest: str = '',
           dex: 'pagedex.Index | None' = None,
           origins: 'editmap.Origins | None' = None) -> str:
    hits.clear()
    dex = dex if dex is not None else pagedex.Index('armor-sets')
    m = re.match(r'^#\s+(.+)$', md.split('\n')[0])
    if not m:
        die('源稿第一行必须是「# 页面标题」')
    title = m.group(1).strip()
    parts = ['\n'.join([
        shell.head(html.escape('%s · %s' % (title, shell.SITE_NAME)),
                   html.escape(meta_of(md, '描述')), app_js=True, sky=True),
        shell.nav(title, toolbar={
            'data-section': '.cat', 'data-item': '.set',
            'data-label': '.cat-head span', 'data-noun': '套装',
            'data-chip-label': '分类'}),
        shell.page_head(title, html.escape(meta_of(md, '导语'))),
        '<main data-src="keys/armor-sets" data-src-hash="%s">\n' % digest])]
    n_img = 0
    chip_short = {'先锋行动': '先锋', '熔炉竞技场行动': '熔炉', '智谋行动': '智谋'}
    for ci, cat in enumerate(cats, 1):
        parts.append('<section class="cat" id="cat-%d">\n' % ci)
        short = chip_short.get(cat.name)
        chip_attr = ' data-chip="%s"' % html.escape(short, quote=True) if short else ''
        parts.append('<h2 class="cat-head"><span%s>%s</span></h2>\n'
                     % (chip_attr, html.escape(cat.name)))
        for si, st in enumerate(cat.sets, 1):
            anchor = 'set-%d-%d' % (ci, si)
            key = set_key(st.name)
            source = dict(st.meta).get('来源', '')
            parts.append('<article class="set" id="%s">\n' % anchor)
            parts.append('<div class="set-id">\n')
            parts.append('<h3>%s</h3>\n' % html.escape(st.name))
            _SET_FIELD = {'来源': 'source', '赛季': 'season', '更新': 'update', '类型': 'kind', '标签': 'tags'}
            def spot(field, st=st):
                return (origins.attr((st.key, _SET_FIELD[field], '%s · %s' % (st.name, field)))
                        if origins is not None and st.key else '')
            present = {k for k, _ in st.meta}
            meta_rows = [
                '<div><dt>%s</dt><dd%s>%s</dd></div>'
                % (html.escape(k), spot(k), html.escape(v))
                for k, v in st.meta
            ]
            if origins is not None and st.key:
                for field in ('来源', '赛季', '更新', '类型'):
                    if field not in present:
                        meta_rows.append(
                            '<div class="set-meta-empty" hidden><dt data-k="%s"></dt><dd%s></dd></div>'
                            % (html.escape(field), spot(field))
                        )
            if meta_rows:
                parts.append('<dl class="set-meta">%s</dl>\n' % ''.join(meta_rows))
            tags = ''.join('<li>%s</li>' % html.escape(t) for t in st.tags)
            parts.append('<ul class="set-tags"%s>%s</ul>\n' % (spot('标签'), tags))
            parts.append('</div>\n')

            parts.append('<div class="set-bonuses">\n')
            for b in st.bonuses:
                parts.append('<section class="bonus">\n')
                parts.append('<h4 class="bonus-head">')
                if b.icon:
                    parts.append(
                        '<img class="bonus-icon" src="icons/%s" alt=""'
                        ' width="%d" height="%d" %s>'
                        % (b.icon, ICON_DISPLAY, ICON_DISPLAY,
                           loading_attr(n_img, N_EAGER)))
                    n_img += 1
                else:
                    parts.append('<span class="bonus-icon" aria-hidden="true"></span>')
                parts.append('<span class="piece">%s 件</span>' % b.piece)
                parts.append('<span class="bonus-name">%s</span>' % html.escape(b.name))
                parts.append('</h4>\n')
                body = render_blocks(b.blocks)
                desc = pagedex.BMARK.sub(
                    '', '<p class="bn">%s</p>%s' % (html.escape(b.name), body))
                pairs = [(st.name, source)]
                if source and source != st.name:
                    pairs.append((source, st.name))
                bonus_keys = [k for k in (key, b.key) if k]
                for shown, other in pairs:
                    dex.add(keys=bonus_keys, anchor=anchor,
                            kind='%s 件' % b.piece,
                            name=shown, sub=other, desc=desc,
                            icon='armor-sets/icons/%s' % b.icon if b.icon else '')
                where = (origins.attr((b.key, 'details',
                                       '%s · %s' % (st.name, b.name)))
                         if origins is not None and b.key else '')
                parts.append('<div class="bonus-body"%s>%s</div>\n'
                             % (where, render_blocks(b.blocks, typeset)))
                parts.append('</section>\n')
            parts.append('</div>\n')
            parts.append('</article>\n')
        parts.append('</section>\n')
    src = meta_of(md, '数据源')
    parts.append('</main>\n\n' + shell.foot(
        meta_of(md, '更新'),
        html.escape(meta_of(md, '页脚')) + shell.unsure_note(meta_of(md, '待测标记')),
        source=shell.COMPENDIUM_SRC if src == '是' else html.escape(src),
        thanks=html.escape(meta_of(md, '鸣谢'))))
    return ''.join(parts)


def check(cats: list[Category], out: str) -> None:
    sets = [s for c in cats for s in c.sets]
    bonuses = [b for s in sets for b in s.bonuses]

    eq('分类数', len(cats), N_CATEGORIES)
    eq('套装数', len(sets), N_SETS)
    eq('效果数', len(bonuses), N_BONUSES)

    for s in sets:
        if [b.piece for b in s.bonuses] != ['2', '4']:
            die('套装 %s 的效果不是恰好一条 2 件加一条 4 件：%s'
                % (s.name, [b.piece for b in s.bonuses]))
        for b in s.bonuses:
            if not b.blocks:
                die('套装 %s 的 %s 件效果正文为空' % (s.name, b.piece))

    eq('图标引用数', sum(1 for b in bonuses if b.icon), N_ICONS)
    eq('产出里的图标标签数', out.count('<img class="bonus-icon"'), N_ICONS)
    eq('产出里的套装块数', out.count('class="set"'), N_SETS)
    eq('产出里的效果块数', out.count('class="bonus"'), N_BONUSES)

    state = _ensure_inline()
    glossary = state.glossary
    glossary_words = state.glossary_words
    dead = [w for w, _ in glossary if w in PAGE_WORDS and not hits.get(w)]
    if dead:
        die('词表里这些词一次都没命中，删掉或改写：%s' % '、'.join(dead))

    naked = items.naked_text(
        re.findall(r'<div class="bonus-body"[^>]*>(.*?)</div>', out, re.S))
    for rx in _GUARDS:
        naked = rx.sub(items.GAP, naked)
    left = sorted({w for w in glossary_words if items.rx(w).search(naked)})
    if left:
        die('这些术语在正文里没着色：%s\n'
            '  词表由 merge() 从 items.forward_terms() 并出来；\n'
            '  同形词写显式标记，更长的专名写进 GUARD，都带上依据。'
            % '、'.join(left))

    no_nested_span(out, '护甲套装页（检查 INLINE 的分支顺序）')

    if '**' in out or '](' in out:
        die('产出里残留 markdown 标记')

    marks = '*`“”'
    bodies = re.findall(r'<div class="bonus-body"[^>]*>(.*?)</div>\n', out, re.S)
    eq('产出里的正文块数', len(bodies), N_BONUSES)
    for b, got in zip(bonuses, bodies):
        if '{' in got or '}' in got:
            die('效果正文里残留着色标记（%s 件｜%s）' % (b.piece, b.name))
        want = plain(uncolor('\n'.join('\n'.join(t for _, t in content)
                                      for _, content in b.blocks)), marks)
        mine = plain(text_of(got), marks)
        if mine != want:
            die('正文与源稿不一致（%s 件｜%s）：\n  源稿 %r\n  产出 %r'
                % (b.piece, b.name, want[:120], mine[:120]))


_LEGACY_ICON: dict[str, str] = {
    '4287944422': '001.png', '4287944423': '002.png', '4160419914': '003.png', '4160419915': '004.png',
    '1076851135': '005.png', '1076851134': '006.png', '1246205950': '007.png', '1246205951': '008.png',
    '3449901215': '009.png', '3449901214': '010.png', '793561548': '011.png', '793561549': '012.png',
    '1302582377': '013.png', '1302582376': '014.png', '4275454259': '015.png', '4275454258': '016.png',
    '3004427454': '017.png', '3004427455': '018.png', '2140508055': '019.png', '2140508054': '020.png',
    '2840280305': '021.png', '2840280304': '022.png', '219133236': '023.png', '219133237': '024.png',
    '681117218': '025.png', '681117219': '026.png', '1130213040': '027.png', '1130213041': '028.png',
    '3078673682': '029.png', '3078673683': '030.png', '1964062929': '031.png', '1964062928': '032.png',
    '3458982982': '033.png', '3458982983': '034.png', '3916960436': '035.png', '3916960437': '036.png',
    '2769443639': '037.png', '2769443638': '038.png', '4083289735': '039.png', '4083289734': '040.png',
    '2433863523': '041.png', '2433863522': '042.png', '2513809221': '043.png', '2513809220': '044.png',
    '3390457361': '045.png', '3390457360': '046.png', '4261390988': '047.png', '4261390989': '048.png',
    '3091068916': '049.png', '3091068917': '050.png', '1025384966': '051.png', '1025384967': '052.png',
    '3160370591': '053.png', '3160370590': '054.png', '2562518502': '055.png', '2562518503': '056.png',
    '3157066724': '057.png', '3157066725': '058.png', '3575602896': '059.png', '3575602897': '060.png',
    '2657416818': '061.png', '2657416819': '062.png', '3432283357': '063.png', '3432283356': '064.png',
    '3657900811': '065.png', '3657900810': '066.png', '4110483281': '067.png', '4110483280': '068.png',
    '2270091246': '069.png', '2270091247': '070.png', '17188252': '071.png', '17188253': '072.png',
    '1010623577': '073.png', '1010623576': '074.png', '846599599': '075.png', '846599598': '076.png',
    '1567556260': '077.png', '1567556261': '078.png', '3872620150': '079.png', '3872620151': '080.png',
    '705026903': '081.png', '705026902': '082.png', '1901305283': '083.png', '1901305282': '084.png',
    '3376007203': '085.png', '3376007202': '086.png', '2318783944': '087.png', '2318783945': '088.png',
    '2458353887': '089.png', '2458353886': '090.png', '696050397': '091.png', '696050396': '092.png',
    '1814176200': '093.png', '1814176201': '094.png', '2162040230': '095.png', '2162040231': '096.png',
    '1875006806': '097.png', '1875006807': '098.png', '446332292': '099.png', '446332293': '100.png',
    '1836665911': '101.png', '1836665910': '102.png', '3599123169': '103.png', '3599123168': '104.png',
    '627214276': '105.png', '627214277': '106.png', '754620349': '107.png', '754620348': '108.png',
    '109046537': '109.png', '109046536': '110.png', '4048287940': '111.png', '4048287941': '112.png',
}


def _icon_for_bonus(icon_dir: str, b: Bonus, idx: int) -> str | None:
    if b.key:
        bare = b.key.removeprefix('perk:')
        for cand in (f'{bare}.png', f'{bare}.webp', _LEGACY_ICON.get(bare, '')):
            if cand and os.path.exists(os.path.join(icon_dir, cand)):
                return cand
        return None
    name = '%03d.png' % idx
    return name if os.path.exists(os.path.join(icon_dir, name)) else None


def fill_icons(cats: list[Category]) -> None:
    """按 manifest 的效果图标补齐缺失图标，新补图标按 perk hash 命名。"""
    try:
        from PIL import Image
    except ImportError:
        die('补图标需要 Pillow：pip install Pillow')
    facts = resolve.shared()[0]
    by_key = {resolve.set_key(resolve.text(s)): s for s in facts.sets.values()}
    levels = (1 << ALPHA_BITS) - 1
    ramp = [round(round(v / 255 * levels) / levels * 255) for v in range(256)]
    out = os.path.join(OUT_DIR, 'icons')
    os.makedirs(out, exist_ok=True)
    idx = filled = 0
    for cat in cats:
        for st in cat.sets:
            lib = by_key.get(resolve.set_key(st.name))
            for k, b in enumerate(st.bonuses):
                idx += 1
                if _icon_for_bonus(out, b, idx) is not None:
                    continue
                bare = b.key.removeprefix('perk:') if b.key else ''
                name = f'{bare}.png' if bare else '%03d.png' % idx
                perks = (lib or {}).get('setPerks') or []
                url = (resolve.icon_path(facts.ref(perks[k]['perk']))
                       if k < len(perks) else '')
                if not url:
                    die('%s 的 %s 件效果缺图标，库里也没有' % (st.name, b.piece))
                raw = mods.fetch(ICON_BASE + url)
                im = Image.open(io.BytesIO(raw)).convert('RGBA')
                alpha = im.split()[3].resize((ICON_PX, ICON_PX), Image.Resampling.LANCZOS)
                flat = Image.new('LA', (ICON_PX, ICON_PX))
                flat.putdata([(255, v) for v in alpha.point(ramp).tobytes()])
                flat.save(os.path.join(out, name), optimize=True)
                print('  补 %s ← %s（%s %s 件）' % (name, url, st.name, b.piece))
                filled += 1
    print('补图标：%d 枚' % filled)


def attach_icons(cats: list[Category]) -> None:
    d = os.path.join(OUT_DIR, 'icons')
    idx = 0
    for cat in cats:
        for st in cat.sets:
            for b in st.bonuses:
                idx += 1
                b.icon = _icon_for_bonus(d, b, idx)


def main() -> None:
    ap = argparse.ArgumentParser(description='护甲套装效果页生成器')
    ap.add_argument('--fill-icons', action='store_true',
                    help='按 manifest 的效果图标补齐缺失图标')
    args = ap.parse_args()

    with open(SRC, encoding='utf-8') as f:
        md = f.read()
    if is_skeleton(md):
        src, order, line_map = expand(md)
        cats = parse(src, line_map)
        keyed(cats, order)
    else:
        cats = parse(md)

    if args.fill_icons:
        fill_icons(cats)
    attach_icons(cats)

    dex = pagedex.Index('armor-sets', searchable=True)
    origins = editmap.Origins()
    out = render(cats, md, src_hash(md), dex, origins)
    check(cats, out)
    out = origins.seal(out)

    os.makedirs(OUT_DIR, exist_ok=True)
    sets = sum(len(c.sets) for c in cats)
    bonuses = sum(len(s.bonuses) for c in cats for s in c.sets)
    shell.emit(OUT_DIR, out, '分类 %d、套装 %d、效果 %d，图标 %d，着色 %d 处'
               % (len(cats), sets, bonuses,
                  sum(1 for c in cats for s in c.sets for b in s.bonuses if b.icon),
                  sum(hits.values())))
    print('armor-sets/%s  %d 处出处' % (editmap.FILE, origins.write(OUT_DIR)))
    _, n = dex.write()
    print('data/index/armor-sets.json  %d 条' % n)


if __name__ == '__main__':
    main()
