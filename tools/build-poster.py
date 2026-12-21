#!/usr/bin/env python3
"""构建公告图生成器（site/poster/）：生成标准外壳页。"""

from __future__ import annotations

import os

import io_util
import markup
import shell

OUT_DIR = os.path.join(shell.SITE, "poster")
PAGE_TITLE = "公告图生成器 · Starside"
PAGE_DESC = (
    "Starside 风格 Markdown 公告图生成工具：粘贴 Markdown 实时排版，"
    "支持卡片/简报/海报三套版式、站内语义着色、贴图与高清 2× PNG 导出。"
)
STAMP = "2026.12.10"


def render_html() -> str:
    head = shell.head(PAGE_TITLE, PAGE_DESC, sky=True, sheets=["style.css"]).replace(
        "</head>", '<script src="app.js" defer></script>\n</head>', 1
    )
    page_head = '<header class="page-head" data-sky-end=".ps-bar">\n<h1>公告图生成器</h1>\n</header>\n'
    main = (
        '<main id="poster-app" class="ps-app">\n'
        '<section id="poster-workspace" aria-label="公告图工作区">\n'
        '<noscript><div class="tool-empty"><p>公告图生成器需启用 JavaScript 运行。</p></div></noscript>\n'
        "</section>\n</main>\n"
    )
    return "\n".join([head, shell.nav("公告图生成器"), page_head, main, shell.foot(STAMP, "")])


def build(outdir: str = OUT_DIR) -> None:
    page_html = render_html()
    markup.assert_shape(page_html, "poster/index.html")
    os.makedirs(outdir, exist_ok=True)
    io_util.atomic_write(os.path.join(outdir, "index.html"), page_html)
    print("poster/index.html —— %.1f KB" % (len(page_html.encode("utf-8")) / 1024))


def main() -> None:
    build()


if __name__ == "__main__":
    main()
