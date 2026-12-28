#!/usr/bin/env python3
"""排版、CSS 有效性与产出结构的闸门。

T1／T2 只看样式表。T3 在 shell.emit() 落盘前验刚写出的那一份 HTML；
本脚本只补手写页（首页、编辑台）——生成器是唯一作者，不必事后全站回溯。

  T1 中文不吃拉丁字距  字距超过 .2em 的规则，主语 class 必须是拉丁专名（现只放行 .en）。
  T2 background 简写    非末层不许写颜色，整条声明否则作废。
  T3 产出的结构        开闭配对、开标签被复制一份时冒出的坏属性。生成页走 emit()。
  T4 整数阶梯与残留    禁小数像素字号、已退役的 --font-read，以及页面无 .gen 表时残留的 .gen 选择器。
  T5 资料页正文通栏    资料页正文块不许加窄 max-width，行宽统一跟 --wrap 走。
  T6 版心两档白名单    页面样式表的 --wrap 只允许 var(--wrap-std) / var(--wrap-wide)（1060px / 1400px）。
  T7 :root 变量闭合    site.css :root 非 --c-* / --g-* 变量须在 site/ 内至少被 var() 引用一次。
  T8 令牌字面量棘轮    禁已收编裸色字面量；cubic-bezier / z-index>=10 / blur(px) 仅降不升。
  T9 间距 4px 标尺    margin/padding/gap/scroll-margin/--gutter 的 px 值须为 0、-1px、±2px 或 4 的倍数。

用法：python3 tools/check_type.py    改样式或改首页之后跑一次，已接进 npm run build。
"""

import os
import re
import sys

from markup import check_html
import shell

CAP_EM = 0.2
LATIN = frozenset({"en"})


def read(rel: str) -> str:
    with open(os.path.join(shell.SITE, rel), encoding="utf-8") as f:
        return f.read()


def css_files() -> list[str]:
    """全站样式表。现扫，不维护清单。"""
    out = []
    for base, dirs, names in os.walk(shell.SITE):
        dirs[:] = [d for d in dirs if not d.startswith((".", "icons"))]
        for n in names:
            if n.endswith(".css"):
                out.append(os.path.relpath(os.path.join(base, n), shell.SITE))
    return sorted(out)


def handwritten() -> list[str]:
    """不经 emit() 的 HTML：首页、404、光尘商店与编辑台手写。"""
    out = ["index.html", "404.html", "eververse/index.html"]
    admin = os.path.join(shell.SITE, "admin")
    if os.path.isdir(admin):
        for n in os.listdir(admin):
            if n.endswith(".html"):
                out.append(os.path.join("admin", n).replace("\\", "/"))
    return sorted(out)


STYLE_BLOCK = re.compile(r"<style\b[^>]*>(.*?)</style>", re.S | re.I)


def inline_styles() -> list[tuple[str, str]]:
    """全站 HTML 内联 <style> 块：[(相对路径 + ' <style>', css 文本)]。"""
    out: list[tuple[str, str]] = []
    for rel in sorted(set(shell.pages()) | set(handwritten())):
        full = os.path.join(shell.SITE, rel)
        if not os.path.isfile(full):
            continue
        blocks = STYLE_BLOCK.findall(read(rel))
        if blocks:
            out.append((rel + " <style>", "\n".join(blocks)))
    return out


def css_sources() -> list[tuple[str, str]]:
    """外链 .css 样式表 + 页面内联 <style> 块，供 T1/T2/T4/T5/T6 统一扫描。"""
    return [(rel, read(rel)) for rel in css_files()] + inline_styles()


def strip_comments(css: str) -> str:
    return re.sub(r"/\*.*?\*/", "", css, flags=re.S)


def wide_tracking(css: str) -> list[tuple[str, str, float]]:
    """(选择器, 主语 class, 字距) —— 字距超过封顶的那些规则。

    **主语取选择器最后一个 class**：`.block > .sect-label` 施加在 .sect-label 上，
    前面那些是限定条件。"""
    out = []
    for m in re.finditer(r"([^{}]+)\{([^{}]*)\}", strip_comments(css)):
        hit = re.search(r"letter-spacing:\s*(\.\d+|\d+(?:\.\d+)?)em", m.group(2))
        if not hit:
            continue
        em = float(hit.group(1))
        if em <= CAP_EM:
            continue
        for sel in m.group(1).split(","):
            names = re.findall(r"\.([\w-]+)", sel)
            if names:
                out.append((sel.strip(), names[-1], em))
    return out


