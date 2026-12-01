#!/usr/bin/env python3
"""闸门词表 → admin/terms.js，给在线编辑台的前端提示用。

**不另立词表**：三份都从现有的唯一真相现取，改一处两边同时生效。

    items.TERMS                → 中文正名（G1）与 token 唯一（G2）
    check_terms.tint_classes   → token 有定义（G4），同时是着色芯片的调色板
    items.forward_terms()      → 该着色的都着了（G3 正查），与构建同一份

前端跑出来的是提示不是拦截：逐字保真、结构断言那几条要 Python，留在本地。
一条记录一行，与 assets/search.js 同理——这份文件每改一次词表就要重生成并入库，
按行写让 git 存得下增量。
"""

import argparse
import gzip
import hashlib
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import check_terms
import items
import markup
import shell

OUT = os.path.join(shell.SITE, "admin", "terms.js")
OUT_GZ = os.path.join(shell.SITE, "admin", "terms.json.gz")
TREE = os.path.join(shell.SITE, "admin", "pages.js")
# 源稿方言与配装源稿形状的定义在站点里，云函数只 require 得到自己目录下的东西，所以
# 各复制一份过去。两份逐字相同由 npm test 钉住；改规则改站点里那一份。
COPIES = [
    (
        os.path.join(shell.SITE, "admin", "dialect.js"),
        os.path.join(shell.ROOT, "functions", "api", "dialect.js"),
    ),
    (
        os.path.join(shell.SITE, "builds", "source.js"),
        os.path.join(shell.ROOT, "functions", "api", "source.js"),
    ),
    (
        os.path.join(shell.ROOT, "tools", "sync-shop-common.js"),
        os.path.join(shell.ROOT, "functions", "api", "shop-common.js"),
    ),
    (
        os.path.join(shell.ROOT, "tools", "sync-eververse.js"),
        os.path.join(shell.ROOT, "functions", "api", "eververse.js"),
    ),
    (
        os.path.join(shell.ROOT, "tools", "sync-xur.js"),
        os.path.join(shell.ROOT, "functions", "api", "xur.js"),
    ),
    (
        os.path.join(shell.ROOT, "tools", "xur-recs.json"),
        os.path.join(shell.ROOT, "functions", "api", "xur-recs.json"),
    ),
]


def j(v):
    return json.dumps(v, ensure_ascii=False, separators=(",", ":"))


def build_data():
    with open(os.path.join(shell.SITE, "assets", "site.css"), encoding="utf-8") as f:
        css = f.read()
    # {类名: (它引的 --c-* 变量, 规则体是否只有 color)}。芯片按变量分组，
    # --c-orb 与 --c-stack 渲染色相同、名字不同，这一层让人靠名字分辨。
    tint = check_terms.tint_classes(css)
    known = check_terms.classes_in(css)
    pairs = check_terms.sources()
    used = check_terms.used_tokens(css, pairs)

    terms = [[w, t, b] for w, t, b in items.TERMS if b or t]
    table = items.forward_terms()
    words = sorted(
        ((v, tk) for w, tk in table.items() for v in items.variants(w)),
        key=lambda kv: (-len(kv[0]), kv[0]),
    )
    extra = {}
    for rel, ok in pairs:
        more = sorted(ok - known)
        if more:
            extra[rel[len("references/") :].rsplit(".", 1)[0]] = more
    return {
        "terms": terms,
        "tokens": {c: v for c, (v, _sole) in sorted(tint.items()) if c in used},
        "classes": sorted(known),
        "pageClasses": dict(sorted(extra.items())),
        "guard": items.GUARD,
        "keep": items.KEEP,
        "g6": sorted(os.path.basename(p)[:-3] for p in items.pages()),
        "items": [[w, tok, kind] for w, (tok, kind) in words],
    }


def build(data=None):
    if data is None:
        data = build_data()
    lines = [
        "// 由 tools/build-terms.py 生成，不手改。改词表改 items.py 的 TERMS 或 tools/items.json。",
        "window.starsideTerms = {",
    ]
    lines.append("terms: [")
    lines += ["  %s," % j(t) for t in data["terms"]]
    lines.append("],")
    lines.append("tokens: {")
    lines += ["  %s: %s," % (j(c), j(v)) for c, v in data["tokens"].items()]
    lines.append("},")
    lines.append("classes: %s," % j(data["classes"]))
    lines.append("pageClasses: {")
    lines += ["  %s: %s," % (j(k), j(v)) for k, v in data["pageClasses"].items()]
    lines.append("},")
    lines.append("guard: %s," % j(data["guard"]))
    lines.append("keep: %s," % j(data["keep"]))
    lines.append("g6: %s," % j(data["g6"]))
    lines.append("items: [")
    lines += ["  %s," % j(row) for row in data["items"]]
    lines.append("]}\n")
    return "\n".join(lines)


