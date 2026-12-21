"""编年史版式渲染：供 convert-doc.py 按「版式：编年史」委派。"""

from __future__ import annotations

import hashlib
import html as htmllib
import os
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


_NOTICE_HEAD_RE = re.compile(r"^(\d{4}\.\d{1,2}\.\d{1,2})\s*[·|:\-—]\s*(.*)$")
_NOTICE_LINK_ITEM_RE = re.compile(
    r"^\*\*\[([^\]]+)\]\(\.\./([^)]+)\)\*\*[：:]\s*(.*)$"
)
_NOTICE_PLAIN_ITEM_RE = re.compile(r"^\*\*([^*]+)\*\*[：:]\s*(.*)$")
_NOTICE_META_RE = re.compile(r"^(类型|日志|摘要)：\s*(.*)$")
NOTICE_KINDS = ("重要公告", "功能上新")


def _notice_href_exists(href: str) -> bool:
    rel = href.split("#", 1)[0].split("?", 1)[0].strip()
    if not rel:
        return False
    return os.path.exists(os.path.join(shell.SITE, rel))


def _changelog_date_anchor(log_date: str) -> str:
    cl_path = shell.source_path("changelog")
    if not cl_path or not os.path.isfile(cl_path):
        die("notices.md 引用了日志日期 %s，但找不到 changelog.md" % log_date)
    with open(cl_path, encoding="utf-8") as f:
        cl_md = f.read()
    body = cl_md[cl_md.index("\n") :] if "\n" in cl_md else cl_md
    body = re.sub(r"^(?:描述|更新|版式|页脚|数据源|鸣谢|导航)：.*$", "", body, flags=re.M)
    for idx, (head, _, _) in enumerate(markup.split_sections(body), 1):
        if head.strip() == log_date:
            return "sec-%d" % idx
    die("notices.md 引用了日志日期 %s，但 changelog.md 里没有对应分节" % log_date)


def parse_notices(md: str) -> list[dict[str, Any]]:
    """解析版式为公告的 notices.md，返回倒序期号列表。"""
    body = md[md.index("\n") :] if "\n" in md else md
    body = re.sub(r"^(?:描述|更新|版式|页脚|数据源|鸣谢|导航)：.*$", "", body, flags=re.M)
    secs = markup.split_sections(body)
    if not secs:
        die("notices.md 至少需要一期「## YYYY.M.D · 标题」公告")
    issues: list[dict[str, Any]] = []
    for idx, (raw_head, chunk, at) in enumerate(secs, 1):
        head = raw_head.strip()
        m = _NOTICE_HEAD_RE.match(head)
        if not m:
            die("notices.md 第 %d 期标题格式应为「YYYY.M.D · 标题」：%r" % (idx, head))
        date = m.group(1)
        title = m.group(2).strip()
        if not title:
            die("notices.md 第 %d 期缺少标题：%r" % (idx, head))
        digest = hashlib.sha1((head + "\n" + chunk.strip()).encode("utf-8")).hexdigest()[:8]

        meta: dict[str, str] = {}
        lead_lines: list[str] = []
        items: list[dict[str, Any]] = []
        note_lines: list[str] = []
        phase = "meta"
        for offset, raw_line in enumerate(chunk.split("\n")):
            line = raw_line.strip()
            if not line:
                continue
            if phase == "meta":
                mm = _NOTICE_META_RE.match(line)
                if mm:
                    meta[mm.group(1)] = mm.group(2).strip()
                    continue
                phase = "body"
            if line.startswith("- "):
                phase = "items"
                item_md = line[2:].strip()
                item_at = at + 1 + offset
                lm = _NOTICE_LINK_ITEM_RE.match(item_md)
                if lm:
                    items.append(
                        {
                            "title": lm.group(1).strip(),
                            "href": lm.group(2).strip(),
                            "desc_md": lm.group(3).strip(),
                            "raw_md": item_md,
                            "at": item_at,
                        }
                    )
                    continue
                pm = _NOTICE_PLAIN_ITEM_RE.match(item_md)
                if pm:
                    items.append(
                        {
                            "title": pm.group(1).strip(),
                            "href": None,
                            "desc_md": pm.group(2).strip(),
                            "raw_md": item_md,
                            "at": item_at,
                        }
                    )
                    continue
                die("notices.md 第 %d 期条目需为「- **标题**：说明」：%r" % (idx, item_md))
            elif line.startswith("> "):
                phase = "note"
                note_lines.append(line[2:].strip())
            elif phase == "note":
                note_lines.append(line)
            else:
                lead_lines.append(line)

        kind = meta.get("类型", "")
        if kind not in NOTICE_KINDS:
            die("notices.md 第 %d 期「类型：」须为 %s，实际 %r" % (idx, " / ".join(NOTICE_KINDS), kind))
        summary = meta.get("摘要", "")
        log_date = meta.get("日志", "")
        if log_date and not re.fullmatch(r"\d{4}\.\d{1,2}\.\d{1,2}", log_date):
            die("notices.md 第 %d 期「日志：」格式应为 YYYY.M.D：%r" % (idx, log_date))
        issues.append(
            {
                "id": "%s-%s" % (date, digest),
                "sec_id": "sec-%d" % idx,
                "date": date,
                "title": title,
                "kind": kind,
                "summary": summary,
                "log_date": log_date,
                "lead_md": " ".join(lead_lines),
                "items": items,
                "note_md": " ".join(note_lines),
                "at": at,
            }
        )
    return issues