def check_tracking(bad: list[str]) -> int:
    n = 0
    for rel, css in css_sources():
        for sel, cls, em in wide_tracking(css):
            if cls in LATIN:
                continue
            n += 1
            bad.append("T1 %s:%s 字距 %.2fem 超过 %.2fem 封顶" % (rel, sel, em, CAP_EM))
    return n


COLOR = re.compile(
    r"^(#[0-9a-fA-F]{3,8}|(rgb|rgba|hsl|hsla|color-mix)\(|"
    r"transparent$|currentcolor$|white$|black$)",
    re.I,
)


def root_colors(site: str) -> set[str]:
    """`:root` 里取值是颜色的那些变量名。判据只看右值长什么样，不硬编名单。"""
    block = re.search(r":root\s*\{(.*?)\n\}", strip_comments(site), re.S)
    out = set()
    for name, val in re.findall(
        r"--([\w-]+):\s*([^;]+);", block.group(1) if block else ""
    ):
        if COLOR.match(val.strip()):
            out.add(name)
    for _ in range(3):
        for name, val in re.findall(
            r"--([\w-]+):\s*var\(--([\w-]+)\)", block.group(1) if block else ""
        ):
            if val in out:
                out.add(name)
    return out


def layers(value: str) -> list[str]:
    """按顶层逗号切图层。括号里的逗号是 gradient 自己的参数，不切。"""
    out, depth, cur = [], 0, ""
    for ch in value:
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
        if ch == "," and depth == 0:
            out.append(cur.strip())
            cur = ""
        else:
            cur += ch
    out.append(cur.strip())
    return out


def nested_has(css: str) -> list[str]:
    """选择器里 `:has()` 套 `:has()`：CSS Selectors 4 禁套，整条规则静默作废且不报错。"""
    out = []
    for m in re.finditer(r"([^{}]+)\{[^{}]*\}", strip_comments(css)):
        for sel in m.group(1).split(","):
            s = sel.strip()
            i, depth, has_at = 0, 0, []
            while i < len(s):
                if s.startswith(":has(", i):
                    if has_at:
                        out.append(s)
                        break
                    depth += 1
                    has_at.append(depth)
                    i += 5
                    continue
                if s[i] == "(":
                    depth += 1
                elif s[i] == ")":
                    if has_at and has_at[-1] == depth:
                        has_at.pop()
                    depth = max(0, depth - 1)
                i += 1
    return out


def check_background(bad: list[str], colors: set[str]) -> int:
    n = 0
    for rel, css in css_sources():
        text = strip_comments(css)
        for sel in nested_has(text):
            n += 1
            bad.append(
                "T2 %s：选择器 %s 在 :has() 里又套了 :has()，整条规则静默作废"
                % (rel, sel)
            )
        for m in re.finditer(r"(?<![\w-])background:\s*([^;{}]+);", text):
            parts = layers(m.group(1))
            if len(parts) < 2:
                continue
            for layer in parts[:-1]:
                var = re.fullmatch(r"var\(--([\w-]+)\)", layer)
                if COLOR.match(layer) or (var and var.group(1) in colors):
                    n += 1
                    bad.append(
                        "T2 %s：background 简写的非末层写了颜色（%s），"
                        "整条声明作废、回落 transparent。"
                        "要叠一层纯色写成 linear-gradient(<色>, <色>)" % (rel, layer)
                    )
                    break
    return n


def check_shape(bad: list[str]) -> int:
    n = 0
    for rel in handwritten():
        for line in check_html(read(rel), rel):
            n += 1
            bad.append("T3 %s：%s" % (rel, line))
    return n


FRAC_FONT = re.compile(r"(?<![\w-])font(?:-size)?\s*:\s*[^;{}]*?\b(\d+\.\d+px)\b")
INT_FONT_SIZE = re.compile(r"(?<![\w-])font-size\s*:\s*(\d+)px\b")
FONT_SHORT = re.compile(r"(?<![\w-])font\s*:\s*([^;{}]+)")
SHORT_PX = re.compile(r"(?<![/\d.])(\d+)px\b")
ALLOWED_FONT_PX = frozenset({0, 12, 13, 14, 16, 20})
DISPLAY_FONT_MIN_PX = 28


