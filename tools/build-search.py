#!/usr/bin/env python3
"""全站搜索索引：扫已生成的页面产出 assets/search.json.gz。

首页的搜索框搜的就是这一份。**扫产出而不是扫源稿**：三个生成器的产出结构统一
（section[id]、.gen tbody tr、.mod、.set），一份实现覆盖全部页面；源稿那边要按
生成器分三种方言处理，且没有分节 id，链过去落不到位置。

顺手按 data/ 物品名裁一份 assets/pinyin-dict.json.gz（词典 + 中文白名单 + 英文名）
并更新 assets/pinyin-match.js 版本戳，首页、资料页工具条与军械库的拼音与英文检索都读它。介绍不进表。

产出是确定性 gzip 压缩的 JSON（`{"ver": ..., "data": [...]}`），由 assets/boot.js
按需拉取并持久缓存进 `starside-data-v2`。按页面、分节分组写，三种记录（条目有两种写法），按出现顺序归属：

    {"u":页面, "t":标题, "d":描述}   每页一条，其后是这一页的分节与条目
    源稿写「数据源：是」的页再带 "c":1，首页搜索把它们排到同档最前
    {"a":锚点, "l":分节}             每个分节一条，其后是这一节的条目
    [名称, 全文]                     条目；全文里第一个 ¶ 写的是名称
    [名称]                           条目，全文与前一个同名条目相同

为了减小首包体积，页面与分节不在每个条目上重复，名称不在
全文里再写一遍，同名条目逐字相同的全文只写一次（异域武器、异域护甲的详解页与刷取
清单页各有一百多条相同，神器模组页同一个模组挂在两件神器下）。首页 home.js 的
unpack() 把它展开回每条带齐 u a l n x 的记录，匹配与渲染只认展开后的形状。

索引是页面文本的第二份副本，但它在仓库的另一个文件里、不进任何页面的 HTML，
各生成器的逐字保真闸门因此照旧成立。

用法：python3 tools/build-search.py   改完源稿跑 npm run build 即包含这一步。
"""

import argparse
import gzip
import hashlib
import html as htmllib
import json
import os
import re

import io_util
import markup
import pagedex
import pinyin
import recpack
import rows as rows_mod
import shell

OUT_GZ = os.path.join(shell.SITE, "assets", "search.json.gz")
HERO_SEARCH_TAG = re.compile(r'<div class="hero-search"(?: data-search-ver="[^"]*")?>')

SECTION = re.compile(r'<section[^>]*\bid="([^"]+)"[^>]*>')
LABEL = (
    re.compile(r'<h2 class="sect-label"[^>]*>(.*?)</h2>', re.S),
    re.compile(r'class="art-head"[^>]*>.*?<h2[^>]*>(.*?)</h2>', re.S),
    re.compile(r'<h2 class="cat-head"[^>]*>\s*<span[^>]*>(.*?)</span>', re.S),
)
THEAD = re.compile(r"<thead>.*?</thead>", re.S)
ROW = re.compile(r'<tr(?![^>]*class="lane")[^>]*>(.*?)</tr>', re.S)
ROW_TH = re.compile(r'<th scope="row"[^>]*>(.*?)</th>', re.S)
CELL = re.compile(r"<t[dh][^>]*>(.*?)</t[dh]>", re.S)
MOD = re.compile(r'<article class="mod"[^>]*>(.*?)</article>', re.S)
MOD_NAME = re.compile(r"<h4[^>]*>(.*?)</h4>", re.S)
SET = re.compile(r'<article class="set" id="([^"]+)"[^>]*>(.*?)</article>', re.S)
SET_NAME = re.compile(r"<h3[^>]*>(.*?)</h3>", re.S)
SET_BONUS = re.compile(r'<section class="bonus"[^>]*>(.*?)</section>', re.S)
BONUS_PIECE = re.compile(r'<span class="piece"[^>]*>(.*?)</span>', re.S)
BONUS_NAME = re.compile(r'<span class="bonus-name"[^>]*>(.*?)</span>', re.S)
BONUS_BODY = re.compile(r'<div class="bonus-body"[^>]*>(.*?)</div>', re.S)
REC = re.compile(r'<article class="[^"]*\brec\b[^"]*"[^>]*>(.*?)</article>', re.S)
REC_DIV = re.compile(r'<div class="[^"]*\brec\b[^"]*"[^>]*>(.*?)</div>\s*</div>', re.S)
REC_NAME = re.compile(r'<div class="r-nm[^"]*">(.*?)</div>', re.S)
RG_CARD = re.compile(
    r'<article class="(?:rg-boss|rg-loot-row)"[^>]*>(.*?)</article>', re.S
)
RG_NAME = re.compile(r'<h3 class="rg-(?:boss|enc)-name"[^>]*>(.*?)</h3>', re.S)
ED_CARD = re.compile(r'<article class="ch-row[^"]*"[^>]*>(.*?)</article>', re.S)
ED_NAME = re.compile(r'<h3 class="ch-name"[^>]*>(.*?)</h3>', re.S)
SUB_NAME = re.compile(r'^ data-name="([^"]+)"')
TITLE = re.compile(r"<title>(.*?)</title>", re.S)
DESC = re.compile(r'<meta name="description" content="([^"]*)"')
BR = re.compile(r"<br\s*/?>")
CHART = re.compile(r'<div class="toolbar"[^>]*\bdata-chart=')