def _notice_inline(md_text: str) -> str:
    return inline(md_text, rich=True)


def render_notices(md: str, slug: str, digest: str, hooks: Any) -> tuple[str, str]:
    """渲染「版式：公告」：左栏吸顶期号目录 + 右栏开放式图文专题。"""
    del hooks
    issues = parse_notices(md)
    title = md.split("\n", 1)[0].lstrip("#").strip()
    desc = meta_of(md, "描述")
    stamp = meta_of(md, "更新")
    foot = meta_of(md, "页脚", required=False) or ""
    src = meta_of(md, "数据源", required=False)
    thanks = meta_of(md, "鸣谢", required=False)

    rail_links: list[str] = []
    articles: list[str] = []
    for idx, issue in enumerate(issues, 1):
        is_ops = issue["kind"] == "重要公告"
        short_label = issue["summary"] or issue["title"]
        rail_cls = []
        if idx == 1:
            rail_cls.append("is-cur")
        if is_ops:
            rail_cls.append("is-ops")
        rail_links.append(
            '<a class="%s" href="#%s" data-target="%s"><b>%s</b><span>%s</span></a>'
            % (
                " ".join(rail_cls),
                issue["sec_id"],
                issue["sec_id"],
                htmllib.escape(issue["date"]),
                htmllib.escape(short_label),
            )
        )

        head_html = (
            '<div class="nt-head">'
            '<div class="nt-meta">'
            '<span class="nt-kind%s">%s</span>'
            '<span class="nt-date">%s</span>'
            "</div>"
            '<h2 class="sect-label"%s>%s</h2>'
            "%s"
            "</div>"
            % (
                " is-ops" if is_ops else "",
                htmllib.escape(issue["kind"]),
                htmllib.escape(issue["date"]),
                bmark(issue["at"]),
                _notice_inline(issue["title"]),
                '<p class="nt-lead">%s</p>' % _notice_inline(issue["lead_md"])
                if (issue["lead_md"] and not is_ops)
                else "",
            )
        )

        body_parts: list[str] = []
        if is_ops:
            ops_lead = (
                "<p>%s</p>" % _notice_inline(issue["lead_md"])
                if issue["lead_md"]
                else ""
            )
            ops_lis = "".join(
                '<li%s><strong>%s</strong>：%s</li>'
                % (
                    bmark(it["at"]),
                    htmllib.escape(it["title"]),
                    _notice_inline(it["desc_md"]),
                )
                for it in issue["items"]
            )
            ops_ul = '<ul class="nt-ops-list">%s</ul>' % ops_lis if ops_lis else ""
            body_parts.append('<div class="nt-ops-box">%s%s</div>' % (ops_lead, ops_ul))
        else:
            feat_cards: list[str] = []
            plain_lis: list[str] = []
            for it in issue["items"]:
                if it["href"]:
                    if not _notice_href_exists(it["href"]):
                        die("notices.md 链接指向不存在的页面：../%s" % it["href"])
                    slot_key = it["href"]
                    feat_cards.append(
                        '<a class="nt-feat" href="../%s"%s>'
                        '<span class="nt-feat-vis is-fallback"><!--npv:%s-->'
                        '<span>%s</span><!--/npv--></span>'
                        "<h3>%s<span>去看看 →</span></h3>"
                        "<p>%s</p>"
                        "</a>"
                        % (
                            htmllib.escape(it["href"], quote=True),
                            bmark(it["at"]),
                            slot_key,
                            htmllib.escape(it["title"]),
                            htmllib.escape(it["title"]),
                            _notice_inline(it["desc_md"]),
                        )
                    )
                else:
                    plain_lis.append(
                        '<li%s><strong>%s</strong>：%s</li>'
                        % (
                            bmark(it["at"]),
                            htmllib.escape(it["title"]),
                            _notice_inline(it["desc_md"]),
                        )
                    )
            if feat_cards:
                body_parts.append('<div class="nt-show-grid">%s</div>' % "".join(feat_cards))
            if plain_lis:
                body_parts.append('<ul class="nt-plain-list">%s</ul>' % "".join(plain_lis))

        note_html = (
            '<p class="nt-note">%s</p>' % _notice_inline(issue["note_md"])
            if issue["note_md"]
            else ""
        )
        log_html = ""
        if issue["log_date"]:
            anchor = _changelog_date_anchor(issue["log_date"])
            log_html = (
                '<a class="nt-log-link" href="../changelog/index.html#%s">本期详细改动 →</a>'
                % anchor
            )
        if note_html or log_html:
            body_parts.append('<div class="nt-more-line">%s%s</div>' % (note_html, log_html))

        issue_cls = "nt-issue"
        if is_ops:
            issue_cls += " is-ops"
        if idx == 1:
            issue_cls += " is-cur"
        articles.append(
            '<section class="%s" id="%s">%s%s</section>'
            % (issue_cls, issue["sec_id"], head_html, "".join(body_parts))
        )

    switcher = (
        "<script>(function(){"
        'var links=[].slice.call(document.querySelectorAll(".nt-rail a[data-target]"));'
        'var secs=[].slice.call(document.querySelectorAll(".nt-issue[id]"));'
        "if(!links.length||!secs.length)return;"
        "var valid={};secs.forEach(function(s){valid[s.id]=1});"
        "function show(id){"
        "if(!valid[id])id=secs[0].id;"
        'links.forEach(function(a){a.classList.toggle("is-cur",a.dataset.target===id)});'
        'secs.forEach(function(s){s.classList.toggle("is-cur",s.id===id)});'
        "}"
        "function fromHash(){show((location.hash||'').slice(1))}"
        "links.forEach(function(a){"
        'a.addEventListener("click",function(e){'
        "e.preventDefault();"
        "var id=a.dataset.target;"
        "show(id);"
        'if(history.replaceState)history.replaceState(null,"","#"+id);'
        'if(window.scrollY>0)window.scrollTo({top:0,behavior:"smooth"});'
        "});"
        "});"
        'window.addEventListener("hashchange",fromHash);'
        "fromHash();"
        "})()</script>"
    )

    head = shell.head(
        "%s · %s" % (title, shell.SITE_NAME),
        desc,
        app_js=False,
        sky=True,
        sheets=["style.css"],
    )
    o = [
        head,
        shell.nav(title),
        shell.page_head(title),
        '<main data-src="%s" data-src-hash="%s">' % (shell.doc_id(shell.source_path(slug)), digest),
        '<aside class="nt-rail" aria-label="期号目录">'
        '<p class="nt-rail-title">期号目录</p>%s'
        '<a class="nt-log" href="../changelog/index.html">查看详细更新日志 →</a>'
        "</aside>" % "".join(rail_links),
        '<div class="nt-feed">%s</div>' % "".join(articles),
        "</main>",
        switcher,
        "",
        shell.foot(
            stamp,
            inline(foot, rich=True) if foot else "",
            source=inline(src, rich=True) if src else None,
            thanks=inline(thanks, rich=True) if thanks else None,
        ),
    ]
    return "\n".join(o), title