def fractional_font_sizes(css: str) -> list[str]:
    """font-size 或 font 简写里出现的小数像素字号（如 12.5px）。"""
    return [m.group(1) for m in FRAC_FONT.finditer(strip_comments(css))]


def out_of_scale_font_sizes(css: str) -> list[str]:
    """全站样式表里不在五档整数字阶（12/13/14/16/20px，展示级 >= 28px）内的 font-size 与 font 简写字号。"""
    plain = strip_comments(css)
    bad = []
    for m in INT_FONT_SIZE.finditer(plain):
        px = int(m.group(1))
        if px not in ALLOWED_FONT_PX and px < DISPLAY_FONT_MIN_PX:
            bad.append(m.group(1) + "px")
    for m in FONT_SHORT.finditer(plain):
        hit = SHORT_PX.search(m.group(1))
        if hit:
            px = int(hit.group(1))
            if px not in ALLOWED_FONT_PX and px < DISPLAY_FONT_MIN_PX:
                bad.append(hit.group(1) + "px")
    return bad


def check_tokens(bad: list[str]) -> int:
    n = 0
    for rel, css in css_sources():
        text = strip_comments(css)
        for px in fractional_font_sizes(text):
            n += 1
            bad.append("T4 %s：字号 %s 带小数像素，应归入整数字号阶梯" % (rel, px))
        for px in out_of_scale_font_sizes(text):
            n += 1
            bad.append(
                "T4 %s：字号 %s 不在五档整数字阶（12/13/14/16/20px，展示级 >= 28px）内"
                % (rel, px)
            )
        if "--font-read" in text:
            n += 1
            bad.append("T4 %s：引用了已退役的 --font-read，请改用 --font-body" % rel)
        if re.search(r"--fs-(?:xs|sm|md|lg|xl|2xl)\b", text):
            n += 1
            bad.append("T4 %s：引用了已退役的 --fs-*，请直接写五档整数字号" % rel)
        if rel != "assets/site.css" and re.search(r"\.gen\b", text):
            html_rel = (
                rel[: -len(" <style>")]
                if rel.endswith(" <style>")
                else os.path.join(os.path.dirname(rel), "index.html")
            )
            html_path = os.path.join(shell.SITE, html_rel)
            if os.path.isfile(html_path):
                html = read(html_rel)
                if 'class="gen"' not in html and 'class="gen ' not in html:
                    n += 1
                    bad.append(
                        'T4 %s：对应页面无 <table class="gen">，样式表仍残留 .gen 规则'
                        % rel
                    )
    return n


PROSE_TARGET = re.compile(
    r"(?:^|[\s>+~])(?:"
    r"\.block\b[^,]*?(?:[\s>+~](?:p|ul|ol|dl|\.note)\b)"
    r"|(?:dl)?\.rules(?:\s+dd)?"
    r"|\.page-note"
    r"|\.lede"
    r"|(?:p)?\.formula"
    r")(?=$|[\s>+~:.\[])"
)


def split_selectors(header: str) -> list[str]:
    """按括号外的顶层逗号切选择器组（:is(a, b) 里的逗号不切）。"""
    out, depth, cur = [], 0, ""
    for ch in header:
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth = max(0, depth - 1)
        if ch == "," and depth == 0:
            if cur.strip():
                out.append(cur.strip())
            cur = ""
        else:
            cur += ch
    if cur.strip():
        out.append(cur.strip())
    return out


def narrow_prose_widths(css: str) -> list[tuple[str, str]]:
    """返回对资料页正文块施加窄 max-width 的 (选择器, 取值)。"""
    out = []
    for m in re.finditer(r"([^{}]+)\{([^{}]*)\}", strip_comments(css)):
        hits = re.findall(r"(?<![\w-])max-width\s*:\s*([^;{}]+)", m.group(2))
        if not hits:
            continue
        val = hits[-1].strip()
        if val in ("none", "100%") or "--wrap" in val:
            continue
        for sel in split_selectors(m.group(1)):
            if PROSE_TARGET.search(sel):
                out.append((sel, val))
    return out


def check_prose_width(bad: list[str]) -> int:
    n = 0
    for rel, css in css_sources():
        if rel.startswith(("assets/", "admin/", "builds/", "weapons/", "eververse/", "calc/")):
            continue
        for sel, val in narrow_prose_widths(css):
            n += 1
            bad.append(
                "T5 %s：%s 写了 max-width: %s，资料页正文应跟 --wrap 通栏对齐"
                % (rel, sel, val)
            )
    return n