def build_gz(data=None):
    if data is None:
        data = build_data()
    raw_data = j(data).encode("utf-8")
    ver = hashlib.md5(raw_data).hexdigest()[:8]
    payload = ('{"v":"%s","data":' % ver).encode("utf-8") + raw_data + b"}"
    return gzip.compress(payload, compresslevel=9, mtime=0), ver


def tree(terms_ver=None):
    """资料页的清单 → admin/pages.js。编辑台按它写页面的标题、分组与父页，不另立第四份清单。

    读者看到的结构由三处现成数据拼出来，各管一段：

        首页 index.html 的 .group-label   六个大组，以及每组下有哪几张卡
        源稿的「路径：」                   elements/<x> 那 7 篇挂在职业分支详解下
        源稿的「卡片：」                   pve-farming 那 9 篇挂在它下面

    两处嵌套的出处不同不是疏漏：职业分支详解那一族真的嵌在文件系统里，
    刷取指南那 9 篇在站点根下、只是逻辑上属于它。硬要统一成一种，就得改动
    其中一页的渲染。挂不上任何一处的（配色总览）落到「站务」。

    一行六列：[_id, 标题, 页面路径, 分组, 父页 _id, 更新时间]。
    """
    with open(os.path.join(shell.SITE, "index.html"), encoding="utf-8") as f:
        home = f.read()
    group = {}
    for m in re.finditer(
        r'<h2 class="group-label">([^<]*)(?:<span>.*?)?</h2>(.*?)</ul>', home, re.S
    ):
        for href in re.findall(r'<a class="entry"[^>]*href="([^"]+)"', m.group(2)):
            group[href.replace("/index.html", "")] = m.group(1)

    docs: dict[str, dict[str, str]] = {}
    cards: dict[str, list[str]] = {}
    for slug, path in shell.sources():
        with open(path, encoding="utf-8") as f:
            md = f.read()
        name = os.path.basename(path)
        where = re.search(r"^路径：(.*)$", md, re.M)
        stamp = re.search(r"^更新：(.*)$", md, re.M)
        docs[slug] = {
            "id": shell.doc_id(path),
            "title": markup.must(
                re.match(r"#\s+(.+)", md), "%s 首行不是「# 标题」" % name
            )
            .group(1)
            .strip(),
            "where": where.group(1).strip() if where else slug,
            "at": stamp.group(1).strip() if stamp else "",
        }
        cards[slug] = [
            c.strip()
            for line in md.split("\n")
            if line.startswith("卡片：")
            for c in line[3:].split("、")
            if c.strip()
        ]

    where_to_id = {d["where"]: d["id"] for d in docs.values()}
    parent = {}
    for slug, d in docs.items():
        for kid in cards[slug]:
            if kid in docs:
                parent[kid] = d["id"]
        if "/" in d["where"]:
            top = d["where"].split("/", 1)[0]
            if top in where_to_id:
                parent[slug] = where_to_id[top]

    rows = []
    for slug, d in sorted(docs.items(), key=lambda kv: kv[1]["where"]):
        up = parent.get(slug, "")
        g = (
            group.get(d["where"])
            or (group.get(docs_where(docs, up)) if up else "")
            or "站务"
        )
        rows.append([d["id"], d["title"], d["where"] + "/index.html", g, up, d["at"]])
    rows.sort(key=lambda r: (r[3], r[4], r[0]))
    # 配装那几张表跟着一起导：编辑台的场景与职业筛选、行左缘的分支色都读它，
    # 而 DOM 那边只认得 b-prismatic 这种 slug。**照 markup.py 那一份导**，
    # 不在 admin.js 里另抄一遍——多一个分支时只改那一处。season 是当前赛季的源稿
    # 目录（shell.SEASON 那一季），审核台通过投稿时落在它下面。
    season = [
        n
        for n in sorted(os.listdir(os.path.join(shell.ROOT, "references", "builds")))
        if n.startswith(shell.SEASON + "-")
    ]
    if len(season) != 1:
        sys.exit(
            "references/builds/ 下 %s 那一季的目录要恰好一个，现在是 %r"
            % (shell.SEASON, season)
        )
    if terms_ver is None:
        _, terms_ver = build_gz()
    return (
        "// 由 tools/build-terms.py 生成，不手改。编辑台的资料页清单，"
        "以及配装的职业、场景、强度、标签与分支五张表与当前赛季。\n"
        "window.starsidePages = [\n"
        + "\n".join("  %s," % j(r) for r in rows)
        + "\n]\n"
        + "window.starsideBuilds = %s\n"
        % j(
            {
                "classes": list(markup.CLASSES),
                "scenes": list(markup.SCENES),
                "tiers": list(markup.TIERS),
                "sceneTags": {k: list(v) for k, v in markup.SCENE_TAGS.items()},
                "branch": markup.BRANCH,
                "season": season[0],
            }
        )
        + "window.starsideTermsVer = %s\n" % j(terms_ver)
    )