def text(frag):
    """剥标签取一句人话。<br> 先换成空格——直接剥会把上下两行粘成一个词。"""
    return markup.text_of(BR.sub(" ", frag), collapse=True)


def label_of(chunk, url, fallback=None):
    for pat in LABEL:
        m = pat.search(chunk)
        if m:
            return text(m.group(1))
    if fallback is not None:
        return fallback
    markup.die("%s 有分节取不到标题：%s" % (url, text(chunk)[:40]))


def items_of(chunk, anchor, tables=True):
    """一个分节里的条目：表格行、神器模组、护甲套装各一种形状。"""
    out = []
    for sid, set_html in SET.findall(chunk):
        head_html, _, bonuses_html = set_html.partition('<div class="set-bonuses">')
        set_name = text(markup.must(SET_NAME.search(head_html), "套装取不到名称").group(1))
        out.append((sid, set_name, text(set_html), None, None))
        for b_html in SET_BONUS.findall(bonuses_html):
            piece = text(
                markup.must(BONUS_PIECE.search(b_html), "套装效果取不到件数").group(1)
            )
            b_name = text(
                markup.must(BONUS_NAME.search(b_html), "套装效果取不到名称").group(1)
            )
            b_body = text(
                markup.must(BONUS_BODY.search(b_html), "套装效果取不到正文").group(1)
            )
            out.append(
                (
                    sid,
                    b_name,
                    "%s %s %s" % (piece, b_name, b_body),
                    "%s %s" % (set_name, piece),
                    set_name,
                )
            )
    for block_re, name_re, err in (
        (MOD, MOD_NAME, "模组取不到名称"),
        (REC, REC_NAME, "记录取不到名称"),
    ):
        for blk in block_re.findall(chunk):
            out.append(
                (
                    anchor,
                    text(markup.must(name_re.search(blk), err).group(1)),
                    text(blk),
                    None,
                    None,
                )
            )
    for piece in chunk.split('<div class="r-sub-row"')[1:]:
        got = SUB_NAME.match(piece)
        if got:
            out.append(
                (
                    anchor,
                    htmllib.unescape(got.group(1)),
                    text(piece.split("</article>")[0]),
                    None,
                    None,
                )
            )
    for block_re, name_re in (
        (REC_DIV, REC_NAME),
        (RG_CARD, RG_NAME),
        (ED_CARD, ED_NAME),
    ):
        for blk in block_re.findall(chunk):
            got = name_re.search(blk)
            if got:
                out.append((anchor, text(got.group(1)), text(blk), None, None))
    carry = ""
    for row in ROW.findall(THEAD.sub("", chunk)) if tables else []:
        cells = CELL.findall(row)
        if not cells:
            continue
        th = ROW_TH.search(row)
        carry = text(th.group(1)) if th else carry
        out.append(
            (
                anchor,
                carry or text(cells[0]),
                " ".join(t for t in map(text, cells) if t),
                None,
                None,
            )
        )
    return out


def read(url):
    """整页 HTML，首屏之后另存的记录并回来（shell.read_page）。"""
    return shell.read_page(os.path.join(shell.SITE, url))


def title_of(url, src):
    """<title> 去掉末尾那一段站名。**报错要带上是哪一页**：清单里四十多个
    配装页，只说「没有 <title>」等于让人挨个翻。"""
    return text(
        markup.must(TITLE.search(src), "%s 没有 <title>" % url).group(1)
    ).rsplit(" · ", 1)[0]