ALLOWED_WRAPS = frozenset({"var(--wrap-std)", "var(--wrap-wide)", "1060px", "1400px"})


def invalid_wrap_values(css: str) -> list[str]:
    """返回不在两档白名单内的 --wrap 取值（含省略尾分号的末条声明）。"""
    out = []
    for m in re.finditer(r"(?<![\w-])--wrap\s*:\s*([^;{}]+)(?=[;}])", strip_comments(css)):
        val = m.group(1).strip()
        if val not in ALLOWED_WRAPS:
            out.append(val)
    return out


def check_wrap_tiers(bad: list[str]) -> int:
    n = 0
    for rel, css in css_sources():
        if rel == "assets/site.css":
            continue
        for val in invalid_wrap_values(css):
            n += 1
            bad.append(
                "T6 %s：--wrap: %s 不在两档白名单内（只允许 var(--wrap-std) / var(--wrap-wide)）"
                % (rel, val)
            )
    return n


_JS_REGEX_KEYWORDS = frozenset({
    "return",
    "throw",
    "case",
    "delete",
    "void",
    "typeof",
    "yield",
    "await",
    "in",
    "instanceof",
    "new",
    "of",
    "else",
    "do",
})
_VAR_REF_RE = re.compile(r"var\(\s*(--[\w-]+)(?=[,\s)])")
_ROOT_DECL_RE = re.compile(r"(--[\w-]+)\s*:\s*([^;}]+)(?=[;}])")


def _strip_js_comments(src: str) -> str:
    out: list[str] = []
    n = len(src)
    i = 0
    mode = "code"
    quote = ""
    tpl_depths: list[int] = []
    prev_kind = "start"

    while i < n:
        ch = src[i]
        nxt = src[i + 1] if i + 1 < n else ""

        if mode == "str":
            out.append(ch)
            if ch == "\\" and i + 1 < n:
                out.append(nxt)
                i += 2
                continue
            if ch == quote or ch == "\n":
                mode = "code"
                prev_kind = "val"
            i += 1
            continue

        if mode == "tpl":
            if ch == "\\" and i + 1 < n:
                out.append(ch)
                out.append(nxt)
                i += 2
                continue
            if ch == "$" and nxt == "{":
                out.append("${")
                tpl_depths.append(0)
                mode = "code"
                prev_kind = "op"
                i += 2
                continue
            out.append(ch)
            if ch == "`":
                mode = "code"
                prev_kind = "val"
            i += 1
            continue

        if ch in (" ", "\t", "\r", "\n", "\f", "\v"):
            out.append(ch)
            i += 1
            continue

        if ch == "/" and nxt == "/":
            i += 2
            while i < n and src[i] != "\n":
                i += 1
            continue

        if ch == "/" and nxt == "*":
            end = src.find("*/", i + 2)
            out.append(" ")
            i = n if end == -1 else end + 2
            continue

        if ch in ("'", '"'):
            quote = ch
            mode = "str"
            out.append(ch)
            i += 1
            continue

        if ch == "`":
            mode = "tpl"
            out.append(ch)
            i += 1
            continue

        if ch == "/" and prev_kind in ("start", "op", "kw"):
            j = i + 1
            in_class = False
            while j < n:
                rc = src[j]
                if rc == "\\" and j + 1 < n:
                    j += 2
                    continue
                if rc == "[":
                    in_class = True
                elif rc == "]":
                    in_class = False
                elif rc == "/" and not in_class:
                    j += 1
                    break
                elif rc == "\n":
                    break
                j += 1
            out.append(src[i:j])
            i = j
            prev_kind = "val"
            continue

        if tpl_depths:
            if ch == "{":
                tpl_depths[-1] += 1
            elif ch == "}":
                if tpl_depths[-1] == 0:
                    tpl_depths.pop()
                    out.append(ch)
                    mode = "tpl"
                    i += 1
                    continue
                tpl_depths[-1] -= 1

        if ch in "+-" and nxt == ch:
            out.append(ch + nxt)
            i += 2
            prev_kind = "val"
            continue

        if ch.isalpha() or ch in ("_", "$"):
            j = i + 1
            while j < n and (src[j].isalnum() or src[j] in ("_", "$")):
                j += 1
            word = src[i:j]
            out.append(word)
            prev_kind = "kw" if word in _JS_REGEX_KEYWORDS else "val"
            i = j
            continue

        if ch.isdigit():
            j = i + 1
            while j < n and (src[j].isalnum() or src[j] in ("_", ".")):
                j += 1
            out.append(src[i:j])
            prev_kind = "val"
            i = j
            continue

        out.append(ch)
        prev_kind = "val" if ch in (")", "]") else "op"
        i += 1

    return "".join(out)