def docs_where(docs, pid):
    """父页的 _id → 它的产出路径，用来去首页那张表里查它归哪个组。"""
    slug = pid.split("/", 1)[-1]
    return docs[slug]["where"] if slug in docs else pid


def check(out):
    """空表与缺档当场报出。词表是现取的，写死条数会让每次改术语都误报。"""
    if "terms: [\n]" in out or "items: [\n]" in out:
        sys.exit("词表是空的，items.TERMS 或 items.json 没读到")
    for must in ("el-arc", "exotic", "perk", "art-perk"):
        if '"%s"' % must not in out:
            sys.exit("terms.js 里没有 %s，调色板缺了一档" % must)


def xur_recs():
    """data/inventory-items.json → tools/xur-recs.json（老九云函数的词条推荐与评级表）。"""
    import resolve

    mark_cols = {
        "Aegis": ("barrel", "magazine", "perk1", "perk2", "origin"),
        "LGpig": ("perk1", "perk2"),
    }
    mark_bit = {"Aegis": 1, "LGpig": 2}
    f = resolve.shared()[0]
    out = {}
    for h, r in f.items.items():
        zh = (r.get("i18n") or {}).get(resolve.ZH) or {}
        authors = zh.get("site_authors") or {}
        if not authors:
            continue
        if r.get("itemType") == 3:
            bits = {}
            for who, keys in mark_cols.items():
                block = authors.get(who) or {}
                for k in keys:
                    raw = markup.text_of(
                        markup.inline(block.get(k) or ""), collapse=True
                    )
                    for name in (
                        x.strip() for x in raw.split(markup.CELL_BREAK) if x.strip()
                    ):
                        got = resolve.perk_key(f, [h], name)
                        if not got:
                            continue
                        for p in got:
                            pr = f.at(str(p)) or {}
                            base_h = pr.get("sameAs") or p
                            key = f.name(base_h).replace(" ", "")
                            if key:
                                bits[key] = bits.get(key, 0) | mark_bit[who]
            mw_raw = markup.text_of(
                markup.inline((authors.get("Aegis") or {}).get("masterwork") or ""),
                collapse=True,
            )
            mw = [x.strip() for x in mw_raw.split(markup.CELL_BREAK) if x.strip()]
            a_tier = markup.text_of(
                markup.inline((authors.get("Aegis") or {}).get("aegis_tier") or ""),
                collapse=True,
            ).strip()
            lg_raw = markup.text_of(
                markup.inline((authors.get("LGpig") or {}).get("lgpig_tier") or ""),
                collapse=True,
            )
            lg_tier = (
                " ".join(
                    x.strip() for x in lg_raw.split(markup.CELL_BREAK) if x.strip()
                ).replace("：", "")
                if lg_raw
                else ""
            )
            if bits or mw or a_tier or lg_tier:
                out[h] = [bits, mw, [a_tier, lg_tier]]
        elif r.get("itemType") == 2:
            lg_raw = markup.text_of(
                markup.inline((authors.get("LGpig") or {}).get("role") or ""),
                collapse=True,
            )
            role = (
                " ".join(
                    x.strip() for x in lg_raw.split(markup.CELL_BREAK) if x.strip()
                )
                if lg_raw
                else ""
            )
            if role:
                out[h] = [{}, [], ["", role]]
    return j(out)


def main():
    argparse.ArgumentParser(
        description=__doc__,
        allow_abbrev=False,
        epilog="产出 admin/terms.js、admin/terms.json.gz 与 admin/pages.js；资料产出应先生成；完整链运行 npm run build",
    ).parse_args()
    data = build_data()
    out = build(data)
    check(out)
    gz, ver = build_gz(data)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        f.write(out)
    with open(OUT_GZ, "wb") as f:
        f.write(gz)
    print(
        "admin/terms.js  %.1f KB（terms.json.gz %.1f KB，v=%s）"
        % (len(out.encode()) / 1024, len(gz) / 1024, ver)
    )
    recs_path = os.path.join(shell.ROOT, "tools", "xur-recs.json")
    with open(recs_path, "w", encoding="utf-8") as f:
        f.write(xur_recs())
    for src, dst in COPIES:
        with open(src, encoding="utf-8") as f:
            text = f.read()
        with open(dst, "w", encoding="utf-8") as f:
            f.write(text)
        print(
            "%s  %.1f KB（%s 的副本）"
            % (
                os.path.relpath(dst, shell.ROOT),
                len(text.encode()) / 1024,
                os.path.relpath(src, shell.SITE),
            )
        )
    pages = tree(terms_ver=ver)
    with open(TREE, "w", encoding="utf-8") as f:
        f.write(pages)
    print(
        "admin/pages.js  %.1f KB，%d 页"
        % (len(pages.encode()) / 1024, pages.count("\n  ["))
    )


if __name__ == "__main__":
    main()
