#!/usr/bin/env python3
"""站点外壳一致性闸门。

各资料页的外壳由 tools/shell.py 生成，天然一致；会漂的只有手写的首页
index.html。本脚本从 shell.py 现取不变片段去比对每一个页面——
**这里不另存副本**，否则闸门自己就成了要维护的另一份定义。

用法：python3 tools/check_shell.py    改完 shell.py 或手写首页后跑一次。

页面清单取自 shell.pages()，从 references/docs/ 与 references/keys/ 现扫，新增一篇不必回来改这个文件。
"""

import gzip
import json
import os
import re
import sys

import deploy
import shell

HEAD_KEEP = (
    '<meta name="theme-color"',
    '<meta property="og:site_name"',
    '<meta property="og:locale"',
    '<link rel="preload"',
    '<link rel="icon"',
    '<link rel="stylesheet" href="../assets/site.css">',
)

STAMP = re.compile(
    r'<span class="(?:entry-)?stamp">更新 \d{4}\.\d{1,2}\.\d{1,2}</span>'
)

SHELL_BUDGET = 34 * 1024
SHELL_PARTS = (
    "assets/site.css",
    "assets/boot.js",
    "assets/app.js",
    "assets/fonts/chakra-petch-600.woff2",
)
def shipped_size(rel):
    """这个文件发上去有多大。CSS 与 JS 按 deploy.py 剥完注释的样子算。"""
    raw = os.path.join(shell.SITE, rel)
    with open(raw, "rb") as f:
        blob = f.read()
    if rel.endswith((".css", ".js")):
        blob = deploy.uncomment(blob.decode("utf-8")).encode("utf-8")
    return len(gzip.compress(blob, 9))


def check_weight():
    """外壳三件合起来不许超预算。超了说明每一页都变重了。"""
    sizes = {rel: shipped_size(rel) for rel in SHELL_PARTS}
    total = sum(sizes.values())
    if total <= SHELL_BUDGET:
        return [], total, sizes
    detail = "，".join(
        "%s %.1fK" % (os.path.basename(r), n / 1024) for r, n in sizes.items()
    )
    return (
        [
            "外壳三件 %.1fK gzip，超出预算 %.1fK（%s）。撑不下就改 check_shell.SHELL_BUDGET"
            % (total / 1024, SHELL_BUDGET / 1024, detail)
        ],
        total,
        sizes,
    )


def invariants(home=False):
    """各页必须一字不差共有的片段，全部取自 shell.py。

    **首页不挂导航条。**那一行只写得出「Starside / 当前页」，而字标本身就是站标，
    同一件事说两遍；回首页的入口在首页上也没有意义。站头的三条因此只钉资料页，
    head 元信息与页脚仍然全站一致。
    """
    head = shell.head("__T__", "__D__")
    frags = [ln for ln in head.split("\n") if ln.startswith(HEAD_KEEP)]
    foot = [
        shell.CREDIT,
        shell.LEGAL,
        shell.ICP,
        shell.SPEC,
        shell.HIT,
        shell.EDIT,
        shell.NOTICE,
        shell.ANNOUNCE,
        shell.SW,
    ]
    if home:
        return frags + foot
    return (
        frags + ['<div class="site-head">', '<nav class="site-nav">', shell.MARK] + foot
    )