def root_block(site_css: str) -> re.Match[str] | None:
    return re.search(r":root\s*\{(.*?)\n\}", strip_comments(site_css), re.S)


def site_text_corpus(*, exclude_site_root: bool = False) -> str:
    parts: list[str] = []
    for base, dirs, names in os.walk(shell.SITE):
        dirs[:] = [
            d for d in dirs if not d.startswith(".") and d not in ("icons", "packs", "rec")
        ]
        for name in names:
            if name.endswith((".css", ".js", ".html")):
                rel = os.path.relpath(os.path.join(base, name), shell.SITE)
                text = read(rel)
                if name.endswith(".css"):
                    text = strip_comments(text)
                    if exclude_site_root and rel.replace("\\", "/") == "assets/site.css":
                        m = root_block(text)
                        if m:
                            text = text[: m.start()] + text[m.end() :]
                elif name.endswith(".html"):
                    text = re.sub(r"<!--.*?-->", "", text, flags=re.S)
                else:
                    text = _strip_js_comments(text)
                parts.append(text)
    return "\n".join(parts)


def check_root_token_closure(bad: list[str]) -> int:
    m = root_block(read("assets/site.css"))
    if not m:
        bad.append("T7 assets/site.css：未找到 :root 块")
        return 1
    edges: dict[str, set[str]] = {}
    for tok, val in _ROOT_DECL_RE.findall(m.group(1)):
        edges.setdefault(tok, set()).update(_VAR_REF_RE.findall(val))
    checked = [
        t for t in edges if not t.startswith("--c-") and not re.match(r"^--g-\d+$", t)
    ]
    corpus = site_text_corpus(exclude_site_root=True)
    reachable = set(_VAR_REF_RE.findall(corpus))
    queue = list(reachable)
    while queue:
        cur = queue.pop()
        for dep in edges.get(cur, ()):
            if dep not in reachable:
                reachable.add(dep)
                queue.append(dep)
    n = 0
    for tok in checked:
        if tok not in reachable:
            n += 1
            bad.append(
                "T7 assets/site.css：%s 在 site/（排除 icons/packs/rec 及 :root 内部死链）内无可达 var() 引用，请复用或删除"
                % tok
            )
    return n


BANNED_HEX_REPLACEMENTS = {
    "#080a10": "var(--surf-well)",
    "#f5f2ea": "var(--bone)",
    "#f8f6ef": "var(--bone)",
    "#f3efe5": "var(--bone)",
    "#dfd9ca": "var(--bone)",
}
BANNED_HEX_RE = re.compile(
    r"#(?:080a10|f5f2ea|f8f6ef|f3efe5|dfd9ca)\b",
    re.I,
)
CUBIC_BEZIER_RE = re.compile(r"cubic-bezier\(")
Z_GE10_RE = re.compile(r"(?<![\w-])z-index\s*:\s*([1-9]\d+)\b")
BLUR_PX_RE = re.compile(r"backdrop-filter\s*:\s*[^;{}]*blur\(\s*\d+(?:\.\d+)?px\s*\)")

LEGACY_CUBIC_BEZIER_MAX = 17
LEGACY_Z_GE10_MAX = 15
LEGACY_BLUR_PX_MAX = 1


