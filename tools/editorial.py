"""编年史版式渲染：供 convert-doc.py 按「版式：编年史」委派。"""

from __future__ import annotations

import html as htmllib
import re
from typing import Any

import markup
import shell
from markup import bmark, die, inline, meta_of, no_nested_span, plain, text_of

CELL_BREAK = "\\\\"
MAX_SEASON_DAYS = 190
ACT_RE = re.compile(r"(章节\s*\d+)\s+([\d.]+)")
NUM_RE = re.compile(r"\d+")


def _parse_rows(chunk: str, head: str, hooks: Any) -> list[list[str]]:
    rows = (hooks.split_cells(line) for raw in chunk.splitlines() if (line := raw.strip()))
    header, rule = next(rows, []), next(rows, [])
    if len(header) != 5 or len(rule) != 5 or not hooks.is_rule(rule):
        die("编年史「%s」应有一张五列表格，含表头、分隔行和赛季" % head)
    seasons = []
    for cells in rows:
        if hooks.is_rule(cells):
            continue
        if len(cells) != 5 or not re.fullmatch(r"S\d+", cells[0]) or not cells[1]:
            die("编年史「%s」赛季行应为 S编号 起的五列；新年份请用 ## 分节：%r" % (head, cells[:2]))
        seasons.append(cells)
    if not seasons:
        die("编年史「%s」没有赛季" % head)
    return seasons


def _era_name(head: str) -> str:
    year, sep, name = head.partition("·")
    if not sep:
        return head.strip()
    name = name.strip()
    # 分隔点也可能在着色范围内。只保留跨过分隔点的颜色，不保留年份。
    marker = markup.Markers(head).at(len(year))
    if marker:
        if name.startswith("}"):
            return name[1:].lstrip()
        return "{%s|%s" % (marker[0], name)
    return name


def render_chronicle(md: str, slug: str, digest: str, hooks: Any) -> tuple[str, str]:
    """渲染「版式：编年史」：纵向星轨时间轴 + 比例时长刻条 + 章节行内刻度。"""
    body = hooks.meta_line.sub("", md[md.index("\n") :])
    secs = markup.split_sections(body)
    era_blocks: list[str] = []

    for sec_i, (head, chunk, at) in enumerate(secs, 1):
        era_html = inline(_era_name(head), rich=True)
        era_title = text_of(era_html, collapse=True)
        if not era_title:
            die("%s 编年史每张赛季表前应有非空的 ## 年份标题" % slug)
        row_items = _parse_rows(chunk, head, hooks)
        ycode = "Y%d" % sec_i
        chip_text = "%s %s" % (ycode, re.sub(r"（[^）]*）", "", era_title).strip())

        years: list[str] = []
        has_live = False
        cards: list[str] = []
        for scode, name_raw, date_raw, days_raw, desc_raw in row_items:
            slabel = "S%02d" % int(scode[1:])

            name_parts = [p.strip() for p in name_raw.split(CELL_BREAK) if p.strip()]
            zh_name = name_parts[0].strip("*") if name_parts else ""
            en_name = name_parts[1] if len(name_parts) > 1 else ""

            date_parts = [p.strip() for p in date_raw.split(CELL_BREAK) if p.strip()]
            date_main = date_parts[0].replace(" – ", " — ") if date_parts else ""
            date_sub = date_parts[1] if len(date_parts) > 1 else ""
            for ym in re.findall(r"\b(20\d{2})\b", date_main):
                years.append(ym)

            is_live = "进行中" in days_raw
            if is_live:
                has_live = True
                dur_html = '<span class="ch-live">进行中</span>'
            else:
                dm = NUM_RE.search(days_raw)
                days = int(dm.group(0)) if dm else 0
                pct = min(100, max(12, round(days / MAX_SEASON_DAYS * 100)))
                dur_html = (
                    '<span class="ch-dur"><em>%s</em>'
                    '<span class="ch-track"><i style="width:%d%%"></i></span></span>' % (htmllib.escape(days_raw), pct)
                )

            desc_parts = [p.strip() for p in desc_raw.split(CELL_BREAK) if p.strip()]
            acts_html = ""
            body_parts: list[str] = []
            for p in desc_parts:
                acts = ACT_RE.findall(p)
                if acts and "·" in p:
                    items_act = "".join(
                        '<span class="ch-act"><b>%s</b> %s</span>' % (htmllib.escape(a), htmllib.escape(d))
                        for a, d in acts
                    )
                    acts_html = '<div class="ch-acts">%s</div>' % items_act
                    continue
                body_parts.append(inline(p, rich=True))

            sub_html = '<span class="ch-sub">%s</span>' % htmllib.escape(date_sub) if date_sub else ""
            en_html = '<span class="ch-en">%s</span>' % htmllib.escape(en_name) if en_name else ""
            cards.append(
                '<article class="ch-row%s">'
                '<div class="ch-rail">'
                '<span class="ch-num">%s</span>'
                '<span class="ch-date">%s</span>%s'
                "</div>"
                '<div class="ch-body">'
                '<header class="ch-top">'
                '<div class="ch-title"><h3 class="ch-name">%s</h3>%s</div>%s'
                "</header>"
                '<p class="ch-desc">%s</p>%s'
                "</div>"
                "</article>"
                % (
                    " is-live" if is_live else "",
                    htmllib.escape(slabel),
                    htmllib.escape(date_main),
                    sub_html,
                    inline(zh_name, rich=True),
                    en_html,
                    dur_html,
                    "<br>".join(body_parts),
                    acts_html,
                )
            )

        if years:
            span = (
                "%s — 至今" % years[0]
                if has_live
                else ("%s — %s" % (years[0], years[-1]) if years[0] != years[-1] else years[0])
            )
            era_meta = "%s · %d 赛季" % (span, len(row_items))
        else:
            era_meta = "%d 赛季" % len(row_items)

        era_blocks.append(
            '<section class="block ch-era" id="sec-%d">'
            '<header class="ch-era-head">'
            '<span class="ch-era-code" aria-hidden="true">%s</span>'
            '<h2 class="sect-label"%s data-chip="%s">%s</h2>'
            '<span class="ch-era-meta">%s</span>'
            "</header>"
            '<div class="ch-list">%s</div>'
            "</section>"
            % (
                sec_i,
                ycode,
                bmark(at),
                htmllib.escape(chip_text, quote=True),
                era_html,
                htmllib.escape(era_meta),
                "\n".join(cards),
            )
        )

    title = md.split("\n", 1)[0].lstrip("#").strip()
    desc = meta_of(md, "描述")
    stamp = meta_of(md, "更新")
    foot = meta_of(md, "页脚", required=False) or ""
    src = meta_of(md, "数据源", required=False)
    thanks = meta_of(md, "鸣谢", required=False)
    chip_break = meta_of(md, "跳转分行", required=False)

    head = shell.head(
        "%s · %s" % (title, shell.SITE_NAME),
        desc,
        app_js=True,
        sky=True,
        sheets=["style.css"],
    )
    toolbar: dict[str, str] = {
        "data-section": ".block",
        "data-label": ".sect-label",
        "data-chip-label": "分节",
        "data-noun": "赛季",
        "data-item": ".ch-row",
    }
    if chip_break:
        toolbar["data-chip-break"] = htmllib.escape(chip_break, quote=True)

    o = [
        head,
        shell.nav(title, toolbar=toolbar),
        shell.page_head(title),
        '<main data-src="%s" data-src-hash="%s">' % (shell.doc_id(shell.source_path(slug)), digest),
        *era_blocks,
        "</main>",
        "",
        shell.foot(
            stamp,
            inline(foot, rich=True) if foot else "",
            source=inline(src, rich=True) if src else None,
            thanks=inline(thanks, rich=True) if thanks else None,
        ),
    ]
    return "\n".join(o), title


