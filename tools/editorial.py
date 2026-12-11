#!/usr/bin/env python3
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


def _split_sections(md: str) -> list[tuple[str, str, int]]:
    out: list[tuple[str, str, int]] = []
    cur_head: str | None = None
    cur_at = 0
    buf: list[str] = []
    for idx, line in enumerate(md.split("\n"), 1):
        if line.startswith("## "):
            if cur_head is not None:
                out.append((cur_head, "\n".join(buf), cur_at))
            cur_head = line[3:].strip()
            cur_at = idx
            buf = []
        elif cur_head is not None:
            buf.append(line)
    if cur_head is not None:
        out.append((cur_head, "\n".join(buf), cur_at))
    return out


def _parse_table_rows(chunk: str, hooks: Any) -> list[tuple[str, list[str]]]:
    """解析分节内表格行，返回 ('lane', [组名]) 或 ('row', [各格原文])。"""
    out: list[tuple[str, list[str]]] = []
    seen_header = False
    for raw in chunk.split("\n"):
        line = raw.strip()
        if not line.startswith("|"):
            continue
        cells = hooks.split_cells(line)
        if not cells:
            continue
        if hooks.is_rule(cells):
            seen_header = True
            continue
        if len(cells) == 1 and cells[0].startswith("==") and cells[0].endswith("=="):
            out.append(("lane", [cells[0][2:-2].strip()]))
            continue
        if not seen_header:
            continue
        out.append(("row", cells))
    return out


def _strip_token(cell: str, token: str) -> str:
    m = re.fullmatch(r"\{%s\|(.*)\}" % re.escape(token), cell.strip())
    return m.group(1) if m else cell.strip()


def _page_shell(
    md: str,
    slug: str,
    digest: str,
    item_sel: str,
    noun: str,
    page_note: str,
    sections_html: list[str],
    top_strip: str,
) -> tuple[str, str]:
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
    toolbar = {
        "data-section": ".block",
        "data-label": ".sect-label",
        "data-chip-label": "分节",
        "data-noun": noun,
        "data-item": item_sel,
    }
    if chip_break:
        toolbar["data-chip-break"] = htmllib.escape(chip_break, quote=True)

    o = [
        head,
        shell.nav(title, toolbar=toolbar),
        shell.page_head(title, note=page_note),
        '<main data-src="%s" data-hash="%s">' % (shell.doc_id(shell.source_path(slug)), digest),
        top_strip,
        *sections_html,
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


def render_chronicle(md: str, slug: str, digest: str, hooks: Any) -> tuple[str, str]:
    """渲染「版式：编年史」：纪元总览条 + 纵向星轨时间轴 + 比例时长刻条 + 章节胶囊。"""
    secs = _split_sections(md)
    era_pills: list[str] = []
    era_blocks: list[str] = []
    total_seasons = 0

    for sec_i, (head, chunk, at) in enumerate(secs, 1):
        parsed = _parse_table_rows(chunk, hooks)
        row_items = [cells for kind, cells in parsed if kind == "row" and len(cells) >= 5]
        total_seasons += len(row_items)

        ycode = "Y%d" % sec_i
        era_name = head.split("·", 1)[-1].strip() if "·" in head else head
        pill_name = re.sub(r"（[^）]*）", "", era_name).strip()
        era_pills.append(
            '<a class="era-pill" href="#sec-%d"><b>%s</b><span>%s</span></a>' % (sec_i, ycode, htmllib.escape(pill_name))
        )

        years: list[str] = []
        has_live = False
        cards: list[str] = []
        for cells in row_items:
            scode, name_raw, date_raw, days_raw, desc_raw = cells[:5]
            sm = NUM_RE.search(scode)
            snum = int(sm.group(0)) if sm else 0
            slabel = "S%02d" % snum if snum else scode

            name_parts = [p.strip() for p in name_raw.split(CELL_BREAK) if p.strip()]
            zh_name = name_parts[0].strip("*") if name_parts else ""
            en_name = _strip_token(name_parts[1], "en") if len(name_parts) > 1 else ""

            date_parts = [p.strip() for p in date_raw.split(CELL_BREAK) if p.strip()]
            date_main = date_parts[0].replace(" – ", " — ") if date_parts else ""
            date_sub = _strip_token(date_parts[1], "sub") if len(date_parts) > 1 else ""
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
                dur_html = '<span class="ch-dur"><em>%s</em><i style="width:%d%%"></i></span>' % (
                    htmllib.escape(days_raw),
                    pct,
                )

            desc_parts = [p.strip() for p in desc_raw.split(CELL_BREAK) if p.strip()]
            acts_html = ""
            body_parts: list[str] = []
            for p in desc_parts:
                acts = ACT_RE.findall(p)
                if acts and "·" in p:
                    chips = "".join(
                        '<span class="ch-act"><b>%s</b>%s</span>' % (htmllib.escape(a), htmllib.escape(d))
                        for a, d in acts
                    )
                    acts_html = '<div class="ch-acts">%s</div>' % chips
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

        chip_attr = ' data-chip="%s"' % htmllib.escape("%s %s" % (ycode, pill_name), quote=True)
        era_blocks.append(
            '<section class="block ch-era" id="sec-%d">'
            '<header class="ch-era-head">'
            '<span class="ch-era-code" aria-hidden="true">%s</span>'
            '<h2 class="sect-label"%s%s>%s</h2>'
            '<span class="ch-era-meta">%s</span>'
            "</header>"
            '<div class="ch-list">%s</div>'
            "</section>"
            % (
                sec_i,
                ycode,
                bmark(at),
                chip_attr,
                inline(head, rich=True),
                htmllib.escape(era_meta),
                "\n".join(cards),
            )
        )

    strip = '<nav class="era-strip" aria-label="纪元总览">%s</nav>' % "".join(era_pills)
    note = "2017 — 2026 · %d 个赛季 · %d 个纪元" % (total_seasons, len(secs))
    return _page_shell(md, slug, digest, ".ch-row", "赛季", note, era_blocks, strip)


def check(md: str, out: str, slug: str, hooks: Any) -> None:
    """校验编年史页结构与内容保真：无未展开标记、无嵌套 span、条目不丢。"""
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
    got = plain(raw_txt)
    missing: list[str] = []
    for head, chunk, _ in _split_sections(md):
        ht = plain(text_of(inline(head, rich=True)))
        if ht and ht not in got:
            missing.append(ht)
        for kind, cells in _parse_table_rows(chunk, hooks):
            if kind == "row" and cells:
                lead = cells[0].split(CELL_BREAK, 1)[0].strip("*")
                lt = plain(text_of(inline(lead, rich=True)))
                if lt and not lt.startswith("S") and lt not in got:
                    missing.append(lt)
    if missing:
        die("%s 遗漏条目：%s" % (slug, "、".join(missing[:5])))