def check_token_literals(bad: list[str]) -> int:
    n = 0
    cb_hits: list[str] = []
    z_hits: list[str] = []
    blur_hits: list[str] = []
    for rel, css in css_sources():
        text = strip_comments(css)
        if rel == "assets/site.css":
            m = root_block(text)
            if m:
                text = text[: m.start()] + text[m.end() :]
        for hit in BANNED_HEX_RE.finditer(text):
            raw = hit.group(0).lower()
            n += 1
            bad.append(
                "T8 %s：禁用裸色 %s，请改用 %s"
                % (rel, raw, BANNED_HEX_REPLACEMENTS[raw])
            )
        cb_hits.extend(rel for _ in CUBIC_BEZIER_RE.finditer(text))
        z_hits.extend("%s:%s" % (rel, h.group(1)) for h in Z_GE10_RE.finditer(text))
        blur_hits.extend(rel for _ in BLUR_PX_RE.finditer(text))
    if len(cb_hits) > LEGACY_CUBIC_BEZIER_MAX:
        n += 1
        bad.append(
            "T8 cubic-bezier() 字面量 %d 超过棘轮上限 %d（请改用 var(--ease-silk) / var(--ease-out)）"
            % (len(cb_hits), LEGACY_CUBIC_BEZIER_MAX)
        )
    if len(z_hits) > LEGACY_Z_GE10_MAX:
        n += 1
        bad.append(
            "T8 z-index>=10 字面量 %d 超过棘轮上限 %d（请改用 var(--z-*)）"
            % (len(z_hits), LEGACY_Z_GE10_MAX)
        )
    if len(blur_hits) > LEGACY_BLUR_PX_MAX:
        n += 1
        bad.append(
            "T8 backdrop-filter: blur(<N>px) 字面量 %d 超过棘轮上限 %d（请改用 var(--blur-bar) / var(--blur-dlg)）"
            % (len(blur_hits), LEGACY_BLUR_PX_MAX)
        )
    return n


SPACING_PROP_RE = re.compile(
    r"(?<![\w-])("
    r"(?:scroll-)?margin(?:-(?:top|right|bottom|left|inline|block|inline-start|inline-end|block-start|block-end))?"
    r"|padding(?:-(?:top|right|bottom|left|inline|block|inline-start|inline-end|block-start|block-end))?"
    r"|(?:row-|column-)?gap"
    r"|--gutter"
    r"|--npv-[\w-]*(?:gap|pad)"
    r")\s*:\s*([^;{}]+)"
)
SPACING_PX_RE = re.compile(r"(-?\d+(?:\.\d+)?)px\b")
CSS_COMMENT_RE = re.compile(r"/\*.*?\*/", re.S)
ALLOWED_MICRO_SPACINGS = frozenset({0.0, -1.0, 2.0, -2.0})


def off_grid_spacings(css: str) -> list[tuple[int, str, str, list[str]]]:
    """返回不在 {0, -1, ±2} ∪ 4k（px）内的间距声明。"""
    comment_spans = [m.span() for m in CSS_COMMENT_RE.finditer(css)]

    def in_comment(pos: int) -> bool:
        for s, e in comment_spans:
            if s <= pos < e:
                return True
            if s > pos:
                break
        return False

    out: list[tuple[int, str, str, list[str]]] = []
    for m in SPACING_PROP_RE.finditer(css):
        if in_comment(m.start()):
            continue
        ln = css.count("\n", 0, m.start()) + 1
        val = CSS_COMMENT_RE.sub("", m.group(2)).strip()
        bad_px: list[str] = []
        for pm in SPACING_PX_RE.finditer(val):
            v = float(pm.group(1))
            if v not in ALLOWED_MICRO_SPACINGS and abs(v) % 4 != 0:
                bad_px.append(pm.group(0))
        if bad_px:
            out.append((ln, m.group(1), val, bad_px))
    return out


def check_spacing_grid(bad: list[str]) -> int:
    n = 0
    for rel, css in css_sources():
        for ln, prop, val, bad_px in off_grid_spacings(css):
            n += 1
            bad.append(
                "T9 %s:%d：%s: %s 含非标尺间距（%s）；仅允许 0、-1px、±2px 或 4 的倍数"
                % (rel, ln, prop, val, ", ".join(bad_px))
            )
    return n


def main() -> int:
    bad: list[str] = []
    n1 = check_tracking(bad)
    n2 = check_background(bad, root_colors(read("assets/site.css")))
    n3 = check_shape(bad)
    n4 = check_tokens(bad)
    n5 = check_prose_width(bad)
    n6 = check_wrap_tiers(bad)
    n7 = check_root_token_closure(bad)
    n8 = check_token_literals(bad)
    n9 = check_spacing_grid(bad)
    if bad:
        print("排版与结构不一致：", file=sys.stderr)
        for line in bad:
            print("  " + line, file=sys.stderr)
        return 1
    print(
        "排版与结构一致：%d 份样式表，手写 %d 页（字距 %d、简写 %d、结构 %d、阶梯 %d、通栏 %d、版心 %d、闭合 %d、棘轮 %d、间距 %d）"
        % (len(css_files()), len(handwritten()), n1, n2, n3, n4, n5, n6, n7, n8, n9)
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