def check_notices(md: str, out: str, slug: str, hooks: Any) -> None:
    """校验公告页结构、无禁用词「通知」、期号与条目不丢失。"""
    del hooks
    main = out[out.index("<main ") : out.index("</main>")]
    bad = markup.check_html(main + "</main>", slug)
    if bad:
        die("%s HTML 结构损坏：%s" % (slug, bad[0]))
    if "{" in main or "}" in main:
        die("%s 有没转换的着色标记" % slug)
    no_nested_span(main, "%s（检查 editorial.py 公告渲染）" % slug)
    raw_txt = text_of(main)
    if "](" in raw_txt or "**" in raw_txt:
        die("%s 正文有未展开的 markdown 标记" % slug)
    if "通知" in raw_txt:
        die("%s 正文不应出现「通知」，请改用「重要公告」/「功能上新」/「公告」" % slug)
    issues = parse_notices(md)
    got_heads = re.findall(r'<section class="nt-issue[^"]*" id="(sec-\d+)">', main)
    markup.eq("%s 公告期数" % slug, len(got_heads), len(issues))
    for issue in issues:
        if issue["kind"] == "重要公告":
            continue
        for it in issue["items"]:
            if it["href"] and not _notice_href_exists(it["href"]):
                die("%s 失效链接：../%s" % (slug, it["href"]))