_EN: dict[str, dict[str, str]] = {}


def english(url):
    """这一页的 {页面上写的名字: 英文名}。库里两边一样的不收。

    英文来自记录的 i18n.en.name，那一份是 manifest 蒸馏来的——这里只是让它露出来：
    搜 One-Two Punch 也能搜到雪上加霜。页面上写的名字取页面索引的 name
    （行标题以源稿为准，记录名不一定是站内写法）。
    **只进全文那一格，不上页面**：站点是中文站，英文名在正文里出现一次都会破坏版式。
    """
    page = url[: -len("/index.html")]
    if page not in _EN:
        table = {}
        got = pagedex.must_read(page) if page in pagedex.TOKENS else None
        for row in (got or {}).get("entries", ()):
            shown = row.get("name")
            for key in row.get("keys") or ():
                ks = str(key)
                if ks.startswith("row:"):
                    continue
                ref = ks if ":" in ks else "item:" + ks
                rec = rows_mod.facts().at(ref) or {}
                zh = ((rec.get("i18n") or {}).get("zh-CN") or {}).get("name")
                en = ((rec.get("i18n") or {}).get("en") or {}).get("name")
                if en and en != zh and shown:
                    table.setdefault(shown, en)
                    break
            for key in row.get("keys") or ():
                ks = str(key)
                if ks.startswith("row:"):
                    continue
                ref = ks if ":" in ks else "item:" + ks
                rec = rows_mod.facts().at(ref) or {}
                for sp in rec.get("setPerks") or ():
                    pref = sp.get("perk") if isinstance(sp, dict) else None
                    ps = str(pref) if pref else ""
                    pref_ref = ps if ":" in ps else ("perk:" + ps if ps else "")
                    perk = rows_mod.facts().at(pref_ref) if pref_ref else None
                    if not perk:
                        continue
                    pzh = ((perk.get("i18n") or {}).get("zh-CN") or {}).get("name")
                    pen = ((perk.get("i18n") or {}).get("en") or {}).get("name")
                    if pzh and pen and pen != pzh:
                        table.setdefault(pzh, pen)
        _EN[page] = table
    return _EN[page]


def scan(url):
    src = read(url)
    title = title_of(url, src)
    desc = markup.must(DESC.search(src), "%s 没有 description" % url).group(1)

    rows = []
    seen: dict[str, str] | None = None

    def append_row(
        hold: str, sect: str, name: str, full: str, parent: str | None = None
    ) -> None:
        nonlocal seen
        if seen is None:
            seen = english(url)
        en = seen.get(name)
        rec = {
            "u": url,
            "a": hold,
            "l": sect,
            "n": name,
            "x": "%s %s" % (full, en) if en else full,
        }
        if parent:
            rec["p"] = parent
        rows.append(rec)

    rp = recpack.detect_pack(src)
    if rp:
        pack_path = recpack.resolve_pack_path(os.path.join(shell.SITE, url), rp[0])
        pack = recpack.load_pack(pack_path)
        for anchor, sect, name, full in recpack.iter_search_rows(pack, rp[1]):
            append_row(anchor, sect, name, full)
    else:
        cuts = [(m.start(), m.group(1)) for m in SECTION.finditer(src)]
        if not cuts:
            markup.die("%s 一个带 id 的分节都没有，链过去落不到位置" % url)
        tables = not CHART.search(src)
        for i, (at, anchor) in enumerate(cuts):
            chunk = src[at : cuts[i + 1][0] if i + 1 < len(cuts) else len(src)]
            items = items_of(chunk, anchor, tables)
            if not items:
                continue
            sect = label_of(chunk, url, title if len(cuts) == 1 else None)
            for hold, name, full, sect_override, parent in items:
                append_row(hold, sect_override or sect, name, full, parent)

    page: dict[str, object] = {"u": url, "t": title, "d": desc}
    if not shell.has_search(src, url):
        page["ns"] = 1
    return page, rows


def line(record):
    """一条记录一行。分隔符去掉空格——2180 条各省下十几字节。"""
    return json.dumps(record, ensure_ascii=False, separators=(",", ":"))


NAME = "¶"

EXTRA_ENTRIES = (
    {
        "u": "eververse/index.html#xur",
        "t": "仄（Xûr）",
        "d": "九之使者每周奇异硬币在售异域武器、护甲与催化剂轮换速查。",
        "ns": 1,
        "k": "老九 xur 仄",
    },
)