def check_home_meta(home_src, bad):
    """首页卡片上的更新日期与配装数量，必须与对应页面页脚及磁盘产出一致。"""
    for m in re.finditer(
        r'<a class="entry" href="([^"]+)".*?entry-stamp">更新 ([\d.]+)<',
        home_src,
        re.S,
    ):
        page, want = m.group(1), m.group(2)
        path = os.path.join(shell.SITE, page.split("?", 1)[0])
        if not os.path.exists(path):
            bad.append("%s：首页卡片指向的文件不存在" % page)
            continue
        with open(path, encoding="utf-8") as f:
            got = re.search(r'<span class="stamp">更新 ([\d.]+)</span>', f.read())
        if not got:
            bad.append("%s：页脚没有更新时间" % page)
        elif got.group(1) != want:
            bad.append("%s：页脚写 %s，首页卡片写 %s" % (page, got.group(1), want))

    counts = {"builds/index.html": 0, "builds/sets/index.html": 0}
    cat_path = os.path.join(shell.ROOT, "data", "index", "builds-catalog.json")
    if not os.path.isfile(cat_path):
        bad.append("找不到 data/index/builds-catalog.json，请先跑 tools/convert-build.py")
    else:
        with open(cat_path, encoding="utf-8") as f:
            cat = json.load(f)
        for b in cat.get("builds") or ():
            key = "builds/sets/index.html" if b.get("set") else "builds/index.html"
            counts[key] += 1
    for href, want in counts.items():
        card = re.search(
            r'<a class="entry" href="%s".*?</a>' % re.escape(href), home_src, re.S
        )
        if not card:
            if want == 0:
                continue
            bad.append("首页找不到 %s 那张卡" % href)
            continue
        m = re.search(r"<dd>(\d+)</dd>", card.group(0))
        if not m:
            bad.append("首页 %s 那张卡没写数" % href)
        elif int(m.group(1)) != want:
            bad.append("首页 %s 那张卡写 %s，站上是 %d" % (href, m.group(1), want))


def check_home_accents(home_src: str, bad: list[str]) -> None:
    """首页带 k-* 左缘色的卡片，对应内页样式表的 --accent 必须取同一支颜色变量。"""
    with open(os.path.join(shell.SITE, "assets/site.css"), encoding="utf-8") as f:
        site_css = f.read()
    edge_map = dict(
        re.findall(
            r"\.entries\s*>\s*li\.(k-[\w-]+)\s*\{\s*--edge:\s*([^;}\s]+)\s*;?\s*\}",
            site_css,
        )
    )
    for m in re.finditer(r'<li([^>]*)>\s*<a[^>]+href="([^"]+)"', home_src):
        k_hit = re.search(r"\b(k-[\w-]+)\b", m.group(1))
        if not k_hit:
            continue
        k_cls, href = k_hit.group(1), m.group(2)
        want = edge_map.get(k_cls)
        if not want:
            bad.append("首页 %s 使用了未在 site.css 定义的左缘类 .%s" % (href, k_cls))
            continue
        page_path = os.path.join(shell.SITE, href)
        css_path = os.path.join(shell.SITE, os.path.dirname(href), "style.css")
        css = ""
        src_label = ""
        if os.path.isfile(page_path):
            with open(page_path, encoding="utf-8") as f:
                page_html = f.read()
            if '<link rel="stylesheet" href="style.css">' not in page_html:
                blocks = re.findall(
                    r"<style\b[^>]*>(.*?)</style>", page_html, flags=re.S | re.I
                )
                if blocks:
                    css = "\n".join(blocks)
                    src_label = href + " <style>"
        if not src_label:
            if not os.path.isfile(css_path):
                bad.append(
                    "首页 %s（.%s → %s）缺少目标页样式表 %s"
                    % (href, k_cls, want, css_path)
                )
                continue
            with open(css_path, encoding="utf-8") as f:
                css = f.read()
            src_label = os.path.relpath(css_path, shell.SITE)
        css = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
        acc = re.search(r"(?<![\w-])--accent\s*:\s*([^;{}]+)(?=[;}])", css)
        got = acc.group(1).strip() if acc else "(未设置)"
        if got != want:
            bad.append(
                "首页 %s 左缘 .%s 为 %s，但内页 %s 的 --accent 为 %s"
                % (href, k_cls, want, src_label, got)
            )