def check(md: str, out: str, slug: str, hooks: Any) -> None:
    """校验编年史页结构与内容保真：无未展开标记、无嵌套 span、每季条目不丢。"""
    main = out[out.index("<main ") : out.index("</main>")]
    bad = markup.check_html(main + "</main>", slug)
    if bad:
        die("%s HTML 结构损坏：%s" % (slug, bad[0]))
    if "{" in main or "}" in main:
        die("%s 有没转换的着色标记" % slug)
    no_nested_span(main, "%s（检查 editorial.py 行内渲染）" % slug)

    raw_txt = text_of(main)
    if "](" in raw_txt or "**" in raw_txt:
        die("%s 正文有未展开的 markdown 标记" % slug)
    # 从整篇源稿逐行取标题和赛季，不依赖渲染器切出的分节或表格。
    expected = []
    for raw in md.splitlines():
        if raw.startswith("## "):
            name = text_of(inline(raw[3:], rich=True)).split("·", 1)[-1]
            expected.append(("sect-label", plain(name)))
        elif match := re.match(r"^\s*\|\s*S(\d+)\s*\|", raw):
            cells = hooks.split_cells(raw.strip())
            name = cells[1].split(CELL_BREAK, 1)[0].strip().strip("*")
            expected.append(("ch-num", "S%02d" % int(match[1])))
            expected.append(("ch-name", plain(text_of(inline(name, rich=True)))))

    actual = [
        (cls, plain(text_of(content)))
        for _, cls, content in re.findall(
            r'<(h2|span|h3) class="(sect-label|ch-num|ch-name)"[^>]*>(.*?)</\1>', main, re.S
        )
    ]
    markup.eq("%s 编年史标题、赛季编号与名称总数" % slug, len(actual), len(expected))
    for got, want in zip(actual, expected):
        if got != want:
            die("%s 编年史条目不符：%r，期望 %r" % (slug, got, want))