def pack(rows, last):
    """一页的条目写成行：分节变了先写一行 {"a","l"}，条目只写名称与全文。

    last 记着「名称 → 前一个同名条目的全文」，跨页共用，与 home.js 的 unpack()
    同一套规则：全文与它相同只写名称，否则全文里第一次出现名称的那一处换成 NAME。
    """
    out, sect = [], None
    for r in rows:
        if (r["a"], r["l"]) != sect:
            sect = (r["a"], r["l"])
            out.append(line({"a": r["a"], "l": r["l"]}))
        name, full, parent = r["n"], r["x"], r.get("p")
        if last.get(name) == full and not parent:
            out.append(line([name]))
        else:
            if NAME in full:
                markup.die(
                    "%s 的「%s」全文里有 %s，展开时会被换成名称" % (r["u"], name, NAME)
                )
            body = full.replace(name, NAME, 1) if name else full
            out.append(line([name, body, parent] if parent else [name, body]))
        last[name] = full
    return out


def compendium_urls():
    """源稿写「数据源：是」的页面 URL。首页搜索把这些页的命中排到同档最前。

    路径算法与 shell.pages() 同一条：有「路径：」用它，没有就用 slug。
    """
    out = set()
    for slug, path in shell.sources():
        with open(path, encoding="utf-8") as f:
            md = f.read()
        if not re.search(r"^数据源：是\s*$", md, re.M):
            continue
        where = re.search(r"^路径：(.*)$", md, re.M)
        out.add("%s/index.html" % (where.group(1).strip() if where else slug))
    return out


def main() -> int:
    argparse.ArgumentParser(
        description=__doc__,
        allow_abbrev=False,
        epilog="产出 assets/search.json.gz；资料产出应先生成；完整链运行 npm run build",
    ).parse_args()
    out, total, page_count = [], 0, 0
    last: dict[str, str] = {}
    ddc = compendium_urls()
    for url in shell.pages():
        if url in (shell.HOME, "builds/view/index.html"):
            continue
        page, rows = scan(url)
        if url in ddc:
            page["c"] = 1
        out.append(line(page))
        out += pack(rows, last)
        total += len(rows)
        page_count += 1
    for extra in EXTRA_ENTRIES:
        out.append(line(extra))
        page_count += 1
    cat_path = os.path.join(shell.ROOT, "data", "index", "builds-catalog.json")
    if not os.path.isfile(cat_path):
        markup.die("找不到 data/index/builds-catalog.json，请先运行 tools/convert-build.py")
    with open(cat_path, encoding="utf-8") as f:
        cat = json.load(f)
    for b in cat.get("builds") or ():
        authors = list(dict.fromkeys(b.get("by") or ()))
        out.append(
            line(
                {
                    "u": "builds/view/index.html?id=%s" % b["id"],
                    "t": b["t"],
                    "d": ("推荐者：" + " · ".join(authors)) if authors else "",
                    "ns": 1,
                }
            )
        )
        page_count += 1
    raw_data = ("[" + ",".join(out) + "]").encode("utf-8")
    ver = hashlib.md5(raw_data).hexdigest()[:8]
    gz_payload = ('{"ver":"%s","data":' % ver).encode("utf-8") + raw_data + b"}"
    gz_bytes = gzip.compress(gz_payload, compresslevel=9, mtime=0)
    io_util.atomic_write(OUT_GZ, gz_bytes)
    home_path = os.path.join(shell.SITE, shell.HOME)
    if os.path.isfile(home_path):
        with open(home_path, encoding="utf-8") as f:
            home_html = f.read()
        updated, hits = HERO_SEARCH_TAG.subn(
            '<div class="hero-search" data-search-ver="%s">' % ver, home_html, count=1
        )
        if hits != 1:
            markup.die("site/index.html 找不到唯一的 .hero-search 容器")
        if updated != home_html:
            io_util.atomic_write(home_path, updated)
    pinyin.emit()
    names, ens = pinyin.item_catalog()
    print(
        "assets/search.json.gz —— %.1f KB（v=%s），%d 个页面 %d 个条目"
        % (len(gz_bytes) / 1024, ver, page_count, total)
    )
    print(
        "assets/pinyin-dict.json.gz —— %.1f KB，%d 个物品名 %d 个汉字 %d 个英文名"
        % (
            os.path.getsize(pinyin.OUT_DICT) / 1024,
            len(names),
            len(pinyin.dict_chars()),
            sum(1 for e in ens if e),
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