def main() -> int:
    listed = shell.pages()
    bad: list[str] = []
    home_src = ""
    with open(os.path.join(shell.SITE, "assets", "search.json.gz"), "rb") as f:
        index = gzip.decompress(f.read()).decode("utf-8")
    for rel in listed:
        want = invariants(rel == shell.HOME)
        path = os.path.join(shell.SITE, rel)
        if not os.path.exists(path):
            bad.append("%s：文件不存在" % rel)
            continue
        with open(path, encoding="utf-8") as f:
            src = f.read()
        if rel == shell.HOME:
            home_src = src

        at = "../" * rel.count("/")
        for frag in want:
            probe = frag.replace("../assets/", at + "assets/")
            if probe not in src:
                bad.append("%s：与 shell.py 对不上 —— %s" % (rel, probe[:64]))

        if (
            "Destiny Data Compendium" in src
            and shell.COMPENDIUM not in src
            and rel not in ("sources/index.html", shell.HOME)
        ):
            bad.append("%s：Destiny Data Compendium 归属句被改写了" % rel)

        if not STAMP.search(src):
            bad.append('%s：缺 <span class="stamp">更新 YYYY.M.D</span>' % rel)

        if 'class="page-head"' in src and "assets/sky-page.js" not in src:
            bad.append(
                "%s：带 .page-head 却没引 assets/sky-page.js（shell.head 的 sky 参数）"
                % rel
            )
        if (
            "assets/sky-page.js" in src
            and ('<link rel="modulepreload" href="%sassets/sky-core.js">' % at)
            not in src
        ):
            bad.append(
                "%s：引了 assets/sky-page.js 却缺 sky-core.js 的 modulepreload"
                % rel
            )

        has_search = shell.has_search(src)
        if "assets/pinyin.js" in src or "assets/pinyin-match.js" in src:
            bad.append("%s：pinyin 已改为交互按需加载，不应在 HTML 中首屏硬引" % rel)
        if rel == "weapons/index.html":
            with open(os.path.join(shell.SITE, "weapons/app.js"), encoding="utf-8") as f:
                wpn_app = f.read()
            if "assets/pinyin-match.js" not in wpn_app and "ensurePinyin" not in wpn_app:
                bad.append("%s：装备库未按需加载 pinyin-match.js，武器名的拼音检索会失效" % rel)
        if rel == "calc/index.html":
            with open(os.path.join(shell.SITE, "calc/app.js"), encoding="utf-8") as f:
                calc_app = f.read()
            if "assets/pinyin-match.js" not in calc_app and "ensurePinyin" not in calc_app:
                bad.append("%s：计算器未按需加载 pinyin-match.js，条目名的拼音检索会失效" % rel)
        if rel == "tier/index.html":
            with open(os.path.join(shell.SITE, "tier/app.js"), encoding="utf-8") as f:
                tier_app = f.read()
            if "assets/pinyin-match.js" not in tier_app and "ensurePinyin" not in tier_app:
                bad.append("%s：T 级表未按需加载 pinyin-match.js，素材名的拼音检索会失效" % rel)
        if rel == "emblems/index.html":
            with open(os.path.join(shell.SITE, "emblems/app.js"), encoding="utf-8") as f:
                emblems_app = f.read()
            if "assets/pinyin-match.js" not in emblems_app and "ensurePinyin" not in emblems_app:
                bad.append("%s：名片图鉴未按需加载 pinyin-match.js，名片的拼音检索会失效" % rel)
        if "assets/app.js" in src and has_search:
            with open(os.path.join(shell.SITE, "assets/app.js"), encoding="utf-8") as f:
                app_js_src = f.read()
            if "pinyin-match.js" not in app_js_src and "ensurePinyin" not in app_js_src:
                bad.append("%s：app.js 未按需加载 pinyin-match.js，条目名的拼音检索会失效" % rel)
        if "form.js" in src:
            with open(os.path.join(shell.SITE, "builds/new/form.js"), encoding="utf-8") as f:
                form_js_src = f.read()
            if "assets/pinyin-match.js" not in form_js_src and "ensurePinyin" not in form_js_src:
                bad.append("%s：form.js 未按需加载 pinyin-match.js，候选的拼音检索会失效" % rel)

        if rel not in (shell.HOME, "builds/view/index.html") and '"%s"' % rel not in index:
            bad.append("%s：不在全站搜索索引里，跑一次 tools/build-search.py" % rel)

    if home_src:
        check_home_meta(home_src, bad)
        check_home_accents(home_src, bad)
    weight, total, sizes = check_weight()
    bad += weight

    if bad:
        print("外壳不一致：", file=sys.stderr)
        for line in bad:
            print("  " + line, file=sys.stderr)
        return 1
    print(
        "外壳一致：%d 个页面，%d 条不变片段（首页免去站头那三条），全部在搜索索引里"
        % (len(listed), len(invariants()))
    )
    print(
        "外壳三件 %.1fK / %.0fK gzip（%s）"
        % (
            total / 1024,
            SHELL_BUDGET / 1024,
            "，".join(
                "%s %.1fK" % (os.path.basename(r), n / 1024) for r, n in sizes.items()
            ),
        )
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
