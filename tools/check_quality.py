#!/usr/bin/env python3
"""离线回归：部署闸门、审核删除三方比、配装生成生命周期、军械库与 DDC 上游快照。

python3 tools/check_quality.py
只用标准库；真实入口搭配内存 API/命令替身，全部写入独占 TemporaryDirectory。
不读取令牌、不连接网络。生成器只替换资料词表来源，渲染与落盘走实码。
子进程只有 node，用来把浏览器与云函数那几份 JS 拿来与 Python 逐值比：军械库的属性
函数对 facts.shown()、云函数的 canon() 对 facts.canon()、builds/source.js 对 split_set()。
"""

import base64
import collections
from concurrent.futures import ThreadPoolExecutor
import copy
from email.message import Message
import gzip
import importlib.util
import io
import json
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from contextlib import ExitStack, redirect_stderr, redirect_stdout
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import urllib.error
import urllib.request

import check_terms
import check_type
import ddc
import authored
import facts
import io_util
import items
import markup
import resolve
import rows
import migrate
import shell

sys.dont_write_bytecode = True
TOOLS = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))


def load(name, filename):
    spec = importlib.util.spec_from_file_location(name, TOOLS / filename)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


build_terms = load("quality_build_terms", "build-terms.py")
deploy = load("quality_deploy", "deploy.py")
sync = load("quality_sync", "sync.py")
build = load("quality_build", "convert-build.py")
doc = load("quality_doc", "convert-doc.py")
weapons = load("quality_weapons", "build-weapons.py")
build_home = load("quality_build_home", "build-home.py")
editorial_mod = load("quality_editorial", "editorial.py")


def forbidden(*args, **kwargs):
    raise AssertionError("离线回归触发了未声明的外部动作：%r %r" % (args, kwargs))


class Isolated(unittest.TestCase):
    def setUp(self):
        self.stack = ExitStack()
        self.addCleanup(self.stack.close)
        self.root = Path(
            self.stack.enter_context(
                tempfile.TemporaryDirectory(prefix="starside-quality-")
            )
        ).resolve()
        self.output = io.StringIO()
        self.stack.enter_context(redirect_stdout(self.output))
        self.stack.enter_context(patch.object(socket.socket, "connect", forbidden))
        self.stack.enter_context(patch.object(urllib.request, "urlopen", forbidden))
        self.stack.enter_context(patch.object(subprocess, "run", forbidden))
        self.stack.enter_context(patch.object(sync, "token", forbidden))

    def replace(self, obj, name, value):
        return self.stack.enter_context(patch.object(obj, name, value))

    def file(self, path, text):
        dest = self.root / path
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(text, encoding="utf-8")
        return dest

    def exits(self, call):
        with self.assertRaises(SystemExit) as caught:
            call()
        self.assertNotIn(caught.exception.code, (0, None))
        return str(caught.exception.code)


class Entrypoints(Isolated):
    def test_help_and_invalid_options_have_no_side_effects(self):
        search = load("quality_search", "build-search.py")
        terms = load("quality_terms", "build-terms.py")
        wpn = load("quality_weapons_cli", "build-weapons.py")
        self.replace(deploy, "ROOT", self.root)
        self.replace(deploy, "git", forbidden)
        self.replace(search.shell, "pages", forbidden)
        self.replace(terms, "build_gz", forbidden)
        self.replace(wpn, "build", forbidden)
        for module, cases in (
            (
                deploy,
                [
                    ("--help", 0),
                    ("--dryrun", 2),
                    ("--all --pruen", 2),
                    ("--check --all", 2),
                    ("--prune", 2),
                    ("--dry", 2),
                    ("extra", 2),
                ],
            ),
            (search, [("--help", 0), ("--dry-run", 2)]),
            (terms, [("--help", 0), ("--dry-run", 2)]),
            (wpn, [("--help", 0), ("--dry-run", 2), ("extra", 2)]),
        ):
            sentinel = self.file("output.json.gz", "unchanged")
            before = sentinel.stat().st_mtime_ns
            if hasattr(module, "OUT_GZ"):
                self.replace(module, "OUT_GZ", str(sentinel))
            for args, code in cases:
                with self.subTest(module=module.__name__, args=args):
                    self.replace(sys, "argv", [module.__name__, *args.split()])
                    with (
                        redirect_stderr(io.StringIO()),
                        self.assertRaises(SystemExit) as caught,
                    ):
                        module.main()
                    self.assertEqual(caught.exception.code, code)
                    self.assertEqual(sentinel.read_text(), "unchanged")
                    self.assertEqual(sentinel.stat().st_mtime_ns, before)


class ExcelSafety(Isolated):
    def test_preflight_never_requires_third_party_imports(self):
        import builtins

        original = builtins.__import__

        def guarded(name, *args, **kw):
            if name.startswith(("openpyxl", "PIL")):
                raise AssertionError("preflight imported " + name)
            return original(name, *args, **kw)

        self.replace(builtins, "__import__", guarded)
        excel = load("quality_excel", "json2xlsx.py")
        with self.assertRaises(SystemExit) as caught:
            excel.main(["json2xlsx.py", "--help"])
        self.assertEqual(caught.exception.code, 0)
        src = self.file("sheet.json", '{"rows":[]}')
        out = self.file("sheet.xlsx", "human work")
        hard = self.root / "hard.xlsx"
        os.link(src, hard)
        link = self.root / "link.xlsx"
        link.symlink_to(src)
        for dest, force in (
            (out, False),
            (src, False),
            (src, True),
            (hard, True),
            (link, True),
            (self.root, True),
            (self.root / "missing/out.xlsx", False),
        ):
            with self.subTest(dest=dest, force=force), redirect_stderr(io.StringIO()):
                self.exits(
                    lambda: excel.main(
                        [
                            "json2xlsx.py",
                            str(src),
                            str(dest),
                            *(["--force"] if force else []),
                        ]
                    )
                )
                self.assertEqual(src.read_text(), '{"rows":[]}')
                self.assertEqual(out.read_text(), "human work")


class DDCSnapshots(Isolated):
    """直接解析小型上游 HTML；对账只走注入的传输与独占目录，不访问 Google。"""

    CATALOGUE = """<script>
      items.push({name: "Solar", pageUrl: "/htmlview/sheet?gid=10", gid: "10"});
      items.push({name: "OLD Solar", pageUrl: "/htmlview/sheet?gid=20", gid: "20"});
      items.push({name: "Landing", pageUrl: "/htmlview/sheet?gid=2", gid: "2"});
    </script>"""
    NEXT_CATALOGUE = """<script>
      items.push({name: "Arc", pageUrl: "/htmlview/sheet?gid=30", gid: "30"});
      items.push({name: "Solar", pageUrl: "/htmlview/sheet?gid=10", gid: "10"});
      items.push({name: "Landing", pageUrl: "/htmlview/sheet?gid=2", gid: "2"});
    </script>"""
    LANDING = '<table class="waffle"><tr><th>1</th><td>DDC</td></tr></table>'
    SOLAR = '<table class="waffle"><tr><th>1</th><td>Scorch 40</td></tr></table>'
    OLD = '<table class="waffle"><tr><th>1</th><td>Old rule 12</td></tr></table>'
    ARC = '<table class="waffle"><tr><th>1</th><td>Jolt 25</td></tr></table>'

    def transport(self, *, newer=False, broken=None):
        pages = {
            ddc.BOOK + "/htmlview": self.NEXT_CATALOGUE if newer else self.CATALOGUE,
            ddc.BOOK + "/htmlview/sheet?headers=true&gid=2": self.LANDING,
            ddc.BOOK + "/htmlview/sheet?headers=true&gid=10": self.SOLAR.replace(
                "40", "45"
            )
            if newer
            else self.SOLAR,
            ddc.BOOK + "/htmlview/sheet?headers=true&gid=20": self.OLD
            if broken is None
            else broken,
            ddc.BOOK + "/htmlview/sheet?headers=true&gid=30": self.ARC,
        }

        def fetch(url):
            page = pages[url]
            if isinstance(page, Exception):
                raise page
            return page

        return fetch

    def baseline(self):
        self.file(
            "index.json",
            json.dumps(
                {
                    "format": 1,
                    "spreadsheet": ddc.BOOK,
                    "sheets": [
                        {"gid": "2", "name": "Landing"},
                        {"gid": "10", "name": "Solar"},
                        {"gid": "20", "name": "OLD Solar"},
                    ],
                },
                ensure_ascii=False,
            )
            + "\n",
        )
        self.file("2.json", '[[["DDC"]]]\n')
        self.file("10.json", '[[["Scorch 40"]]]\n')
        self.file("20.json", '[[["Old rule 12"]]]\n')
        self.file("999.json", '{"human": "not catalog-owned"}\n')
        self.file("notes.txt", "Keep my notes.\n")

    def baseline_bytes(self):
        return {
            p.relative_to(self.root): p.read_bytes()
            for p in self.root.rglob("*")
            if p.is_file()
        }

    def test_catalogue_discovers_landing_old_and_numeric_order(self):
        self.assertEqual(
            ddc.catalog(self.CATALOGUE),
            [
                {"gid": "2", "name": "Landing"},
                {"gid": "10", "name": "Solar"},
                {"gid": "20", "name": "OLD Solar"},
            ],
        )
        escaped = r"""<script>items.push({name: "OLD \"Solar\" \u706b",
          pageUrl: "/htmlview/sheet?gid=7", gid: "7"});</script>"""
        self.assertEqual(ddc.catalog(escaped), [{"gid": "7", "name": 'OLD "Solar" 火'}])

    def test_invalid_catalogues_are_not_empty_successes(self):
        for source in (
            "<html>Sign in</html>",
            '<script>items.push({name: "Solar", pageUrl: "/", gid: "bad"});</script>',
            self.CATALOGUE + self.CATALOGUE,
        ):
            with self.subTest(source=source), self.assertRaises(Exception):
                ddc.catalog(source)

    def test_outer_sheet_wrapper_preserves_catalyst_and_mode_styles(self):
        source = """<html><head><style>
          .ritz .waffle .s13 {font-weight:bold;color:#ffd966;font-size:10pt;}
          .ritz .waffle .s2 {color:#ea9999;font-size:10pt;}
          </style></head><body><div class="ritz"><table class="waffle"><tr>
          <td class="s13"><span style="font-weight:normal;font-style:italic">↑Funeral Pyre</span></td>
          <td class="s2">[PVP-Specific]</td>
          <td class="s13">Catalyst</td>
          </tr></table></div></body></html>"""
        self.assertEqual(
            ddc.sheet(source),
            [
                [
                    ['<span style="color:#ffd966"><i>↑Funeral Pyre</i></span>'],
                    ['<span style="color:#ea9999">[PVP-Specific]</span>'],
                    ['<span style="color:#ffd966"><b>Catalyst</b></span>'],
                ]
            ],
        )
        outside = """<style>.ritz .waffle td {color:#ea9999}</style>
          <div class="ritz"></div><table class="waffle"><tr><td>Shared rule</td></tr></table>"""
        self.assertEqual(ddc.sheet(outside), [[["Shared rule"]]])

    def test_eight_digit_foreground_colour_keeps_alpha(self):
        source = """<table class="waffle"><tr>
          <td><span style="color:#ffd5a6bd">Legacy perk 20%</span></td>
          </tr></table>"""
        self.assertEqual(
            ddc.sheet(source),
            [
                [
                    ['<span style="color:#ffd5a6bd">Legacy perk 20%</span>'],
                ]
            ],
        )

    def test_pve_cell_color_and_pvp_inline_override_survive(self):
        source = """<style>.waffle .s17 {color:#a4c2f4;font-size:10pt;}
          .waffle .s18 {color:#ea9999;font-size:10pt;}</style>
          <table class="waffle"><tr><th>105</th>
          <td class="s17">PvE 40%<br><span style="color:#ea9999">PvP 20%</span></td>
          <td class="s18">Decay 5</td></tr></table>"""
        self.assertEqual(
            ddc.sheet(source),
            [
                [
                    [
                        '<span style="color:#a4c2f4">PvE 40%</span>',
                        '<span style="color:#ea9999">PvP 20%</span>',
                    ],
                    ['<span style="color:#ea9999">Decay 5</span>'],
                ]
            ],
        )

    def test_annotations_semantic_markup_and_source_links_survive(self):
        source = """<style>.waffle .s1 {font-size:10pt;}</style>
          <table class="waffle"><tr><th>1</th>
          <td class="s1">Scorch <span style="font-size:7pt;color:#89cdd1">per stack</span></td>
          <td class="s1">x<sup style="font-size:7pt">2</sup></td><td>H<sub>2</sub>O</td>
          <td><strong>40</strong></td><td><em>tested</em></td>
          <td><span style="text-decoration:underline">source</span></td>
          <td><strike>old</strike></td>
          <td><a href="https://www.google.com/url?q=https%3A%2F%2Fexample.org%2Frule%3Fa%3D1%26b%3D2&amp;sa=D">
          测试来源</a></td></tr></table>"""
        self.assertEqual(
            ddc.sheet(source),
            [
                [
                    [
                        'Scorch <span style="color:#89cdd1"><small>per stack</small></span>'
                    ],
                    ["x<sup>2</sup>"],
                    ["H<sub>2</sub>O"],
                    ["<b>40</b>"],
                    ["<i>tested</i>"],
                    ["<u>source</u>"],
                    ["<s>old</s>"],
                    ['<a href="https://example.org/rule?a=1&amp;b=2">测试来源</a>'],
                ]
            ],
        )

    def test_effective_styles_have_one_wrapper_order_and_merge_adjacent_runs(self):
        original = """<style>.waffle .s1 {color:#f6b26b;font-weight:bold;font-style:italic;}</style>
          <table class="waffle"><tr><td class="s1">Rule 40</td></tr></table>"""
        equivalent = """<table class="waffle"><tr><td>
          <em><strong><span style="color:#f6b26b">Rule </span></strong></em><span
          style="color:#f6b26b"><i><b>40</b></i></span></td></tr></table>"""
        expected = [[['<span style="color:#f6b26b"><b><i>Rule 40</i></b></span>']]]
        self.assertEqual(ddc.sheet(original), expected)
        self.assertEqual(ddc.sheet(equivalent), expected)

    def test_script_style_and_image_content_never_become_rules(self):
        source = """<table class="waffle"><tr><td>Rule<script>wrong()</script><style>
          .volatile {color:red}</style> 40<img src="https://example.org/img?token=one"></td>
          <td><img src="https://example.org/img?token=two"></td></tr></table>"""
        self.assertEqual(ddc.sheet(source), [[["Rule 40"]]])

    def test_line_boundaries_spaces_and_unicode_do_not_glue_terms(self):
        source = """<table class="waffle"><tr><th>1</th>
          <td>Scorch<br>Ignition
Jolt<br>中文 &amp; Δ</td><td><span>Damage</span> <span>per stack</span></td>
          </tr></table>"""
        self.assertEqual(
            ddc.sheet(source),
            [
                [
                    ["Scorch", "Ignition", "Jolt", "中文 &amp; Δ"],
                    ["Damage per stack"],
                ]
            ],
        )

    def test_layout_wrapper_and_class_changes_are_not_rule_changes(self):
        original = """<style>.waffle .s1 {color:#a4c2f4;font-size:10pt;}</style>
          <table class="waffle"><tr><th id="sheetR104">105</th>
          <td class="s1" style="width:100px">PvE 40</td></tr></table>"""
        rearranged = """<style>body {color:red} .waffle .s99 {
          font-family:Arial; background:#000000; text-align:right;
          height:500px; width:300px; color:rgb(164,194,244); font-size:10pt;}</style>
          <script>items.push("not cell text")</script>
          <table><tr><td>unrelated table</td></tr></table>
          <table class="waffle" id="volatile"><tr style="height:600px">
          <th id="newR999">1000</th><td class="s99">
          <span>PvE </span><span><span>40</span></span>
          <img src="https://example.org/image?token=volatile"></td></tr></table>"""
        expected = [[['<span style="color:#a4c2f4">PvE 40</span>']]]
        self.assertEqual(ddc.sheet(original), expected)
        self.assertEqual(ddc.sheet(rearranged), expected)

    def test_spans_keep_column_positions_across_discarded_blank_rows(self):
        source = """<table class="waffle">
          <tr><th>A</th><th>B</th><th>C</th><th>D</th></tr>
          <tr><th>1</th><td rowspan="3">A</td><td colspan="2">B</td><td>C</td></tr>
          <tr><th>2</th><td colspan="3"></td></tr>
          <tr><th>3</th><td>D</td><td>E</td><td>F</td><td></td></tr>
          <tr><th>4</th><td>G</td><td></td><td>H</td><td></td></tr>
          </table>"""
        self.assertEqual(
            ddc.sheet(source),
            [
                [["A"], ["B"], [], ["C"]],
                [[], ["D"], ["E"], ["F"]],
                [["G"], [], ["H"]],
            ],
        )

    def test_var_fallback_colors_and_grid_chunks_are_parsed(self):
        source = """<html><head><style>
          body {color:var(--gm3-sys-color-on-surface,#1f1f1f);}
          .ritz .waffle .s1 {color:var(--gm3-sys-color-on-primary,#fff);font-weight:bold;}
          </style></head><body><div class="ritz grid-container">
          <table class="waffle"><tbody>
            <tr><th>1</th><td class="s1" rowspan="2">Span</td><td>Row 1</td></tr>
          </tbody></table>
          <div class="grid-chunk"><table class="waffle"><tbody>
            <tr><th>2</th><td>Row 2</td></tr>
          </tbody></table></div>
          </div></body></html>"""
        self.assertEqual(
            ddc.sheet(source),
            [
                [
                    ['<span style="color:#ffffff"><b>Span</b></span>'],
                    ['<span style="color:#1f1f1f">Row 1</span>'],
                ],
                [
                    [],
                    ['<span style="color:#1f1f1f">Row 2</span>'],
                ],
            ],
        )
        with self.assertRaises(ValueError):
            ddc.color("var(--gm3-sys-color-on-surface)")

    def test_login_empty_and_truncated_tables_are_rejected(self):
        for source in (
            "<html>Sign in to Google</html>",
            "<table><tr><td>not a sheet</td></tr></table>",
            '<table class="waffle"><tr><td></td></tr></table>',
            '<table class="waffle"><tr><td>Scorch 40</td></tr>',
            '<div class="ritz"><table class="waffle"><tr><td>A</td></tr></table></div>'
            '<div class="ritz"><table class="waffle"><tr><td>B</td></tr></table></div>',
            '<div class="ritz"><table class="waffle"><tr><td>A</td></tr></table>'
            '<div class="grid-chunk"><table class="waffle"><tr><td>B</td></tr></div></div>',
        ):
            with self.subTest(source=source), self.assertRaises(Exception):
                ddc.sheet(source)

    def test_check_reports_rule_added_and_removed_tabs_without_writing(self):
        self.baseline()
        before = self.baseline_bytes()
        self.assertTrue(ddc.refresh(self.root, fetch=self.transport(newer=True)))
        self.assertEqual(self.baseline_bytes(), before)
        report = self.output.getvalue()
        for text in (
            "Solar",
            "Scorch 40",
            "Scorch 45",
            "Arc",
            "Jolt 25",
            "OLD Solar",
            "Old rule 12",
            "---",
            "+++",
        ):
            self.assertIn(text, report)

    def test_failed_or_truncated_later_page_preserves_entire_baseline(self):
        for broken in (
            urllib.error.URLError("connection closed"),
            '<table class="waffle"><tr><td>Old rule changed</td></tr>',
        ):
            with self.subTest(broken=str(broken)):
                self.baseline()
                before = self.baseline_bytes()
                with self.assertRaises(Exception) as caught:
                    ddc.refresh(
                        self.root, update=True, fetch=self.transport(broken=broken)
                    )
                self.assertIn("OLD Solar", str(caught.exception))
                self.assertEqual(self.baseline_bytes(), before)

    def test_update_prunes_only_owned_gids_and_writes_canonical_json(self):
        self.baseline()
        unrelated = {
            name: (self.root / name).read_bytes() for name in ("999.json", "notes.txt")
        }
        self.assertTrue(
            ddc.refresh(self.root, update=True, fetch=self.transport(newer=True))
        )
        self.assertFalse((self.root / "20.json").exists())
        self.assertEqual(
            json.loads((self.root / "10.json").read_text()), [[["Scorch 45"]]]
        )
        self.assertEqual(
            json.loads((self.root / "30.json").read_text()), [[["Jolt 25"]]]
        )
        self.assertEqual(
            json.loads((self.root / "index.json").read_text()),
            {
                "format": 1,
                "spreadsheet": ddc.BOOK,
                "sheets": [
                    {"gid": "2", "name": "Landing"},
                    {"gid": "10", "name": "Solar"},
                    {"gid": "30", "name": "Arc"},
                ],
            },
        )
        for name, content in unrelated.items():
            self.assertEqual((self.root / name).read_bytes(), content)
        before = self.baseline_bytes()
        mtimes = {p: (self.root / p).stat().st_mtime_ns for p in before}
        self.assertFalse(
            ddc.refresh(self.root, update=True, fetch=self.transport(newer=True))
        )
        self.assertEqual(self.baseline_bytes(), before)
        self.assertEqual(
            {p: (self.root / p).stat().st_mtime_ns for p in before}, mtimes
        )
        self.assertFalse(ddc.refresh(self.root, fetch=self.transport(newer=True)))

    def test_new_tab_cannot_overwrite_an_unowned_file(self):
        self.baseline()
        self.file("30.json", "human work\n")
        before = self.baseline_bytes()
        with self.assertRaises(ValueError) as caught:
            ddc.refresh(self.root, update=True, fetch=self.transport(newer=True))
        self.assertIn("30.json", str(caught.exception))
        self.assertEqual(self.baseline_bytes(), before)

    def test_missing_or_unsupported_baseline_never_initializes_in_check(self):
        with self.assertRaises(Exception) as caught:
            ddc.refresh(self.root, fetch=self.transport())
        self.assertIn("--update", str(caught.exception))
        self.assertEqual(self.baseline_bytes(), {})
        self.file("index.json", '{"format":999,"sheets":[]}\n')
        before = self.baseline_bytes()
        for update in (False, True):
            with self.subTest(update=update), self.assertRaises(Exception) as caught:
                ddc.refresh(self.root, update=update, fetch=self.transport())
            self.assertIn("format", str(caught.exception).lower())
            self.assertEqual(self.baseline_bytes(), before)


class EditAnchors(unittest.TestCase):
    """产出上那个 data-src 必须指得回一篇真源稿。

    `edit.js` 拿它当库里的 `_id` 去取正文（`pend` 带 md 那一路），而 `_id` 的算法
    是 `sync.py` 的 `id_of()`：`references/` 下的相对路径去掉 `.md`。

    配装那一支踩过一次：产出目录是 `builds/s29/`，源稿目录却是
    `builds/s29-凯旋纪念碑/`，`data-src` 一度写成前者。症状是站上一切正常、三道闸门
    全绿，只有点开「编辑」那一下取回一份空正文——而那个失败当时抛在 `.then` 的成功
    回调里，chip 永远停在「载入中…」，一句话都不报。
    """

    SITE = TOOLS.parent / "site"
    ANCHOR = re.compile(r'<main[^>]*\sdata-src="([^"]*)"')

    def test_every_data_src_resolves_to_a_source_file(self):
        seen = 0
        for page in sorted(self.SITE.rglob("index.html")):
            hit = self.ANCHOR.search(page.read_text(encoding="utf-8"))
            if not hit:
                continue
            seen += 1
            doc = hit.group(1)
            with self.subTest(page=str(page.relative_to(self.SITE))):
                self.assertTrue(
                    os.path.isfile(sync.path_of(doc)),
                    "data-src=%r 指不到 references/%s.md" % (doc, doc),
                )
        view_html = (self.SITE / "builds" / "view" / "index.html").read_text(encoding="utf-8")
        m_seasons = re.search(r"var S=(\{[^}]+\}),m=", view_html)
        self.assertIsNotNone(m_seasons, "builds/view/index.html 缺少同步赛季映射表 S")
        assert m_seasons is not None
        seasons_map = json.loads(m_seasons.group(1))
        self.assertIn(shell.SEASON, seasons_map)
        for season, dirname in sorted(seasons_map.items()):
            shard_gz = self.SITE / "builds" / "shards" / ("%s.json.gz" % season)
            self.assertTrue(shard_gz.is_file(), "缺少赛季分片 %s" % shard_gz)
            shard = io_util.read_json_gz(shard_gz)
            self.assertEqual(shard.get("seasonDir"), dirname)
            for slug in sorted(shard.get("builds") or ()):
                seen += 1
                doc = "builds/%s/%s" % (dirname, slug)
                with self.subTest(page=doc):
                    self.assertTrue(
                        os.path.isfile(sync.path_of(doc)),
                        "builds/view 映射 %r 指不到源稿" % doc,
                    )
        self.assertGreater(seen, 100, "带 data-src 与映射覆盖的页面只有 %d 个，标记漏了？" % seen)


class MarkerIndex(unittest.TestCase):
    """`markup.Markers` 与「从命中处向前回扫」那个定义逐字等价。

    回扫是这条规则的**定义**，读起来一眼就对；索引是它的快法子，读起来不是。
    换过来的理由是回扫是文档长度的平方：闸门逐匹配调用它，同一份文本扫上千遍。
    带标记的合成语料上，旧版每翻一倍长度涨 4 倍、新版涨 2 倍，59 KB 那一档
    5591 ms → 4.3 ms。真实源稿快得多（`{` 密集，回扫很快就停），但同一篇资料页
    剥掉着色标记之后小了 40%、反而慢 16 倍——那正是「又长又还没跑过
    items.py --apply 的新稿」的样子，也就是这条路最该快的时候。

    定义原样留在这里当参照：快法子漂了，这里当场就红。
    """

    OPEN = re.compile(r"\{([\w-]+)\|")

    @classmethod
    def scan(cls, text, at):
        depth, i = 0, at - 1
        while i >= 0:
            if text[i] == "}":
                depth += 1
            elif text[i] == "{":
                if depth == 0:
                    m = cls.OPEN.match(text, i)
                    if not m:
                        return None
                    start = m.end()
                    j, d = start, 1
                    while j < len(text) and d:
                        d += text[j] == "{"
                        d -= text[j] == "}"
                        j += 1
                    return m.group(1), text[start : j - 1]
                depth -= 1
            i -= 1
        return None

    SHAPES = [
        "",
        "{",
        "}",
        "{}",
        "{a|x}",
        "{a|}",
        "{ }",
        "{a|{b|y}}",
        "{a|前{b|y}后}",
        "{a|x",
        "{未闭合",
        "x}y",
        "{a|x}{b|y}",
        "{{a|x}}",
        "{a|{}}",
        "}{a|x",
        "{a-b|x}",
        "{a_b|x}",
        "{a b|x}",
        "{a|x}}",
        "{{",
        "}}",
        "{a||x}",
        "{a|{b|{c|z}}}",
        "呈 * 形释放 {orb|能量球} 与 {enemy|护甲充能}",
    ]

    def test_every_position_of_every_shape_agrees(self):
        for text in self.SHAPES:
            idx = markup.Markers(text)
            for at in range(len(text) + 1):
                with self.subTest(text=text, at=at):
                    self.assertEqual(idx.at(at), self.scan(text, at))

    WINDOW = 600
    WINDOWS = 2

    def test_real_source_shapes_agree_window_by_window(self):
        seen = 0
        for src in sorted(TOOLS.parent.joinpath("references").rglob("*.md")):
            text = src.read_text(encoding="utf-8")
            for start in range(
                0, min(len(text), self.WINDOWS * self.WINDOW), self.WINDOW
            ):
                chunk = text[start : start + self.WINDOW]
                if "{" not in chunk:
                    continue
                idx = markup.Markers(chunk)
                spots = set()
                for m in re.finditer(r"[{}|]", chunk):
                    spots.update(
                        q
                        for q in (m.start() - 1, m.start(), m.start() + 1)
                        if 0 <= q <= len(chunk)
                    )
                for at in sorted(spots):
                    seen += 1
                    if idx.at(at) != self.scan(chunk, at):
                        self.fail(
                            "%s 第 %d 字节起那一窗 at=%d 索引与回扫不一致"
                            % (src.name, start, at)
                        )
        self.assertGreater(seen, 4500, "只比对了 %d 个括号边界点，语料没读到？" % seen)


class CellSplitting(unittest.TestCase):
    """切格只剩两份实现，跨语言那条缝由这些对语料的断言钉住。

    Python 是 markup.cells()，JS 是 admin/dialect.js（云函数那份是构建复制的）。
    两种语言没法共用源码，所以两份是下限。从前是六份，且**并不等价**：行首空白、
    缺末尾竖线、全角空格贴格边、`}` 深度可否为负、`{` 的判据，五处各有分歧。
    合并时五处各选了一种，选定的那一种与旧实现在全部语料上结果逐字相同。

    这里断言的是「源稿还落在两份都认的形状里」。踩线的那一行本地照常渲染成页面、
    闸门全绿，只有编辑台会静默定位不到：那一格永远改不了，报的还是「底稿已变，
    请回资料页重新提交」，而资料页永远是最新的。

    JS 那一份自己的行为由 check_quality.cjs 的同名一组管，那边不必起 Python。
    """

    ROOT = TOOLS.parent

    @classmethod
    def rows(cls):
        for path in sorted((cls.ROOT / "references").rglob("*.md")):
            for n, line in enumerate(path.read_text(encoding="utf-8").split("\n"), 1):
                if line.lstrip().startswith("|"):
                    yield path.relative_to(cls.ROOT), n, line

    def test_corpus_stays_within_the_shape_both_implementations_agree_on(self):
        found = 0
        for where, n, line in self.rows():
            found += 1
            at = "%s:%d" % (where, n)
            self.assertFalse(
                line[:1].isspace(), "%s 行首有空白：两份实现都会整行返回 None" % at
            )
            self.assertTrue(
                line.rstrip("\r").endswith("|"),
                "%s 没有末尾竖线：JS 侧无条件砍掉最后一格，末格永远改不了" % at,
            )
            self.assertNotIn("\\|", line, "%s 用了 \\| 转义：两份实现都不认它" % at)
            for edge in ("|\t", "\t|", "|\u3000", "\u3000|"):
                self.assertNotIn(
                    edge,
                    line,
                    "%s 格边贴着制表符或全角空格：Python 的 strip() 剥它，JS 只剥半角"
                    % at,
                )

    def test_corpus_keeps_tint_braces_balanced(self):
        for where, n, line in self.rows():
            depth = 0
            for ch in line:
                depth += (ch == "{") - (ch == "}")
                self.assertGreaterEqual(
                    depth,
                    0,
                    "%s:%d 出现了孤立的 }：合并时选的是钳位那一种，"
                    "这一行的花括号本身写错了" % (where, n),
                )
            self.assertEqual(depth, 0, "%s:%d 花括号没配平" % (where, n))

    def test_every_row_splits_into_at_least_one_cell(self):
        for where, n, line in self.rows():
            self.assertTrue(doc.split_cells(line), "%s:%d 切不出格" % (where, n))

    def test_the_scan_actually_found_the_corpus(self):
        self.assertGreater(sum(1 for _ in self.rows()), 1800)


class DimExport(unittest.TestCase):
    """配装 → DIM 导入链接（tools/dim.py）。

    DIM 导入与应用时都不校验插件属不属于那一栏：插错了编辑器里照样显示，应用时才被
    Bungie 拒掉，读者看到的是「应用失败」。所以这里钉的是「每一枚都落在那一栏自己的
    池子里」，以及一套已知配装逐栏落对了哪一枚。
    """

    def setUp(self):
        import dim

        self.dim = dim

    def test_every_build_exports(self):
        """全部配装（合集逐套）都导得出来；导不出来会在构建时中止整次 npm run build。"""
        n = 0
        for path in sorted(Path(shell.BUILD_DIR).glob("*/*.json")):
            rec = migrate.load(str(path))
            for one in rec.get("成员") or [rec]:
                with self.subTest(build=path.name, title=one["标题"]):
                    got = self.dim.loadout(one, "https://starside.work/x")
                    self.assertIn(got["classType"], (0, 1, 2))
                    n += 1
        self.assertGreater(n, 200, "只导出了 %d 套" % n)

    def test_the_subclasses_and_set_pieces_are_in_the_library(self):
        """18 个子职业带插槽；56 套护甲每套 15 件（3 职业 × 5 部位）。"""
        f = rows.facts()
        subs = [h for h, r in f.items.items() if r.get("itemType") == 16]
        self.assertEqual(len(subs), 18)
        for h in subs:
            kinds = [k for _, k, _ in self.dim.sockets(h)]
            with self.subTest(subclass=h):
                for want in (
                    "super",
                    "grenade",
                    "melee",
                    "class_ability",
                    "movement",
                    "aspect",
                    "fragment",
                ):
                    self.assertIn(want, kinds)
        for h, one in f.sets.items():
            got = {
                (p["classType"], p["bucketTypeHash"]) for p in one["derived"]["pieces"]
            }
            self.assertEqual(len(got), 15, "套装 %s 的成员件不是 15 件" % h)

    def test_a_prismatic_hunter_lands_on_its_own_sockets(self):
        """棱镜猎人：配装戳的是元素页那一枚（抓钩 2470512752 是缚丝的），插进子职业的
        是棱镜那一枚（1225978592）；星相从第 7 栏、碎片从第 9 栏起连着填。
        神器插的是影子条目 1770364095，七枚模组按档位落槽。"""
        rec = migrate.load(
            str(Path(shell.BUILD_DIR) / "s29-凯旋纪念碑" / "00vivy2a-hunter.json")
        )
        got = self.dim.loadout(rec, "https://starside.work/x")
        sub, art = got["equipped"][0], got["equipped"][1]
        self.assertEqual(sub["hash"], 4282591831)
        self.assertEqual(
            sub["socketOverrides"],
            {
                "0": 2711519340,
                "2": 2370269389,
                "3": 2657901002,
                "4": 1225978592,
                "7": 2835214901,
                "8": 2835214897,
                "9": 2626922126,
                "10": 2626922122,
                "11": 2626922120,
                "12": 124726498,
                "13": 74393640,
            },
        )
        self.assertEqual(art["hash"], 1770364095)
        self.assertEqual(sorted(art["socketOverrides"]), [str(i) for i in range(7)])
        self.assertEqual(
            [e["hash"] for e in got["equipped"][5:]],
            [1793346751, 656307180, 4105572261, 2245093627, 601809810],
        )
        self.assertEqual(got["parameters"]["setBonuses"], {"741162535": 4})

    def record(self, **sec):
        return {
            "标题": "测试",
            "分支": "烈日",
            "节": {"职业": {"职业": {"名字": "术士"}}, **sec},
        }

    def test_a_build_without_skills_exports_no_subclass(self):
        """一栏技能都没写（多职业配装）就不导出子职业：`socketOverrides` 只要在，
        哪怕是 {}，DIM 应用时都会切到这个分支、把五栏技能重置成默认。"""
        got = self.dim.loadout(self.record(), "u")
        self.assertEqual(got["equipped"], [])

    def test_a_second_weapon_in_the_same_slot_is_a_spare(self):
        """龙息与拜龙教镰刀都是威能：第二把进 unequipped，不然 DIM 应用时后一把
        顶掉前一把。毫不迟疑是能量，照常装备。"""
        got = self.dim.loadout(
            self.record(
                武器={
                    "异域武器": {"主键": "17096506"},
                    "传说武器": [{"主键": "1801007332"}, {"主键": "2525261820"}],
                }
            ),
            "u",
        )
        self.assertEqual([e["hash"] for e in got["equipped"]], [17096506, 1801007332])
        self.assertEqual(got["unequipped"], [{"hash": 2525261820}])

    def test_an_artifact_without_perks_is_still_equipped(self):
        """只写神器不写模组：给影子条目的 hash、不给 socketOverrides，DIM 照样换上它。"""
        got = self.dim.loadout(self.record(神器={"神器": "废墟石板"}), "u")
        self.assertEqual(got["equipped"], [{"hash": 3821685388}])

    def test_generic_mod_families_are_reported_in_skipped_mods(self):
        rec = migrate.load(
            str(Path(shell.BUILD_DIR) / "s29-凯旋纪念碑" / "sjjyumm5-warlock.json")
        )
        skipped = self.dim.skipped_mods(rec)
        self.assertIn("武器激涌", skipped)
        shard = io_util.read_json_gz(
            TOOLS.parent / "site" / "builds" / "shards" / "s29.json.gz"
        )
        self.assertIn(
            "武器激涌",
            shard["builds"]["sjjyumm5-warlock"]["members"][0].get("skippedMods") or (),
        )


class WeaponsExtras(unittest.TestCase):
    """军械库多出来的两块：护甲套装效果，与「用过它的配装」。

    后者按主键收——配装源稿主键化之后才做得到。按名字收会把同名不同物（故我在的
    狼群弹药与加拉尔号角的那一条）的配装混成一堆。
    """

    SITE = TOOLS.parent / "site"

    def load(self, name):
        gz_name = name.removesuffix(".js") + ".json.gz"
        return io_util.read_json_gz(self.SITE / "weapons" / gz_name)

    def test_every_armor_set_is_there_with_both_effects(self):
        got = self.load("index")["t"]
        self.assertEqual(len(got), 56, "护甲套装不是 56 套：%d" % len(got))
        for row in got:
            with self.subTest(set=row[1]):
                self.assertTrue(
                    row[0].startswith("set:"), "%s 的主键不是 set: 那一种" % row[1]
                )
                self.assertEqual(
                    [f[1] for f in row[7]],
                    [2, 4],
                    "%s 不是「2 件 + 4 件」两条效果" % row[1],
                )
                for one in row[7]:
                    self.assertTrue(one[2], "%s 的效果没有图" % row[1])
                self.assertTrue(row[3] or row[4], "%s 既没有来源也没有类型" % row[1])
        text = self.load("text")
        self.assertEqual(len(text["st"]), 56, "套装的详情正文条数对不上")

    def test_the_builds_that_used_it_land_on_real_cards(self):
        text = self.load("text")
        index = self.load("index")
        self.assertNotIn("bdc", text, "weapons/text.json.gz 不应再内联配装卡片 HTML（bdc）")
        self.assertTrue(text.get("bdv"), "weapons/text.json.gz 缺少配装目录版本 bdv")
        cat_gz = self.SITE / "builds" / "catalog.json.gz"
        self.assertTrue(cat_gz.is_file(), "缺少 site/builds/catalog.json.gz")
        cat = io_util.read_json_gz(cat_gz)
        self.assertEqual(cat.get("ver"), text["bdv"], "weapons/text.json.gz 的 bdv 与 catalog.json.gz 版本不一致")
        builds = cat.get("builds") or []
        self.assertGreater(len(builds), 100, "配装目录只有 %d 套" % len(builds))
        live = (
            {str(r[0]) for r in index["w"]}
            | {str(r[0]) for r in index["a"]}
            | {str(r[0]) for r in index["t"]}
        )
        for key, ats in text["bd"].items():
            with self.subTest(key=key):
                self.assertIn(key, live, "%s 不是这一页上的一件东西" % key)
                for at in ats:
                    self.assertLess(at, len(builds), "配装下标越界")
        sheet = (self.SITE / "weapons" / "index.html").read_text(encoding="utf-8")
        self.assertIn(
            'href="../builds/card.css"', sheet, "页壳应直接 <link> ../builds/card.css"
        )

    def test_weapon_sources_clean_and_valid(self):
        index = self.load("index")
        srcs = index["v"]["src"]
        self.assertNotIn(
            "随机特性：此物品无法从收藏品再次获取。", srcs, "来源中包含 manifest 占位符"
        )
        for s in srcs:
            self.assertNotIn("{src|", s, "来源未脱出标记：%s" % s)
            self.assertNotIn("\\", s, "来源中包含换行反斜杠：%s" % s)


class BuildKeys(unittest.TestCase):
    """配装源稿的槽位值写成 `名字#主键`，**主键是唯一真相**。

    主键让站内改名不牵动源稿、同名不同物不必靠人写的消歧括注；代价是每一格都得
    有主键、且查得到——下面各一条。
    名字留作显示与人读 diff，对不上只报一行、不中止（vocab.NAME_DRIFT）。
    """

    SITE = TOOLS.parent / "site"

    SLOT_OF = {
        "职业": "职业",
        "超能": "超能",
        "手雷": "手雷",
        "近战": "近战",
        "星相": "星相",
        "碎片": "碎片",
        "职业技能": "职业技能",
        "异域护甲": "异域护甲",
        "头盔": "护甲模组",
        "护臂": "护甲模组",
        "胸甲": "护甲模组",
        "腿部": "护甲模组",
        "职业物品": "护甲模组",
        "模组": "神器",
    }

    @staticmethod
    def lines():
        for path in sorted(TOOLS.parent.glob("references/builds/*/*.json")):
            for line in migrate.write(migrate.load(str(path))).split("\n"):
                key, sep, val = line.partition("：")
                if sep and val.strip():
                    yield path.name, key.strip(), val.strip()

    def test_every_slot_value_carries_a_key(self):
        """一格一个主键。缺了就是旧格式混进来了，而两种写法并存时改一处就漏一处。"""
        bad = []
        for name, key, val in self.lines():
            if key not in self.SLOT_OF:
                continue
            for seg in val.split("、"):
                if migrate.MARK not in seg:
                    bad.append("%s｜%s：%s" % (name, key, seg))
        self.assertEqual(bad[:6], [], "%d 个槽位值没有主键" % len(bad))

    def test_a_shared_key_lands_on_the_row_its_own_section_names(self):
        """同一枚主键在一页上挂好几行时，按分节挑那一条。

        一枚神器模组挂在好几件神器下、档位与位置各不相同（群敌飞梭在好奇之器上是
        一级、在废墟石板上是二级）；一套护甲的 2 件与 4 件是同一枚 set: 主键。
        只按主键取第一条时，74 篇配装的神器模组链到了别的神器上，「埃希恩记忆
        2 件 × 4 件」画成了两个 2 件。
        """
        wrong_art, wrong_set = [], []
        for path in sorted(TOOLS.parent.glob("references/builds/*/*.json")):
            page = self.SITE / "builds" / "s29" / path.stem / "index.html"
            if not page.exists():
                continue
            html = page.read_text(encoding="utf-8")
            rec = migrate.load(str(path))
            arts = {
                ((b.get("节") or {}).get("神器") or {}).get("神器")
                for b in migrate.blocks(rec)
            } - {None}
            for mod, art in re.findall(
                r'data-d="artifact-mods&#9;([^&]*)&#9;([^"]*?)(?: （[^"]*)?"', html
            ):
                if arts and art not in arts:
                    wrong_art.append("%s｜%s 链到了 %s" % (path.stem, mod, art))
            want = sorted(
                "%s %s" % (x["名字"], x["件数"])
                for b in migrate.blocks(rec)
                for x in ((b.get("节") or {}).get("护甲") or {}).get("套装") or ()
            )
            got = sorted(
                "%s %s" % m
                for m in re.findall(
                    r'data-d="armor-sets&#9;([^&]*)&#9;([24] 件)"', html
                )
            )
            head = re.search(r'<p class="cls">(.*?)</p>', html, re.S)
            if head and "#" in re.sub(r"<[^>]+>", "", head.group(1)):
                wrong_art.append("%s｜页头印出了主键" % path.stem)
            if want and got != want:
                wrong_set.append("%s｜源稿 %s，页面 %s" % (path.stem, want, got))
        self.assertEqual(
            wrong_art[:4], [], "%d 处神器模组链到了别的神器上" % len(wrong_art)
        )
        self.assertEqual(wrong_set[:4], [], "%d 篇的套装件数画错了" % len(wrong_set))

    def test_every_key_lands_on_a_row_the_form_can_pick(self):
        """主键查得到。查不到说明那一页删了那一行，或者主键抄错了。"""
        vocab = ArtifactPicker.load_vocab()
        slots = vocab["slots"]
        keys = {
            slot: {
                r[7] for r in vocab["lists"][owner] if len(r) > 7 and r[7]
            }
            for slot, owner in slots.items()
        }
        bad = []
        for name, key, val in self.lines():
            slot = self.SLOT_OF.get(key)
            if not slot:
                continue
            for seg in val.split("、"):
                got = seg.partition(migrate.MARK)[2].strip()
                if got and got not in keys.get(slot, ()):
                    bad.append("%s｜%s：%s" % (name, key, seg))
        self.assertEqual(bad[:6], [], "%d 个主键在词表里查不到" % len(bad))


class FormCandidates(unittest.TestCase):
    """填表页每一格只列这一格选得出来的。

    按栏收：一栏的词条在另一栏上开不出来。

    两格共用一份候选时，填表人选得出一套游戏里配不出来的枪——「无足雨燕」第一栏
    的萤火虫与第二栏的亡命之徒能同时选上，而那两条本来就在同一把枪的两列里各选
    一条。异域那一组同理：故我在是「五种刀剑框架 | 八条异域固有」，英勇利刃是
    「四枚催化 | 三枚核心」。

    另一条：**选得出来才出格子**。141 把异域里只有 18 把的词条是掉落时开的，
    其余钉死：没得选的格子点开是一张挑不出东西的网格，所以一格都不出。
    """

    SITE = TOOLS.parent / "site"

    def vocab(self):
        data = ArtifactPicker.load_vocab()
        self.data = data
        return data["perks"], data["exoticCols"], data["lists"]["Perk"]

    def test_a_legendary_gun_lists_each_column_on_its_own_cell(self):
        perks, _, plist = self.vocab()
        self.assertGreater(len(perks), 700, "武器的词条池是空的")
        for name, cols in perks.items():
            with self.subTest(gun=name):
                self.assertEqual(
                    len(cols), 3, "%s 的词条池不是「一栏、二栏、起源栏」三份" % name
                )
                for at in [i for c in cols for i in c]:
                    self.assertLess(
                        at, len(plist), "%s 的下标指到 Perk 列表之外" % name
                    )
        both = [n for n, c in perks.items() if c[0] and c[1]]
        self.assertGreater(len(both), 700, "两栏都有候选的枪只剩 %d 把" % len(both))
        same = [n for n, c in perks.items() if c[0] and c[0] == c[1]]
        self.assertEqual(same[:5], [], "这些枪的两栏候选一模一样")

    def test_only_an_exotic_with_a_real_choice_gets_perk_cells(self):
        _, ex, _ = self.vocab()
        for name, cols in ex.items():
            with self.subTest(gun=name):
                self.assertLessEqual(len(cols), 2, "%s 列了两栏以上" % name)
                for one in cols:
                    self.assertGreater(
                        len(one), 1, "%s 有一栏只有一个选项，那不是「选」" % name
                    )
        self.assertEqual(
            [len(c) for c in ex["故我在"]],
            [5, 8],
            "故我在应是五种刀剑框架加八条异域固有",
        )
        self.assertEqual(
            [len(c) for c in ex["英勇利刃"]], [4, 3], "英勇利刃应是四枚催化加三枚核心"
        )
        self.assertNotIn("荆棘", ex, "词条钉死的异域不该出词条格")
        self.assertLess(len(ex), 40, "有得选的异域忽然多了一批：%d 把" % len(ex))

    def test_the_exotic_gun_cell_lists_each_gun_once(self):
        """异域武器那一栏只收真装备：组合行是同一把枪换一套固有，不是另一把异域。"""
        self.vocab()
        guns = [r[0] for r in self.data["lists"]["异域武器"]]
        self.assertEqual(len(guns), len(set(guns)), "异域武器那一栏有重名")
        for name in ("故我在", "英勇利刃"):
            same = [n for n in guns if n.startswith(name)]
            self.assertEqual(
                same, [name], "%s 在清单里出现了 %d 次" % (name, len(same))
            )

    def test_a_weapon_knows_which_slot_it_takes(self):
        """三个槽位各装一把枪：填表页靠 `buckets` 挡住两把枪抢同一个槽。

        购物清单那四页按弹药分（主武器、特殊、威能），不是按槽位分——动能与能量两个
        槽都装得下主武器与特殊武器，按页面判会把半数选项判错。
        """
        data = ArtifactPicker.load_vocab()
        got = data["buckets"]
        self.assertEqual(set(got.values()), {"k", "e", "h"}, "槽位不是那三个")
        self.assertEqual(
            (got.get("故我在"), got.get("英勇利刃")),
            ("e", "k"),
            "故我在占能量槽、英勇利刃占动能槽",
        )
        for key in ("异域武器", "传说武器"):
            miss = [r[0] for r in data["lists"][key] if r[0] not in got]
            self.assertEqual(miss[:5], [], "%s 里有 %d 把枪没有槽位" % (key, len(miss)))

    def test_the_armor_cell_lists_only_what_can_be_worn(self):
        """异域护甲那一栏：穿得上的才进词表，之灵留着但归那两格。

        「永劫教派」那三条是 itemType 19 的模组，配装里穿不上；之灵不是单独穿得上
        的一件，摆在主格里会让人把「噬星者之灵」当成一件异域护甲填进去。
        """
        self.vocab()
        armor = self.data["lists"]["异域护甲"]
        kinds = {r[1] for r in armor}
        self.assertNotIn("永劫教派", kinds, "穿不上的学派模组又进了异域护甲那一栏")
        spirits = self.data["spirits"]
        names = {n for cols in spirits.values() for one in cols for n in one}
        self.assertEqual(len(names), 36, "之灵不是 36 条：%d" % len(names))
        have = {r[0] for r in armor}
        self.assertTrue(names <= have, "之灵掉出了词表，那两格就列不出候选")
        self.assertEqual(
            len(have - names),
            138,
            "主格列得出 %d 件，应是 45×3 加三件职业物品" % len(have - names),
        )


class ArtifactPicker(unittest.TestCase):
    """填表页挑神器模组，靠 form.js 的 bare() 把分节标题「废墟石板 （异端）」切成
    神器名。切分符号从前在 vocab.bare_kind 与 form.js 各写一份，改一处就错开：
    七个神器格全部列不出候选，而页面照常渲染、三道闸门全绿；那时这条测试只能
    拿正则去 form.js 的源码里刮那个字面量。

    现在符号随 vocab.json.gz 发过去（vocab.KIND_TAIL 一处定义），这里读那个字段，
    断言七件神器各自收得到自己那 21 枚模组。
    """

    SITE = TOOLS.parent / "site"
    VOCAB = SITE / "builds" / "vocab.json.gz"

    @classmethod
    def load_vocab(cls):
        return io_util.read_json_gz(cls.VOCAB)

    def test_every_artifact_collects_its_own_mods(self):
        vocab = self.load_vocab()
        sep = vocab["sep"]
        form = (self.SITE / "builds" / "new" / "form.js").read_text(encoding="utf-8")
        self.assertIn(
            "split(V.sep)",
            form,
            "form.js 又自己写了一份切分符号，应该读 vocab.json.gz 带过来的那个",
        )
        mods = vocab["lists"]["神器"]
        self.assertGreater(len(mods), 100, "神器模组词表是空的，先跑一次 npm run build")
        for name, *_ in vocab["lists"]["神器本体"]:
            hit = [m for m in mods if m[1].split(sep)[0].strip() == name]
            self.assertTrue(
                hit,
                "填表页选中「%s」之后一枚模组都列不出来："
                "form.js 的 bare() 按 %r 切，词表里的分节是 %r"
                % (name, sep, mods[0][1]),
            )


def prose_of(rec, where=""):
    """一条配装记录里的散文：[(字段名, 正文)]，合集的成员一并走。"""
    out = []
    for key in items.PROSE_FIELDS:
        if rec.get(key):
            out.append((where + key, rec[key]))
    for key in items.PROSE_SECTIONS:
        node = (rec.get("节") or {}).get(key)
        if node:
            out.append((where + key, node))
    for k, member in enumerate(rec.get("成员") or (), 1):
        out += prose_of(member, "第%d套·" % k)
    return out


def as_record(md):
    """夹具正文按 markdown 写（一眼看得出形状），落盘是结构化记录。"""
    return migrate.dump(migrate.parse(md))


class Generated(unittest.TestCase):
    """入库的生成物与它们的来源对得上。

    `admin/terms.json.gz` 与 `admin/pages.js` 是「Python 定义 → 浏览器只认数据」那条
    管道的产物，而 `npm run build` 里 build-terms.py 排在三道闸门之前——闸门那一侧
    永远看到的是刚生成的那一份，查不出过期。这条放在 `npm test` 里才不是空转。

    过期的后果不是少一个词：G3 的匹配规则（中英之间那个排版空格允许回来）
    如今也是随词表送过去的数据，词表旧了，编辑台的提示就按旧规则走。
    """

    def read(self, rel):
        return (TOOLS.parent / "site" / rel).read_text(encoding="utf-8")

    def test_terms_table_matches_its_sources(self):
        self.assertEqual(
            build_terms.build_gz()[0],
            (TOOLS.parent / "site" / "admin" / "terms.json.gz").read_bytes(),
            "admin/terms.json.gz 过期了，跑 python3 tools/build-terms.py",
        )

    def test_page_tree_matches_its_sources(self):
        self.assertEqual(
            build_terms.tree(),
            self.read("admin/pages.js"),
            "admin/pages.js 过期了，跑 python3 tools/build-terms.py",
        )

    def test_exotic_weapon_perks_and_form_scripts_match_preview_dom(self):
        shard_gz = TOOLS.parent / "site" / "builds" / "shards" / "s29.json.gz"
        shard = io_util.read_json_gz(shard_gz)
        b_ex = shard["builds"]["bjokie7g-hunter"]
        ex_gun = b_ex["members"][0]["slots"].get("exGun")
        self.assertIsNotNone(ex_gun)
        self.assertGreaterEqual(len(ex_gun), 2)
        self.assertTrue(ex_gun[1], "bjokie7g-hunter 应保留异域武器词条")
        for rel in ("builds/new/index.html", "builds/new/set/index.html"):
            html = self.read(rel)
            self.assertNotIn("assets/pinyin.js", html)
            self.assertIn('id="open-import"', html)
            self.assertIn('id="imp-dlg"', html)
            self.assertIn('id="do-import"', html)
            self.assertNotIn('id="to-import"', html)
            self.assertNotIn('id="imp"', html)
        self.assertIn("ensurePinyin", self.read("builds/new/form.js"))
        self.assertIn("pinyin-match.js", self.read("assets/boot.js"))
        self.assertIn(
            '<button type="button" class="op" data-set-copy>创建副本</button>',
            self.read("builds/new/set/index.html"),
        )
        for slug in ("gef8w7a4-warlock", "9bioso19-warlock", "uglrzreu-hunter"):
            self.assertIn(slug, shard["builds"])

    def test_hover_descriptions_format_stats_exotics_and_omit_raw_weapon_stats(self):
        site = TOOLS.parent / "site"
        full = {}
        for gz_name in ("desc-live.json.gz", "desc-form.json.gz"):
            full.update(io_util.read_json_gz(site / "builds" / gz_name)["d"])
        for v in full.values():
            self.assertNotIn("每分钟发射数 +", v)
            self.assertNotIn('<p class="v">碎片槽</p>', v)
        self.assertIn(
            "每第 7 发弹药转化为跳弹",
            markup.text_of(full["exotic-weapon\t赫沃斯托夫7G-0X\t动能武器\t4129629253"], collapse=True),
        )
        self.assertIn(
            "电弧导体",
            markup.text_of(full["exotic-weapon\t故我在（电弧元素）\t能量武器\tsite:combo-ergo-arc"]),
        )
        self.assertTrue(
            any('<p class="v">碎片槽 2' in v for v in full.values()),
            "星相悬停说明应包含具体碎片槽数量",
        )
        self.assertTrue(
            any("秒 · 回复倍率" in v for v in full.values()),
            "技能悬停说明多段数值应以 · 分隔",
        )

    def test_home_previews_match_the_pages(self):
        """首页卡片里的预览是 build-home.py 从各页产出现取的。页面改了而首页没重跑时，
        首页上的前三名、数值与图标停在旧的那一版，页面照旧渲染，三道闸门也看不出来。"""
        home = self.read("index.html")
        self.assertEqual(
            build_home.render(home),
            home,
            "index.html 的卡片预览过期了，跑 python3 tools/build-home.py",
        )

    def test_notices_format_and_no_legacy_notice_popup(self):
        """公告源稿须通过版式解析且不含禁用词「通知」，且不再生成旧浮窗文件。"""
        md = (TOOLS.parent / "references" / "docs" / "notices.md").read_text(
            encoding="utf-8"
        )
        issues = editorial_mod.parse_notices(md)
        self.assertGreaterEqual(len(issues), 1)
        self.assertNotIn("通知", md, "notices.md 不应包含「通知」")
        self.assertNotIn("装备库", md, "notices.md 应统一使用「军械库」")
        self.assertFalse(
            (TOOLS.parent / "site" / "assets" / "notice.js").exists(),
            "旧浮窗 assets/notice.js 应已删除",
        )
        self.assertFalse(
            (TOOLS.parent / "site" / "assets" / "notice-data.js").exists(),
            "旧载荷 assets/notice-data.js 应已删除",
        )

    def test_notices_page_previews_match_build_home(self):
        notices_html = self.read("notices/index.html")
        self.assertEqual(
            build_home.render_notices_page(notices_html),
            notices_html,
            "notices/index.html 的功能预览槽位过期或未填充，跑 python3 tools/build-home.py",
        )

    def test_rota_guides_match_raid_guides_source(self):
        """轮换脚本里的副本攻略映射须与 raid-guides.md 同步。"""
        src = self.read("assets/rota.js")
        hit = re.search(r"var ROTA_GUIDES = (\{[^;]*\});", src)
        self.assertIsNotNone(hit, "assets/rota.js 里找不到 ROTA_GUIDES")
        assert hit is not None
        self.assertEqual(
            json.loads(hit.group(1)),
            build_home.guide_hrefs(),
            "assets/rota.js 的 ROTA_GUIDES 过期了，跑 python3 tools/build-home.py",
        )

    def test_each_build_page_carries_the_hover_text_of_its_own_cells(self):
        """desc-live.json.gz 与 desc-form.json.gz 严格互斥，且 desc-live 覆盖全部赛季分片 pool 中带悬停说明的 data-d 键。"""
        site = TOOLS.parent / "site"
        live_obj = io_util.read_json_gz(site / "builds" / "desc-live.json.gz")
        form_obj = io_util.read_json_gz(site / "builds" / "desc-form.json.gz")
        live = live_obj["d"]
        form = form_obj["d"]
        self.assertEqual(set(live) & set(form), set(), "desc-live 与 desc-form 存在重复键")
        self.assertGreater(len(form), 1000)

        shard_files = sorted((site / "builds" / "shards").glob("*.json.gz"))
        self.assertGreaterEqual(len(shard_files), 1, "未找到赛季分片 .json.gz")
        shard_keys = set()
        for sf in shard_files:
            shard = io_util.read_json_gz(sf)
            for e in (shard.get("pool") or {}).values():
                if len(e) > 9 and e[7] is not None:
                    shard_keys.add("%s\t%s\t%s\t%s" % (e[1], e[0], e[7], e[9]))
        self.assertGreater(len(shard_keys), 100)
        self.assertEqual(shard_keys, set(live), "desc-live.json.gz 键集与赛季分片 data-d 不一致")

    def test_pinyin_table_matches_item_names(self):
        """拼音表按 data/ 物品名现裁。记录改名加了新字、表没重蒸，
        那个名字的拼音或英文检索会静默失效，页面照常渲染。"""
        pinyin = load("quality_pinyin", "pinyin.py")
        names, ens = pinyin.item_catalog()
        by = dict(zip(names, ens))
        self.assertIn("故我在", names)
        self.assertIn("虹吸", names)
        self.assertIn("埃希恩记忆", names)
        self.assertNotIn("卡鲁斯大帝", names)
        self.assertNotIn("最后一愿", names)
        self.assertEqual(by["枯萎囤积"], "Witherhoard")
        self.assertEqual(by["故我在"], "Ergo Sum")
        self.assertEqual(by["虹吸"], "")
        self.assertEqual(
            pinyin.build_split()[0],
            (TOOLS.parent / "site" / "assets" / "pinyin-dict.json.gz").read_bytes(),
            "assets/pinyin-dict.json.gz 过期了，跑 python3 tools/build-search.py",
        )

    def test_xur_recs_matches_its_sources(self):
        self.assertEqual(
            (TOOLS.parent / "functions" / "api" / "xur-recs.json").read_text(encoding="utf-8"),
            build_terms.xur_recs(),
            "functions/api/xur-recs.json 过期了，跑 python3 tools/build-terms.py",
        )

    def test_weapons_card_css_link_has_balanced_braces_and_complete_keyframes(self):
        html_text = self.read("weapons/index.html")
        self.assertIn('href="../builds/card.css"', html_text, "weapons/index.html 缺少 ../builds/card.css 链接")
        self.assertNotIn("<style>", html_text, "weapons/index.html 不应再内联配装卡 <style>")
        css = self.read("builds/card.css")
        self.assertEqual(
            css.count("{"),
            css.count("}"),
            "builds/card.css 大括号不配平",
        )
        self.assertIn("@keyframes tier-breathe", css)
        self.assertIn("50% { opacity: 1; }", css)
        site_css = self.read("assets/site.css")
        self.assertIn("@keyframes prism-drift", site_css)
        self.assertIn("50% { background-position: 100% 50%; }", site_css)

    def test_prismatic_page_renders_shared_abilities_matrix(self):
        import recpack

        html_text = self.read("elements/prismatic/index.html")
        rp = recpack.detect_pack(html_text)
        self.assertIsNotNone(rp)
        assert rp is not None
        pack = recpack.load_pack(
            recpack.resolve_pack_path(
                str(TOOLS.parent / "site" / "elements" / "prismatic" / "index.html"),
                rp[0],
            )
        )
        page = pack["pages"][rp[1]]
        mx_secs = [mx for sec in page["secs"] for mx in sec.get("mx") or ()]
        self.assertTrue(mx_secs)
        mx_text = " ".join(
            recpack.item_plain_text(row, pack)
            for mx in mx_secs
            for row in mx.get("rows") or ()
        )
        for name in ("电光手雷", "蜂群手雷", "组合打击"):
            self.assertIn(name, mx_text)


class EntityPresentation(unittest.TestCase):
    """实体组合不能丢版本费用，也不能把触发条件拆到宿主效果之后。"""

    def test_cost_includes_all_versions_and_zero_without_duplicates(self):
        records = {
            "1000": {"members": [103, 101, 106]},
            "101": {"plug": {"energyCost": 0}},
            "103": {"plug": {"energyCost": 3}},
            "104": {"plug": {"energyCost": 4}},
            "106": {"plug": {}},
        }
        table = SimpleNamespace(keys=["1000", "104", "103"])
        with patch.object(rows, "facts", return_value=SimpleNamespace(at=records.get)):
            self.assertEqual(rows._cost(table, "1000"), "{cost|0–3–4}")

    def test_conditions_precede_hosts_and_catalysts_follow_base_effects(self):
        def body(text):
            return {"i18n": {"zh-CN": {"realgame_details": text}}}

        records = {
            "item:1": {"derived": {"catalyst": [7]}},
            "item:4": body("base host"),
            "item:5": body("second base host"),
            "item:7": dict(body("catalyst item"), perks=[{"perkHash": 8}]),
            "perk:8": body("catalyst perk"),
        }
        base = (" %s " % rows.PARA).join(["base effect ↑ detail", "precision trigger:"])
        catalyst = (" %s " % rows.PARA).join(
            ["{exotic|↑Catalyst}", "catalyst condition"]
        )
        own = (" %s " % rows.PARA).join([base, catalyst])
        mech_map = {
            "item:4": {"details": "base host"},
            "item:5": {"details": "second base host"},
            "item:7": {"details": "catalyst item"},
            "perk:8": {"details": "catalyst perk"},
        }
        fake_f = SimpleNamespace(
            at=records.get,
            mechanic=lambda h: mech_map.get(str(h), {}),
            on_items=lambda h: [],
        )
        with (
            patch.object(rows, "facts", return_value=fake_f),
            patch.object(
                rows, "own_hosts", return_value=["item:4", "item:7", "perk:8", "item:5", "item:4"]
            ),
        ):
            self.assertEqual(
                rows.exotic_parts("item:1", own),
                [
                    ("item:1", base),
                    ("item:4", "base host"),
                    ("item:5", "second base host"),
                    ("item:1", catalyst),
                    ("item:7", "catalyst item"),
                    ("perk:8", "catalyst perk"),
                ],
            )

    def test_exotic_parts_has_no_duplicates_in_real_data(self):
        """异域武器与异域护甲的实测说明不出现同名特性或 item-perk 亲子重复。"""
        facts = rows.facts()
        for page in rows.EXOTIC:
            for head in rows.heads(page):
                rec = facts.at(head)
                own = rows.zh(rec).get("realgame_details", "")
                parts = rows.exotic_parts(head, own)
                names = [
                    rows.name_of(h) for h, _ in parts if rows.name_of(h) and h != head
                ]
                dups = [
                    name
                    for name, count in collections.Counter(names).items()
                    if count > 1
                ]
                self.assertFalse(
                    dups,
                    f"{page} 中的 {head} ({rows.name_of(head)}) 存在重复特性说明: {dups}",
                )


class EntitySource(unittest.TestCase):
    """源稿与记录对得上：每一行的主键都落得到记录，那条记录名下有站内写的东西。

    源稿只剩分节、表头与主键清单，内容全在记录里。这两边一旦对不上，页面就会
    少一行或画出一行空的，而两边各自都是合法的 JSON 与 markdown，没有别的闸门
    看得见。同一页里同一枚主键出现 k 次时，那个来源名下要有 k 段（本体 1 段 +
    variants k-1 段）。
    """

    ROOT = TOOLS.parent
    BODY = tuple(sorted(rows.BODY))
    AUTHORED = rows.AUTHORED
    MANIFEST_TEXT = frozenset(
        {
            "name",
            "database_details",
            "itemTypeDisplayName",
            "itemTypeAndTierDisplayName",
            "flavorText",
            "sourceString",
            "displaySource",
        }
    )
    LANE = re.compile(r"^==\s*(.+?)\s*==$")

    def rows(self, slug):
        path = Path(shell.source_path(slug) or "")
        inside = False
        for n, line in enumerate(path.read_text(encoding="utf-8").split("\n"), 1):
            if line.startswith("列："):
                inside = True
                continue
            if not line.strip() or line.startswith("##"):
                inside = False
                continue
            if not inside or self.LANE.match(line.strip()):
                continue
            keys = line.partition("  ")[0].split()
            if keys:
                yield n, keys

    def page_rows(self):
        got = collections.defaultdict(set)
        for path in sorted((self.ROOT / "references" / "pages").glob("*.json")):
            one = json.loads(path.read_text(encoding="utf-8"))
            for sec in one.get("matrix") or ():
                got[one["page"]].update(sec.get("行") or ())
        return got

    def points_at(self, facts, head):
        row = facts.at(head) or {}
        kinds = self.socket_kinds()
        out = list(row.get("members") or ())
        out += (row.get("derived") or {}).get("catalyst") or ()
        for e in (row.get("sockets") or {}).get("socketEntries") or ():
            if kinds.get(str(e.get("socketTypeHash"))) not in ("intrinsic", "trait"):
                continue
            if e.get("singleInitialItemHash"):
                out.append(e["singleInitialItemHash"])
            out += [p["plugItemHash"] for p in e.get("reusablePlugItems") or ()]
        out += [
            p["perkHash"]
            for key in list(out)
            for p in (facts.at(key if ":" in str(key) else "item:%s" % key) or {}).get("perks") or ()
        ]
        return ["perk:%s" % x for x in out] + [
            str(x) if ":" in str(x) else "item:%s" % x for x in out
        ]

    @classmethod
    def socket_kinds(cls):
        if not hasattr(cls, "_kinds"):
            cls._kinds = {
                h: v["derived"]["kind"] for h, v in rows.facts().socket_types.items()
            }
        return cls._kinds

    def test_every_source_row_lands_on_a_record_that_says_something(self):
        facts = rows.facts()
        inpage = self.page_rows()
        nrows = refs = 0
        for slug in tuple(self.BODY) + tuple(self.AUTHORED):
            who = self.AUTHORED.get(slug)
            seen = collections.Counter()
            for n, keys in self.rows(slug):
                nrows += 1
                refs += len(keys)
                for key in keys:
                    self.assertIsNotNone(
                        facts.at(key), "%s:%d 主键 %s 落不到记录上" % (slug, n, key)
                    )
                seen[keys[0]] += 1
            for head, times in seen.items():
                if who is None:
                    said = dict(facts.mechanic(head))
                else:
                    said = rows.author_block(head, who)
                if not said and who is None:
                    said = {
                        k: v
                        for h in self.points_at(facts, head)
                        for k, v in facts.mechanic(h).items()
                    }
                self.assertTrue(
                    said or head in inpage.get(slug, ()),
                    "%s 的 %s 名下没有站内写的东西" % (slug, head),
                )
                if not said:
                    continue
                self.assertLessEqual(
                    times,
                    1,
                    "%s 的 %s 在源稿里出现 %d 次，记录里只有 1 段"
                    % (slug, head, times),
                )
        self.assertEqual(
            (nrows, refs),
            (2391, 2391),
            "源稿的行数或主键引用数变了：%d 行、%d 个引用" % (nrows, refs),
        )

    def test_an_enhancement_names_the_aspects_that_cause_it(self):
        """技能记录上的 `enhanced`：与 `by` 里任一枚星相关联的额外效果，生效条件在正文。

        页面在技能那一行下面画一行强化版，名字与图取 `by` 那几条记录，所以 `by`
        里每一枚都必须是星相；冰影分支的星相类目以 `.totems` 结尾。碎片对各项技能
        的作用写在碎片自己的说明里，不进这里。
        """
        facts = rows.facts()
        seen = 0
        for key, m in facts.mechanics.items():
            for e in m.get("enhanced") or ():
                seen += 1
                self.assertEqual(
                    set(e),
                    {"by", "details"},
                    "%s 的 enhanced 字段不对：%s" % (key, sorted(e)),
                )
                self.assertTrue(
                    e["details"], "%s 的 enhanced 没有说明" % key
                )
                self.assertTrue(e["by"], "%s 的 enhanced 没写星相" % key)
                for by in e["by"]:
                    aspect = facts.at(str(by))
                    self.assertIsNotNone(
                        aspect, "%s 的 enhanced.by %s 落不到记录上" % (key, by)
                    )
                    self.assertTrue(
                        (
                            (aspect.get("plug") or {})
                            .get("plugCategoryIdentifier", "")
                            .endswith((".aspects", ".totems"))
                        ),
                        "%s 的 enhanced.by %s 不是星相" % (key, by),
                    )
        self.assertEqual(seen, 30, "技能强化的条数变了：%d" % seen)

    def test_a_frame_note_per_weapon_type_names_types_that_carry_the_frame(self):
        """框架记录上的 `weaponTypes`：这枚框架在这几种枪型上的说明。

        同名框架在 manifest 里有好几枚 hash，却不是一个枪型一枚（攻击型框架的
        3468089894 同时用在七种枪型上），所以按枪型记在页面那一枚上，与
        `derived.rate[itemSubType]` 同一种键法。列出的每个枪型都要真有武器用着同名框架。
        """
        facts = rows.facts()
        carried = collections.defaultdict(set)
        for row in facts.items.values():
            frame = (row.get("derived") or {}).get("archetype")
            if frame:
                name = (
                    ((facts.items.get(str(frame)) or {}).get("i18n") or {})
                    .get("zh-CN", {})
                    .get("name")
                )
                carried[name].add(row.get("itemSubType"))
        seen = 0
        for key, m in facts.mechanics.items():
            if not m.get("weaponTypes"):
                continue
            row = facts.at(key) or {}
            name = (row.get("i18n") or {}).get("zh-CN", {}).get("name")
            for e in m.get("weaponTypes") or ():
                seen += 1
                self.assertEqual(
                    set(e),
                    {"itemSubType", "details"},
                    "%s 的 weaponTypes 字段不对：%s" % (key, sorted(e)),
                )
                self.assertTrue(
                    e["details"], "%s 的 weaponTypes 没有说明" % key
                )
                self.assertTrue(e["itemSubType"], "%s 的 weaponTypes 没写枪型" % key)
                stray = set(e["itemSubType"]) - carried[name]
                self.assertFalse(
                    stray,
                    "%s「%s」列了没有武器用它的枪型 %s" % (key, name, sorted(stray)),
                )
        self.assertEqual(seen, 12, "按枪型的框架说明条数变了：%d" % seen)

    def test_a_combination_row_lists_members_that_exist(self):
        """站内自发的「组合」：一行说的是几件东西合在一起——故我在与它的固有 Perk、
        框架，英勇利刃与插着的核心，手持超新星与四颗手雷加混沌加速。

        成员都要落到库里的记录上；成员本身再是站内自发的号，组合就套了第二层。
        """
        facts = rows.facts()
        combos = {k: r for k, r in facts.minted.items() if r.get("kind") == "combo"}
        for key, row in combos.items():
            members = row.get("members") or ()
            self.assertGreaterEqual(len(members), 2, "组合 %s 的成员不到两个" % key)
            for m in members:
                bare = str(m)[5:] if str(m).startswith("item:") else str(m)
                self.assertTrue(
                    bare in facts.items, "组合 %s 的成员 %s 不是库里的物品" % (key, m)
                )
        self.assertEqual(len(combos), 11, "组合的条数变了：%d" % len(combos))

    def test_minted_names_live_in_entities_json(self):
        """entities.json 里的自发实体都带非空 name。"""
        minted = rows.facts().entities
        for key, row in minted.items():
            self.assertTrue(row.get("name"), "entities %s 没有 name" % key)

    def test_a_mod_family_lists_members_that_exist(self):
        """模组族与组合同一条：members 都要落到物品表，不能再套一层 minted。"""
        facts = rows.facts()
        families = {k: r for k, r in facts.minted.items() if r.get("kind") == "mod_family"}
        self.assertTrue(families, "minted 里没有模组族")
        for key, row in families.items():
            members = row.get("members") or ()
            self.assertGreaterEqual(len(members), 2, "模组族 %s 的成员不到两个" % key)
            for m in members:
                bare = str(m)[5:] if str(m).startswith("item:") else str(m)
                self.assertTrue(
                    bare in facts.items,
                    "模组族 %s 的成员 %s 不是库里的物品" % (key, m),
                )


class CatalogAuthoredInvariants(unittest.TestCase):
    """I4：data/catalog/*.json 严格零人工字段，data/authored/**/*.json 严格零空字符串。"""

    FORBIDDEN_TOP = frozenset(
        {
            "realgame_details",
            "enhanced",
            "weaponTypes",
            "pvp_summary",
            "authors",
            "icon_local",
            "onItems",
            "onSets",
        }
    )
    FORBIDDEN_ZH = frozenset(
        {
            "realgame_details",
            "pvp_summary",
            "标签",
            "来源",
            "类型",
            "赛季",
            "更新",
            "属性变化",
            "异域 PERK",
            "效果",
            "费用",
        }
    )

    def test_catalog_has_zero_authored_fields(self):
        cat_dir = TOOLS.parent / "data" / "catalog"
        for name in ("items.json", "perks.json", "sets.json", "traits.json", "stats.json"):
            data = json.loads((cat_dir / name).read_text(encoding="utf-8"))
            for h, row in data.items():
                if not isinstance(row, dict):
                    continue
                for k in row:
                    self.assertFalse(
                        k in self.FORBIDDEN_TOP or k.startswith("site_"),
                        f"catalog/{name}#{h} 混入人工顶层键 {k!r}",
                    )
                zh = ((row.get("i18n") or {}).get("zh-CN")) or {}
                for k in zh:
                    self.assertFalse(
                        k in self.FORBIDDEN_ZH or k.startswith("site_"),
                        f"catalog/{name}#{h} 混入人工 zh-CN 键 {k!r}",
                    )

    def test_authored_has_zero_empty_strings(self):
        import authored

        auth_dir = TOOLS.parent / "data" / "authored"
        for p in sorted(auth_dir.rglob("*.json")):
            if p.parts[-2] == "calc" or p.name == "ddc-ignore.json":
                continue
            data = json.loads(p.read_text(encoding="utf-8"))
            authored.validate_sparse(data, p.relative_to(auth_dir).as_posix())


class ManifestLayer(unittest.TestCase):
    """事实层自身对得上：主键即记录里的 hash，双语键是那两个，前缀不混。

    蒸馏要读仓库外那份 190 MB 的 manifest，所以这里不跑 --distill，只查入库的
    那八份产物。查的是**换赛季重跑之后还成立的那些**：一条记录的 hash 与它的键
    对不上，下游按键查、按 hash 显示，两边指的就不是同一件东西了。
    """

    ROOT = TOOLS.parent / "data"
    ENTITIES = (
        "inventory-items.json",
        "sandbox-perks.json",
        "traits.json",
        "stats.json",
        "equipable-item-sets.json",
    )
    LOOKUPS = ("plug-sets.json", "socket-types.json", "stat-groups.json")

    def table(self, name):
        f = rows.facts()
        by_name = {
            "inventory-items.json": f.items,
            "sandbox-perks.json": f.perks,
            "traits.json": f.traits,
            "stats.json": f.stats,
            "equipable-item-sets.json": f.sets,
            "plug-sets.json": f.plug_sets,
            "socket-types.json": f.socket_types,
            "stat-groups.json": f.groups,
        }
        return by_name[name]

    def test_the_key_is_the_record_s_own_hash(self):
        """记录里不写 `hash`：键就是它。

        写下来是同一个事实存两处，30058 条逐条核对过零例外，还白占 1.1 MB。
        """
        for name in self.ENTITIES + self.LOOKUPS:
            with self.subTest(table=name):
                rows = self.table(name)
                bad = [k for k, v in rows.items() if "hash" in v]
                self.assertEqual(
                    bad[:5], [], "%s 有 %d 条又把 hash 写进了记录里" % (name, len(bad))
                )
                bad = [k for k in rows if not k.isdigit()]
                self.assertEqual(bad[:5], [], "%s 的键不是裸十进制 hash" % name)

    def test_only_the_lookups_reuse_the_small_numbers(self):
        """实体那几张表的号都在 1000 以上，站内自发号因此可以从小号开始发。

        Bungie 确实用小号——plug-sets 里最小的是 1，socket-types 里有 0——但那两张
        是算栏位用的字典，没有任何页面或配装指向它们。哪天有人把它们并进实体那一档，
        这一条当场报出，而不是静默撞号。
        """
        for name in self.ENTITIES:
            with self.subTest(table=name):
                small = sorted(int(k) for k in self.table(name) if int(k) < 1000)
                self.assertEqual(
                    small, [], "%s 里有小于 1000 的主键：%s" % (name, small[:5])
                )

    def test_bilingual_text_uses_bcp47_and_never_the_old_keys(self):
        """zh/en 换成了 zh-CN/en。漏改一处的症状是名字整列变空，不是报错。"""

        def walk(node, path=""):
            if isinstance(node, dict):
                if "zh" in node and "displayProperties" not in node:
                    bad.append(path)
                for k, v in node.items():
                    walk(v, path + "." + k)
            elif isinstance(node, list):
                for v in node:
                    walk(v, path + "[]")

        for name in self.ENTITIES:
            bad = []
            with self.subTest(table=name):
                walk(self.table(name))
                self.assertEqual(sorted(set(bad))[:5], [], "%s 里还有旧的 zh 键" % name)

    def test_manifest_facts_and_our_own_stay_on_their_own_sides(self):
        """根上只放 manifest 的字段，本项目算出来的只在 derived 里。

        边界一模糊就没人再分得清某个字段能不能跟着 manifest 重生成。
        """
        ours = {
            "release",
            "season",
            "breakerType",
            "craftable",
            "enhanceable",
            "tierable",
            "tiers",
            "archetype",
            "catalyst",
            "catalystInfo",
            "foundry",
            "rate",
            "kind",
            "lowerIsBetter",
            "socketed",
        }
        only_ours = ours - {"breakerType"}
        items = self.table("inventory-items.json")
        stray = sorted({k for v in items.values() for k in v} & only_ours)
        self.assertEqual(stray, [], "这些是本项目算的，不该出现在根上：%s" % stray)
        seen = {k for v in items.values() for k in v.get("derived") or {}}
        self.assertTrue(
            seen <= ours, "derived 里冒出没登记的字段：%s" % sorted(seen - ours)
        )
        set_ours = {"pieces"}
        sets = self.table("equipable-item-sets.json")
        stray = sorted({k for v in sets.values() for k in v} & set_ours)
        self.assertEqual(stray, [], "套装表根上出现本项目算的字段：%s" % stray)
        seen = {k for v in sets.values() for k in v.get("derived") or {}}
        self.assertTrue(
            seen <= set_ours,
            "套装表 derived 里冒出没登记的字段：%s" % sorted(seen - set_ours),
        )
        nonzero = sum(bool(v.get("breakerType")) for v in items.values())
        got = sum("breakerType" in (v.get("derived") or {}) for v in items.values())
        self.assertGreater(nonzero, 0, "manifest 自带的 breakerType 一条都没留下")
        self.assertGreater(
            got, 2000, "derived.breakerType 只覆盖 %d 条，推导没跑" % got
        )

    def test_the_normalised_socket_kinds_cover_what_the_site_slices(self):
        """插槽的语义标签是一处定义，切栏那一侧只读它，不再各归各的。

        manifest 的 categoryIdentifier 有 14 种叫法说的却是同几件事。这一条钉住
        六档主要标签都还在——某一档掉了的症状是那一栏整列不见，页面上看不出来。
        """
        kinds = collections.Counter(
            v["derived"]["kind"] for v in self.table("socket-types.json").values()
        )
        for want in ("intrinsic", "trait", "origin", "stat", "masterwork", "mod"):
            self.assertIn(want, kinds, "语义标签少了 %s" % want)
        self.assertLess(
            kinds["other"],
            80,
            "认不出的插槽类型涨到 %d 种，词表跟不上 manifest 了" % kinds["other"],
        )

    def test_the_hand_kept_facts_are_still_there(self):
        """manifest 里推不出来、只能人记的那几位。

        `lowerIsBetter` 那三项与另外 23 项的 statCategory 与 aggregationType 完全
        相同，没有任何一位把它们分开。掉了的症状是属性条方向画反，读者看不出来。
        """
        low = {
            h
            for h, v in self.table("stats.json").items()
            if (v.get("derived") or {}).get("lowerIsBetter")
        }
        self.assertEqual(
            low,
            {"447667954", "2961396640", "3481294762"},
            "越低越好的那三项变了：%s" % sorted(low),
        )
        items = self.table("inventory-items.json")
        arch = sum(
            1 for v in items.values() if (v.get("derived") or {}).get("archetype")
        )
        self.assertGreater(arch, 2000, "derived.archetype 只覆盖 %d 把枪" % arch)
        rate = {
            h: v["derived"]["rate"]
            for h, v in items.items()
            if (v.get("derived") or {}).get("rate")
        }
        self.assertGreater(len(rate), 150, "只有 %d 枚框架挂上射速" % len(rate))
        self.assertEqual(rate["3468089894"]["7"], 60, "霰弹枪攻击型框架的射速应是 60")
        self.assertEqual(rate["3468089894"]["10"], 25, "火箭攻击型框架的射速应是 25")

    def test_the_artifact_tiers_ride_on_the_artifact_s_own_item_record(self):
        """七件神器的档位分组挂在本体那条物品上，不单出一张表。

        那张表的键本来就是本体的 itemHash——单出一张等于同一个实体在两处各有
        一条记录，而且改了一处另一处不会跟着动。
        """
        items = self.table("inventory-items.json")
        arts = {
            k: v["derived"]["tiers"]
            for k, v in items.items()
            if "tiers" in (v.get("derived") or {})
        }
        self.assertEqual(len(arts), 7, "神器应有 7 件，实际 %d 件" % len(arts))
        for key, tiers in arts.items():
            with self.subTest(artifact=key):
                self.assertTrue(tiers, "%s 没有档位" % key)
                for tier in tiers:
                    self.assertTrue(tier["items"], "%s 有一档是空的" % key)

    def test_the_source_line_rides_on_the_item_not_a_second_table(self):
        """来源那一句并进物品记录，不单出一张收藏条目表。

        钉的是**接上没有**，不是接上多少条：库的范围随裁剪变，条数跟着变，而
        「有 collectibleHash 的都该有来源那一句」这条不变。
        """
        items = self.table("inventory-items.json")
        want = [k for k, v in items.items() if v.get("collectibleHash")]
        got = [
            k
            for k in want
            if "sourceString" in (items[k].get("i18n") or {}).get("zh-CN", {})
        ]
        self.assertGreater(
            len(want), 1000, "带 collectibleHash 的只有 %d 条" % len(want)
        )
        # 差的那几条是**收藏条目自己的 sourceString 就是空串**（manifest 里如此），
        # 不是没接上。库尔之影、原谅、狼毒那几件异域是这样，现在 9 条。
        self.assertLess(
            len(want) - len(got),
            20,
            "%d 条有收藏条目却没接上来源" % (len(want) - len(got)),
        )
        self.assertFalse(
            (self.ROOT / "collectibles.json").exists(),
            "collectibles.json 又出现了——它是物品记录的一部分",
        )

    def test_numeric_site_fields_do_not_live_in_i18n(self):
        """冷却秒数与回复倍率在根上。写进 i18n 编辑台改不到、页面也不读。"""
        items = self.table("inventory-items.json")
        stray = sorted(
            k
            for k, v in items.items()
            if set(((v.get("i18n") or {}).get("zh-CN") or {}))
            & {"site_cooldownSeconds", "site_recoveryMultiplier"}
        )
        self.assertEqual(stray, [], "这些记录把数值 site_ 写进了 i18n：%s" % stray)

    def test_plug_sets_are_flat_int_lists(self):
        plug_sets = self.table("plug-sets.json")
        self.assertEqual(len(plug_sets), 4232)
        bad = [
            k
            for k, v in plug_sets.items()
            if not isinstance(v, list) or not all(type(x) is int for x in v)
        ]
        self.assertEqual(bad[:5], [], "plug-sets.json 含非 list[int] 项：%s" % bad[:5])

    def test_ddc_ignore_uses_typed_refs_that_resolve(self):
        doc = json.loads((self.ROOT / "authored" / "ddc-ignore.json").read_text(encoding="utf-8"))
        f = rows.facts()
        legacy: list[tuple[str, str]] = []
        missing: list[tuple[str, object]] = []
        checked = 0
        for ent in doc["entries"]:
            for grp in ("targets", "record_actions"):
                for item in ent.get(grp) or ():
                    checked += 1
                    if "table" in item or "hash" in item:
                        legacy.append((ent["id"], grp))
                    ref = item.get("ref")
                    if not (isinstance(ref, str) and bool(resolve.REF_RE.match(ref)) and f.at(ref) is not None):
                        missing.append((ent["id"], ref))
            for item in ent.get("removed_site_notes") or ():
                if "table" in item or "hash" in item:
                    legacy.append((ent["id"], "removed_site_notes"))
                if "ref" in item:
                    checked += 1
                    ref = item.get("ref")
                    if not (isinstance(ref, str) and bool(resolve.REF_RE.match(ref)) and f.at(ref) is not None):
                        missing.append((ent["id"], ref))
        self.assertGreater(checked, 0)
        self.assertEqual(legacy[:5], [], "ddc-ignore.json 存在旧 table/hash 引用：%s" % legacy[:5])
        self.assertEqual(missing[:5], [], "ddc-ignore.json ref 无法解析：%s" % missing[:5])

    def test_authored_json_formatting_is_idempotent(self):
        auth_root = self.ROOT / "authored"
        structured = {
            "calc/dr.json",
            "calc/wd.json",
            "ddc-ignore.json",
            "schema/rec-fields.json",
        }
        with tempfile.TemporaryDirectory() as td:
            for p in sorted(auth_root.rglob("*.json")):
                rel = p.relative_to(auth_root).as_posix()
                raw = p.read_text(encoding="utf-8")
                data = json.loads(raw)
                with self.subTest(file=rel):
                    if rel in structured:
                        got = io_util.format_smart_json(data, max_inline=100, expand_depth=1)
                    else:
                        dst = Path(td) / rel
                        dst.parent.mkdir(parents=True, exist_ok=True)
                        authored.dump_map(str(dst), data)
                        got = dst.read_text(encoding="utf-8")
                    self.assertEqual(got, raw, "%s 格式与工具输出漂移" % rel)

    def test_catalog_perks_and_emblems_layout_invariants(self):
        perks = self.table("sandbox-perks.json")
        self.assertEqual(len(perks), 5200, "perks.json 不得裁剪，应保留全部 5200 条")
        emblems_path = self.ROOT / "catalog" / "emblems.json"
        emblems_lines = emblems_path.read_text(encoding="utf-8").splitlines()
        emblems = json.loads("\n".join(emblems_lines))
        self.assertEqual(len(emblems_lines), len(emblems) + 2, "emblems.json 应为 1 名片 1 行")
        sets_path = self.ROOT / "catalog" / "sets.json"
        sets_lines = sets_path.read_text(encoding="utf-8").splitlines()
        self.assertEqual(len(sets_lines), len(self.table("equipable-item-sets.json")) + 2, "sets.json 应为 1 套装 1 行")


class NakedText(unittest.TestCase):
    """两道漏着色闸门共用的裸文本视图：剥掉的标签必须留下隔断。

    「覆盖{el-void|虚空}护盾」剥完直接拼起来就是「覆盖护盾」，那是词表里的另一个
    术语。闸门因此报一条源稿里根本没有的漏着色，而源稿怎么改都过不去——着色标记
    本身就是那个隔断。s29 一篇配装源稿撞上过，整次构建卡死在这里。
    """

    def test_a_stripped_span_does_not_glue_its_neighbours(self):
        naked = items.naked_text(['长时间覆盖<span class="el-void">虚空</span>护盾'])
        self.assertNotIn("覆盖护盾", naked)
        self.assertIn("护盾", naked)

    def test_separate_fragments_do_not_glue(self):
        self.assertNotIn("覆盖护盾", items.naked_text(["…覆盖", "护盾…"]))

    def test_a_genuinely_naked_term_still_shows(self):
        self.assertIn("覆盖护盾", items.naked_text(["神圣之光给一层覆盖护盾"]))


class WeaponPage(unittest.TestCase):
    """军械库：入库的三份载荷与页壳是不是现跑生成器的产物；浏览器那一份属性算法
    与 facts.shown() 是不是逐值一致。"""

    @classmethod
    def setUpClass(cls):
        cls.facts = rows.facts()
        cls.out, cls.stats = weapons.build(cls.facts)

    def test_the_payload_on_disk_is_what_the_generator_makes_now(self):
        for rel, body in self.out.items():
            if rel.endswith("index.html"):
                body = markup.delta_bmarks(body)
                with self.subTest(rel=rel):
                    disk = (TOOLS.parent / "site" / rel).read_text(encoding="utf-8")
                    self.assertTrue(
                        disk == body,
                        "%s 与现跑生成器的产出对不上：跑 python3 tools/build-weapons.py"
                        % rel,
                    )
                continue
            with self.subTest(rel=rel):
                disk_gz = (TOOLS.parent / "site" / rel).read_bytes()
                self.assertEqual(
                    disk_gz,
                    body,
                    "%s 与现跑生成器的产出对不上：跑 python3 tools/build-weapons.py"
                    % rel,
                )

    def test_every_enhanced_perk_has_its_base_and_author_names_resolve(self):
        self.assertEqual(self.stats["orphans"], [])
        self.assertLessEqual(
            len(self.stats["mark_miss"]),
            weapons.MARK_MISS_BASELINE,
            "\n".join(self.stats["mark_miss"]),
        )

    def test_review_tier_and_role_fields_contain_no_prose_sentences(self):
        bad = []
        for author, entries in self.facts.reviews.items():
            for ref, rec in entries.items():
                for field in ("tier", "role"):
                    raw = rec.get(field)
                    if not raw:
                        continue
                    for seg in str(raw).split(markup.CELL_BREAK):
                        plain = markup.uncolor(seg).strip()
                        if re.search(r"[，。；！？]", plain) or len(plain) > 16:
                            bad.append(f"{author}/{ref}.{field}: {plain!r}")
        self.assertEqual(bad, [], "评级/定位字段混入长句评语：\n" + "\n".join(bad))

    def test_site_fx_validation_rejects_bad_and_stale_entries(self):
        self.assertEqual(self.stats["fx_bad"], [])
        self.assertEqual(self.stats["fx_stale"], [])
        fake_facts = type("FakeFacts", (), {
            "canonical": lambda self, ref: "item:100" if str(ref) == "item:101" else str(ref),
            "armory": {
                "perk-fx": {
                    "item:100": {"dmg": 1.1},
                    "item:200": {},
                    "item:201": [1, 2],
                    "item:300": {"dmg": 1.2},
                }
            },
        })()
        bad, stale = weapons.collect_site_fx_issues(
            {"p": [[101], [200], [201]]}, fake_facts
        )
        self.assertEqual(bad, ["200", "201"])
        self.assertEqual(stale, ["300"])

    def test_artifact_mods_follow_type_element_and_precision(self):
        """神器模组的适用范围：精准按枪型认，元素、枪型与稀有度按武器记录认。"""
        precise, typed = weapons.precise_types()
        self.assertEqual(
            typed - precise,
            {10, 11, 18, 23, 33},
            "打不出精准的只有火箭发射器、融合步枪、刀剑、榴弹发射器、偃月",
        )
        _, _, scopes = weapons.artifact_mods(self.facts)
        F = self.facts

        def first(**want):
            for h, r in F.items.items():
                if r.get("itemType") == 3 and all(
                    (r["inventory"]["tierType"] == 6) == v
                    if k == "exotic"
                    else r[k] == v
                    for k, v in want.items()
                ):
                    return weapons.traits_of(F, h, r, precise)
            self.fail("库里没有 %s 的武器" % want)

        sword, hand_cannon = (
            first(itemSubType=18),
            first(itemSubType=9, defaultDamageType=1),
        )
        rocket, exotic_rocket = (
            first(itemSubType=10, exotic=False),
            first(itemSubType=10, exotic=True),
        )
        explosive = weapons.traits_of(F, "1395261499", F.items["1395261499"], precise)
        grand_overture = weapons.traits_of(F, "1763584999", F.items["1763584999"], precise)
        for key, w, ok in (
            ("2903198432", sword, False),
            ("2903198432", explosive, False),
            ("2903198432", grand_overture, False),
            ("2903198432", hand_cannon, True),
            ("2742146822", hand_cannon, True),
            ("3585856467", rocket, True),
            ("3585856467", exotic_rocket, False),
            ("3585856471", hand_cannon, False),
        ):
            with self.subTest(key=key, w=w["itemSubType"]):
                self.assertIs(weapons.fits(scopes[key], w), ok)

    def test_weapon_progression_flags_and_enhanced_columns_match_sockets(self):
        F = self.facts
        idx_data = json.loads(gzip.decompress(self.out["weapons/index.json.gz"]).decode("utf-8"))
        pool_data = json.loads(gzip.decompress(self.out["weapons/pool.json.gz"]).decode("utf-8"))
        wrows = idx_data["w"]
        wpool = pool_data["w"]
        cell_lists = pool_data["L"]
        vtags = idx_data["v"]["vtag"]["w"]

        def socket_cats(h):
            return {
                w.get("categoryIdentifier", "")
                for e in (F.items[h].get("sockets") or {}).get("socketEntries") or ()
                for w in (F.socket_types.get(str(e.get("socketTypeHash"))) or {}).get("plugWhitelist") or ()
            }

        craft_n = enh_n = tier_n = 0
        row_by_h = {r[0]: (i, r) for i, r in enumerate(wrows)}
        for i, row in enumerate(wrows):
            h = row[0]
            flags = row[9]
            cats = socket_cats(h)
            want_craft = "crafting.plugs.weapons.mods.extractors" in cats
            want_enh = "crafting.plugs.weapons.mods.enhancers" in cats
            want_tier = bool(cats & set(facts.FLAG_SOCKETS["tierable"]))
            self.assertEqual(bool(flags & 4), want_craft, "%s craftable 标志与深视插槽不一致" % h)
            self.assertEqual(bool(flags & 32), want_enh, "%s enhanceable 标志与强化插槽不一致" % h)
            self.assertEqual(bool(flags & 8), want_tier, "%s tierable 标志与升阶插槽不一致" % h)
            self.assertFalse(want_craft and want_enh, "%s 不得同时是可锻造与仅可强化" % h)
            if want_craft:
                self.assertFalse(flags & 1, "可锻造武器 %s 不应是专家版" % h)
                self.assertFalse(flags & 2, "可锻造武器 %s 不应是全息版" % h)
                craft_n += 1
            if want_enh:
                enh_n += 1
            if want_tier:
                tier_n += 1
            for col in wpool[i][2]:
                role = col[1]
                has_enh = any(c[1] >= 0 for c in cell_lists[col[2]])
                if not want_tier:
                    if role in (0, 2):
                        self.assertFalse(has_enh, "非升阶武器 %s 不得在 stat/origin 栏带强化版" % h)
                    elif role == 1 and not want_enh:
                        self.assertFalse(has_enh, "不可强化武器 %s 不得在 trait 栏带强化版" % h)

        self.assertEqual(craft_n, 183)
        self.assertEqual(enh_n, 380)
        self.assertEqual(tier_n, 749)
        self.assertTrue((F.items["1983149589"].get("derived") or {}).get("catalystInfo"))
        self.assertTrue((F.items["3118061005"].get("derived") or {}).get("catalystInfo"))
        missing_ci = [
            h
            for h, r in F.items.items()
            if r.get("itemType") == 3
            and (r.get("derived") or {}).get("catalyst")
            and not (r.get("derived") or {}).get("catalystInfo")
        ]
        self.assertEqual(missing_ci, [], "异域武器催化缺失 catalystInfo：%s" % missing_ci)
        self.assertEqual((F.items["717150101"].get("derived") or {}).get("season"), 3)
        self.assertIsNone(rows.frame_row(F.items["2763843899"]))
        self.assertIsNone(rows.frame_row(F.items["4116518582"]))
        self.assertNotEqual(row_by_h["4024037919"][1][15], row_by_h["1644162710"][1][15])
        self.assertEqual(vtags.get("1744115122"), "任务版")
        self.assertEqual(vtags.get("3580904580"), "常规")

    def test_parse_ref_rejects_bare_digits(self):
        import resolve
        self.assertEqual(resolve.parse_ref("item:70083888"), "item:70083888")
        self.assertEqual(resolve.parse_ref("site:mod-ammo-gen"), "site:mod-ammo-gen")
        with self.assertRaises(SystemExit):
            resolve.parse_ref("70083888")
        with self.assertRaises(SystemExit):
            resolve.parse_ref("unknown:123")

    def test_tier_a_dual_anchor_fails_loud(self):
        import resolve
        fake = object.__new__(resolve.Facts)
        fake.aliases = {}
        fake.entities = {}
        fake.items = {
            "100": {
                "i18n": {"en": {"name": "Rampage"}, "zh-CN": {"name": "狂暴"}},
                "plug": {"plugCategoryIdentifier": "frames"},
                "inventory": {"tierType": 2},
            },
            "101": {
                "i18n": {"en": {"name": "Rampage"}, "zh-CN": {"name": "强化狂暴"}},
                "plug": {"plugCategoryIdentifier": "frames"},
                "inventory": {"tierType": 3},
            },
        }
        fake.mechanics = {
            "item:100": {"details": "base prose"},
            "item:101": {"details": "duplicate prose"},
        }
        with self.assertRaises(SystemExit):
            fake._build_equivalence()

    def js_function(self, text, name):
        head = re.search(r"^([ \t]*)function " + name + r" ?\(", text, re.M)
        assert head is not None, "weapons/app.js 里找不到 %s()" % name
        rest = text[head.end() :]
        close = re.search(r"^" + head.group(1) + r"\}$", rest, re.M)
        assert close is not None, "weapons/app.js 的 %s() 没找到收尾" % name
        return text[head.start() : head.end() + close.end()]

    def test_the_browser_computes_stats_exactly_like_facts_shown(self):
        """全部武器 ×（基础、基础 + 各栏每一枚插件、基础 + 大师杰作 10+T）逐值比。"""
        F = self.facts
        cases = {}
        for h, r in F.items.items():
            if r.get("itemType") != 3:
                continue
            gh = str(r["stats"]["statGroupHash"])
            base = collections.Counter()
            for s in r.get("investmentStats") or ():
                if not s.get("isConditionallyActive"):
                    base[str(s["statTypeHash"])] += s["value"]
            adds = set()
            for col in F.pool("item:%s" % h):
                for p in col.get("plugs") or ():
                    for s in F.items[str(p)].get("investmentStats") or ():
                        if not s.get("isConditionallyActive"):
                            adds.add((str(s["statTypeHash"]), s["value"]))
            for row in F.groups[gh].get("scaledStats") or ():
                sh = str(row["statHash"])
                values = {base[sh]} | {base[sh] + v for s, v in adds if s == sh}
                values |= {base[sh] + 10 + t for t in range(6)}
                for v in values:
                    cases[(gh, sh, v)] = None
        self.assertGreater(len(cases), 20000, "覆盖的格子少得不对，抽样逻辑坏了")
        curve_cache: dict[tuple[str, str], tuple[int, list[int]]] = {}
        for gh, grp in F.groups.items():
            for row in grp.get("scaledStats") or ():
                sh = str(row["statHash"])
                curve_cache[(gh, sh)] = (
                    row["maximumValue"],
                    [
                        n
                        for p in row["displayInterpolation"]
                        for n in (p["value"], p["weight"])
                    ],
                )
        rows_ = []
        for gh, sh, v in cases:
            want = facts.shown(
                {"investmentStats": [{"statTypeHash": int(sh), "value": v}]},
                F.groups[gh],
                sh,
            )
            max_val, curve = curve_cache[(gh, sh)]
            rows_.append([v, max_val, curve, want])
        text = (TOOLS.parent / "site" / "weapons" / "app.js").read_text(
            encoding="utf-8"
        )
        prog = "\n".join(
            self.js_function(text, n) for n in ("bankers", "interp", "shown")
        ) + (
            '\nvar rows = JSON.parse(require("fs").readFileSync(0, "utf8")), bad = [];'
            "\nrows.forEach(function (r) { var got = shown(r[0], [0, r[1], r[2], 0]);"
            " if (got !== r[3]) { bad.push([r[0], r[1], r[2].length, r[3], got]); } });"
            '\nprocess.stdout.write(JSON.stringify(bad.slice(0, 20)) + "\\n" + bad.length);'
        )
        done = subprocess.run(
            ["node", "-e", prog],
            input=json.dumps(rows_),
            capture_output=True,
            text=True,
            check=True,
        )
        sample, count = done.stdout.rsplit("\n", 1)
        self.assertEqual(
            int(count),
            0,
            "浏览器与 facts.shown 算得不一样（投资值, 上限, 曲线点数, 期望, 实得）：%s"
            % sample,
        )
        print(
            "\n  军械库属性：%d 格与 facts.shown 逐值一致" % len(rows_), file=sys.stderr
        )

    def test_range_and_reload_match_godroll_bygones(self):
        """Bygones 基础射程 48 / 填装 46 的换算与 godroll.tv 现网一致。"""
        text = (TOOLS.parent / "site" / "weapons" / "app.js").read_text(
            encoding="utf-8"
        )
        start = text.index("  var FRAME_EN = {")
        end = text.index("  function fmtM")
        prog = text[start:end] + (
            "var m = rangeMeters('脉冲步枪', '适配框架', 48, 17);"
            "var s = reloadSeconds('脉冲步枪', '主武器', 46);"
            "var bad = [];"
            "if (!m || Math.abs(m.hip - 19.6) > 1e-9) bad.push(['hip', m && m.hip]);"
            "if (!m || Math.abs(m.ads - 33.32) > 1e-9) bad.push(['ads', m && m.ads]);"
            "if (s == null || s.toFixed(2) !== '2.05') bad.push(['reload', s]);"
            "process.stdout.write(JSON.stringify(bad));"
        )
        done = subprocess.run(["node", "-e", prog], capture_output=True, text=True)
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(
            done.stdout, "[]", "Bygones 换算对不上 godroll：%s" % done.stdout
        )


class DeploySelection(unittest.TestCase):
    """发什么、剥不剥注释、清单怎么读——四个纯函数各自的判据。

    这些断言从前挂在 `deploy.py --check` 上，而那个选项**没有任何调用方**：
    package.json、ship.sh、.github 里都不拉它。keep()/uncomment()/strippable()/
    listing() 因此是发布链上唯一没有网的四个函数，而剥错注释的症状是
    「页面正常、闸门全绿，只是搜不到东西」。
    """

    def test_site_files_ship_and_sources_do_not(self):
        self.assertTrue(deploy.keep("site/armor-mods/icons/0a1b2c3d4e.webp"))
        self.assertTrue(
            deploy.keep("site/index.html")
            and deploy.keep("site/assets/search.json.gz")
            and deploy.keep("site/assets/pinyin-dict.json.gz")
            and deploy.keep("site/assets/pinyin-match.js")
            and deploy.keep("site/assets/boot.js")
            and deploy.keep("site/assets/engine.js")
            and deploy.keep("site/assets/test-notice.js")
        )
        self.assertTrue(
            deploy.keep("site/admin/index.html")
            and deploy.keep("site/admin/terms.json.gz")
        )
        self.assertTrue(deploy.keep("site/builds/shards/s29.json.gz"))
        self.assertTrue(deploy.keep("site/builds/view/index.html"))
        self.assertTrue(deploy.keep("site/builds/view.bundle.js"))
        self.assertTrue(deploy.keep("site/assets/rec/legendary-special.json.gz"))
        self.assertFalse(
            deploy.keep("site/rotation/eververse.json")
            or deploy.keep("site/rotation/xur.json")
            or deploy.keep("site/rotation/stats.json")
            or deploy.keep("site/rotation/likes.json")
        )
        self.assertFalse(
            deploy.keep("index.html") or deploy.keep("functions/api/index.js")
        )
        self.assertFalse(deploy.keep("tools/deploy.py"))
        self.assertFalse(deploy.keep("references/docs/changelog.md"))
        self.assertFalse(deploy.keep("CLAUDE.md") or deploy.keep("cloudbaserc.json"))

    def test_the_fact_layer_is_not_uploaded_and_nothing_on_the_site_wants_it(self):
        """data/ 是构建的输入，不是站点的资源。

        两头都要断言。keep() 挡住它，是因为产出里没有任何读者；哪天有人让某一页
        去 fetch 一份事实表，keep() 会静默地让那次请求 404——症状是「本地 npm start
        好好的，发上去那一块空了」。所以正查 keep()，反查产出里没有人引用它。
        """
        self.assertFalse(deploy.keep("data/manifest/items.json"))
        self.assertFalse(deploy.keep("data/index/weapon-perks.json"))
        root = TOOLS.parent
        want_code = re.compile(r"(?<!https:)(?<!http:)(?<![\w/.:-])(?:\.\.?/|/)*data/")
        want_html_attr = re.compile(
            r"""\b(?:href|src|data-src|action|poster)\s*=\s*["'](?:\.\.?/|/)*data/""",
            re.I,
        )
        script_re = re.compile(r"<script\b[^>]*>(.*?)</script>", re.I | re.S)
        wired, seen = [], 0
        for path in (root / "site").rglob("*"):
            if path.suffix not in (".html", ".js", ".css") or not path.is_file():
                continue
            rel = path.relative_to(root).as_posix()
            if not deploy.keep(rel):
                continue
            seen += 1
            text = path.read_text(encoding="utf-8", errors="ignore")
            if "data/" not in text:
                continue
            if path.suffix == ".html":
                hit = bool(want_html_attr.search(text)) or any(
                    want_code.search(m.group(1)) for m in script_re.finditer(text)
                )
            else:
                hit = bool(want_code.search(text))
            if hit:
                wired.append(rel)
        self.assertEqual(
            wired, [], "这些产出引用了 data/，而 keep() 不发它，线上会 404"
        )
        self.assertGreater(seen, 100, "只扫到 %d 个产出，反查这一半没生效" % seen)

    def test_listing_drops_the_files_that_never_ship(self):
        self.assertEqual(
            deploy.listing("a.md\0site/index.html\0tools/x.py\0"), ["index.html"]
        )

    def test_block_comments_go_but_line_numbers_stay(self):
        self.assertEqual(deploy.uncomment("a/*x\ny*/b"), "a\nb")
        self.assertEqual(deploy.uncomment("a/*x*/b"), "ab")
        self.assertEqual(deploy.uncomment("a"), "a")

    def test_uncomment_handles_control_flow_block_and_postfix_regex_edges(self):
        self.assertEqual(
            deploy.uncomment(r"if (x) /a\/*b/.test(s);"),
            r"if (x) /a\/*b/.test(s);",
        )
        self.assertEqual(
            deploy.uncomment(r"{ foo(); } /a\/*b/.test(s);"),
            r"{ foo(); } /a\/*b/.test(s);",
        )
        self.assertEqual(
            deploy.uncomment("const y = a++ / b /* rm */ / c;"),
            "const y = a++ / b  / c;",
        )

    def test_a_comment_marker_inside_a_string_makes_the_file_untouchable(self):
        self.assertTrue(deploy.strippable("i{color:red} /* 说明 */"))
        self.assertFalse(deploy.strippable('var a = "x/*y";'))
        self.assertFalse(deploy.strippable("var a = 'x*/y';"))

    def test_every_shipped_stylesheet_and_script_survives_the_stripper(self):
        skipped = [
            rel
            for rel in (
                "assets/site.css",
                "assets/app.js",
                "admin/shared.js",
                "admin/admin.js",
                "admin/dialect.js",
                "builds/new/form.js",
                "assets/chart.js",
                "assets/rota.js",
                "assets/home.js",
                "weapons/app.js",
                "weapons/pvp.js",
                "weapons/style.css",
            )
            if not deploy.strippable(
                (TOOLS.parent / "site" / rel).read_text(encoding="utf-8")
            )
        ]
        self.assertEqual(
            skipped, [], "这些文件的字符串里出现了 /* 或 */，整个文件会原样发"
        )


class Deployment(Isolated):
    TARGET = "1" * 40

    def setUp(self):
        super().setUp()
        self.file("cloudbaserc.json", '{"envId":"offline-fixture"}')
        self.file("site/index.html", "published contents")
        self.replace(deploy, "ROOT", self.root)
        self.replace(deploy, "SITE", self.root / "site")
        self.replace(sys, "argv", ["deploy.py"])
        self.statuses = ["", "", "", "", ""]
        self.heads = [self.TARGET] * 5
        self.files = "site/index.html\0"
        self.gone = "site/old/index.html\0"
        self.tracked = None
        self.base = "0" * 40
        self.sync_code = 0
        self.fail_tcb = ""
        self.node_error = ""
        self.bun_handler = None
        self.calls = []
        self.uploaded = None
        self.staged = {}
        self.replace(deploy, "git", self.git)
        self.replace(subprocess, "run", self.command)
        mkdtemp = tempfile.mkdtemp
        self.replace(tempfile, "mkdtemp", lambda **kw: mkdtemp(dir=self.root, **kw))

    def git(self, *args):
        self.calls.append(("git", args))
        if args == ("status", "--porcelain"):
            return self.statuses.pop(0)
        if args == ("rev-parse", "HEAD"):
            return self.heads.pop(0)
        if args == ("rev-parse", "--git-common-dir"):
            return ".git"
        if args == ("ls-tree", "-rz", "--name-only", self.TARGET, "--", deploy.PREFIX):
            return self.files if self.tracked is None else self.tracked
        if args[:4] == ("diff", "--no-renames", "--name-only", "-z"):
            self.assertEqual(args[-2:], (self.base, self.TARGET))
            if args[4] == "--diff-filter=d":
                return self.files
            if args[4] == "--diff-filter=D":
                return self.gone
        if args == ("update-ref", deploy.REF, self.TARGET):
            return ""
        return forbidden(args)

    def command(self, args, **kw):
        self.assertEqual(kw["cwd"], self.root)
        self.calls.append(("command", tuple(args)))
        if args == ["git", "rev-parse", "--verify", deploy.REF]:
            return SimpleNamespace(stdout=self.base, returncode=0 if self.base else 1)
        if args == [sys.executable, "tools/sync.py"]:
            return SimpleNamespace(returncode=self.sync_code)
        if args[:2] == ["node", "--check"] or args[:2] == ["node", "-e"]:
            return SimpleNamespace(
                returncode=int(bool(self.node_error)), stderr=self.node_error
            )
        if self.bun_handler is not None and len(args) >= 3 and args[1:3] == ["build", "--no-bundle"]:
            return self.bun_handler(args, kw)
        if args[:3] == ["tcb", "hosting", "deploy"]:
            self.assertEqual(args[-2:], ["-e", "offline-fixture"])
            self.assertEqual(kw.get("input"), "y\n" if "--prune" in args else None)
            stage = Path(args[3])
            self.staged = {
                p.relative_to(stage).as_posix(): p.read_text(encoding="utf-8")
                for p in stage.rglob("*")
                if p.is_file()
            }
            self.uploaded = self.staged.get("index.html")
            return SimpleNamespace(returncode=int(self.fail_tcb == "deploy"))
        if args[:3] == ["tcb", "hosting", "delete"]:
            return SimpleNamespace(returncode=int(self.fail_tcb == "delete"))
        return forbidden(args, kw)

    def remote(self):
        return [
            args for kind, args in self.calls if kind == "command" and args[0] == "tcb"
        ]

    def refs(self):
        return [
            args
            for kind, args in self.calls
            if kind == "git" and args[0] == "update-ref"
        ]

    def test_the_manifest_answers_on_its_own_without_replaying_the_process(self):
        self.files, self.gone = (
            "site/index.html\0site/new/index.html\0",
            "site/old/index.html\0",
        )
        self.assertEqual(
            deploy.plan(False, self.base, self.TARGET),
            (["index.html", "new/index.html"], ["old/index.html"]),
        )
        self.assertEqual(
            deploy.plan(True, self.base, self.TARGET),
            (["index.html", "new/index.html"], []),
        )

    def test_the_manifest_never_ships_sources_or_tools(self):
        self.files = (
            "site/index.html\0tools/deploy.py\0CLAUDE.md\0references/docs/a.md\0"
        )
        self.gone = ""
        self.assertEqual(
            deploy.plan(False, self.base, self.TARGET), (["index.html"], [])
        )

    def test_sync_failure_blocks_upload_delete_and_ref(self):
        self.sync_code = 1
        self.assertIn("同步失败", self.exits(deploy.main))
        self.assertEqual((self.remote(), self.refs()), ([], []))

    def test_sync_failure_is_failure_even_without_files(self):
        self.files = self.gone = ""
        self.sync_code = 1
        self.exits(deploy.main)
        self.assertEqual((self.remote(), self.refs()), ([], []))

    def test_sync_source_changes_require_build_commit(self):
        self.statuses[1] = " M references/docs/a.md"
        self.assertIn("同步改动了源稿", self.exits(deploy.main))
        self.assertEqual((self.remote(), self.refs()), ([], []))

    def test_head_changes_before_staging_stop_all_sends(self):
        self.heads[1] = "2" * 40
        self.exits(deploy.main)
        self.assertIsNone(self.uploaded)
        self.assertEqual((self.remote(), self.refs()), ([], []))

    def test_head_changes_during_staging_stop_all_sends(self):
        self.heads[2] = "2" * 40
        self.exits(deploy.main)
        self.assertEqual((self.remote(), self.refs()), ([], []))

    def test_worktree_changes_during_staging_stop_all_sends(self):
        self.statuses[3] = " M site/index.html"
        self.exits(deploy.main)
        self.assertEqual((self.remote(), self.refs()), ([], []))

    def test_upload_failure_prevents_deletion_and_ref(self):
        self.fail_tcb = "deploy"
        self.exits(deploy.main)
        self.assertEqual([args[2] for args in self.remote()], ["deploy"])
        self.assertEqual(self.refs(), [])

    def test_delete_failure_never_advances_ref(self):
        self.fail_tcb = "delete"
        self.exits(deploy.main)
        self.assertEqual([args[2] for args in self.remote()], ["deploy", "delete"])
        self.assertEqual(self.refs(), [])

    def _retry(self, tracked, *args):
        self.statuses = [""] * 5
        self.heads = [self.TARGET] * 5
        self.files = self.gone = self.fail_tcb = ""
        self.tracked = tracked
        self.calls.clear()
        self.staged.clear()
        self.output.seek(0)
        self.output.truncate()
        sys.argv = ["deploy.py", *args]

    def test_rollback_reconciles_partial_deploy_even_with_empty_diff(self):
        self.file("site/new.html", "new in B")
        self.files += "site/new.html\0site/rotation/likes.json\0"
        self.gone += "site/rotation/xur.json\0"
        self.fail_tcb = "delete"
        self.exits(deploy.main)
        self.assertEqual(self.staged, {"index.html": "published contents", "new.html": "new in B"})

        self.file("site/index.html", "A")
        self.file("site/old/index.html", "restored")
        tracked = "site/index.html\0site/old/index.html\0site/untouched.html\0site/rotation/likes.json\0"
        self._retry(tracked, "--dry-run")
        deploy.main()
        self.assertEqual((self.remote(), self.refs()), ([], []))
        preview = self.output.getvalue()
        self.assertIn("+ index.html", preview)
        self.assertIn("+ old/index.html", preview)
        self.assertIn("- new.html", preview)

        self._retry(tracked)
        deploy.main()
        self.assertEqual(self.staged, {"index.html": "A", "old/index.html": "restored"})
        self.assertEqual([c[3] for c in self.remote() if c[2] == "delete"], [deploy.CLOUD + "/new.html"])
        self.assertEqual(self.refs(), [("update-ref", deploy.REF, self.TARGET)])
        self._retry(tracked)
        deploy.main()
        self.assertEqual(self.remote(), [])

    def test_repeated_failures_keep_both_uploads_and_delete_only_work(self):
        self.files = ""
        self.fail_tcb = "delete"
        self.exits(deploy.main)
        self._retry("site/index.html\0site/second.html\0site/old/index.html\0")
        self.file("site/old/index.html", "restored")
        self.file("site/second.html", "second attempt")
        self.files = "site/second.html\0"
        self.fail_tcb = "deploy"
        self.exits(deploy.main)

        self._retry("site/index.html\0site/old/index.html\0")
        deploy.main()
        self.assertEqual(self.staged, {"old/index.html": "restored"})
        self.assertEqual([c[3] for c in self.remote() if c[2] == "delete"], [deploy.CLOUD + "/second.html"])

    def test_failed_prune_restores_deleted_paths_and_republishes_on_incremental_retry(self):
        self.stack.enter_context(patch.dict(sys.modules, {"sync": sync}))
        republished = []
        self.replace(sync, "api", lambda action, **kw: republished.append(action))
        sys.argv = ["deploy.py", "--all", "--prune"]
        self.files += "site/new.html\0"
        self.file("site/new.html", "pruned release")
        self.fail_tcb = "deploy"
        self.exits(deploy.main)

        self.file("site/old/index.html", "restored")
        self._retry("site/index.html\0site/old/index.html\0")
        deploy.main()
        self.assertEqual(self.staged["old/index.html"], "restored")
        self.assertNotIn("--prune", self.remote()[0])
        self.assertEqual([c[3] for c in self.remote() if c[2] == "delete"], [deploy.CLOUD + "/new.html"])
        self.assertEqual(republished, ["sync_rotation", "sync_xur", "sync_weekly", "stats", "likes"])

    def test_success_uploads_exact_contents_and_pins_target(self):
        deploy.main()
        self.assertEqual(self.uploaded, "published contents")
        self.assertEqual([args[2] for args in self.remote()], ["deploy", "delete"])
        self.assertEqual(self.remote()[1][3], "%s/old/index.html" % deploy.CLOUD)
        self.assertEqual(self.refs(), [("update-ref", deploy.REF, self.TARGET)])

    def checked(self):
        return [
            args[2]
            for kind, args in self.calls
            if kind == "command" and args[:2] == ("node", "--check")
        ]

    def test_staging_strips_indentation_and_keeps_every_line(self):
        # 无 bun 时 JS 回退到去缩进（保留每行行号）；CSS 走 minify_css 状态机压缩。
        self.replace(shutil, "which", lambda _: None)
        css = (
            "/* 版心\n   两行说明 */\n.a :hover {\n  width: calc(100% - 2px);  \n\t}\n"
        )
        js = (
            "/* 模块说明，`code` 不是模板字符串 */\nfunction f(x) {\n    if (x) {\n"
            "        return 'a  b';\n    }\n}\n"
        )
        self.file("site/assets/a.css", css)
        self.file("site/assets/a.js", js)
        self.files = "site/index.html\0site/assets/a.css\0site/assets/a.js\0"
        deploy.main()
        self.assertEqual(
            self.staged["assets/a.css"],
            ".a :hover{width:calc(100% - 2px)}",
        )
        self.assertEqual(
            self.staged["assets/a.js"],
            "\nfunction f(x) {\nif (x) {\nreturn 'a  b';\n}\n}\n",
        )
        self.assertEqual(self.staged["assets/a.js"].count("\n"), js.count("\n"))
        self.assertEqual(self.staged["index.html"], "published contents")
        self.assertEqual(
            [Path(p).relative_to(self.root).parts[1:] for p in self.checked()],
            [("assets", "a.js")],
        )
        self.assertEqual(self.refs(), [("update-ref", deploy.REF, self.TARGET)])

    def test_template_literals_and_continued_strings_keep_their_indentation(self):
        self.replace(shutil, "which", lambda _: None)
        js_sources = {
            "assets/tpl.js": "const s = `\n  <b>\n    x\n  </b>`;\n",
            "assets/cont.js": "var s = 'a\\\n    b';\n",
        }
        css_rel = "assets/cont.css"
        css_text = '.a::after {\n  content: "x\\\n    y";\n}\n'
        for rel, text in js_sources.items():
            self.file("site/" + rel, text)
        self.file("site/" + css_rel, css_text)
        self.files = (
            "site/index.html\0"
            + "".join("site/%s\0" % rel for rel in js_sources)
            + "site/%s\0" % css_rel
        )
        deploy.main()
        for rel, text in js_sources.items():
            self.assertEqual(self.staged[rel], text, rel)
            self.assertIn("%s 有反引号或行尾反斜杠" % rel, self.output.getvalue())
        self.assertEqual(self.staged[css_rel], '.a::after{content:"x\\\n    y"}')
        self.assertEqual(self.checked(), [])
        self.assertEqual(self.refs(), [("update-ref", deploy.REF, self.TARGET)])

    def test_a_script_that_fails_node_check_after_staging_stops_every_send(self):
        self.replace(shutil, "which", lambda _: None)
        self.file("site/assets/a.js", "if (x) {\n    y();\n}\n")
        self.files = "site/index.html\0site/assets/a.js\0"
        self.node_error = "SyntaxError: Unexpected token '}'"
        message = self.exits(deploy.main)
        for part in ("assets/a.js", "node --check", self.node_error):
            self.assertIn(part, message)
        self.assertEqual((self.remote(), self.refs()), ([], []))
        self.assertEqual(
            list(self.root.glob("starside-deploy-*")), [], "暂存目录没清掉"
        )

    def test_minify_css_preserves_semantics_and_edge_cases(self):
        self.assertEqual(
            deploy.minify_css("/* c */\n.a :hover {\n  width: calc(100% - 2px);\n}\n"),
            ".a :hover{width:calc(100% - 2px)}",
        )
        self.assertEqual(
            deploy.minify_css(
                '.x {\n  --empty:  ;\n  background: url("a  b.png");\n  content: "\u00a0hi";\n}\n'
            ),
            '.x{--empty: ;background:url("a  b.png");content:"\u00a0hi"}',
        )
        self.assertEqual(
            deploy.minify_css(".a::after {\n  content: \"a  b\\\"c\";\n}\n"),
            '.a::after{content:"a  b\\"c"}',
        )
        self.assertEqual(
            deploy.minify_css("a/*c*/:hover{color:red}"),
            "a:hover{color:red}",
        )
        self.assertEqual(
            deploy.minify_css("div/*c*/.foo{color:red}"),
            "div.foo{color:red}",
        )
        self.assertEqual(
            deploy.minify_css("p{margin:10px/*c*/20px}"),
            "p{margin:10px 20px}",
        )

    def test_bun_batch_minification_dispatches_once_and_runs_node_check(self):
        self.replace(shutil, "which", lambda name: "/fake/bun" if name == "bun" else None)
        self.file("site/assets/a.js", "function a() { return 1; }\n")
        self.file("site/assets/b.js", "function b() { return 2; }\n")
        self.file("site/assets/a.css", ".x {\n  color: red;\n}\n")
        self.files = "site/index.html\0site/assets/a.js\0site/assets/b.js\0site/assets/a.css\0"
        bun_calls = []

        def fake_bun(args, _kw):
            bun_calls.append(args)
            outdir = Path(args[args.index("--outdir") + 1])
            root_dir = Path(args[args.index("--root") + 1])
            entries = args[args.index("--root") + 2 :]
            for entry in entries:
                rel = Path(entry).relative_to(root_dir)
                dst = outdir / rel
                dst.parent.mkdir(parents=True, exist_ok=True)
                dst.write_text("/*min*/" + Path(entry).read_text(encoding="utf-8").strip(), encoding="utf-8")
            return SimpleNamespace(returncode=0, stdout="", stderr="")

        self.bun_handler = fake_bun
        deploy.main()
        self.assertEqual(len(bun_calls), 1, "应一次性批量调用 bun build")
        self.assertEqual(self.staged["assets/a.css"], ".x{color:red}")
        self.assertEqual(self.staged["assets/a.js"], "/*min*/function a() { return 1; }")
        self.assertEqual(self.staged["assets/b.js"], "/*min*/function b() { return 2; }")
        node_batch = [
            args for kind, args in self.calls if kind == "command" and args[:2] == ("node", "-e")
        ]
        self.assertEqual(len(node_batch), 1, "批量压缩后的 JS 应走 node 语法校验")
        checked_rels = [pair[0] for pair in json.loads(node_batch[0][3])]
        self.assertEqual(checked_rels, ["assets/a.js", "assets/b.js"])
        self.assertEqual(self.refs(), [("update-ref", deploy.REF, self.TARGET)])

    def test_dry_run_has_no_sync_remote_or_ref(self):
        self.replace(sys, "argv", ["deploy.py", "--dry-run"])
        deploy.main()
        self.assertEqual((self.remote(), self.refs()), ([], []))
        self.assertNotIn(("command", (sys.executable, "tools/sync.py")), self.calls)

    def test_no_sync_skips_sync_and_still_uploads(self):
        self.replace(sys, "argv", ["deploy.py", "--no-sync"])
        deploy.main()
        self.assertNotIn(("command", (sys.executable, "tools/sync.py")), self.calls)
        self.assertEqual(self.uploaded, "published contents")
        self.assertEqual(self.refs(), [("update-ref", deploy.REF, self.TARGET)])

    def test_missing_deploy_ref_requires_all_even_dry(self):
        self.base = ""
        self.replace(sys, "argv", ["deploy.py", "--dry-run"])
        self.assertIn("--all", self.exits(deploy.main))
        self.assertEqual((self.remote(), self.refs()), ([], []))

    def test_full_prune_preserves_explicit_safe_confirm(self):
        self.base = ""
        self.replace(sys, "argv", ["deploy.py", "--all", "--prune"])
        republished = []
        self.stack.enter_context(patch.dict(sys.modules, {"sync": sync}))
        self.replace(
            sync,
            "api",
            lambda action, **kw: republished.append((action, kw.get("republish"))) or {"ok": 1},
        )
        deploy.main()
        self.assertEqual(len(self.remote()), 1)
        self.assertIn("--prune", self.remote()[0])
        self.assertIn("--safe", self.remote()[0])
        self.assertEqual(self.refs(), [("update-ref", deploy.REF, self.TARGET)])
        self.assertEqual(
            republished,
            [("sync_rotation", True), ("sync_xur", True), ("sync_weekly", True), ("stats", True), ("likes", True)],
        )

    def test_full_prune_continues_second_republish_if_first_fails(self):
        self.base = ""
        self.replace(sys, "argv", ["deploy.py", "--all", "--prune"])
        republished = []
        self.stack.enter_context(patch.dict(sys.modules, {"sync": sync}))

        def fake_api(action, **kw):
            republished.append(action)
            if action == "sync_rotation":
                raise RuntimeError("boom")
            return {"ok": 1}

        self.replace(sync, "api", fake_api)
        with self.assertRaises(RuntimeError):
            deploy.main()
        self.assertEqual(republished, ["sync_rotation", "sync_xur", "sync_weekly", "stats", "likes"])
        self.assertEqual(self.refs(), [])

    def test_full_prune_preview_identifies_unqueried_deletions(self):
        self.replace(sys, "argv", ["deploy.py", "--all", "--prune", "--dry-run"])
        deploy.main()
        text = self.output.getvalue()
        for part in (
            "全量",
            "offline-fixture",
            deploy.CLOUD,
            "prune：开启",
            "未查询远端",
        ):
            self.assertIn(part, text)
        self.assertEqual((self.remote(), self.refs()), ([], []))
        self.assertNotIn(("command", (sys.executable, "tools/sync.py")), self.calls)

    def test_collapse_deletes_merges_emptied_dirs_and_protects_live_and_skip(self):
        gone = [
            "builds/s29/a/index.html",
            "builds/s29/a/desc.js",
            "builds/s29/b/index.html",
            "builds/lone/index.html",
            "mixed/dead/1.html",
            "mixed/dead/2.html",
            "mixed/single.html",
            "rotation/old-1.json",
            "rotation/old-2.json",
            "old/1.html",
            "old/2.html",
        ]
        live = [
            "builds/index.html",
            "mixed/keep.html",
            "old-2/keep.html",
        ]
        del_dirs, del_files = deploy.collapse_deletes(gone, live)
        self.assertEqual(del_dirs, ["builds/s29", "mixed/dead", "old"])
        self.assertEqual(
            del_files,
            [
                "builds/lone/index.html",
                "mixed/single.html",
                "rotation/old-1.json",
                "rotation/old-2.json",
            ],
        )

    def test_bulk_dir_deletion_runs_single_dir_delete_command(self):
        self.files = "site/index.html\0site/builds/index.html\0"
        self.gone = (
            "site/builds/s29/a/index.html\0"
            "site/builds/s29/a/desc.js\0"
            "site/builds/s29/b/index.html\0"
        )
        self.file("site/builds/index.html", "builds index")
        deploy.main()
        dels = [args for args in self.remote() if args[2] == "delete"]
        self.assertEqual(
            dels,
            [("tcb", "hosting", "delete", f"{deploy.CLOUD}/builds/s29", "--dir", "-e", "offline-fixture")],
        )
        self.assertEqual(self.refs(), [("update-ref", deploy.REF, self.TARGET)])

    def test_multiple_scattered_deletes_all_run(self):
        self.files = "site/index.html\0"
        self.gone = "site/a.html\0site/b.html\0site/c.html\0"
        deploy.main()
        dels = sorted(args[3] for args in self.remote() if args[2] == "delete")
        self.assertEqual(
            dels,
            [f"{deploy.CLOUD}/a.html", f"{deploy.CLOUD}/b.html", f"{deploy.CLOUD}/c.html"],
        )
        self.assertEqual(self.refs(), [("update-ref", deploy.REF, self.TARGET)])

    def test_concurrent_delete_failure_blocks_ref(self):
        self.files = "site/index.html\0"
        self.gone = "site/a.html\0site/b.html\0"
        self.fail_tcb = "delete"
        self.exits(deploy.main)
        self.assertEqual(self.refs(), [])


class Deletion(Isolated):
    ID = "builds/s29-fixture/one-hunter"
    A_MD = "# A\n推荐人：甲\n"
    B_MD = "# B\n推荐人：甲\n"
    A = migrate.dump(migrate.parse(A_MD))
    B = migrate.dump(migrate.parse(B_MD))
    A_DB = migrate.write(migrate.parse(A_MD))
    B_DB = migrate.write(migrate.parse(B_MD))

    def setUp(self):
        super().setUp()
        self.replace(sync, "ROOT", str(self.root))
        self.replace(sync, "REFS", str(self.root / "references"))
        self.replace(sync, "BASE", str(self.root / ".git/starside-sync.json"))
        self.path = self.file("references/" + self.ID + ".json", self.A)
        self.file(
            ".git/starside-sync.json", json.dumps({self.ID: sync.sha1(self.A_DB)})
        )
        self.db = {self.ID: self.A_DB}
        self.landed = {self.ID: sync.sha1(self.A_DB)}
        self.versions = {}
        self.landing_pending = set()
        self.build_errors = {}
        self.replace(sync, "recs_on_disk", dict)
        self.subs = [
            {
                "_id": "approved",
                "ok": 1,
                "drop": 0,
                "season": "s29-fixture",
                "slug": "one-hunter",
                "md": self.A_MD,
            },
            {
                "_id": "delete",
                "ok": 1,
                "drop": 1,
                "season": "s29-fixture",
                "slug": "one-hunter",
                "md": self.A_MD,
            },
        ]
        self.calls = []
        self.fail_drop = False
        self.fail_mark = ""
        self.fail_push = ""
        self.replace(sync, "api", self.api)

    def api(self, action, **kw):
        self.calls.append((action, kw))
        if action == "rpull":
            return {"recs": [], "more": 0}
        if action == "pull":
            return {
                "landedSnapshot": 2,
                "docs": [
                    {"_id": key, "hash": sync.sha1(md), "landed": self.landed.get(key, ""),
                     **({"landedVersion": self.versions[key]} if key in self.versions else {}),
                     "landingPending": key in self.landing_pending,
                     **({} if kw.get("heads") else {"md": md, "buildErrors": self.build_errors.get(key, [])})}
                    for key, md in self.db.items()
                ]
            }
        if action == "landed":
            if sync.is_build(kw["id"]):
                if kw.get("baseLandedVersion") != self.versions.get(kw["id"], ""):
                    raise RuntimeError("conflict")
                self.versions[kw["id"]] = f"landed-{len(self.calls)}"
                self.landing_pending.discard(kw["id"])
            self.landed[kw["id"]] = kw["hash"]
            return {"ok": 1}
        if action == "list":
            return {"subs": copy.deepcopy(self.subs)}
        if action == "drop":
            if self.fail_drop:
                raise RuntimeError("injected drop failure")
            self.db.pop(kw["id"], None)
            self.subs = [
                s
                for s in self.subs
                if not (
                    s["ok"] == 1
                    and "builds/%s/%s" % (s["season"], s["slug"]) == kw["id"]
                )
            ]
            return {"ok": 1}
        if action == "mark":
            if kw["id"] == self.fail_mark:
                raise RuntimeError("injected mark failure")
            for sub in self.subs:
                if sub["_id"] == kw["id"]:
                    sub["ok"] = kw["ok"]
                    return {"ok": 1}
            raise AssertionError("unknown sub")
        if action == "push":
            if kw["id"] == self.fail_push:
                raise RuntimeError("injected push failure")
            md = gzip.decompress(base64.b64decode(kw["gz"])).decode()
            key = kw["id"]
            if "baseLandedVersion" in kw and kw["baseLandedVersion"] != self.versions.get(key, ""):
                raise RuntimeError("conflict")
            self.db[key] = md
            if sync.is_build(key):
                self.versions[key] = f"push-{len(self.calls)}"
            if "approval" in kw or "baseLandedVersion" in kw:
                if "approval" in kw:
                    self.landed[key] = ""
                self.landing_pending.add(key)
                return {"ok": 1, "landedVersion": self.versions[key]}
            self.landing_pending.discard(key)
            self.landed[key] = sync.sha1(md)
            return {"ok": 1}
        return forbidden(action, kw)

    def drops(self):
        return [kw["id"] for action, kw in self.calls if action == "drop"]

    def changed(self):
        self.path.write_text(self.B, encoding="utf-8")

    def test_conflicting_modes_reject_before_any_action(self):
        before = Path(sync.BASE).read_bytes()
        for args in (
            ["--seed", "--mine", self.ID],
            ["--seed", "--theirs", self.ID],
            ["--mine", self.ID, "--theirs", self.ID],
            ["--mi", self.ID],
        ):
            with self.subTest(args=args):
                self.replace(sys, "argv", ["sync.py", *args])
                with redirect_stderr(io.StringIO()):
                    self.assertEqual(self.exits(sync.main), "2")
                self.assertEqual(self.calls, [])
                self.assertEqual(self.path.read_text(), self.A)
                self.assertEqual(self.db, {self.ID: self.A_DB})
                self.assertEqual(Path(sync.BASE).read_bytes(), before)

    def test_distinct_ids_can_choose_opposite_directions(self):
        self.subs = []
        self.changed()
        other = self.file("references/docs/other.md", self.A)
        self.db["docs/other"] = self.B
        self.replace(
            sys, "argv", ["sync.py", "--mine", self.ID, "--theirs", "docs/other"]
        )
        sync.main()
        self.assertEqual(self.db[self.ID], self.B_DB)
        self.assertEqual(other.read_text(), self.B)
        self.assertEqual(sync.baseline()["docs/other"], sync.sha1(self.B))

    def test_local_edit_conflict_is_not_deleted_or_pushed(self):
        self.changed()
        self.file("references/docs/new.md", "# unrelated\n")
        self.assertEqual(sync.sync(), 1)
        self.assertEqual(self.path.read_text(), self.B)
        self.assertEqual(self.db[self.ID], self.A_DB)
        self.assertEqual(self.drops(), [])
        self.assertEqual(sync.baseline()[self.ID], sync.sha1(self.A_DB))
        self.assertEqual(self.db["docs/new"], "# unrelated\n")
        self.assertIn("删除与本地修改冲突", self.output.getvalue())
        self.assertEqual(sum(a == "list" for a, _ in self.calls), 1)

    def test_no_baseline_also_protects_existing_local_file(self):
        sync.baseline({})
        self.assertEqual(sync.sync(), 1)
        self.assertEqual(self.path.read_text(), self.A)
        self.assertEqual(self.drops(), [])
        self.assertEqual(sync.baseline(), {})

    def test_remote_failure_keeps_local_baseline_and_remote_sidecar(self):
        sidecar = self.file("references/" + self.ID + ".json.remote", "compare")
        self.fail_drop = True
        with self.assertRaisesRegex(RuntimeError, "injected drop"):
            sync.take([self.ID], False)
        self.assertEqual(self.path.read_text(), self.A)
        self.assertEqual(sidecar.read_text(), "compare")
        self.assertEqual(sync.baseline()[self.ID], sync.sha1(self.A_DB))

    def test_normal_sync_remote_failure_never_unlinks(self):
        self.fail_drop = True
        with self.assertRaisesRegex(RuntimeError, "injected drop"):
            sync.sync()
        self.assertEqual(self.path.read_text(), self.A)
        self.assertEqual(sync.baseline()[self.ID], sync.sha1(self.A_DB))

    def test_delete_is_deduplicated_and_old_submission_cannot_restore(self):
        second = dict(self.subs[-1], _id="delete-again")
        self.subs.append(second)
        self.assertEqual(sync.sync(), 0)
        self.assertFalse(self.path.exists())
        self.assertNotIn(self.ID, self.db)
        self.assertNotIn(self.ID, sync.baseline())
        self.assertEqual(self.drops(), [self.ID])
        self.assertEqual(sum(a == "list" for a, _ in self.calls), 1)
        self.assertEqual(sync.sync(), 0)
        self.assertFalse(self.path.exists())

    def test_mine_rejects_every_deletion_before_restoring(self):
        self.changed()
        self.subs.append(dict(self.subs[-1], _id="delete-again"))
        sidecar = self.file("references/" + self.ID + ".json.remote", self.A)
        sync.take([self.ID], True)
        actions = [a for a, _ in self.calls if a in ("mark", "push")]
        self.assertEqual(actions, ["mark", "mark", "push"])
        self.assertFalse(sidecar.exists())
        self.assertEqual(self.db[self.ID], self.B_DB)
        self.assertEqual(sync.baseline()[self.ID], sync.sha1(self.B_DB))
        self.assertEqual(sync.sync(), 0)
        self.assertEqual(self.path.read_text(), self.B)
        self.assertEqual(self.drops(), [])

    def test_partial_rejection_failure_does_not_push_or_resolve(self):
        self.changed()
        self.subs.append(dict(self.subs[-1], _id="delete-again"))
        self.fail_mark = "delete-again"
        sidecar = self.file("references/" + self.ID + ".json.remote", self.A)
        with self.assertRaisesRegex(RuntimeError, "injected mark"):
            sync.take([self.ID], True)
        self.assertEqual(self.db[self.ID], self.A_DB)
        self.assertEqual(self.path.read_text(), self.B)
        self.assertEqual(sidecar.read_text(), self.A)
        self.assertEqual(sync.baseline()[self.ID], sync.sha1(self.A_DB))
        self.assertFalse(any(a == "push" for a, _ in self.calls))

    def test_theirs_explicitly_accepts_delete_despite_local_edits(self):
        self.changed()
        sidecar = self.file("references/" + self.ID + ".json.remote", self.A)
        sync.take([self.ID], False)
        self.assertFalse(self.path.exists())
        self.assertFalse(sidecar.exists())
        self.assertNotIn(self.ID, sync.baseline())
        self.assertEqual(sync.sync(), 0)
        self.assertFalse(self.path.exists())
        self.assertNotIn(self.ID, self.db)

    def test_unlink_failure_reports_partial_state_and_rerun_conflicts(self):
        remove = os.remove

        def blocked(path):
            if str(path) == str(self.path):
                raise OSError("injected unlink failure")
            return remove(path)

        with patch.object(os, "remove", blocked):
            with self.assertRaisesRegex(
                RuntimeError, "远端已删除，本地删除失败"
            ) as caught:
                sync.sync()
        self.assertIn(str(self.path), str(caught.exception))
        self.assertEqual(self.path.read_text(), self.A)
        self.assertNotIn(self.ID, self.db)
        self.assertEqual(sync.baseline()[self.ID], sync.sha1(self.A_DB))
        self.assertEqual(sync.sync(), 1)
        self.assertEqual(self.path.read_text(), self.A)
        sync.take([self.ID], True)
        self.assertEqual(sync.sync(), 0)
        self.assertEqual(self.db[self.ID], self.A_DB)

    def test_successful_deletion_baseline_survives_later_push_failure(self):
        self.file("references/docs/later.md", "# later\n")
        self.fail_push = "docs/later"
        with self.assertRaisesRegex(RuntimeError, "injected push"):
            sync.sync()
        self.assertFalse(self.path.exists())
        self.assertNotIn(self.ID, sync.baseline())
        self.assertNotIn("docs/later", sync.baseline())

    def test_invalid_deletion_path_is_rejected_before_remote_write(self):
        self.subs[-1]["season"] = "../../../../escape"
        with self.assertRaisesRegex(RuntimeError, "references/ 外面"):
            sync.sync()
        self.assertEqual(self.drops(), [])
        self.assertEqual(self.path.read_text(), self.A)

    def test_partial_push_receipt_and_rerun_preserve_completed_baseline(self):
        self.subs = []
        self.file("references/docs/a.md", self.A)
        self.file("references/docs/b.md", self.B)
        self.fail_push = "docs/b"
        self.replace(sys, "argv", ["sync.py"])
        with redirect_stderr(io.StringIO()):
            self.exits(sync.main)
        self.assertEqual(self.db["docs/a"], self.A)
        self.assertEqual(sync.baseline()["docs/a"], sync.sha1(self.A))
        self.assertNotIn("docs/b", sync.baseline())
        self.assertIn("已推送 docs/a", self.output.getvalue())
        self.assertNotIn("已推送 docs/b", self.output.getvalue())
        self.calls.clear()
        self.fail_push = ""
        self.assertEqual(sync.sync(), 0)
        self.assertEqual(
            [kw["id"] for action, kw in self.calls if action == "push"], ["docs/b"]
        )

    def test_missing_parent_take_preserves_baseline(self):
        self.subs = []
        target = "builds/s30-new/new-hunter"
        self.db[target] = self.B_DB
        before = Path(sync.BASE).read_bytes()
        with self.assertRaises(RuntimeError) as caught:
            sync.take([target], False)
        self.assertIn(
            str(self.root / "references/builds/s30-new"), str(caught.exception)
        )
        self.assertIn("先创建", str(caught.exception))
        self.assertEqual(Path(sync.BASE).read_bytes(), before)
        self.assertFalse((self.root / "references/builds/s30-new").exists())

    def test_landed_backfills_once_then_follows_the_disk(self):
        """landed 是审核台判「线上改过、还没落盘」的那一半，由对账一处写。"""
        self.subs = []
        self.landed = {}
        self.assertEqual(sync.sync(), 0)
        landed = [kw for action, kw in self.calls if action == "landed"]
        self.assertEqual(len(landed), 1)
        self.assertEqual(landed[0]["id"], self.ID)
        self.assertEqual(landed[0]["hash"], sync.sha1(self.A_DB))
        self.assertEqual(landed[0]["baseLandedVersion"], "")
        self.assertEqual(gzip.decompress(base64.b64decode(landed[0]["gz"])).decode(), self.A_DB)

        self.calls.clear()
        self.assertEqual(sync.sync(), 0)
        self.assertEqual([kw for action, kw in self.calls if action == "landed"], [])

        self.db[self.ID] = self.B_DB
        self.versions[self.ID] = "first-landing"
        self.calls.clear()
        self.assertEqual(sync.sync(), 0)
        self.assertEqual(self.path.read_text(), self.B)
        self.assertEqual(self.landed[self.ID], sync.sha1(self.B_DB))
        self.assertEqual([kw["baseLandedVersion"] for a, kw in self.calls if a == "landed"], ["first-landing"])

        self.path.write_text(self.A, encoding="utf-8")
        self.calls.clear()
        self.assertEqual(sync.sync(), 0)
        self.assertEqual([kw for action, kw in self.calls if action == "landed"], [])
        self.assertEqual(self.landed[self.ID], sync.sha1(self.A_DB))

    def test_taking_theirs_moves_landed_to_the_version_on_disk(self):
        """--theirs 接受库里那份，landed 跟着走，不留一套常挂「已改」的配装。"""
        self.subs = []
        self.db[self.ID] = self.B_DB
        self.path.write_text(as_record("# C\n推荐人：甲\n"), encoding="utf-8")
        self.assertEqual(sync.sync(), 1)
        self.calls.clear()
        self.versions[self.ID] = "before-take"
        sync.take([self.ID], False)
        self.assertEqual([kw["baseLandedVersion"] for a, kw in self.calls if a == "landed"], ["before-take"])
        self.assertEqual(self.path.read_text(), self.B)
        self.assertEqual(self.landed[self.ID], sync.sha1(self.B_DB))
        previous = self.versions[self.ID]
        self.calls.clear()
        sync.take([self.ID], False)
        self.assertEqual([kw["baseLandedVersion"] for a, kw in self.calls if a == "landed"], [previous])

    def test_reaccepting_discarded_build_fences_delayed_landing(self):
        # A 落盘，B 的确认在途；作者放弃 B 后另一轮又把 A 写回磁盘。
        for mode in ("pull", "theirs", "land_from_db", "same_new_base"):
            with self.subTest(mode=mode):
                self.subs = []
                self.path.write_text(self.A, encoding="utf-8")
                sync.baseline({self.ID: sync.sha1(self.A_DB)})
                self.versions[self.ID] = "initial"
                self.db[self.ID] = self.B_DB
                delayed = []

                def delay(action, **kw):
                    if action == "landed":
                        delayed.append(kw)
                        return {"ok": 1}
                    return self.api(action, **kw)

                with patch.object(sync, "api", delay):
                    self.assertEqual(sync.sync(), 0)
                self.assertEqual(self.path.read_text(), self.B)
                self.assertEqual(sync.baseline()[self.ID], sync.sha1(self.B_DB))
                self.db[self.ID] = self.A_DB
                if mode == "land_from_db":
                    self.path.unlink()
                    sync.baseline({})
                    self.subs = [{"_id": "a", "ok": 1, "season": "s29-fixture",
                                  "slug": "one-hunter", "md": self.A_MD}]
                elif mode == "same_new_base":
                    self.path.write_text(self.A, encoding="utf-8")
                self.calls.clear()
                if mode == "theirs":
                    sync.take([self.ID], False)
                else:
                    self.assertEqual(sync.sync(), 0)
                self.assertEqual(self.path.read_text(), self.A)
                self.assertEqual(sync.sync(), 0)
                self.assertEqual([kw["baseLandedVersion"] for a, kw in self.calls if a == "landed"], ["initial"])
                with self.assertRaisesRegex(RuntimeError, "conflict"):
                    self.api("landed", **delayed[0])
                self.assertEqual(self.landed[self.ID], sync.sha1(self.A_DB))

    def test_docs_are_pulled_once_per_sync(self):
        self.subs = []
        self.assertEqual(sync.sync(), 0)
        self.assertEqual(sum(a == "pull" for a, _ in self.calls), 1)
        self.assertEqual(sum(a == "list" for a, _ in self.calls), 1)

    def test_fetch_normalizes_and_pushes_before_touching_disk(self):
        self.subs = []
        raw_remote = self.B_MD.replace("\n", "\r\n") + "\r\n"
        self.db[self.ID] = raw_remote
        self.fail_push = self.ID
        with self.assertRaisesRegex(RuntimeError, "injected push"):
            sync.sync()
        self.assertEqual(self.path.read_text(), self.A, "规范化回推失败时不应先污染本地盘")
        self.assertEqual(sync.baseline()[self.ID], sync.sha1(self.A_DB))
        self.fail_push = ""
        self.calls.clear()
        self.assertEqual(sync.sync(), 0)
        self.assertEqual(self.path.read_text(), self.B)
        self.assertEqual(self.db[self.ID], self.B_DB)
        self.assertEqual(sync.baseline()[self.ID], sync.sha1(self.B_DB))
        self.assertEqual([kw["baseLandedVersion"] for a, kw in self.calls if a == "push"], [""])
        self.assertEqual(sum(a == "landed" for a, _ in self.calls), 1)
        self.assertNotIn(self.ID, self.landing_pending)

    def test_pending_normalization_cannot_delete_or_advance_the_last_landed_build(self):
        self.subs = [self.subs[0]]
        self.path.unlink()
        self.db[self.ID] = self.A_DB.rstrip()
        self.versions[self.ID] = "before-normalization"
        for landed in ("", sync.sha1(self.A_DB)):
            with self.subTest(landed=landed):
                self.landed[self.ID] = landed
                self.db[self.ID] = self.A_DB.rstrip()
                with patch.object(sync, "put", side_effect=RuntimeError("disk full")), self.assertRaisesRegex(RuntimeError, "disk full"):
                    sync.take([self.ID], False)
                self.assertEqual(self.db[self.ID], self.A_DB)
                self.assertEqual(self.landed[self.ID], landed)
                self.assertFalse(self.path.exists())
                self.assertEqual(sync.sync(), 1)
                self.assertFalse(self.drops())
                self.assertIn(self.ID, self.landing_pending)
                self.assertEqual(sync.baseline()[self.ID], sync.sha1(self.A_DB))
        sync.take([self.ID], False)
        self.assertEqual(self.path.read_text(), self.A)
        self.assertEqual(self.landed[self.ID], sync.sha1(self.A_DB))
        self.assertNotIn(self.ID, self.landing_pending)

    def test_same_build_finishes_a_pending_normalization_once(self):
        self.subs.clear()
        self.versions[self.ID] = "normalization"
        self.landing_pending.add(self.ID)
        self.assertEqual(sync.sync(), 0)
        self.assertEqual(sync.sync(), 0)
        self.assertEqual([kw["baseLandedVersion"] for a, kw in self.calls if a == "landed"], ["normalization"])

    def test_local_delete_is_not_resurrected_by_old_approved_submission(self):
        self.subs = [self.subs[0]]
        os.remove(self.path)
        self.assertEqual(sync.sync(), 0)
        self.assertFalse(self.path.exists())
        self.assertEqual(self.drops(), [self.ID])
        self.assertNotIn(self.ID, self.db)
        self.assertNotIn(self.ID, sync.baseline())

    def test_interrupted_legacy_drop_holds_baseline_until_explicit_cleanup(self):
        self.subs = [self.subs[0], dict(self.subs[0], _id="another", md=self.B_MD)]
        self.path.unlink()
        self.db.clear()
        for _ in range(2):
            self.assertEqual(sync.sync(), 1)
            self.assertFalse(self.path.exists())
            self.assertEqual(sync.baseline()[self.ID], sync.sha1(self.A_DB))
            self.assertFalse(self.db)
        self.fail_drop = True
        with self.assertRaisesRegex(RuntimeError, "injected drop"):
            sync.take([self.ID], True)
        self.assertEqual(sync.baseline()[self.ID], sync.sha1(self.A_DB))
        self.fail_drop = False
        sync.take([self.ID], True)
        self.assertEqual([kw["baseHash"] for a, kw in self.calls if a == "drop"], ["", ""])
        self.assertFalse(self.subs)
        self.assertNotIn(self.ID, sync.baseline())
        for _ in range(2):
            self.assertEqual(sync.sync(), 0)
            self.assertFalse(self.path.exists())
            self.assertFalse(self.db)

    def test_interrupted_legacy_drop_can_accept_latest_approval_instead(self):
        self.subs = [self.subs[0], dict(self.subs[0], _id="new", md=self.B_MD, at="2")]
        self.path.unlink()
        self.db.clear()
        self.fail_push = self.ID
        with self.assertRaisesRegex(RuntimeError, "injected push"):
            sync.take([self.ID], False)
        self.assertFalse(self.path.exists())
        self.assertEqual(sync.baseline()[self.ID], sync.sha1(self.A_DB))
        self.fail_push = ""
        self.calls.clear()
        for _ in range(2):
            sync.take([self.ID], False)
            self.assertEqual(self.path.read_text(), self.B)
            self.assertEqual(self.db[self.ID], self.B_DB)
            self.assertEqual(sync.baseline()[self.ID], sync.sha1(self.B_DB))
        pushes = [kw for a, kw in self.calls if a == "push"]
        self.assertEqual([kw["baseHash"] for kw in pushes], [""])
        self.assertEqual(pushes[0]["approval"], {"id": "new", "hash": sync.sha1(self.B_MD)})
        self.assertEqual(sync.sync(), 0)
        self.assertFalse(self.drops())

    def test_first_approval_conflict_never_leaves_a_publishable_local_copy(self):
        self.path.unlink()
        sync.baseline({})
        self.db.clear()
        self.subs = [self.subs[0]]
        self.fail_push = self.ID
        with self.assertRaisesRegex(RuntimeError, "injected push"):
            sync.sync()
        self.assertFalse(self.path.exists())
        self.assertFalse(sync.baseline())
        self.assertFalse(self.db)
        self.assertEqual([kw["approval"] for a, kw in self.calls if a == "push"],
                         [{"id": "approved", "hash": sync.sha1(self.A_MD)}])
        self.subs.clear()
        self.fail_push = ""
        self.assertEqual(sync.sync(), 0)
        self.assertFalse(self.db)

    def test_first_approval_remote_commit_recovers_after_disk_failure(self):
        self.path.unlink()
        sync.baseline({})
        self.db.clear()
        self.subs = [self.subs[0]]
        with patch.object(sync, "put", side_effect=RuntimeError("disk full")), self.assertRaisesRegex(RuntimeError, "disk full"):
            sync.sync()
        self.assertEqual(self.db, {self.ID: self.A_DB})
        self.assertFalse(self.path.exists())
        self.assertFalse(sync.baseline())
        self.assertEqual(sync.sync(), 0)
        self.assertEqual(self.path.read_text(), self.A)
        self.assertEqual(sync.baseline(), {self.ID: sync.sha1(self.A_DB)})
        self.assertEqual([kw["baseHash"] for a, kw in self.calls if a == "push"], [""])

    def test_theirs_lost_restore_receipt_does_not_delete_matching_old_baseline(self):
        self.path.unlink()
        self.db.clear()
        self.subs = [self.subs[0]]

        def lost_ack(action, **kw):
            response = self.api(action, **kw)
            if action == "push":
                raise RuntimeError("lost acknowledgement")
            return response

        with patch.object(sync, "api", lost_ack), self.assertRaisesRegex(RuntimeError, "lost acknowledgement"):
            sync.take([self.ID], False)
        self.assertFalse(self.path.exists())
        self.assertEqual(self.landed[self.ID], "")
        self.assertEqual(sync.sync(), 1)
        self.assertEqual(self.db[self.ID], self.A_DB)
        self.assertFalse(self.drops())
        sync.take([self.ID], False)
        self.assertEqual(self.path.read_text(), self.A)
        self.assertEqual(self.landed[self.ID], sync.sha1(self.A_DB))

    def test_ordinary_local_build_needs_no_approval(self):
        sync.baseline({})
        self.db.clear()
        self.subs.clear()
        self.assertEqual(sync.sync(), 0)
        self.assertEqual(self.db, {self.ID: self.A_DB})
        self.assertNotIn("approval", next(kw for a, kw in self.calls if a == "push"))

    def test_invalid_historical_build_cannot_replace_source_or_baseline(self):
        self.subs.clear()
        self.db[self.ID] = "# B\n推荐人：甲 | example.com\n"
        self.assertEqual(sync.sync(), 1)
        with self.assertRaisesRegex(SystemExit, "推荐人"):
            sync.take([self.ID], False)
        self.assertEqual(self.path.read_text(), self.A)
        self.assertEqual(sync.baseline(), {self.ID: sync.sha1(self.A_DB)})
        self.assertFalse(any(a in ("landed", "push", "drop") for a, _ in self.calls))

    def test_cloud_validation_errors_are_not_a_missing_or_deletable_build(self):
        self.subs.clear()
        self.db[self.ID] = self.B_DB

        self.build_errors[self.ID] = ["核心"]
        self.assertEqual(sync.sync(), 1)
        with self.assertRaisesRegex(SystemExit, "核心"):
            sync.take([self.ID], False)
        self.assertIn("核心", self.output.getvalue())
        self.assertEqual(self.path.read_text(), self.A)
        self.assertEqual(sync.baseline(), {self.ID: sync.sha1(self.A_DB)})
        self.assertFalse(any(a in ("landed", "push", "drop") for a, _ in self.calls))

    def test_local_drop_lost_acknowledgement_cannot_restore_on_next_two_runs(self):
        self.subs = [self.subs[0]]
        self.path.unlink()

        def lost_ack(action, **kw):
            result = self.api(action, **kw)
            if action == "drop":
                raise RuntimeError("lost acknowledgement")
            return result

        with patch.object(sync, "api", lost_ack), self.assertRaisesRegex(RuntimeError, "lost acknowledgement"):
            sync.sync()
        self.assertIn(self.ID, sync.baseline())
        for _ in range(2):
            self.assertEqual(sync.sync(), 0)
            self.assertFalse(self.path.exists())
            self.assertNotIn(self.ID, sync.baseline())
            self.assertFalse(self.db)

    def test_land_picks_latest_submission_and_prefers_existing_docs_over_stale_sub(self):
        new_id = "builds/s29-fixture/two-titan"
        self.subs = [
            {
                "_id": "sub-1",
                "ok": 1,
                "drop": 0,
                "at": "2026-12-01T00:00:00Z",
                "season": "s29-fixture",
                "slug": "two-titan",
                "md": self.A_MD,
            },
            {
                "_id": "sub-2",
                "ok": 1,
                "drop": 0,
                "at": "2026-12-02T00:00:00Z",
                "season": "s29-fixture",
                "slug": "two-titan",
                "md": self.B_MD,
            },
        ]
        self.db[new_id] = self.B_MD.replace("\n", "\r\n") + "\r\n"
        self.landed[new_id] = ""
        self.assertEqual(sync.sync(), 0)
        p = self.root / ("references/" + new_id + ".json")
        self.assertEqual(p.read_text(), self.B)
        self.assertEqual(self.db[new_id], self.B_DB)
        self.assertEqual(sync.baseline()[new_id], sync.sha1(self.B_DB))
        self.assertEqual(self.landed[new_id], sync.sha1(self.B_DB))

    def test_orphan_doc_baseline_is_pruned_without_touching_recs(self):
        self.subs = []
        base = sync.baseline()
        base["builds/s29-fixture/ghost-warlock"] = "a" * 40
        base["inventory-items/999"] = "b" * 40
        sync.baseline(base)
        self.assertEqual(sync.sync(), 0)
        after = sync.baseline()
        self.assertNotIn("builds/s29-fixture/ghost-warlock", after)
        self.assertNotIn("inventory-items/999", after)
        self.assertIn(self.ID, after)

    def test_theirs_delete_carries_basehash_cas(self):
        self.changed()
        sync.take([self.ID], False)
        drop_calls = [kw for action, kw in self.calls if action == "drop"]
        self.assertEqual(len(drop_calls), 1)
        self.assertEqual(drop_calls[0].get("baseHash"), sync.sha1(self.A_DB))


class RecordSync(Isolated):
    """记录上的站内文字：盘上 data/ 那几张表与库里 recs 集合的三方比。


    主键页的就地编辑改的是它，线上通过之后由 sync.py 写回 data/，与 docs 那一路
    同一套规矩：两边都动过就报出来、一个字不动；稳态下一次写请求都不发。
    """

    KEY = "999767358"
    RID = "reviews/lgpig/item:999767358"
    TIER = "tier"

    def setUp(self):
        super().setUp()
        self.replace(sync, "ROOT", str(self.root))
        self.replace(sync, "REFS", str(self.root / "references"))
        self.replace(sync, "BASE", str(self.root / ".git/starside-sync.json"))
        self.file(".git/starside-sync.json", "{}")
        for rel in (
            "data/catalog/items.json",
            "data/catalog/perks.json",
            "data/catalog/traits.json",
            "data/catalog/stats.json",
            "data/catalog/sets.json",
            "data/catalog/lookup/stat-groups.json",
            "data/catalog/lookup/plug-sets.json",
            "data/catalog/lookup/socket-types.json",
            "data/authored/entities.json",
        ):
            self.file(rel, "{}\n")
        self.file(
            "data/catalog/items.json",
            json.dumps({self.KEY: {"itemType": 3, "i18n": {"zh-CN": {"name": "灾变"}}}}, ensure_ascii=False),
        )
        self.write("T1.5")
        self.db, self.landed, self.calls = {}, {}, []
        self.replace(sync, "api", self.api)
        self.replace(sync, "on_disk", dict)

    def write(self, tier):
        authored.save_json(
            "reviews/lgpig.json",
            {"item:%s" % self.KEY: {"tier": tier}},
            str(self.root / "data" / "authored"),
        )

    def row(self):
        cat = json.loads((self.root / "data/catalog/items.json").read_text())[self.KEY]
        lg = json.loads((self.root / "data/authored/reviews/lgpig.json").read_text()).get("item:%s" % self.KEY) or {}
        f = rows.resolve.Facts(str(self.root / "data"))
        return {
            "name": cat["i18n"]["zh-CN"]["name"],
            "lgpig": lg,
            "mechanic": f.mechanic("item:" + self.KEY),
        }

    def api(self, action, **kw):
        self.calls.append((action, kw))
        if action == "pull":
            return {"docs": []}
        if action == "list":
            return {"subs": []}
        if action == "rpull":
            if kw.get("heads"):
                return {
                    "recs": [
                        {
                            "_id": k,
                            "hash": sync.sha1(v),
                            "landed": self.landed.get(k, ""),
                        }
                        for k, v in sorted(self.db.items())
                    ],
                    "more": 0,
                }
            return {
                "recs": [
                    {"_id": k, "json": v, "landed": self.landed.get(k, "")}
                    for k, v in sorted(self.db.items())
                ],
                "more": 0,
            }
        if action == "rpush":
            for row in json.loads(gzip.decompress(base64.b64decode(kw["gz"]))):
                rid, text = row[0], row[1]
                self.db[rid] = text
                self.landed[rid] = sync.sha1(text)
            return {"ok": 1}

        if action == "rlanded":
            for rid, h in kw["items"]:
                self.landed[rid] = h
            return {"ok": 1}
        if action == "rdrop":
            for item in kw.get("items") or kw["ids"]:
                rid = item[0] if isinstance(item, (list, tuple)) else item
                self.db.pop(rid, None)
            return {"ok": 1}
        return forbidden(action, kw)

    def writes(self):
        return [a for a, _ in self.calls if a in ("rpush", "rlanded", "rdrop")]

    def test_a_new_record_goes_up_once_and_then_nothing_is_sent(self):
        self.assertEqual(sync.sync(), 0)
        want = facts.canon({"tier": "T1.5"})
        self.assertEqual(self.db[self.RID], want)
        self.assertEqual(sync.baseline()[self.RID], sync.sha1(want))
        self.assertEqual(self.writes(), ["rpush"])
        self.calls.clear()
        self.assertEqual(sync.sync(), 0)
        self.assertEqual(self.writes(), [], "稳态下不该有写请求")

    def test_a_clean_second_pass_does_not_download_record_bodies(self):
        self.assertEqual(sync.sync(), 0)
        self.calls.clear()
        self.assertEqual(sync.sync(), 0)
        rpulls = [kw for action, kw in self.calls if action == "rpull"]
        self.assertTrue(rpulls)
        for kw in rpulls:
            self.assertTrue(kw.get("heads"))
        self.assertFalse(
            any(not kw.get("heads") for action, kw in self.calls if action == "rpull")
        )

    def test_an_approved_change_lands_in_the_table_and_moves_landed(self):
        sync.sync()
        flat = json.loads(self.db[self.RID])
        flat[self.TIER] = "T1"
        self.db[self.RID] = facts.canon(flat)
        self.calls.clear()
        self.assertEqual(sync.sync(), 0)
        self.assertEqual(self.row()["lgpig"]["tier"], "T1")
        self.assertEqual(self.row()["name"], "灾变", "manifest 那一侧不许被碰")
        self.assertEqual(self.landed[self.RID], sync.sha1(self.db[self.RID]))
        self.assertEqual(self.writes(), ["rlanded"])

    def test_a_field_written_online_where_the_record_had_none_is_created(self):
        sync.sync()
        mech_rid = "mechanics/item:" + self.KEY
        self.db[mech_rid] = facts.canon({"details": "站内说明"})
        self.assertEqual(sync.sync(), 0)
        self.assertEqual(self.row()["mechanic"]["details"], "站内说明")

    def test_both_sides_changed_is_reported_and_left_alone_until_chosen(self):
        sync.sync()
        flat = json.loads(self.db[self.RID])
        flat[self.TIER] = "T1"
        self.db[self.RID] = facts.canon(flat)
        self.write("T2")
        self.calls.clear()
        self.assertEqual(sync.sync(), 1)
        self.assertEqual(self.row()["lgpig"]["tier"], "T2")
        self.assertEqual(json.loads(self.db[self.RID])[self.TIER], "T1")
        said = self.output.getvalue()
        for want in (self.RID, self.TIER, "'T2'", "'T1'", "--theirs " + self.RID):
            self.assertIn(want, said)
        self.assertEqual(self.writes(), [])
        sync.take([self.RID], False)
        self.assertEqual(self.row()["lgpig"]["tier"], "T1")
        self.assertEqual(sync.sync(), 0)

    def test_a_record_the_cloud_wrote_in_another_shape_is_refused(self):
        self.db[self.RID] = json.dumps({self.TIER: "T1"}, ensure_ascii=False, indent=1)
        with self.assertRaisesRegex(RuntimeError, "不是规范写法"):
            sync.sync()

    def test_orphan_rec_baseline_is_pruned_without_touching_docs(self):
        self.assertEqual(sync.sync(), 0)
        base = sync.baseline()
        base["reviews/lgpig/item:404"] = "c" * 40
        base["docs/keep-doc-base"] = "d" * 40
        sync.baseline(base)
        self.assertEqual(sync.sync_recs(base), [])
        after = sync.baseline()
        self.assertNotIn("reviews/lgpig/item:404", after)
        self.assertIn("docs/keep-doc-base", after)

    def test_concurrent_aegis_and_lgpig_edits_do_not_conflict(self):
        sync.sync()
        aegis_rid = "reviews/aegis/item:" + self.KEY
        self.db[aegis_rid] = facts.canon({"tier": "S"})
        self.write("T0")
        self.assertEqual(sync.sync(), 0)
        f = rows.resolve.Facts(str(self.root / "data"))
        self.assertEqual(f.reviews["aegis"]["item:" + self.KEY]["tier"], "S")
        self.assertEqual(f.reviews["lgpig"]["item:" + self.KEY]["tier"], "T0")


def deployed_ref(*args):
    return "1" * 40 if args == ("rev-parse", "--verify", "refs/deploy") else ""


class ShipResync(Isolated):
    """build.py 纠色改写源稿后 ship.py 自动补跑一轮 sync；若二次 sync 又拉回新稿则重建一次。"""

    def setUp(self):
        super().setUp()
        self.ship = load("quality_ship", "ship.py")
        self.replace(self.ship, "ROOT", self.root)
        self.replace(self.ship, "git_out", deployed_ref)
        self.doc = self.file("references/docs/a.md", "# A\n")
        self.file("data/catalog/items.json", "{}\n")

    def test_missing_deployment_baseline_blocks_every_shipping_step(self):
        self.replace(self.ship, "git_out", lambda *args: "")
        self.replace(self.ship, "run_cmd", forbidden)
        self.replace(self.ship, "_git_status", forbidden)
        self.replace(sys, "argv", ["ship.py", "msg"])
        with redirect_stderr(io.StringIO()) as err:
            self.assertEqual(self.ship.main(), 1)
        self.assertIn("refs/deploy", self.output.getvalue() + err.getvalue())

    def test_ship_resyncs_after_build_normalizes_and_rebuilds_if_resync_pulls(self):
        seen = []
        build_n = 0
        sync_n = 0

        def fake_run(cmd):
            nonlocal build_n, sync_n
            seen.append(cmd)
            if cmd == [sys.executable, "tools/build.py"]:
                build_n += 1
                if build_n == 1:
                    self.doc.write_text("# A normalized\n", encoding="utf-8")
                return 0, "✓ build 0.1s ok\n", "", 0.1
            if cmd == [sys.executable, "tools/sync.py"]:
                sync_n += 1
                if sync_n == 2:
                    self.doc.write_text("# A pulled during resync\n", encoding="utf-8")
                return 0, "两边一致，1 篇\n", "", 0.1
            if cmd[:2] == ["git", "push"]:
                return 0, "Everything up-to-date\n", "", 0.1
            return 0, "", "", 0.1

        self.replace(self.ship, "run_cmd", fake_run)
        self.replace(self.ship, "_git_status", lambda: (0, [], [], "", ""))
        self.replace(sys, "argv", ["ship.py"])
        self.assertEqual(self.ship.main(), 0)
        self.assertEqual(sync_n, 2)
        self.assertEqual(build_n, 2)
        self.assertIn(["node", "tools/verify_site.cjs", "--all"], seen)

    def test_ship_aborts_before_commit_when_browser_verify_fails(self):
        seen = []

        def fake_run(cmd):
            seen.append(cmd)
            if cmd == ["node", "tools/verify_site.cjs", "--all"]:
                return 1, "", "  [ROUTE FAIL] /index.html\n", 0.2
            return 0, "", "", 0.1

        self.replace(self.ship, "run_cmd", fake_run)
        self.replace(self.ship, "_git_status", lambda: (0, ["site/index.html"], [], "", ""))
        self.replace(sys, "argv", ["ship.py", "msg"])
        self.assertEqual(self.ship.main(), 1)
        self.assertIn(["node", "tools/verify_site.cjs", "--all"], seen)
        self.assertFalse(any(c[:2] == ["git", "commit"] for c in seen))


class RecordPresentation(Isolated):
    """星相增强子行的独立正文不会丢失或与基础正文混用。"""

    def setUp(self):
        super().setUp()
        import resolve

        self.items = {
            "101": {
                "plug": {"plugCategoryIdentifier": "shared.fragments", "energyCost": 2},
                "icon_local": "assets/icons/fixture.png",
                "i18n": {
                    "zh-CN": {
                        "name": "条件碎片",
                        "realgame_details": "基础效果",
                    }
                },
            },
            "102": {
                "plug": {"plugCategoryIdentifier": "solar.aspects"},
                "icon_local": "assets/icons/fixture.png",
                "i18n": {"zh-CN": {"name": "第一星相"}},
            },
            "103": {
                "plug": {"plugCategoryIdentifier": "solar.aspects"},
                "icon_local": "assets/icons/fixture.png",
                "i18n": {"zh-CN": {"name": "第二星相"}},
            },
            "104": {
                "plug": {"plugCategoryIdentifier": "solar.aspects"},
                "icon_local": "assets/icons/fixture.png",
                "i18n": {"zh-CN": {"name": "第三星相"}},
            },
        }
        for name, table in (
            ("catalog/items", self.items),
            ("catalog/stats", {}),
            ("catalog/sets", {}),
            ("catalog/perks", {}),
            ("catalog/traits", {}),
            ("catalog/lookup/stat-groups", {}),
            ("catalog/lookup/plug-sets", {}),
            ("catalog/lookup/socket-types", {}),
            ("authored/entities", {}),
        ):
            self.file("data/" + name + ".json", json.dumps(table, ensure_ascii=False))
        self.facts = resolve.Facts(str(self.root / "data"))
        self.replace(rows, "_STATE", rows.RowsState(facts=self.facts))
        self.replace(resolve, "_SHARED", (self.facts, None))
        self.replace(shell, "ROOT", str(self.root))
        self.file(
            "references/keys/fixture.md",
            "# 测试页\n描述：测试\n更新：2026.9.5\n首屏图标：0\n\n## 技能\n\n列：名称 | 说明\nitem:101  条件碎片\n",
        )
        site = self.root / "site"
        self.replace(shell, "SITE", str(site))
        icon = site / "assets/icons/fixture.png"
        icon.parent.mkdir(parents=True)
        icon.write_bytes(
            base64.b64decode(
                "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8ioAAAAASUVORK5CYII="
            )
        )
        self.replace(markup, "ASSET_ICONS", os.path.realpath(icon.parent))
        self.origins = doc.editmap.Origins()
        self.icons = markup.Icons(str(site / "fixture"), 0)
        self.page = doc.layout.Page(
            "fixture",
            "fixture",
            self.icons.html,
            origins=self.origins,
        )

    def test_each_aspect_enhancement_keeps_its_own_detail_in_the_page_index(self):
        self.facts.mechanics["item:101"] = {
            "details": "基础效果",
            "enhanced": [
                {"by": ["item:102"], "details": "第一状态激活时：弹药数量增加"},
                {"by": ["item:103", "item:104"], "details": "第二状态激活时：持续时间延长"},
            ],
        }
        dex = doc.pagedex.Index("fixture", searchable=True)
        self.replace(doc.pagedex, "OUT_DIR", str(self.root / "index"))
        md = (self.root / "references/keys/fixture.md").read_text(encoding="utf-8")
        outdir = str(self.root / "site/fixture")
        ctx = doc.BuildContext(
            slug="fixture",
            page="fixture",
            icons=self.icons,
            dex=dex,
            origins=self.origins,
            layout_page=self.page,
        )
        builder = doc.recpack.PackBuilder(outdir, self.origins)
        page_obj, _ = doc.compile_recpack_page(
            md, "fixture", markup.src_hash(md), outdir, 0, builder, ctx
        )
        gz_bytes, _ = builder.finalize({"fixture": page_obj})
        pack = json.loads(gzip.decompress(gz_bytes).decode("utf-8"))
        shown = " ".join(
            doc.recpack.item_plain_text(it, pack)
            for _, _, items in doc.recpack.iter_page_sections(pack, "fixture")
            for it in items
        )
        path, _ = dex.write()
        entries = {e["name"]: e for e in json.loads(Path(path).read_text())["entries"]}
        for aspect, detail, other in (
            ("第一星相", "第一状态激活时：弹药数量增加", "持续时间延长"),
            ("第二星相", "第二状态激活时：持续时间延长", "弹药数量增加"),
            ("第三星相", "第二状态激活时：持续时间延长", "弹药数量增加"),
        ):
            entry = entries["条件碎片（%s）" % aspect]
            self.assertIn(detail, markup.text_of(entry["desc"]))
            self.assertNotIn("基础效果", entry["desc"])
            self.assertNotIn(other, entry["desc"])
            self.assertIn(detail, shown)
        self.assertIn("基础效果", entries["条件碎片"]["desc"])


class EditOrigins(unittest.TestCase):
    """主键页的出处表：页面上每个 data-e 都落在一条记录上站内写的一格，构建时的值
    与盘上此刻的值相同；云函数的 canon() 与 facts.canon() 逐字节相同。"""

    @classmethod
    def setUpClass(cls):
        cls.pages = sorted((TOOLS.parent / "site").rglob("edit.json"))
        cls.facts = rows.facts()
        cls.tables = cls.facts.tables

    def test_every_keys_page_ships_an_origin_table(self):
        got = sorted(p.parent.name for p in self.pages)
        self.assertEqual(
            got,
            ["armor-mods", "armor-sets", "artifact-mods"],
            "非 RecPack 主键页的 edit.json 列表异常：%r" % got,
        )

    def test_every_origin_is_a_site_written_field_with_its_current_text(self):
        for page in self.pages:
            got = json.loads(page.read_text(encoding="utf-8"))
            html = shell.read_page(str(page.parent / "index.html"))
            seen, top = set(), -1
            for m in re.finditer(r' data-e="([0-9,]*)"', html):
                for part in m.group(1).split(","):
                    if part == "":
                        top += 1
                        seen.add(top)
                    else:
                        self.assertLessEqual(
                            int(part), top, "%s 引用了还没出现的出处" % page
                        )
            self.assertEqual(
                seen,
                set(range(len(got["e"]))),
                "%s 的 data-e 与出处表条数对不上" % page,
            )
            for rid, path, value, label in got["e"]:
                domain, ref = authored.parse_rec_id(rid)
                flat = authored.domain_flat(self.facts, domain, ref)
                self.assertEqual(
                    flat.get(path, ""),
                    value,
                    "%s：%s %s（%s）过期了" % (page, rid, path, label),
                )
                self.assertEqual(
                    got["recs"][rid],
                    sync.sha1(facts.canon(flat)),
                    "%s：%s" % (page, rid),
                )

    def test_the_cloud_canon_writes_the_same_bytes(self):
        flats = list(authored.all_recs(self.facts).values())
        self.assertGreater(len(flats), 2000)
        source = (TOOLS.parent / "functions" / "api" / "index.js").read_text(
            encoding="utf-8"
        )
        canon = re.search(r"^function canon\(flat\) \{.*?^\}", source, re.M | re.S)
        if canon is None:
            self.fail("index.js 里找不到 canon()")
        prog = canon.group(0) + (
            '\nvar all = JSON.parse(require("fs").readFileSync(0, "utf8"));'
            "\nprocess.stdout.write(JSON.stringify(all.map(canon)));"
        )
        done = subprocess.run(
            ["node", "-e", prog],
            input=json.dumps(flats, ensure_ascii=False),
            capture_output=True,
            text=True,
            check=True,
        )
        got = json.loads(done.stdout)
        bad = [i for i, f in enumerate(flats) if got[i] != facts.canon(f)]
        self.assertEqual(
            bad,
            [],
            "两边写法不同的记录：%s" % [facts.canon(flats[i])[:80] for i in bad[:3]],
        )


class BuildSourceShape(unittest.TestCase):
    """配装源稿的形状有两份实现：JS 的 builds/source.js（填表页、审核台、云函数共用）与
    Python 的 migrate.py + convert-build.py 的 split_set()。拿全部真源稿写成的 markdown
    两边各判一遍：单套还是合集、切出几套、齐不齐，套数上限相等。"""

    def test_the_js_module_reads_every_real_source_as_the_build_does(self):
        paths = sorted((TOOLS.parent / "references" / "builds").glob("*/*.json"))
        self.assertGreater(len(paths), 50)
        recs = [migrate.load(str(p)) for p in paths]
        mds = [migrate.write(r) for r in recs]
        prog = (
            "var B = require(%s);"
            'var all = JSON.parse(require("fs").readFileSync(0, "utf8"));'
            "process.stdout.write(JSON.stringify({max: B.SET_MAX, got: all.map(function (md) {"
            "  return [B.isSet(md), B.sets(md).length, B.lacking(md)] })}));"
            % json.dumps(str(TOOLS.parent / "site" / "builds" / "source.js"))
        )
        done = subprocess.run(
            ["node", "-e", prog],
            input=json.dumps(mds, ensure_ascii=False),
            capture_output=True,
            text=True,
            check=True,
        )
        got = json.loads(done.stdout)
        self.assertEqual(
            got["max"],
            build.SET_MAX,
            "builds/source.js 的 SET_MAX 与 convert-build.py 的不同",
        )
        self.assertGreater(
            sum(1 for is_set, _, _ in got["got"] if is_set),
            5,
            "真源稿里没几份合集，语料挪走了？",
        )
        bad = []
        for path, rec, (is_set, n, lack) in zip(paths, recs, got["got"]):
            _, members = build.split_set(rec)
            if is_set != bool(members) or (members and n != len(members)) or lack:
                bad.append(
                    "%s：JS 读成%s %d 套、缺 %s；构建读成 %d 套"
                    % (path.name, "合集" if is_set else "单套", n, lack, len(members))
                )
        self.assertEqual(bad, [])


class SyncErrors(Isolated):
    def test_pull_requires_versioned_landing_support(self):
        self.replace(sync, "token", lambda: "fixture")
        for old in ({}, {"landedSnapshot": 1}):
            with self.subTest(old=old), patch.object(
                urllib.request, "urlopen", return_value=io.BytesIO(json.dumps(old).encode())
            ), self.assertRaisesRegex(RuntimeError, "云函数"):
                sync.api("pull", heads=1)

    def test_api_failure_context_does_not_leak_request_or_response(self):
        self.replace(sync, "token", lambda: "secret-token")
        for outcome in (
            TimeoutError("secret-body"),
            urllib.error.HTTPError("secret-url", 503, "secret-body", Message(), None),
            SimpleNamespace(read=lambda: b"secret-body"),
            SimpleNamespace(read=lambda: b'{"error":"conflict"}'),
        ):

            def response(*args, **kw):
                if isinstance(outcome, Exception):
                    raise outcome
                return outcome

            self.replace(urllib.request, "urlopen", response)
            with self.assertRaises(RuntimeError) as caught:
                sync.api("push", id="docs/a", gz="secret-gz")
            message = str(caught.exception)
            self.assertIn("push", message)
            self.assertIn("docs/a", message)
            if (
                not isinstance(outcome, SimpleNamespace)
                or outcome.read() == b"secret-body"
            ):
                self.assertIn("结果可能未知", message)
            for secret in ("secret-token", "secret-gz", "secret-body", "secret-url"):
                self.assertNotIn(secret, message)

    def test_rate_limit_backoff_is_unchanged(self):
        self.replace(sync, "token", lambda: "fixture")
        replies: list[Exception | SimpleNamespace] = [
            urllib.error.HTTPError("", 429, "", Message(), None)
        ] * 4
        replies.append(SimpleNamespace(read=lambda: b'{"ok":1}'))

        def response(*args, **kw):
            result = replies.pop(0)
            if isinstance(result, Exception):
                raise result
            return result

        waits = []
        self.replace(urllib.request, "urlopen", response)
        self.replace(sync.time, "sleep", waits.append)
        self.assertEqual(sync.api("push", id="docs/a"), {"ok": 1})
        self.assertEqual(waits, [0.3, 1, 3, 8])


class BadSubmission(Isolated):
    """一篇解析不了的投稿不许把整轮对账带走。

    投稿的 markdown 在编辑台上改得动，而云函数那侧只校验首行以 `# ` 开头。改出
    一个没登记的头部键，migrate.parse() 就 markup.die()。对账排在 deploy.py 发
    文件之前且必须成功，所以那一篇会让整站发不出去，同一批里别的投稿也落不了盘。
    """

    SEASON = "s29-fixture"
    GOOD = "# 好的\n推荐人：甲\n"
    BAD = "# 坏的\n碎片1：这个键没登记\n"

    def setUp(self):
        super().setUp()
        self.replace(sync, "ROOT", str(self.root))
        self.replace(sync, "REFS", str(self.root / "references"))
        (self.root / "references" / "builds" / self.SEASON).mkdir(parents=True)

        def offline(action, **kw):
            if action == "push":
                return {"ok": 1, "landedVersion": "published"}
            if action == "landed" and kw["baseLandedVersion"] == "published":
                return {"ok": 1}
            return forbidden(action, kw)

        self.replace(sync, "api", offline)

    def subs(self, *pairs):
        return [
            {
                "_id": "sub-" + slug,
                "ok": 1,
                "drop": 0,
                "season": self.SEASON,
                "slug": slug,
                "md": md,
            }
            for slug, md in pairs
        ]

    def test_a_broken_submission_is_skipped_and_named(self):
        wrote = sync.land(
            self.subs(("bad-hunter", self.BAD), ("good-hunter", self.GOOD))
        )
        self.assertEqual(
            list(wrote),
            ["builds/%s/good-hunter" % self.SEASON],
            "坏的那一篇应当跳过，好的那一篇照常落盘",
        )
        said = self.output.getvalue()
        for want in ("sub-bad-hunter", "builds/%s/bad-hunter" % self.SEASON, "碎片1"):
            self.assertIn(want, said, "跳过要说清是哪一篇、为什么：%s" % said)
        self.assertFalse(
            (
                self.root / ("references/builds/%s/bad-hunter.json" % self.SEASON)
            ).exists(),
            "解析不了就不该留半截文件",
        )

    def test_invalid_recommender_is_rejected_before_publication(self):
        self.replace(sync, "api", forbidden)
        failed = []
        self.assertFalse(sync.land(self.subs(("bad-hunter", "# 错误\n推荐人：甲 | example.com\n")), failed=failed))
        self.assertIn("推荐人", failed[0][2])
        self.assertFalse((self.root / "references/builds" / self.SEASON / "bad-hunter.json").exists())

    def test_other_failures_still_surface(self):
        """只接 markup.die() 那一种中止，别的异常照旧抛出去，不许被这层吞掉。"""

        def boom(*args, **kwargs):
            raise RuntimeError("别的毛病")

        self.replace(sync, "as_source", boom)
        with self.assertRaises(RuntimeError):
            sync.land(self.subs(("good-hunter", self.GOOD)))


class Generation(Isolated):
    SOLO = (
        "# 示例\n推荐人：示例作者\n描述：示例说明\n更新：2026.9.5\n"
        "场景：突袭\n标签：输出\n分支：烈日\n强度：强力\n核心：测试超能\n\n## 职业\n"
        "职业：猎人\n超能：测试超能\n星相：\n碎片：\n\n## 武器\n\n"
        "## 护甲\n套装：测试套装 2 件\n\n## 神器\n神器：测试神器\n模组：\n\n"
        "## 六维\n六维：生命 ~ ｜ 近战 ~ ｜ 手雷 ~ ｜ 超能 ~ ｜ 职业 ~ ｜ 武器 ~\n"
    )
    SET = (
        "# 示例合集\n合集：是\n推荐人：示例作者\n描述：示例说明\n更新：2026.9.5\n"
        "场景：突袭\n强度：强力\n\n"
        + SOLO
        + "\n"
        + SOLO.replace("# 示例\n", "# 第二套\n", 1)
    )

    def build_file(self, path, md):
        return self.file(path, migrate.dump(migrate.parse(md)))

    def setUp(self):
        super().setUp()
        self.replace(build.shell, "ROOT", str(self.root))
        self.site = self.root / "site"
        self.replace(build.shell, "SITE", str(self.site))
        self.replace(build, "SRC_DIR", str(self.root / "references/builds"))
        self.replace(build, "SEASON", "s29")
        self.replace(sys, "argv", ["convert-build.py"])
        self.build_file("references/builds/s29-fixture/alpha-hunter.json", self.SOLO)
        self.beta = self.build_file(
            "references/builds/s29-fixture/beta-hunter.json", self.SOLO
        )
        self.build_file("references/builds/s28-history/history-hunter.json", self.SOLO)
        self.file("data/derived/moves.json", "{}")
        self.file("data/derived/artifact-icons.json", '{"测试神器":{"icon":"fixture.webp"}}')
        self.home(False)
        rows = [
            ("猎人", "分节", "elements/class-abilities"),
            ("猎人", "分节", "elements/solar"),
            ("测试超能", "超能技能", "elements/solar"),
            ("测试套装", "2 件", "armor-sets"),
        ]
        idx = {}
        for name, kind, page in rows:
            idx.setdefault(name, []).append(
                dict(
                    name=name,
                    kind=kind,
                    page=page,
                    icon="fixture.webp",
                    token="",
                    anchor="sec-1",
                    q="",
                    desc="示例说明",
                )
            )
        self.replace(build.vocab, "build", lambda: copy.deepcopy(idx))
        self.replace(
            build.dim,
            "loadout",
            lambda rec, url: {
                "id": "starside",
                "name": rec["标题"],
                "classType": 1,
                "equipped": [],
                "unequipped": [],
                "notes": url,
            },
        )
        self.replace(
            build.vocab, "SEARCHABLE", {page: False for page in build.vocab.sources()}
        )
        for rel in build.VIEW_BUNDLE_SRCS:
            self.file("site/" + rel, "(function(){})()\n")

    def home(self, sets):
        links = [
            ("builds/index.html", "配装"),
            ("builds/new/index.html", ""),
            ("builds/new/set/index.html", ""),
        ]
        if sets:
            links.append(("builds/sets/index.html", "合集"))
        text = (
            "<ul>"
            + "".join(
                '<li><a class="entry" href="%s">%s</a></li>'
                % (href, "<dl><dt>%s</dt><dd>0</dd></dl>" % label if label else "")
                for href, label in links
            )
            + "</ul>"
        )
        self.file("site/index.html", text)

    def test_an_exotic_class_item_takes_one_or_two_spirits(self):
        """异域职业物品后面跟一到两条之灵；只写一条是另一栏随意，填表页与审核都放行，
        构建也得放行，不然一条过了审的投稿卡住整次构建。第二项不是之灵照旧中止。"""

        def rec(*names):
            return {
                "节": {"护甲": {"异域护甲": [{"名字": n, "主键": "1"} for n in names]}}
            }

        self.assertEqual(len(build.exotic_armor(rec("坚忍克己", "噬星者之灵"))), 2)
        self.assertEqual(
            len(build.exotic_armor(rec("坚忍克己", "噬星者之灵", "复兴之灵"))), 3
        )
        error = self.exits(lambda: build.exotic_armor(rec("坚忍克己", "星界夜鹰")))
        self.assertIn("之灵", error)

    def test_query_keeps_han_raw_and_quotes_ascii_delimiters(self):
        """?q= 里汉字原样写，浏览器导航时自己转成百分号；ASCII 照 quote() 转。

        空格、+、&、# 原样写进查询串会被读错：URLSearchParams 把 + 读成空格，
        & 切出第二个参数，# 截成锚点。枪名里真有空格（「斗牛士 64」）。
        """
        self.assertEqual(build.query("斗牛士 64"), "斗牛士%2064")
        self.assertEqual(build.query('a+b&c#d"'), "a%2Bb%26c%23d%22")
        self.assertEqual(build.query("Ψ永恒 IV"), "Ψ永恒%20IV")

    def test_index_facet_keys_match_the_cards(self):
        """工具条声明的每一维，都要能在卡片上读到值。

        app.js 那一维读的是 `it.dataset[键]`，键由 data-facets 里的 `名=键` 给。
        生成器改了卡片上的属性名而忘了改声明（或反过来），那一维会静默变成空表：
        整行不出，页面照旧渲染，三道闸门也照旧过——**这条是那种情形唯一的哨兵**。

        顺带钉住带 :tuck 的那几维在页面上有个落座的地方。生成器漏掉
        `[data-facet-tuck]` 时 app.js 退回工具条，面板照旧建得出来、页面照旧渲染，
        只是悄悄挪了位置——没有别的东西会报。
        """
        self.replace(sys, "argv", ["convert-build.py"])
        build.main()
        page = (self.site / "builds/index.html").read_text(encoding="utf-8")
        found = re.search(r'data-facets="([^"]+)"', page)
        self.assertIsNotNone(found, "索引页的工具条没有 data-facets")
        assert found is not None
        self.assertIn("data-catalog-ver=", page, "索引页薄壳缺少 data-catalog-ver")
        self.assertIn("card.js", page, "索引页薄壳缺少 card.js")
        card_js = (TOOLS.parent / "site" / "builds" / "card.js").read_text(encoding="utf-8")
        spec = found.group(1)
        dims = [d.split("=") for d in spec.split(";")]
        for name, mods in dims:
            key, *flags = mods.split(":")
            attr = "data-" + re.sub(r"([A-Z])", r"-\1", key).lower()
            self.assertIn(
                '%s="' % attr,
                card_js,
                "维度「%s」声明读 %s，card.js 未输出该属性" % (name, attr),
            )
            if "tuck" in flags:
                self.assertIn(
                    "data-facet-tuck",
                    page,
                    "维度「%s」带 :tuck，页面却没有 [data-facet-tuck] "
                    "那个空容器，面板会悄悄退回工具条" % name,
                )

    def test_source_errors_identify_file_and_collection_member(self):
        self.replace(sys, "argv", ["convert-build.py", "beta-hunter"])
        for md, missing, title in (
            (
                self.SOLO.replace("超能：测试超能\n", "").replace(
                    "核心：测试超能", "核心：测试套装"
                ),
                "超能",
                "示例",
            ),
            (
                self.SET.replace(
                    "# 第二套\n推荐人：示例作者\n描述：示例说明\n更新：2026.9.5\n场景：突袭\n标签：输出\n分支：烈日\n",
                    "# 第二套\n推荐人：示例作者\n描述：示例说明\n更新：2026.9.5\n场景：突袭\n标签：输出\n",
                ),
                "分支",
                "第二套",
            ),
        ):
            self.beta.write_text(as_record(md))
            error = self.exits(build.main)
            self.assertIn("references/builds/s29-fixture/beta-hunter.json", error)
            self.assertIn(missing, error)
            self.assertIn(title, error)

    def test_table_error_identifies_real_source_line_without_writing(self):
        doc = load("quality_doc_location", "convert-doc.py")
        self.replace(doc.shell, "ROOT", str(self.root))
        self.file(
            "references/docs/fixture.md",
            "# 示例\n描述：测试\n更新：2026.9.5\n\n## 正文\n"
            "| 名称 | 说明 |\n|---|---|\n| 条目 |\n",
        )
        self.file("site/fixture/style.css", "")
        out = self.file("site/fixture/index.html", "previous page")
        error = self.exits(lambda: doc.build("fixture"))
        self.assertIn("references/docs/fixture.md", error)
        self.assertIn("第 8 行", error)
        self.assertIn("1 格", error)
        self.assertEqual(out.read_text(), "previous page")

    def test_normalization_does_not_rescue_unknown_equipment(self):
        self.replace(items.shell, "BUILD_DIR", str(self.root / "references/builds"))
        self.beta.write_text(
            as_record(self.SOLO.replace("测试超能", "不存在的装备")), encoding="utf-8"
        )
        before = self.beta.read_bytes()
        with patch.object(items.shell, "ROOT", str(TOOLS.parent)):
            terms, _ = items.load()
            forward = items.forward_terms()
        with (
            patch.object(items, "load", return_value=(terms, [])),
            patch.object(items, "forward_terms", return_value=forward),
        ):
            items.apply_builds()
        self.assertEqual(self.beta.read_bytes(), before)
        self.assertIn("不存在的装备", self.exits(build.main))

    def test_full_generation_emits_unified_shells_and_shards_without_s29_html(self):
        self.beta.write_text(as_record(self.SET), encoding="utf-8")
        self.home(True)
        build.main()
        self.assertFalse((self.site / "builds/s29").exists())
        self.assertFalse((self.site / "builds/s28").exists())
        for path in (
            "builds/index.html",
            "builds/sets/index.html",
            "builds/view/index.html",
            "builds/new/index.html",
            "builds/new/set/index.html",
            "builds/catalog.json.gz",
            "builds/shards/s29.json.gz",
            "builds/shards/s28.json.gz",
            "builds/vocab.json.gz",
            "builds/desc-live.json.gz",
            "builds/desc-form.json.gz",
        ):
            self.assertTrue((self.site / path).is_file(), path)
        s29 = io_util.read_json_gz(self.site / "builds/shards/s29.json.gz")
        self.assertEqual(sorted(s29["builds"]), ["alpha-hunter", "beta-hunter"])
        s28 = io_util.read_json_gz(self.site / "builds/shards/s28.json.gz")
        self.assertEqual(sorted(s28["builds"]), ["history-hunter"])
        self.assertIn(
            'href="sets/index.html"', (self.site / "builds/index.html").read_text()
        )

    def test_a_build_without_an_artifact_drops_that_section(self):
        """「神器：」可省，省了那一节整个不出；写了模组却没写神器则中止。"""
        self.beta.write_text(
            as_record(self.SOLO.replace("神器：测试神器\n模组：\n", "")),
            encoding="utf-8",
        )
        build.main()
        s29 = io_util.read_json_gz(self.site / "builds/shards/s29.json.gz")
        self.assertNotIn("art", s29["builds"]["beta-hunter"]["members"][0]["slots"])

        self.beta.write_text(
            as_record(
                self.SOLO.replace("神器：测试神器\n", "").replace(
                    "模组：", "模组：测试模组"
                )
            ),
            encoding="utf-8",
        )
        error = self.exits(build.main)
        self.assertIn("神器", error)
        self.assertIn("示例", error)

    def test_single_slug_validates_without_writing_index(self):
        self.replace(sys, "argv", ["convert-build.py", "alpha-hunter"])
        build.main()
        self.assertFalse((self.site / "builds/index.html").exists())
        self.assertFalse((self.site / "builds/s29").exists())

    def test_empty_sources_fail_fast(self):
        for path in (self.root / "references/builds").glob("*/*.json"):
            path.unlink()
        self.exits(build.main)

    def test_last_set_removal_enforces_home_gate_then_removes_link(self):
        self.beta.write_text(as_record(self.SET), encoding="utf-8")
        self.home(True)
        build.main()
        self.beta.write_text(as_record(self.SOLO), encoding="utf-8")
        message = self.exits(build.main)
        self.assertIn("首页还挂着 builds/sets/index.html", message)
        self.assertFalse((self.site / "builds/sets/index.html").exists())
        self.home(False)
        build.main()
        self.assertNotIn(
            'href="sets/index.html"', (self.site / "builds/index.html").read_text()
        )
        self.assertNotIn(
            "同一角色的多套配装", (self.site / "builds/index.html").read_text()
        )
        self.assertIn(
            'href="new/index.html"', (self.site / "builds/index.html").read_text()
        )

    def test_only_successful_full_generation_removes_obsolete_season_shards(self):
        source = self.build_file("references/builds/s27-extra/withdrawn.json", self.SOLO)
        build.main()
        shards = self.site / "builds/shards"
        obsolete = shards / "s27.json.gz"
        self.assertIn("withdrawn", io_util.read_json_gz(obsolete)["builds"])
        source.unlink()
        notes = self.file("site/builds/shards/s27-notes.json.gz", "keep")
        link = shards / "s26.json.gz"
        link.symlink_to(notes)

        with patch.object(sys, "argv", ["convert-build.py", "alpha-hunter"]):
            build.main()
        self.assertTrue(obsolete.exists())
        self.home(True)
        self.assertIn("首页还挂着 builds/sets/index.html", self.exits(build.main))
        self.assertTrue(obsolete.exists())

        self.home(False)
        build.main()
        self.assertFalse(obsolete.exists())
        self.assertIn("history-hunter", io_util.read_json_gz(shards / "s28.json.gz")["builds"])
        self.assertIn("alpha-hunter", io_util.read_json_gz(shards / "s29.json.gz")["builds"])
        self.assertTrue(link.is_symlink())
        self.assertEqual(notes.read_text(), "keep")

    def test_old_season_set_stays_without_creating_current_set_entry(self):
        self.build_file("references/builds/s28-history/history-hunter.json", self.SET)
        build.main()
        s28 = io_util.read_json_gz(self.site / "builds/shards/s28.json.gz")
        self.assertIn("history-hunter", s28["builds"])
        self.assertFalse((self.site / "builds/sets/index.html").exists())
        self.assertNotIn(
            'href="sets/index.html"', (self.site / "builds/index.html").read_text()
        )


class Normalization(Isolated):
    def setUp(self):
        super().setUp()
        terms, skipped = items.load()
        forward = items.forward_terms()
        self.replace(items, "load", lambda: (terms, skipped))
        self.replace(items, "forward_terms", lambda: forward)
        self.replace(items.shell, "ROOT", str(self.root))
        self.replace(items.shell, "SITE", str(self.root / "site"))
        self.replace(items.shell, "BUILD_DIR", str(self.root / "references/builds"))
        self.kw = dict(terms=terms, names=items.Names(terms))
        self.doc = self.file("references/docs/fixture.md", "# 示例\n\n## 正文\n")

    def test_unknown_targets_fail_without_writes_or_success_summary(self):
        before = self.doc.read_bytes()
        for option in ("--suggest", "--apply", "--normalize"):
            for slug in ("missing", "fixture.md", "changelog", "palette"):
                self.output.seek(0)
                self.output.truncate()
                self.replace(sys, "argv", ["items.py", option, slug])
                self.assertIn(slug, self.exits(items.main))
                self.assertNotIn("合计", self.output.getvalue())
                self.assertEqual(self.doc.read_bytes(), before)
            self.replace(sys, "argv", ["items.py", option, "fixture"])
            self.assertEqual(items.main(), 0)
        self.assertEqual(list(items.pages()), ["references/docs/fixture.md"])

    def test_all_real_term_errors_are_reported(self):
        self.doc.write_text("装填\n" * 65)
        self.file("site/assets/site.css", "")
        self.replace(
            check_terms, "sources", lambda: [("references/docs/fixture.md", set())]
        )
        errors = io.StringIO()
        with redirect_stderr(errors):
            self.assertEqual(check_terms.main(), 1)
        self.assertIn("fixture.md:65", errors.getvalue())
        self.assertEqual(errors.getvalue().count("G1 "), 65)

    def test_shared_corrections_and_real_gates(self):
        self.doc.write_text(
            "# 示例\n\n## 正文\n装填后拾取能量球\n{enemy|护甲充能} {el-arc|骨灰余烬}\n",
            encoding="utf-8",
        )
        items.normalize("fixture", builds=False)
        self.assertEqual(
            self.doc.read_text(),
            "# 示例\n\n## 正文\n填装后拾取{orb|能量球}\n"
            "{armor-charge|护甲充能} {el-solar|骨灰余烬}\n",
        )
        self.file(
            "site/assets/site.css",
            ".orb { color: var(--c-orb); }\n"
            ".armor-charge { color: var(--c-ac); }\n"
            ".el-solar { color: var(--c-solar); }\n",
        )
        bad, _, _ = check_terms.check_all(force=True)
        self.assertEqual(bad, [])

    def test_urls_keep_nested_and_semantic_wrappers(self):
        text = (
            "[boss](../boss-hp/index.html) ![](icons/装填-boss.png) "
            "重型弹药搜寻者 {el-void|残存回声} {el-arc|电弧元素能量球} "
            "{named|骨灰余烬} {note|{el-arc|骨灰余烬}}"
        )
        result, fixed, tinted, colored = items.normalize_text(text, **self.kw)
        self.assertEqual(
            result,
            text.replace("[boss]", "[{bar-yellow|首领}]").replace(
                "{note|{el-arc|骨灰余烬}}", "{note|{el-solar|骨灰余烬}}"
            ),
        )
        self.assertEqual((fixed, tinted, colored), (1, 1, 1))

    def test_all_collection_prose_and_section_boundaries(self):
        md = (
            "# 合集装填\n合集：是\n推荐人：装填\n核心：装填\n"
            "## 合集介绍\n能量球\n"
            "# 第一套装填\n描述：能量球\n## 注解\n缺点：能量球\n"
            "### 装填\n能量球\n## 武器\n传说武器：装填\n"
            "# 第二套装填\n描述：能量球\n## 护甲\n头盔：重型弹药搜寻者\n"
            "## 注解\n能量球\n"
        )
        path = self.file("references/builds/s29-fixture/set.json", as_record(md))
        items.apply_builds()
        self.assertEqual(
            path.read_text(), as_record(md.replace("能量球", "{orb|能量球}"))
        )

    def test_table_identity_whitespace_and_idempotence(self):
        md = (
            "# 装填\r\n列组：装填 = 能量球\r\n## 正文\r\n"
            "| 装填 | 能量球 |\r\n|---|---|\r\n"
            "| 装填 |  装填能量球  |\r\n"
            "| | 装填 | 能量球 |\r\n"
            "| {named|装填} | 能量球 |\r\n"
            "| 装填\\\\能量球 | [boss](../boss-hp/index.html) |"
        )
        self.doc.write_bytes(md.encode())
        self.doc.chmod(0o640)
        items.normalize("fixture", builds=False)
        expected = md.replace("|  装填能量球  |", "|  填装{orb|能量球}  |")
        expected = expected.replace("| | 装填 | 能量球 |", "| | 装填 | {orb|能量球} |")
        expected = expected.replace(
            "| {named|装填} | 能量球 |", "| {named|装填} | {orb|能量球} |"
        )
        expected = expected.replace("装填\\\\能量球", "装填\\\\{orb|能量球}")
        expected = expected.replace("[boss]", "[{bar-yellow|首领}]")
        self.assertEqual(self.doc.read_bytes(), expected.encode())
        self.assertEqual(self.doc.stat().st_mode & 0o777, 0o640)
        before = self.doc.stat().st_mtime_ns
        self.output.seek(0)
        self.output.truncate()
        items.normalize("fixture", builds=False)
        self.assertEqual(self.doc.read_bytes(), expected.encode())
        self.assertEqual(self.doc.stat().st_mtime_ns, before)
        self.assertIn("正名 0，纠色 0，补色 0；改动 0 个文件", self.output.getvalue())

    def test_conflict_preflight_and_failed_write_preserve_source(self):
        self.doc.write_text("## 正文\n能量球\n", encoding="utf-8")
        original = self.doc.read_bytes()
        terms = dict(self.kw["terms"])
        terms["护甲充能"] = ("el-solar", "冲突")
        with patch.object(items, "load", return_value=(terms, [])):
            self.assertIn("词表冲突", self.exits(lambda: items.normalize("fixture")))
        self.assertEqual(self.doc.read_bytes(), original)
        with patch.object(items.os, "replace", side_effect=OSError("write denied")):
            with self.assertRaisesRegex(OSError, "write denied"):
                items.normalize("fixture", builds=False)
        self.assertEqual(self.doc.read_bytes(), original)
        self.assertEqual(list(self.doc.parent.iterdir()), [self.doc])

    def test_unknown_token_and_unclosed_marker_remain_rejected(self):
        text = "{unknown|无法确定} {orb|能量球"
        result = items.normalize_text(text, **self.kw)[0]
        self.assertEqual(result, text)
        self.doc.write_text("## 正文\n" + result, encoding="utf-8")
        self.file("site/assets/site.css", "")
        self.file(
            "tools/convert-armor-sets.py",
            (TOOLS / "convert-armor-sets.py").read_text(encoding="utf-8"),
        )
        bad, _, _ = check_terms.check_all(force=True)
        self.assertTrue(any("G4 " in error and "unknown" in error for error in bad), bad)
        doc_mod = load("quality_doc", "convert-doc.py")
        self.exits(lambda: doc_mod.wrap("p", "{orb|能量球"))

    def test_changelog_acts_checked_by_convert_doc(self):
        doc_mod = load("quality_doc_acts", "convert-doc.py")
        doc_mod.check_changelog_acts(
            "## 2026.1.1\n- {act|新增} A\n- {act|改动} B\n", "changelog.md"
        )
        self.exits(
            lambda: doc_mod.check_changelog_acts(
                "## 2026.1.1\n- {act|新增} A\n- {act|改动} B\n- {act|新增} C\n",
                "changelog.md",
            )
        )


class IncrementalBuild(Isolated):
    """构建图的缓存键是内容哈希：同一字节稳定，改一字节或改路径集合即变。"""

    def setUp(self):
        super().setUp()
        self.bld = load("quality_build_orch", "build.py")
        self.replace(self.bld, "ROOT", self.root)

    def test_digest_is_stable_for_the_same_bytes(self):
        path = self.file("a.md", "hello\n")
        self.assertEqual(self.bld.digest_files([path]), self.bld.digest_files([path]))

    def test_digest_changes_when_bytes_change(self):
        path = self.file("a.md", "hello\n")
        before = self.bld.digest_files([path])
        path.write_text("hello!\n", encoding="utf-8")
        self.assertNotEqual(before, self.bld.digest_files([path]))

    def test_digest_changes_when_the_path_set_changes(self):
        a = self.file("a.md", "x\n")
        b = self.file("b.md", "x\n")
        self.assertNotEqual(self.bld.digest_files([a]), self.bld.digest_files([a, b]))

    def test_missing_input_file_raises_instead_of_digesting_placeholder(self):
        with self.assertRaises(FileNotFoundError):
            self.bld.digest_files([self.root / "missing.md"])

    def test_all_shared_dependencies_exist_on_disk(self):
        real_root = TOOLS.parent
        missing = [rel for rel in self.bld.SHARED if not (real_root / rel).is_file()]
        self.assertEqual(missing, [], "build.SHARED 列了不存在的文件：%s" % missing)

    def test_doc_refs_tracks_cards_and_row_links(self):
        target_a = self.file("references/docs/target-a.md", "# A\n")
        target_b = self.file("references/docs/target-b.md", "# B\n")
        consumer = self.file(
            "references/docs/consumer.md",
            "# C\n\n卡片：target-a\n\n[某词条](../target-b/index.html)\n",
        )
        import shell as real_shell

        mapping = {"target-a": str(target_a), "target-b": str(target_b)}
        self.replace(real_shell, "source_path", lambda slug: mapping.get(slug))
        deps = self.bld.doc_refs(consumer, "consumer", real_shell)
        before = self.bld.digest_files([consumer, *deps])
        target_a.write_text("# A2\n", encoding="utf-8")
        self.assertNotEqual(before, self.bld.digest_files([consumer, *deps]))

    def test_digest_extra_changes_key_and_cache_matches_uncached(self):
        path = self.file("a.md", "hello\n")
        cache: dict[str, bytes] = {}
        d1 = self.bld.digest_files([path], cache, extra="notice-1")
        d2 = self.bld.digest_files([path], extra="notice-1")
        d3 = self.bld.digest_files([path], cache, extra="notice-2")
        self.assertEqual(d1, d2)
        self.assertNotEqual(d1, d3)

    def test_doc_refs_and_gate_inputs_cover_sets_raid_and_handwritten_js(self):
        orch = load("quality_build_orch_live", "build.py")
        farming = TOOLS.parent / "references/keys/farming-sets.md"
        refs = {p.relative_to(TOOLS.parent).as_posix() for p in orch.doc_refs(farming, "farming-sets")}
        for expected in (
            "data/catalog/sets.json",
            "data/authored/mechanics/armor-sets.json",
            "data/index/armor-sets.json",
            "references/docs/raid-guides.md",
        ):
            self.assertIn(expected, refs)

        raid_md = TOOLS.parent / "references/docs/raid-last-wish.md"
        raid_refs = {p.relative_to(TOOLS.parent).as_posix() for p in orch.doc_refs(raid_md, "raid-last-wish")}
        self.assertIn("references/docs/raid-guides.md", raid_refs)
        self.assertIn("data/catalog/sets.json", raid_refs)

        gates = {
            p.relative_to(TOOLS.parent).as_posix()
            for p in orch.gate_inputs([], [], [], [], [])
        }
        self.assertIn("site/assets/app.js", gates)
        self.assertIn("site/eververse/app.js", gates)
        self.assertIn("site/assets/engine.js", gates)

    def _build_fixture(self):
        orch = self.bld
        self.replace(shell, "ROOT", str(self.root))
        self.replace(shell, "SITE", str(self.root / "site"))
        self.replace(shell, "DOC_DIR", str(self.root / "references/docs"))
        self.replace(shell, "KEY_DIR", str(self.root / "references/keys"))
        self.replace(shell, "BUILD_DIR", str(self.root / "references/builds"))
        self.replace(build, "SRC_DIR", shell.BUILD_DIR)
        (Path(shell.BUILD_DIR) / f"{build.SEASON}-样例").mkdir(parents=True)

        for rel in (
            *orch.SHARED,
            orch.ORCH,
            *orch.CORE_FACTS,
            *orch.SET_FACTS,
            *orch.LOOKUP_FACTS,
            "data/index/armor-sets.json",
            "references/pages/prismatic.json",
            "tools/items.py",
            "data/derived/term-items.json",
            "data/derived/term-perks.json",
            "tools/mods.py",
            "data/derived/mod-variants.json",
            "tools/vocab.py",
            "tools/dim.py",
            "tools/migrate.py",
            "data/derived/artifact-icons.json",
            "data/derived/moves.json",
            "data/upstream/type-icons.json",
            "tools/pinyin.py",
            "data/upstream/pinyin.json",
            "site/assets/pinyin-match.js",
            "functions/api/shop-common.js",
            "functions/api/eververse.js",
            "functions/api/xur.js",
            "functions/api/xur-recs.json",
            "tools/convert-artifact-mods.py",
            "tools/convert-armor-sets.py",
            "tools/convert-doc.py",
            "tools/convert-build.py",
            "tools/build-weapons.py",
            "tools/build-calc.py",
            "data/authored/calc/dr.json",
            "data/authored/calc/wd.json",
            "tools/build-tier.py",
            "tools/build-home.py",
            "tools/build-search.py",
            "tools/build-terms.py",
            "tools/editorial.py",
            "tools/build-poster.py",
            "tools/build-icon-packs.py",
            "tools/iconpacks.py",
            "tools/check_shell.py",
            "tools/check_terms.py",
            "tools/check_type.py",
            "tools/deploy.py",
            "design.md",
            "site/index.html",
            "site/assets/app.js",
            "site/assets/boot.js",
            "site/assets/engine.js",
            "site/assets/rota.js",
            "site/assets/packs/index.json.gz",
            "site/admin/dialect.js",
            "site/eververse/index.html",
            "site/builds/tip.js",
            "site/builds/set.js",
            "site/builds/likes.js",
            "site/builds/render.js",
            "site/builds/source.js",
            "data/authored/schema/rec-fields.json",
            "site/builds/vocab.json.gz",
            "site/builds/catalog.json.gz",
            "site/builds/desc-live.json.gz",
            "site/builds/desc-form.json.gz",
            "site/weapons/index.html",
            "site/weapons/index.json.gz",
            "site/weapons/pool.json.gz",
            "site/weapons/text.json.gz",
            "site/calc/index.html",
            "site/calc/dr.json.gz",
            "site/calc/wd.json.gz",
            "site/tier/index.html",
            "site/tier/pool.json.gz",
            "site/poster/index.html",
            "site/assets/search.json.gz",
            "site/assets/pinyin-dict.json.gz",
            "site/assets/pinyin-match.js",
            "site/assets/packs/sw-ver.js",
            "site/admin/terms.json.gz",
            "site/admin/pages.js",
            "functions/api/dialect.js",
            "functions/api/source.js",
            "functions/api/rec-schema.json",
            "functions/api/xur-recs.json",
            "references/keys/artifact-mods.md",
            "references/keys/armor-sets.md",
            "references/keys/farming-sets.md",
            "references/docs/notices.md",
            "references/docs/ammo.md",
            "references/docs/weapon-frames.md",
            "references/docs/raid-guides.md",
            "references/docs/test-raid.md",
        ):
            content = "{}"
            if rel == "references/docs/test-raid.md":
                content = "# 测试突袭\n版式：副本\n路径：raid-guides/test-raid\n"
            elif rel == "references/keys/farming-sets.md":
                content = "# 套装刷取\n路径：farming-sets\n"
            elif rel == "references/docs/raid-guides.md":
                content = "# 副本攻略\n"
            self.file(rel, content)

        calls: list[tuple[str, tuple[str, ...]]] = []

        root_dir = self.root

        class _FakeTool:
            def __init__(self, name: str):
                self.__file__ = str(root_dir / "tools" / name)
                self._name = name

            def normalize(self):
                calls.append(("items.normalize", ()))

            def build(self, slug: str):
                calls.append(("convert-doc.build", (slug,)))
                if slug == "test-raid":
                    src = root_dir / "references/docs/test-raid.md"
                    (root_dir / "site/test-raid.html").write_bytes(src.read_bytes())

            def unbuilt(self):
                pass

            def main(self):
                return 0

        def fake_load_tool(filename: str):
            return _FakeTool(filename)

        def fake_invoke(mod, extra_args: tuple[str, ...] = ()):
            calls.append((mod._name, extra_args))
            if mod._name == "convert-build.py":
                build.render_catalog({}, [])

        self.replace(orch, "load_tool", fake_load_tool)
        self.replace(orch, "invoke", fake_invoke)
        import resolve as _resolve

        self.replace(_resolve, "shared", lambda: (None, None))
        self.replace(sys, "argv", ["build.py"])
        return calls

    def test_missing_builds_catalog_is_restored_without_self_dependency(self):
        calls = self._build_fixture()
        catalog = self.root / "data/index/builds-catalog.json"
        self.assertEqual(self.bld.main(), 0)
        original = catalog.read_bytes()
        calls.clear()
        self.assertEqual(self.bld.main(), 0)
        self.assertEqual(calls, [])

        catalog.unlink()
        self.assertEqual(self.bld.main(), 0)
        self.assertIn(("convert-build.py", ()), calls)
        self.assertEqual(catalog.read_bytes(), original)
        calls.clear()
        self.assertEqual(self.bld.main(), 0)
        self.assertEqual(calls, [])

        catalog.write_bytes(original + b"\n")
        self.assertEqual(self.bld.main(), 0)
        self.assertNotIn(("convert-build.py", ()), calls)
        self.assertIn(("build-search.py", ()), calls)

    def test_failed_gate_then_source_rollback_regenerates_the_page(self):
        calls = self._build_fixture()
        src = self.root / "references/docs/test-raid.md"
        page = self.root / "site/test-raid.html"
        original = src.read_bytes()
        self.assertEqual(self.bld.main(), 0)
        self.assertEqual(page.read_bytes(), original)
        src.write_bytes(original + b"B")
        with patch.object(self.bld, "_run_gates", side_effect=SystemExit(1)):
            self.exits(self.bld.main)
        self.assertEqual(page.read_bytes(), original + b"B")

        src.write_bytes(original)
        with patch.object(sys, "argv", ["build.py", "--normalize-only"]):
            self.assertEqual(self.bld.main(), 0)
        self.assertEqual(self.bld.main(), 0)
        self.assertEqual(page.read_bytes(), original)
        calls.clear()
        with patch.object(sys, "argv", ["build.py", "--normalize-only"]):
            self.assertEqual(self.bld.main(), 0)
        self.assertEqual(self.bld.main(), 0)
        self.assertEqual(calls, [])

    def test_main_triggers_expected_rebuilds_and_gates_on_targeted_edits(self):
        orch = self.bld
        calls = self._build_fixture()
        self.assertEqual(orch.main(), 0)
        names = [c[0] for c in calls]
        self.assertLess(
            names.index("build-search.py"),
            names.index("build-icon-packs.py"),
            "build-search.py 必须在 build-icon-packs.py 之前运行，确保 pinyin-match.js 哈希入包",
        )
        calls.clear()

        self.assertEqual(orch.main(), 0)
        self.assertEqual(calls, [], "unchanged workspace must skip all builders and gates")

        self.file("data/catalog/sets.json", '{"v": 2}')
        self.assertEqual(orch.main(), 0)
        names = [c[0] for c in calls]
        rebuilt_slugs = {c[1][0] for c in calls if c[0] == "convert-doc.build"}
        self.assertIn("convert-armor-sets.py", names)
        self.assertIn("farming-sets", rebuilt_slugs)
        self.assertIn("test-raid", rebuilt_slugs)
        for gate in ("check_shell.py", "check_terms.py", "check_type.py"):
            self.assertIn(gate, names)
        calls.clear()

        self.file("references/docs/raid-guides.md", "# 副本攻略 v2\n")
        self.assertEqual(orch.main(), 0)
        rebuilt_slugs = {c[1][0] for c in calls if c[0] == "convert-doc.build"}
        self.assertTrue(
            {"raid-guides", "test-raid", "farming-sets"}.issubset(rebuilt_slugs),
            str(rebuilt_slugs),
        )
        calls.clear()

        self.file("site/assets/app.js", "// edited\n")
        self.assertEqual(orch.main(), 0)
        names = [c[0] for c in calls]
        self.assertNotIn("convert-doc.build", names)
        self.assertIn("build-icon-packs.py", names)
        for gate in ("check_shell.py", "check_terms.py", "check_type.py"):
            self.assertIn(gate, names)
        calls.clear()

        self.file("site/sw.js", "// sw edited\n")
        self.file("site/assets/packs/sw-ver.js", 'self.SS_PACK_VER = "0";\n')
        self.assertEqual(orch.main(), 0)
        names = [c[0] for c in calls]
        self.assertNotIn("build-icon-packs.py", names, "sw.js 与 sw-ver.js 不得触发自循环重建图标包")
        calls.clear()

        for rel, expected_tool in (
            ("data/catalog/items.json", "build-weapons.py"),
            ("site/builds/tip.js", "convert-build.py"),
            ("site/admin/dialect.js", "build-terms.py"),
        ):
            self.file(rel, '{"v": 2}\n' if rel.endswith(".json") else "// edited %s\n" % rel)
            self.assertEqual(orch.main(), 0)
            names = [c[0] for c in calls]
            self.assertIn(expected_tool, names, "%s 未触发 %s：%s" % (rel, expected_tool, names))
            calls.clear()

    def test_incremental_dependency_lists_track_bundles_and_copies(self):
        orch = load("quality_build_deps", "build.py")
        self.assertIn("site/builds/tip.js", orch.builds_bundle_rels())
        self.assertIn("site/admin/dialect.js", orch.terms_copy_rels())

    def test_notices_doc_refs_and_home_inputs_rebuild_without_loop(self):
        orch = self.bld
        calls = self._build_fixture()
        self.file(
            "references/docs/changelog.md",
            "# 更新日志\n描述：日志。\n更新：2026.12.19\n\n## 2026.12.19\n- {act|新增}首期\n",
        )
        notices_md = self.file(
            "references/docs/notices.md",
            "# 站内公告\n描述：公告。\n更新：2026.12.19\n版式：公告\n\n"
            "## 2026.12.19 · 首期\n类型：功能上新\n日志：2026.12.19\n\n"
            "- **纯文本条目**：不含外链\n",
        )
        notices_html = self.file(
            "site/notices/index.html",
            '<span class="nt-feat-vis is-fallback"><!--npv:emblems/index.html--><span>名片图鉴</span><!--/npv--></span>',
        )
        deps = orch.doc_refs(notices_md, "notices", shell)
        self.assertIn(self.root / "references/docs/changelog.md", deps)

        orig_invoke = orch.invoke

        def invoke_with_notices(mod, extra_args=()):
            orig_invoke(mod, extra_args)
            if mod._name == "build-home.py":
                cur = notices_html.read_text(encoding="utf-8")
                filled = cur.replace("is-fallback", "is-emblems")
                if filled != cur:
                    notices_html.write_text(filled, encoding="utf-8")

        self.replace(orch, "invoke", invoke_with_notices)

        self.assertEqual(orch.main(), 0)
        self.assertIn("is-emblems", notices_html.read_text(encoding="utf-8"))
        calls.clear()

        self.assertEqual(orch.main(), 0)
        self.assertEqual(calls, [], "build-home 改写 site/notices/index.html 后不得触发自循环重建")

        self.file(
            "references/docs/changelog.md",
            "# 更新日志\n描述：日志。\n更新：2026.12.20\n\n## 2026.12.20\n- {act|新增}新一天\n\n## 2026.12.19\n- {act|新增}首期\n",
        )
        self.assertEqual(orch.main(), 0)
        rebuilt = {c[1][0] for c in calls if c[0] == "convert-doc.build"}
        self.assertIn("notices", rebuilt)
        calls.clear()

        notices_html.write_text(
            '<span class="nt-feat-vis is-fallback"><!--npv:emblems/index.html--><span>名片图鉴</span><!--/npv--></span>',
            encoding="utf-8",
        )
        self.assertEqual(orch.main(), 0)
        self.assertIn(("build-home.py", ()), calls)
        self.assertIn("is-emblems", notices_html.read_text(encoding="utf-8"))
        calls.clear()

        self.assertEqual(orch.main(), 0)
        self.assertEqual(calls, [], "单跑 convert-doc 恢复填充后再次构建应无改动")

    def test_test_cache_skips_only_unchanged_and_never_caches_failures(self):
        stamp = {"WeaponPage": "sig-a", "DimExport": "sig-b"}
        current = {"WeaponPage": "sig-a", "DimExport": "sig-c"}
        skipped = {k for k, v in current.items() if stamp.get(k) == v}
        self.assertEqual(skipped, {"WeaponPage"})
        failed_classes = {"DimExport"}
        updated = _merge_test_stamp(stamp, current, failed_classes)
        self.assertEqual(updated["WeaponPage"], "sig-a")
        self.assertEqual(updated["DimExport"], "sig-b")

    def test_desc_table_has_no_four_segment_collisions(self):
        import vocab

        idx = vocab.build()
        seen: dict[str, str] = {}
        collisions: list[tuple[str, str, str]] = []
        for hits in idx.values():
            for e in hits:
                if not e.get("desc"):
                    continue
                if not any(vocab.in_slot(e, slot) for slot in vocab.SLOTS):
                    continue
                k = build.desc_key(e)
                d = build.strip_pua(e["desc"])
                if k in seen and seen[k] != d:
                    collisions.append((k, seen[k][:40], d[:40]))
                seen[k] = d
        self.assertEqual(collisions, [], "desc_table 4 段键存在值冲突：%r" % (collisions[:5],))
        self.assertGreater(len(seen), 1500)
        self.assertEqual(len(build.desc_table(idx)), len(seen))

    def test_site_json_gz_uses_ver_never_string_v(self):
        site_dir = TOOLS.parent / "site"
        gz_files = sorted(site_dir.rglob("*.json.gz"))
        self.assertGreaterEqual(len(gz_files), 30)
        bad: list[tuple[str, str]] = []
        for path in gz_files:
            data = io_util.read_json_gz(path)
            if not isinstance(data, dict):
                bad.append((str(path.relative_to(site_dir)), "not dict"))
            elif not isinstance(data.get("ver"), str) or not data.get("ver"):
                bad.append((str(path.relative_to(site_dir)), "bad ver=%r" % (data.get("ver"),)))
            elif isinstance(data.get("v"), str):
                bad.append((str(path.relative_to(site_dir)), "string v=%r" % (data.get("v"),)))
        self.assertEqual(bad, [], "site/**/*.json.gz 版本字段不一致：%r" % (bad[:10],))

    def test_armor_parts_follows_scheme_a(self):
        self.assertEqual(markup.ARMOR_PARTS, ("头盔", "臂铠", "胸甲", "腿甲", "职业物品"))

    def test_incremental_dag_reacts_to_icon_content_changes(self):
        orch = self.bld
        calls = self._build_fixture()
        watched = (
            ("site/elements/class-abilities/icons/ca.webp", ("build-weapons.py", ())),
            ("site/assets/icons/shared.webp", ("build-calc.py", ())),
            ("site/armor-mods/icons/am.webp", ("build-tier.py", ())),
            ("site/elements/prismatic/icons/pr.webp", ("build-tier.py", ())),
            ("site/elements/void/icons/vo.webp", ("build-tier.py", ())),
            ("data/index/armor-sets.json", ("build-tier.py", ())),
            ("site/raid-guides/icons/rg.webp", ("convert-doc.build", ("test-raid",))),
            ("site/armor-sets/icons/as.webp", ("convert-doc.build", ("test-raid",))),
            ("site/rotation/icons/ro.webp", ("convert-doc.build", ("test-raid",))),
            ("site/dps-ranking/icons/dp.webp", ("build-home.py", ())),
        )
        for rel, _ in watched:
            dest = self.root / rel
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(b"{}" if rel.endswith(".json") else b"RIFF0")

        self.assertEqual(orch.main(), 0)
        calls.clear()
        self.assertEqual(orch.main(), 0)
        self.assertEqual(calls, [], "初始构建后未改内容不应触发重跑")

        for rel, expected in watched:
            with self.subTest(rel=rel):
                dest = self.root / rel
                dest.write_bytes(b'{"a":1}' if rel.endswith(".json") else b"RIFF1")
                self.assertEqual(orch.main(), 0)
                self.assertIn(expected, calls, "%s 内容变化未触发 %r：%r" % (rel, expected, calls))
                calls.clear()
                self.assertEqual(orch.main(), 0)
                self.assertEqual(calls, [], "%s 触发后应回到收敛空跑" % rel)


class NoticesPipeline(Isolated):
    def _setup_site(self):
        self.replace(shell, "ROOT", str(self.root))
        self.replace(shell, "SITE", str(self.root / "site"))
        self.replace(shell, "DOC_DIR", str(self.root / "references/docs"))
        self.replace(shell, "KEY_DIR", str(self.root / "references/keys"))
        self.file("site/builds/index.html", "<!doctype html>")
        self.file("site/emblems/index.html", "<!doctype html>")
        self.file("site/notices/style.css", "")

    def test_feature_plain_before_linked_preserves_monotonic_bmarks_and_locks_edit(self):
        self._setup_site()
        md = (
            "# 站内公告\n"
            "描述：公告。\n"
            "更新：2026.12.19\n"
            "版式：公告\n\n"
            "## 2026.12.19 · 混合条目\n"
            "类型：功能上新\n\n"
            "- **先纯文本**：前一段说明。\n"
            "- **[名片图鉴](../emblems/index.html)**：后一段卡片。\n"
            "- **再纯文本**：末尾说明。\n"
        )
        self.file("references/docs/notices.md", md)
        out, _ = editorial_mod.render_notices(md, "notices", "0" * 40)
        editorial_mod.check_notices(md, out, "notices")
        delta = markup.delta_bmarks(out)
        self.assertIn('data-se-lock="1"', out)
        self.assertIn("var valid=Object.create(null);", out)
        self.assertLess(delta.index('<ul class="nt-plain-list">'), delta.index('<div class="nt-show-grid">'))
        self.assertLess(delta.index('<div class="nt-show-grid">'), delta.rindex('<ul class="nt-plain-list">'))

    def test_ops_linked_title_is_rendered_and_validated(self):
        self._setup_site()
        md_ok = (
            "# 站内公告\n"
            "描述：公告。\n"
            "更新：2026.12.19\n"
            "版式：公告\n\n"
            "## 2026.12.19 · 运维公告\n"
            "类型：重要公告\n\n"
            "- **[配装推荐](../builds/index.html)**：入口已迁移。\n"
        )
        self.file("references/docs/notices.md", md_ok)
        out, _ = editorial_mod.render_notices(md_ok, "notices", "0" * 40)
        editorial_mod.check_notices(md_ok, out, "notices")
        self.assertIn('<strong><a href="../builds/index.html">配装推荐</a></strong>', out)

        md_bad = md_ok.replace("../builds/index.html", "../missing-page/index.html")
        self.exits(lambda: editorial_mod.render_notices(md_bad, "notices", "0" * 40))
        self.exits(lambda: editorial_mod.check_notices(md_bad, out, "notices"))

    def test_build_shelf_zero_pads_single_digit_month(self):
        issues = [
            {
                "id": "2027.1.5-deadbeef",
                "sec_id": "sec-1",
                "date": "2027.1.5",
                "title": "一月更新",
                "kind": "重要公告",
                "summary": "一月速报",
                "log_date": "",
                "lead_md": "单日峰值 100 万次。",
                "items": [],
                "note_md": "",
                "at": 5,
            }
        ]
        shelf_html, _ = build_home.build_shelf(issues, build_home.Imgs())
        self.assertIn('<span class="shelf-date">2027.01</span>', shelf_html)

    def test_render_notices_page_preserves_fallback_label_and_falls_back_on_empty(self):
        sample = (
            '<span class="nt-feat-vis is-fallback">'
            '<!--npv:unlisted-page/index.html--><span>自定义中文标题</span><!--/npv--></span>'
            '<span class="nt-feat-vis is-fallback">'
            '<!--npv:empty-page/index.html--><!--/npv--></span>'
        )
        got = build_home.render_notices_page(sample)
        self.assertIn("<!--npv:unlisted-page/index.html--><span>自定义中文标题</span><!--/npv-->", got)
        self.assertIn("<!--npv:empty-page/index.html--><span>empty-page/index.html</span><!--/npv-->", got)


class TypeGate(unittest.TestCase):
    """T3 认的是一份 HTML 字符串，不爬整站。"""

    def test_a_duplicated_open_tag_is_reported(self):
        html = '<main><a href="x"<a class="entry" href="x">x</a></main>'
        bad = check_type.check_html(html, "index.html")
        self.assertTrue(any("属性" in line for line in bad), bad)

    def test_an_unclosed_section_is_reported(self):
        html = '<main><section id="a">x</main>'
        bad = check_type.check_html(html, "x.html")
        self.assertTrue(
            any("没有闭合" in line or "配不上" in line for line in bad), bad
        )

    def test_a_balanced_page_is_clean(self):
        html = '<main><section id="a"><p>x</p></section></main>'
        self.assertEqual(check_type.check_html(html, "x.html"), [])

    def test_a_nested_has_selector_is_reported(self):
        self.assertEqual(
            check_type.nested_has(".a:has(.b):not(:has(.c)) { display: none; }"),
            [],
        )
        self.assertEqual(
            check_type.nested_has(".a:has(.b:not(:has(.c))) { display: none; }"),
            [".a:has(.b:not(:has(.c)))"],
        )

    def test_fractional_font_sizes_are_reported(self):
        self.assertEqual(
            check_type.fractional_font_sizes(
                ".a { font-size: 13px; margin-top: 1.5px; } /* font-size: 12.5px; */"
            ),
            [],
        )
        self.assertEqual(
            check_type.fractional_font_sizes(
                ".a { font-size: 12.5px; } .b { font: 400 13.5px/1.6 var(--font-cn); }"
            ),
            ["12.5px", "13.5px"],
        )

    def test_narrow_prose_widths_are_reported(self):
        self.assertEqual(
            check_type.narrow_prose_widths(
                ".block > p { max-width: calc(var(--wrap) - 44px); } "
                ".gen tbody td:last-child { max-width: 26em; } "
                ".set-bonuses { max-width: 760px; }"
            ),
            [],
        )
        self.assertEqual(
            check_type.narrow_prose_widths(
                ".block p, .block ul { max-width: 46em; } "
                ".rules { max-width: 62em; } "
                ".intro .lede { max-width: 60em; }"
            ),
            [
                (".block p", "46em"),
                (".block ul", "46em"),
                (".rules", "62em"),
                (".intro .lede", "60em"),
            ],
        )

    def test_invalid_wrap_values_are_reported(self):
        self.assertEqual(
            check_type.invalid_wrap_values(
                ":root { --wrap: var(--wrap-wide); } body { --wrap: 1060px } /* --wrap: 900px; */"
            ),
            [],
        )
        self.assertEqual(
            check_type.invalid_wrap_values(
                ":root { --wrap: 1240px; } body:has(.x) { --wrap: 900px }"
            ),
            ["1240px", "900px"],
        )
        self.assertEqual(
            check_type.out_of_scale_font_sizes(
                ".a { font-size: 14px; } .b { font-size: 15px; } .c { font-size: 22px; } "
                ".d { font-size: 11px; } .e { font: 600 10px/1 sans-serif; } "
                ".ok { font: 400 12px/28px sans-serif; } .hero { font-size: 36px; }"
            ),
            ["15px", "22px", "11px", "10px"],
        )

    def test_off_grid_spacings_are_reported(self):
        sample = (
            ".ok { padding: 2px 8px; margin: -2px 0 -1px 16px; gap: 0; scroll-margin-top: 64px; }\n"
            ".ok2 { margin-inline: calc(-16px + -1px); }\n"
            ".bad1 { padding: 10px 16px; }\n"
            ".bad2 { margin: -3px; }\n"
            ".bad3 { gap: 6px; /* any comment cannot mask */ padding: 1px; }\n"
            "/* margin: 13px; */\n"
        )
        hits = check_type.off_grid_spacings(sample)
        self.assertEqual(
            [(ln, prop, bad_px) for ln, prop, _, bad_px in hits],
            [
                (3, "padding", ["10px"]),
                (4, "margin", ["-3px"]),
                (5, "gap", ["6px"]),
                (5, "padding", ["1px"]),
            ],
        )

    def test_home_accents_rejects_unknown_k_class(self):
        import check_shell

        bad: list[str] = []
        check_shell.check_home_accents(
            '<li class="k-nonexistent"><a href="ammo/index.html">x</a></li>', bad
        )
        self.assertTrue(any("k-nonexistent" in line for line in bad), bad)


_build_orch = load("quality_build_cache", "build.py")


def _test_stamp_path(root: Path) -> Path:
    return root / ".git" / "starside-test.json"


def _load_test_stamp(root: Path) -> dict[str, str]:
    try:
        data = json.loads(_test_stamp_path(root).read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, json.JSONDecodeError):
        return {}


def _save_test_stamp(root: Path, stamp: dict[str, str]) -> None:
    path = _test_stamp_path(root)
    if not path.parent.is_dir():
        return
    path.write_text(
        json.dumps(stamp, indent=0, sort_keys=True) + "\n", encoding="utf-8"
    )


def _merge_test_stamp(
    prev: dict[str, str], current: dict[str, str], failed_classes: set[str]
) -> dict[str, str]:
    out = dict(prev)
    for name, sig in current.items():
        if name not in failed_classes:
            out[name] = sig
    return out


class IconPacks(unittest.TestCase):
    """全站无重复二进制图标包（SSIP）与 Service Worker 契约。"""

    def test_ssip_encode_decode_roundtrip_and_rejects_corrupt_buffers(self):
        import iconpacks

        samples = [
            ("assets/icons/a.webp", b"\x00\x01\x02RIFFWEBP"),
            ("armor-sets/icons/001.png", b"\x89PNG\r\n\x1a\n" + bytes(range(64))),
            ("dps/icons/empty.webp", b""),
        ]
        blob = iconpacks.encode_pack(samples)
        self.assertEqual(iconpacks.encode_pack(list(reversed(samples))), blob)
        self.assertEqual(iconpacks.decode_pack(blob), dict(samples))
        for bad in (b"", b"BAD!", blob[:10], blob[:-1], blob + b"\x00"):
            with self.assertRaises(ValueError):
                iconpacks.decode_pack(bad)

    def test_disk_packs_are_disjoint_consistent_and_synced_with_weapons_and_sw(self):
        import iconpacks

        site_root = TOOLS.parent / "site"
        packs_dir = site_root / "assets" / "packs"
        manifest = io_util.read_json_gz(packs_dir / "index.json.gz")
        sw_ver = (packs_dir / "sw-ver.js").read_text(encoding="utf-8").strip()
        self.assertEqual(sw_ver, 'self.SS_PACK_VER = "%s";' % manifest["ver"])

        disk_bins = {p.stem for p in packs_dir.glob("*.bin")}
        self.assertEqual(
            disk_bins,
            set(manifest["packs"].keys()),
            "site/assets/packs 下存在清单外孤儿 .bin 或缺失包",
        )

        rev_files: dict[str, str] = {}
        for pid, stems in (manifest.get("a") or {}).items():
            for s in stems:
                rev_files[f"assets/icons/{s}.webp"] = pid
        for pid, paths in (manifest.get("m") or {}).items():
            for rel in paths:
                rev_files[rel] = pid
        dirs_map: dict[str, str] = manifest.get("dirs") or {}

        seen: dict[str, str] = {}
        for pid, want_ver in manifest["packs"].items():
            blob = (packs_dir / f"{pid}.bin").read_bytes()
            self.assertEqual(iconpacks.pack_version(blob), want_ver, f"{pid}.bin 版本号与清单不一致")
            unpacked = iconpacks.decode_pack(blob)
            self.assertTrue(unpacked, f"{pid}.bin 不应为空")
            for rel, raw in unpacked.items():
                self.assertNotIn(rel, iconpacks.SEMANTIC_SKIP, f"语义名图标不应进不可变包：{rel}")
                self.assertNotIn(rel, seen, f"图标重复打包：{rel} 同时在 {seen.get(rel)} 与 {pid}")
                seen[rel] = pid
                self.assertEqual(raw, (site_root / rel).read_bytes(), f"{pid}.bin 中 {rel} 字节与盘上不一致")
                mapped = rev_files.get(rel)
                if mapped is None:
                    for pref, dpid in dirs_map.items():
                        if rel.startswith(pref):
                            mapped = dpid
                            break
                self.assertEqual(mapped, pid, f"清单未能将 {rel} 映射回 {pid}（实际 {mapped}）")

        wpn_html = (site_root / "weapons" / "index.html").read_text(encoding="utf-8")
        m = re.search(r"PV=(\{[^}]+\})", wpn_html)
        self.assertIsNotNone(m, "weapons/index.html 缺少图标包版本号字典 PV")
        assert m is not None
        pv = json.loads(m.group(1))
        self.assertEqual(set(pv.keys()), set(iconpacks._WEAPONS_PACK_IDS), "weapons/index.html PV 键集合不完整")
        for pid, ver in pv.items():
            self.assertEqual(ver, manifest["packs"].get(pid), f"weapons/index.html 中 {pid} 版本与清单不一致")

        page_packs = manifest.get("p") or {}
        self.assertIn("dps-ranking/", page_packs)
        self.assertIn("local-dps-ranking", page_packs["dps-ranking/"])
        self.assertIn("exotic-weapons/", page_packs)
        self.assertIn("wpn-pool-0", page_packs["exotic-weapons/"])
        self.assertNotIn("wpn-rest-0", page_packs.get("raid-guides/salvations-edge/", []))
        self.assertNotIn("wpn-pool-0", page_packs.get("", []))

        rota_txt = (site_root / "assets" / "rota.js").read_text(encoding="utf-8")
        for m_rel in re.findall(r"['\"](icons/[0-9a-f]{10}\.webp)['\"]", rota_txt):
            self.assertIn(f"rotation/{m_rel}", seen, f"rota.js 引用的 rotation/{m_rel} 未进包")

        sw_src = (site_root / "sw.js").read_text(encoding="utf-8")
        self.assertTrue(deploy.strippable(sw_src), "site/sw.js 字符串含 /* 或 */")
        self.assertTrue(deploy.dedentable("sw.js", deploy.uncomment(sw_src)), "site/sw.js 含反引号或续行反斜杠")


class PerkProseGate(unittest.TestCase):
    """武器 Perk 说明静态规范闸门与双端 .fn 附注渲染等价性。"""

    @staticmethod
    def _iter_weapon_perk_prose():
        md = (TOOLS.parent / "references" / "keys" / "weapon-perks.md").read_text(
            encoding="utf-8"
        )
        sec = None
        for line in md.splitlines():
            if line.startswith("## "):
                sec = line[3:].strip()
                continue
            if not sec or not line.strip() or line.startswith(("列：", ">", "-", "#", "注：")):
                continue
            m = re.match(r"^((?:[a-z]+:)?\d+(?:\s+(?:[a-z]+:)?\d+)*)\s+(.+)$", line.strip())
            if not m:
                continue
            head = m.group(1).split()[0]
            raw = rows.facts().mechanic(head).get("details") or ""
            if raw.strip():
                yield head, m.group(2).strip(), raw

    def test_weapon_perks_prose_lint(self):
        checked = 0
        bad: list[str] = []
        cjk_space = re.compile(r"[\u4e00-\u9fff]\s+[\u4e00-\u9fff]")
        strip_unsure = re.compile(r"\{unsure\|[^{}]*\}")
        for head, label, raw in self._iter_weapon_perk_prose():
            checked += 1
            plain = markup.uncolor(raw)
            if cjk_space.search(plain):
                bad.append(
                    f"{head} {label}: 汉字间多余空格（含跨着色标签空格，按 design.md 三节清理）"
                )
            no_unsure = markup.uncolor(strip_unsure.sub("", raw))
            if "?" in no_unsure:
                bad.append(
                    f"{head} {label}: 存在未包 {{unsure|?}} 的裸问号（含 {{pvp|...}} 内问号）"
                )
        self.assertGreaterEqual(checked, 386)
        self.assertFalse(bad, "\n".join(bad))

    def test_trailing_footnote_and_switch_highlight_parity(self):
        root = TOOLS.parent
        all_ids: list[str] = []
        all_texts: list[str] = []
        for head, _, raw in self._iter_weapon_perk_prose():
            all_ids.append(head)
            all_texts.append(raw)
        self.assertGreaterEqual(len(all_ids), 386)

        def py_prose(text: str) -> str:
            return markup.render_prose(
                text, lambda s: markup.inline(s.strip(), rich=True)
            )

        py_out = [py_prose(t) for t in all_texts]
        by_id = dict(zip(all_ids, py_out))
        for rid in ("item:4019266109", "item:3966416502", "item:2890807135", "item:31345821", "item:2120661319", "item:247725512", "item:657025441"):
            self.assertIn('<div class="fn">', by_id[rid], f"{rid} 应剥离行尾附注 .fn")
            self.assertIn('<strong class="sw">', by_id[rid], f"{rid} 应在 .fn 内提亮高频开关词")
        self.assertIn('（常规 ｜ <span class="el-arc">增幅</span>）：', by_id["item:3966416502"])
        self.assertIn('<strong class="sw">内置冷却 4 秒</strong>', py_prose("触发效果（内置冷却 4 秒，额外 +10% 伤害）。"))
        self.assertIn("<b>+10%</b>", py_prose("触发效果（内置冷却 4 秒，额外 +10% 伤害）。"))
        for token in ("翻新A499", "450RPM", "720RPM", "21K", "26K"):
            self.assertEqual(markup.bold_numbers(token), token, f"不应切碎字母数字混合词 {token}")
        self.assertEqual(markup.bold_numbers("2.5%–5% 0.95× ×2"), "<b>2.5%</b>–<b>5%</b> <b>0.95×</b> <b>×2</b>")

        js_code = (
            "const fs = require('fs');"
            "const eng = require(%s);"
            "const texts = JSON.parse(fs.readFileSync(0, 'utf8'));"
            "process.stdout.write(JSON.stringify(texts.map(s => eng.prose(s, null, null, {rich: true}))));"
            % json.dumps(str(root / "site" / "assets" / "engine.js"))
        )
        res = subprocess.run(
            ["node", "-e", js_code],
            cwd=str(root),
            input=json.dumps(all_texts, ensure_ascii=False),
            capture_output=True,
            text=True,
            check=True,
        )
        js_out = json.loads(res.stdout)
        diffs = [
            rid for rid, p_html, j_html in zip(all_ids, py_out, js_out) if p_html != j_html
        ]
        self.assertEqual(diffs, [], f"Python markup.py 与 JS engine.js 在 {len(diffs)} 条 Perk 上渲染不一致: {diffs[:10]}")


class DataLayerInvariants(unittest.TestCase):
    """5 permanent mechanical invariant gates for the 4-stratum data architecture."""

    def test_catalog_has_zero_authored_keys(self):
        banned = {
            "realgame_details",
            "sameAs",
            "icon_from",
            "pvp_summary",
            "authors",
            "site_when",
            "site_fx",
            "site_source",
            "site_season",
            "site_tier",
            "site_artifact",
        }
        cat_dir = TOOLS.parent / "data" / "catalog"
        hits = []
        for p in sorted(cat_dir.glob("*.json")):
            data = json.loads(p.read_text(encoding="utf-8"))
            stack = [(p.name, data)]
            while stack:
                where, node = stack.pop()
                if isinstance(node, dict):
                    for k, v in node.items():
                        if k in banned or k.startswith("site_"):
                            hits.append(f"{where}/{k}")
                        elif isinstance(v, (dict, list)):
                            stack.append((f"{where}/{k}", v))
                elif isinstance(node, list):
                    for i, v in enumerate(node):
                        if isinstance(v, (dict, list)):
                            stack.append((f"{where}/{i}", v))
        self.assertEqual(hits, [], f"data/catalog/ 含人工字段: {hits[:10]}")

    def test_authored_has_zero_empty_strings_and_zero_manifest_copies(self):
        manifest_keys = {"database_details", "plug", "inventory", "displayProperties", "equippingBlock"}
        auth_dir = TOOLS.parent / "data" / "authored"
        empties, copies = [], []
        for p in sorted(auth_dir.rglob("*.json")):
            rel = p.relative_to(auth_dir).as_posix()
            if rel.startswith("schema/"):
                continue
            data = json.loads(p.read_text(encoding="utf-8"))
            stack = [(rel, data)]
            while stack:
                where, node = stack.pop()
                if isinstance(node, str):
                    if node == "":
                        empties.append(where)
                elif isinstance(node, dict):
                    for k, v in node.items():
                        if k in manifest_keys:
                            copies.append(f"{where}/{k}")
                        stack.append((f"{where}/{k}", v))
                elif isinstance(node, list):
                    for i, v in enumerate(node):
                        stack.append((f"{where}/{i}", v))
        self.assertEqual(empties, [], f"data/authored/ 含空字符串叶子: {empties[:10]}")
        self.assertEqual(copies, [], f"data/authored/ 含 Manifest 拷贝字段: {copies[:10]}")

    def test_aliases_acyclic_one_hop_and_tier_a_zero_conflicts(self):
        aliases = authored.load_aliases()
        targets = set(aliases.keys())
        for canon_ref, members in aliases.items():
            self.assertNotIn(canon_ref, members, f"aliases.json 自环: {canon_ref}")
            for m in members:
                self.assertNotIn(m, targets, f"aliases.json 超过 1 跳: {m} -> {canon_ref}")
        f = rows.resolve.Facts()
        self.assertGreater(len(f.mechanics), 0)

    def test_tools_has_zero_json_files(self):
        found = sorted(p.name for p in TOOLS.glob("*.json"))
        self.assertEqual(found, [], f"tools/ 不得保留 .json 数据文件: {found}")

    def test_rec_schema_copy_matches_source_byte_for_byte(self):
        src = (TOOLS.parent / "data" / "authored" / "schema" / "rec-fields.json").read_bytes()
        dst = (TOOLS.parent / "functions" / "api" / "rec-schema.json").read_bytes()
        self.assertEqual(src, dst, "functions/api/rec-schema.json 与 data/authored/schema/rec-fields.json 不一致")

    def test_facts_seeds_includes_entities_aliases_and_aegis_covers(self):
        import facts

        seeded = facts.seeds(str(TOOLS.parent))
        self.assertIn("852793406", seeded, "facts.seeds() 应包含 site:mod-will-of-light 成员 852793406（光能意志（虚空））")
        self.assertIn("42435996", seeded, "facts.seeds() 应包含 aegis covers 目标 42435996（完美逆行）")
        self.assertFalse(authored.is_rec_id("mechanics/item:1\n"), "is_rec_id 应拒绝尾随换行")
        self.assertFalse(authored.is_prose_field("mechanics", "details\n"), "is_prose_field 应拒绝尾随换行")
        self.assertFalse(authored.is_valid_field("mechanics", "enhanced/0/details\n"), "is_valid_field 应拒绝尾随换行")

    def test_masterwork_plug_accepts_typed_item_ref(self):
        import render

        got = render.masterwork_plug("item:70083888", "填装")
        self.assertIsNotNone(got, "masterwork_plug 必须能解析带 item: 前缀的主键")
        assert got is not None
        self.assertTrue(
            (rows.name_of(got) or "").startswith("大师杰作：填装"),
            f"期望大师杰作：填装，实际 {rows.name_of(got)!r}",
        )

    def test_mechanics_shards_and_page_authored_deps_complete(self):
        f = rows.facts()
        for shard in authored.MECHANICS_SHARDS:
            data = authored.load_json(os.path.join("mechanics", shard + ".json"))
            mismatches = [
                (ref, authored.shard_of(ref, f.items, f.sets, f.entities, f._on_items, f._on_sets))
                for ref in data
                if authored.shard_of(ref, f.items, f.sets, f.entities, f._on_items, f._on_sets) != shard
            ]
            self.assertEqual(mismatches, [], f"mechanics/{shard}.json 存在分片错位：{mismatches[:5]}")

        key_dir = TOOLS.parent / "references" / "keys"
        ref_re = re.compile(r"^(?:\s*)((?:item|perk|set|trait|stat):\d+|site:[a-z0-9][a-z0-9-]+)", re.M)
        for md_path in sorted(key_dir.glob("*.md")):
            slug = md_path.stem
            refs = set(ref_re.findall(md_path.read_text(encoding="utf-8")))
            shards: set[str] = set()

            def _record(ref: str) -> None:
                for cand in (ref, f.canonical(ref)):
                    if cand in f.mechanics:
                        shards.add(
                            authored.shard_of(cand, f.items, f.sets, f.entities, f._on_items, f._on_sets)
                        )

            for r in refs:
                _record(r)
                if slug in rows.EXOTIC or slug in ("exotic-weapons", "exotic-armors"):
                    for oh in rows.own_hosts(r):
                        _record(oh)
                    rec = f.at(r) or {}
                    for cat in (rec.get("derived") or {}).get("catalyst") or ():
                        _record("item:" + str(cat))
                        for pk in (f.at("item:%s" % cat) or {}).get("perks") or ():
                            _record("perk:" + str(pk["perkHash"]))
                for sub in rows.subs_of(slug, r):
                    _record(sub)
                    for m in (f.at(sub) or {}).get("members") or ():
                        _record(str(m))

            want = {f"data/authored/mechanics/{s}.json" for s in shards}
            declared = set(_build_orch.PAGE_AUTHORED_DEPS.get(slug, ()))
            missing = sorted(want - declared)
            self.assertEqual(
                missing,
                [],
                f"PAGE_AUTHORED_DEPS[{slug!r}] 缺少跨分片依赖：{missing}",
            )

    def test_apply_rec_and_rfetch_reject_out_of_bounds_nested_atomically(self):
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for rel in (
                "data/catalog/items.json",
                "data/catalog/perks.json",
                "data/catalog/traits.json",
                "data/catalog/stats.json",
                "data/catalog/sets.json",
                "data/catalog/lookup/stat-groups.json",
                "data/catalog/lookup/plug-sets.json",
                "data/catalog/lookup/socket-types.json",
                "data/authored/entities.json",
                "data/authored/aliases.json",
            ):
                p = root / rel
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_text("{}\n", encoding="utf-8")
            (root / "data/catalog/items.json").write_text(
                json.dumps(
                    {
                        "1001": {"itemType": 19, "i18n": {"zh-CN": {"name": "词条甲"}}},
                        "1002": {"itemType": 19, "i18n": {"zh-CN": {"name": "词条乙"}}},
                    },
                    ensure_ascii=False,
                ),
                encoding="utf-8",
            )
            auth_root = str(root / "data" / "authored")
            f = rows.resolve.Facts(str(root / "data"))
            with self.assertRaises(SystemExit):
                authored.apply_rec(
                    f,
                    "mechanics/item:1001",
                    {"enhanced/0/details": "幽灵增强说明"},
                    auth_root,
                )
            self.assertFalse(
                (root / "data/authored/mechanics/weapon-perks.json").exists(),
                "越界 nested 写入失败时不得落盘",
            )

            old_root = getattr(sync, "ROOT")
            try:
                setattr(sync, "ROOT", str(root))
                with self.assertRaises(SystemExit):
                    sync.rfetch(
                        [
                            ("mechanics/item:1001", json.dumps({"details": "合法正文"}, ensure_ascii=False)),
                            ("mechanics/item:1002", json.dumps({"enhanced/99/details": "越界"}, ensure_ascii=False)),
                        ]
                    )
            finally:
                setattr(sync, "ROOT", old_root)
            self.assertFalse(
                (root / "data/authored/mechanics/weapon-perks.json").exists(),
                "rfetch 批内失败时同批先前记录不得部分落盘",
            )

    def test_exotic_class_item_stats_table_in_armor_rng(self):
        f = rows.facts()
        stat_zh = {
            2996146975: "武器",
            392767087: "生命",
            1943323491: "职业",
            1735777505: "手雷",
            144602215: "超能",
            4244567218: "近战",
        }
        arch_by_pair = {
            ("超能", "近战"): "楷模典范",
            ("生命", "职业"): "堡垒",
            ("手雷", "超能"): "掷雷手",
            ("近战", "生命"): "搏击手",
            ("武器", "手雷"): "枪手",
            ("职业", "武器"): "专家",
        }
        armor_rng_md = (Path(shell.ROOT) / "references/docs/armor-rng.md").read_text(encoding="utf-8")
        sec = armor_rng_md.split("## 异域职业物品固定属性分布", 1)[1]
        left_rows: dict[str, tuple[str, tuple[str, str]]] = {}
        right_rows: dict[str, list[str]] = {}
        for raw in sec.splitlines():
            line = raw.strip()
            if (
                not line.startswith("|")
                or line.startswith("| ---")
                or line.startswith("| 第一栏之灵")
                or re.match(r"^\|\s*==.+==\s*\|$", line)
            ):
                continue
            cells = [c.strip() for c in line.strip("|").split("|")]
            self.assertEqual(len(cells), 5, f"职业金属性表列数异常：{line}")
            l_name, arch_name, pair_txt, r_name, prio_txt = cells
            pair = tuple(s.strip() for s in pair_txt.split("/"))
            self.assertEqual(len(pair), 2, f"主副属性格式异常：{pair_txt}")
            self.assertEqual(arch_by_pair.get((pair[0], pair[1])), arch_name, f"原型与主副属性不匹配：{line}")
            prio = [s.strip() for s in prio_txt.split("›")]
            self.assertTrue(2 <= len(prio) <= 3, f"第三属性优先级长度异常：{prio_txt}")
            self.assertEqual(len(prio), len(set(prio)), f"第三属性优先级存在重复：{prio_txt}")
            self.assertTrue(set(prio) <= set(stat_zh.values()), f"未知属性名：{prio}")
            self.assertNotIn(l_name, left_rows, f"第一栏之灵重复：{l_name}")
            self.assertNotIn(r_name, right_rows, f"第二栏之灵重复：{r_name}")
            left_rows[l_name] = (arch_name, (pair[0], pair[1]))
            right_rows[r_name] = prio

        class_items = ("item:2809120022", "item:266021826", "item:2273643087")
        want_left: set[str] = set()
        want_right: set[str] = set()
        for ci in class_items:
            cols = f.weapon_meta(ci).get("perk_columns") or []
            self.assertEqual(len(cols), 2)
            l_pairs: dict[str, tuple[str, str]] = {}
            for lh in cols[0]:
                rec = f.at(lh)
                self.assertIsNotNone(rec)
                assert rec is not None
                nm = rec["i18n"]["zh-CN"]["name"]
                want_left.add(nm)
                inv = rec.get("investmentStats") or []
                self.assertEqual([(s["value"]) for s in inv], [30, 25], f"{nm} investmentStats 不是 +30/+25")
                manifest_pair = (stat_zh[inv[0]["statTypeHash"]], stat_zh[inv[1]["statTypeHash"]])
                self.assertIn(nm, left_rows, f"armor-rng.md 缺失第一栏之灵：{nm}")
                self.assertEqual(left_rows[nm][1], manifest_pair, f"{nm} 主副属性与 Manifest 不一致")
                l_pairs[nm] = manifest_pair
            for rh in cols[1]:
                rec = f.at(rh)
                self.assertIsNotNone(rec)
                assert rec is not None
                nm = rec["i18n"]["zh-CN"]["name"]
                want_right.add(nm)
                self.assertIn(nm, right_rows, f"armor-rng.md 缺失第二栏之灵：{nm}")
                cand = right_rows[nm]
                hit_slots: set[int] = set()
                for l_nm, pair in l_pairs.items():
                    chosen = next((i for i, st in enumerate(cand) if st not in pair), None)
                    self.assertIsNotNone(chosen, f"{ci} 组合 ({l_nm}, {nm}) 无可用第三属性")
                    assert chosen is not None
                    hit_slots.add(chosen)
                self.assertEqual(hit_slots, set(range(len(cand))), f"{ci} {nm} 存在未触达的死优先级槽位：{hit_slots}")

        self.assertEqual(set(left_rows), want_left)
        self.assertEqual(set(right_rows), want_right)

        exo_md = (Path(shell.ROOT) / "references/keys/exotic-armor.md").read_text(encoding="utf-8")
        self.assertIn("../armor-rng/index.html#sec-5", exo_md)
        self.assertNotIn("gid=20898389", exo_md)


class PipelineGuards(Isolated):
    """构建管线安全、行号映射、缓存失效与边界解析回归。"""

    def test_markup_safe_url_and_attr_escape(self):
        self.assertEqual(markup.safe_url("https://example.com/a?x=1&y=2"), "https://example.com/a?x=1&y=2")
        self.assertEqual(markup.safe_url("http://example.com"), "http://example.com")
        self.assertEqual(markup.safe_url("mailto:test@example.com"), "mailto:test@example.com")
        self.assertEqual(markup.safe_url("../calc/index.html?m=wd&k=1"), "../calc/index.html?m=wd&k=1")
        self.assertEqual(markup.safe_url("#sec-1"), "#sec-1")
        for bad in (
            "javascript:alert(1)",
            "JaVaScRiPt:alert(1)",
            "data:text/html,<svg>",
            "java&#x0a;script:alert(1)",
            "foo&bar/x",
            "https:no-slashes",
            "//evil.example/x",
            'https://a.com/"onclick="x',
            "https://a.com/'x",
            "https://a.com/<x>",
            "https://a.com/\nx",
            "https://a.com/\x7fx",
            "https://a.com/ space",
        ):
            self.assertEqual(markup.safe_url(bad), "", f"应当拦截不安全 URL：{bad!r}")

        ok_html = markup.inline("[链接](https://a.com/p?x=1&y=2)", rich=True)
        self.assertEqual(
            ok_html,
            '<a href="https://a.com/p?x=1&amp;y=2" target="_blank" rel="noopener">链接</a>',
        )
        rel_html = markup.inline("[内链](../calc/index.html?a=1&b=2)", rich=True)
        self.assertEqual(rel_html, '<a href="../calc/index.html?a=1&amp;b=2">内链</a>')
        protected = markup.inline(
            "[{el-void|虚空} **强** *斜* ~~删~~](https://example.com/{el-arc|x}/*a*~~b~~)",
            rich=True,
        )
        self.assertEqual(
            protected,
            '<a href="https://example.com/{el-arc|x}/*a*~~b~~" target="_blank" rel="noopener">'
            '<span class="el-void">虚空</span> <strong>强</strong> <em>斜</em> <s>删</s></a>',
        )
        bad_html = markup.inline("[点我](javascript:void)", rich=True)
        self.assertEqual(bad_html, "点我")
        self.assertNotIn("<a", markup.inline("[点我](javascript:alert(1))", rich=True))

    def test_convert_build_parse_by_url_scheme(self):
        self.assertEqual(
            migrate.parse_by({"推荐人": ["甲 | https://space.bilibili.com/1", "乙"]}),
            [["甲", "https://space.bilibili.com/1"], ["乙"]],
        )
        for bad_url in (
            "javascript:alert(1)",
            "mailto:a@b.com",
            "../calc/index.html",
            "//evil.example/x",
            'https://a.com/"x',
        ):
            with self.assertRaises(SystemExit, msg=f"应拒绝非法推荐人链接：{bad_url!r}"):
                migrate.parse_by({"推荐人": [f"甲 | {bad_url}"]})

    def test_rows_expand_line_map_and_armor_mods_bmarks(self):
        import editmap

        cdoc = load("quality_cdoc_linemap", "convert-doc.py")
        src_path = TOOLS.parent / "references/keys/armor-mods.md"
        md = src_path.read_text(encoding="utf-8")
        orig_lines = md.split("\n")
        expanded, row_keys, _, row_spots, line_map = rows.expand(md, "armor-mods", "armor-mods")
        exp_lines = expanded.split("\n")
        self.assertEqual(len(exp_lines), len(line_map))
        for ei, line in enumerate(exp_lines):
            if line.startswith("## "):
                si = line_map[ei]
                self.assertEqual(orig_lines[si], line)
        origins = editmap.Origins()
        _, _, _, ctx = cdoc._prepare_build_context(
            expanded,
            "armor-mods",
            "armor-mods",
            origins,
            row_keys=row_keys,
            row_spots=row_spots,
            line_map=line_map,
        )
        out, _ = cdoc.render(expanded, "armor-mods", markup.src_hash(md), ctx=ctx)
        h2_bmarks = [int(m.group(1)) for m in re.finditer(r'<h2 class="sect-label" data-b="(\d+)"', out)]
        expected_h2 = [i for i, ln in enumerate(orig_lines) if ln.startswith("## ")]
        self.assertEqual(h2_bmarks, expected_h2)
        markup.delta_bmarks(out)

    def test_editorial_chronicle_zero_based_bmark_and_src_hash(self):
        import editmap
        import editorial

        cdoc = load("quality_cdoc_editorial", "convert-doc.py")
        src_path = TOOLS.parent / "references/docs/seasons.md"
        md = src_path.read_text(encoding="utf-8")
        orig_lines = md.split("\n")
        expected_h2 = [i for i, ln in enumerate(orig_lines) if ln.startswith("## ")]
        origins = editmap.Origins()
        _, _, _, ctx = cdoc._prepare_build_context(md, "seasons", "seasons", origins)
        digest = markup.src_hash(md)
        out, _ = editorial.render_chronicle(md, "seasons", digest, ctx.raid_hooks())
        editorial.check(md, out, "seasons", ctx.raid_hooks())
        self.assertIn(f'data-src-hash="{digest}"', out)
        self.assertNotIn(' data-hash="', out)
        h2_bmarks = [int(m.group(1)) for m in re.finditer(r'<h2 class="sect-label" data-b="(\d+)"', out)]
        self.assertEqual(h2_bmarks, expected_h2)

    def test_chronicle_requires_one_heading_per_season_table(self):
        import editmap
        import editorial

        meta = "# 编年史\n描述：测试\n更新：2026.1.1\n版式：编年史\n"
        header = "| 赛季 | 名称 | 日期 | 天数 | 简介 |\n|---|---|---|---|---|\n"
        first = "## 起点\n" + header + "| S7 | 起点 | 2020 | 30 天 | 简介 |\n"
        second = "## 后续\n" + header + "| S8 | 起点 | 2021 | 10 天 | 简介 |\n"
        md = meta + first + second
        _, _, _, ctx = doc._prepare_build_context(md, "seasons", "seasons", editmap.Origins())
        hooks = ctx.raid_hooks()

        def render(source):
            return editorial.render_chronicle(source, "seasons", markup.src_hash(source), hooks)[0]

        out = render(md)
        editorial.check(md, out, "seasons", hooks)
        for title in ("## 第 1 年 · {note|猩红战争}", "## {note|第 1 年 · 猩红战争}"):
            with self.subTest(title=title):
                colored = md.replace("## 起点", title)
                colored_out = render(colored)
                editorial.check(colored, colored_out, "seasons", hooks)
                self.assertIn('data-chip="Y1 猩红战争"', colored_out)
                self.assertRegex(colored_out, r'<h2 [^>]*><span [^>]*>猩红战争</span></h2>')
        for broken in (
            md.replace("## 起点", "起点"),
            md.replace("## 后续", ""),
            md.replace("## 后续", "## "),
            md.replace("## ", ""),
            md.replace("## 后续", "## 空节\n## 后续"),
            md.replace(" | 30 天 | 简介 |", " | 30 天 |"),
        ):
            with self.subTest(source=broken), self.assertRaises(SystemExit):
                render(broken)

        # 模拟渲染器漏掉首张表或重复了同名赛季；不能靠在正文里搜到名字放行。
        missing = render(meta + second)
        with self.assertRaises(SystemExit):
            editorial.check(md.replace("## 起点", "起点"), missing, "seasons", hooks)
        with self.assertRaises(SystemExit):
            editorial.check(md, render(md.replace("S7", "S8")), "seasons", hooks)

    def test_items_apply_uses_forward_terms(self):
        no_fwd = items.no_forward()
        fwd = items.forward_terms()
        all_terms, _ = items.load()
        skip_word = next(w for w in sorted(no_fwd) if w in all_terms and len(w) >= 2)
        keep_word = next(w for w in sorted(fwd) if w not in no_fwd and len(w) >= 2)
        rel = "references/docs/sample.md"
        doc_path = self.file(rel, f"# 样例\n\n这里包含 {skip_word} 与 {keep_word}。\n")
        self.replace(shell, "ROOT", str(self.root))
        self.replace(items, "pages", lambda slug=None: [rel])
        self.replace(items, "forward_terms", lambda: fwd)
        self.replace(items, "load", lambda: self.fail("apply() 不应调用 load()"))
        items.apply()
        after = doc_path.read_text(encoding="utf-8")
        tok = fwd[keep_word][0]
        self.assertIn(f"{{{tok}|{keep_word}}}", after)
        self.assertNotIn(f"|{skip_word}}}", after)

    def test_raid_set_info_reads_mechanic_tags(self):
        import raid

        raid._CACHE.pop("sets", None)
        info = raid._set_info()
        tagged = [k for k, v in info.items() if v.get("tags")]
        self.assertGreater(len(tagged), 10)

    def test_recpack_aeon_slot_attr(self):
        import recpack

        for ref in (
            "item:796577360",
            "item:859709617",
            "item:2615220262",
            "site:group-exotic-aeon",
        ):
            self.assertEqual(
                recpack._exotic_slot_attr(ref, {"itemTypeDisplayName": "臂铠"}),
                ["臂铠", "永劫教派"],
            )
            self.assertEqual(recpack._exotic_slot_attr(ref, {}), ["永劫教派"])

    def test_icon_packs_payload_version_tracks_tier_and_search(self):
        bip = load("quality_bip_ver", "build-icon-packs.py")
        site_dir = self.root / "site"
        tier = self.file("site/tier/pool.json.gz", "tier-v1")
        search = self.file("site/assets/search.json.gz", "search-v1")
        v1 = bip._data_payload_version(site_dir)
        self.assertTrue(v1)
        tier.write_bytes(b"tier-v2")
        v2 = bip._data_payload_version(site_dir)
        self.assertNotEqual(v1, v2)
        search.write_bytes(b"search-v2")
        v3 = bip._data_payload_version(site_dir)
        self.assertNotEqual(v2, v3)

    def test_ship_forbidden_untracked_and_dual_failure_output(self):
        from contextlib import redirect_stderr

        ship = load("quality_ship_guards", "ship.py")
        for path in (
            ".ruff_cache/0.5.0/abc",
            "tools/__pycache__/foo.pyc",
            ".hypothesis/constants/x",
            "sub/.ruff_cache",
        ):
            self.assertIsNotNone(ship.FORBIDDEN_UNTRACKED_RE.search(path), path)
        self.assertIn(".github/", ship.ALLOWED_UNTRACKED_PREFIXES)
        self.assertIsNone(ship.FORBIDDEN_UNTRACKED_RE.search("tools/build.py"))

        self.replace(ship, "ROOT", self.root)
        self.replace(ship, "_git_status", lambda: (0, [], [], "", ""))
        self.replace(ship, "git_out", deployed_ref)
        self.replace(ship, "_tree_digest", lambda include_data=False: "stable")
        self.replace(sys, "argv", ["ship.py"])

        def fake_run(cmd):
            if "deploy.py" in " ".join(cmd):
                return 1, "dep-out", "dep-err", 0.1
            if cmd[:2] == ["git", "push"]:
                return 2, "push-out-msg", "push-err-msg", 0.1
            return 0, "", "", 0.01

        self.replace(ship, "run_cmd", fake_run)
        buf = io.StringIO()
        with redirect_stderr(buf):
            rc = ship.main()
        self.assertEqual(rc, 1)
        err_text = buf.getvalue()
        self.assertIn("dep-err", err_text)
        self.assertIn("push-out-msg", err_text)
        self.assertIn("push-err-msg", err_text)

    def test_markup_img_size_jpeg_and_webp_edges(self):
        sof0 = (
            b"\xff\xd8"
            b"\xff\x01"
            b"\xff\xd0"
            b"\xff\xff\xff\xe0\x00\x04\x00\x00"
            b"\xff\xff\xc0\x00\x0b\x08\x00\x30\x00\x40\x01\x01\x11\x00"
            b"\xff\xd9"
        )
        self.assertEqual(markup.img_size(sof0), (64, 48))

        vp8l_bits = ((32 - 1) & 0x3FFF) | (((16 - 1) & 0x3FFF) << 14)
        vp8l_25 = b"RIFF\x11\x00\x00\x00WEBPVP8L\x05\x00\x00\x00\x2f" + vp8l_bits.to_bytes(4, "little")
        self.assertEqual(len(vp8l_25), 25)
        self.assertEqual(markup.img_size(vp8l_25), (32, 16))
        with self.assertRaises(SystemExit):
            markup.img_size(vp8l_25[:24])
        with self.assertRaises(SystemExit):
            markup.img_size(b"RIFF\x15\x00\x00\x00WEBPVP8 " + b"\x00" * 13)
        with self.assertRaises(SystemExit):
            markup.img_size(b"RIFF\x15\x00\x00\x00WEBPVP8X" + b"\x00" * 13)

    def test_json2xlsx_sanitize_sheet_title(self):
        j2x = load("quality_j2x_title", "json2xlsx.py")
        self.assertEqual(j2x.sanitize_sheet_title("武器/护甲:测试[1]?*\\"), "武器_护甲_测试_1____")
        self.assertEqual(j2x.sanitize_sheet_title("???///[]"), "sheet")
        self.assertEqual(j2x.sanitize_sheet_title(""), "sheet")
        self.assertEqual(len(j2x.sanitize_sheet_title("a" * 50)), 31)
        self.assertEqual(j2x.sanitize_sheet_title("a" * 30 + "'b"), "a" * 30)
        self.assertEqual(j2x.sanitize_sheet_title("a\x00b\x1fc\x7fd"), "abcd")
        self.assertEqual(j2x.sanitize_sheet_title("\x00\x01'"), "sheet")

    def test_build_stamp_path_supports_git_worktree(self):
        bld = load("quality_bld_worktree", "build.py")
        self.replace(bld, "ROOT", self.root)
        wt_dir = self.root / "real_git" / "worktrees" / "wt1"
        wt_dir.mkdir(parents=True)
        (self.root / ".git").write_text(f"gitdir: {wt_dir}\n", encoding="utf-8")
        self.assertEqual(bld.stamp_path(), wt_dir / "starside-build.json")


class SheetGrabSpread(unittest.TestCase):
    """sheet-grab.user.js 的 spread() 在短行 rowspan carry 下不泄漏。"""

    def test_spread_ragged_rowspan_carry(self):
        js = (TOOLS / "sheet-grab.user.js").read_text(encoding="utf-8")
        m = re.search(r"function spread\(items, carry\) \{.*?\n  \}", js, re.S)
        self.assertIsNotNone(m)
        assert m is not None
        probe = (
            m.group(0)
            + "\n"
            + "const carry = new Map();\n"
            + "const r0 = spread([{t:'a',img:[],cspan:1,rspan:1},{t:'b',img:[],cspan:1,rspan:1},{t:'c',img:[],cspan:1,rspan:3}], carry);\n"
            + "const r1 = spread([{t:'d',img:[],cspan:1,rspan:1}], carry);\n"
            + "const r2 = spread([{t:'e',img:[],cspan:1,rspan:1}], carry);\n"
            + "console.log(JSON.stringify({r0:r0.length, r1:r1.length, r2:r2.length, left:Array.from(carry.entries())}));\n"
        )
        proc = subprocess.run(["node", "-e", probe], capture_output=True, text=True, check=True)
        got = json.loads(proc.stdout)
        self.assertEqual(got, {"r0": 3, "r1": 3, "r2": 3, "left": []})


class PatchesPipeline(unittest.TestCase):
    """改动轨迹页解析、容错匹配、产出一对一校验与冷包退避回归锁。"""

    def test_norm_key_and_nested_ul_parser(self):
        import patches

        self.assertEqual(patches.norm_key("Wormgod’s Caress"), patches.norm_key("Wormgod Caress"))
        self.assertEqual(patches.norm_key("Wormgod's Caress"), patches.norm_key("Wormgod Caress"))
        self.assertEqual(patches.norm_key("St0mp-EE5", leet=True), patches.norm_key("Stompees", leet=True))
        self.assertEqual(patches.norm_key("Mataiodoxía"), patches.norm_key("Mataiodoxia"))
        self.assertEqual(patches.norm_key("Jötunn"), patches.norm_key("Jotunn"))

        sample = (
            "<h2>Armor</h2><ul><li><b>Synthoceps</b></li>"
            "<ul><ul><li>Fixed an issue with Biotic Enhancements.</li></ul></ul></ul>"
        )
        roots = patches.parse_patch_tree(sample)
        self.assertEqual(len(roots), 1)
        self.assertEqual(roots[0].text, "Synthoceps")
        self.assertEqual([c.text for c in roots[0].children], ["Fixed an issue with Biotic Enhancements."])

        modern = (
            "<h3>Gameplay and Investment</h3><h4>Armor</h4>"
            "<p><strong>Mataiodoxia</strong></p>"
            "<ul><li>Increased suspending burst radius by 15%.</li></ul>"
        )
        mroots = patches.parse_patch_tree(modern)
        self.assertEqual(len(mroots), 1)
        self.assertEqual(mroots[0].section_path[-1], "Mataiodoxia")

    def test_heading_matcher_typos_and_fuzzy_deny(self):
        import patches

        facts = resolve.Facts()
        rules = patches.load_rules()
        ents = patches.build_catalog(facts, rules)
        self.assertFalse(any(r.startswith("stat:") for r in ents), "stat: 不得进入沙盒实体目录")
        matcher = patches.EntityMatcher(ents, rules)

        got, _ = matcher.match_heading(
            "Titan Exotic: Synthoceps (and Spirit of the Synthoceps)",
            ("Gameplay", "Armor"),
        )
        self.assertEqual({e.en for e in got}, {"Synthoceps", "Spirit of Synthoceps"})

        typo_got, _ = matcher.match_heading("Arthys's Embrace", ("Gameplay", "Exotic Armor"))
        self.assertEqual([e.en for e in typo_got], ["Athrys's Embrace"])

        for prose, expected in (
            ("Increased Jötunn damage by 10%.", "Jötunn"),
            ("Fixed Jotunn tracking in PvP.", "Jötunn"),
            ("Increased D.A.R.C.I. precision damage.", "D.A.R.C.I."),
            ("Reduced DARCI flinch.", "D.A.R.C.I."),
            ("Mataiodoxia now suspends targets on hit.", "Mataiodoxía"),
        ):
            hits = {e.en for e in matcher.match_prose_mentions(prose)}
            self.assertIn(expected, hits, f"正文未命中 {expected}：{prose}")

        for denied in ("NotSwap", "All Barricades", "Fusion Rifles: 7%"):
            bad_got, _ = matcher.match_heading(denied, ("Gameplay", "Weapons"))
            self.assertEqual(bad_got, [], f"{denied!r} 不应误匹配：{bad_got}")

    def test_built_payload_invariants_and_no_cold_pack_bloat(self):
        import patches

        site_root = Path(shell.SITE)
        data = io_util.read_json_gz(site_root / "patches" / "data.json.gz")
        en_data = io_util.read_json_gz(site_root / "patches" / "en.json.gz")
        self.assertEqual(len(data["lines"]), len(en_data["lines"]))
        self.assertEqual(data["enVer"], en_data["ver"])
        self.assertEqual(sum(1 for s in data["lines"] if not s.strip()), 0)

        zh_map = patches.load_zh()
        for en_line in en_data["lines"]:
            h = patches.line_hash(en_line)
            self.assertTrue((zh_map.get(h) or "").strip(), f"缺少中文改写：{h} {en_line[:60]}")

        refs = {row[0] for row in data["entities"]}
        self.assertIn("item:1003391927", refs, "Mataiodoxía 须在 2025-2026 <p><strong> 补丁中被命中")
        self.assertFalse(any(r.startswith("stat:") for r in refs), "stat: 实体不得出现在产出中")

        for row in data["entities"]:
            self.assertTrue(row[4], f"{row[2]} 缺少图标")
            url = row[5]
            if url:
                rel = url.split("?", 1)[0].removeprefix("../")
                self.assertTrue((site_root / rel).is_file(), f"{row[2]} 详情链断链：{url}")

        pidx = io_util.read_json_gz(site_root / "assets" / "packs" / "index.json.gz")
        self.assertNotIn("patches/", pidx.get("p") or {}, "patches/ 不得进入 SSIP 冷包白名单")


def _corpus_digests(root: Path) -> dict[str, str]:
    def files(*rels: str) -> list[Path]:
        return [root / r for r in rels if (root / r).is_file()]

    def glob_files(base: Path, pattern: str) -> list[Path]:
        return sorted(p for p in base.glob(pattern) if p.is_file())

    self_file = files("tools/check_quality.py")
    core, sets, lookup = _build_orch.facts_groups()
    entity = core + sets
    all_facts = entity + lookup
    docs_md = glob_files(root / "references" / "docs", "*.md")
    keys_md = glob_files(root / "references" / "keys", "*.md")
    builds_json = glob_files(root / "references" / "builds", "*/*.json")
    index_json = glob_files(root / "data" / "index", "*.json") + glob_files(
        root / "data" / "index", "*/*.json"
    )
    site_css = sorted((root / "site").rglob("*.css"))
    build_pages = glob_files(root / "site" / "builds", "*/*/index.html")
    edit_jsons = glob_files(root / "site", "*/edit.json") + glob_files(
        root / "site", "*/*/edit.json"
    )
    edit_pages = sorted(
        f
        for p in edit_jsons
        for f in (p.parent / "index.html",)
        if f.is_file()
    )
    weapons_site = sorted(p for p in (root / "site" / "weapons").glob("*") if p.is_file())

    deps: dict[str, list[Path]] = {
        "WeaponPage": self_file
        + all_facts
        + index_json
        + builds_json
        + weapons_site
        + files(
            "tools/build-weapons.py",
            "tools/iconpacks.py",
            "tools/facts.py",
            "tools/resolve.py",
            "tools/shell.py",
            "tools/markup.py",
            "tools/items.py",
            "data/derived/term-items.json",
            "data/derived/term-perks.json",
            "data/upstream/type-icons.json",
            "references/docs/ammo.md",
            "references/docs/weapon-frames.md",
            "site/builds/card.css",
            "data/index/builds-catalog.json",
        ),
        "Generated": self_file
        + all_facts
        + docs_md
        + keys_md
        + builds_json
        + site_css
        + build_pages
        + files(
            "tools/build-terms.py",
            "tools/build-home.py",
            "tools/editorial.py",
            "tools/build-search.py",
            "tools/convert-build.py",
            "tools/convert-doc.py",
            "tools/build-weapons.py",
            "tools/check_terms.py",
            "tools/items.py",
            "data/derived/term-items.json",
            "data/derived/term-perks.json",
            "tools/pinyin.py",
            "data/upstream/pinyin.json",
            "site/assets/pinyin-match.js",
            "tools/shell.py",
            "tools/markup.py",
            "tools/resolve.py",
            "tools/facts.py",
            "references/pages/prismatic.json",
            "site/index.html",
            "site/notices/index.html",
            "site/assets/rota.js",
            "site/assets/pinyin-dict.json.gz",
            "site/admin/terms.json.gz",
            "site/admin/pages.js",
            "site/builds/vocab.json.gz",
            "site/builds/desc-live.json.gz",
            "site/builds/desc-form.json.gz",
            "site/builds/new/index.html",
            "site/weapons/index.html",
            "site/elements/prismatic/index.html",
        )
        + [Path(p) for pair in build_terms.COPIES for p in pair],
        "DimExport": self_file
        + all_facts
        + builds_json
        + files(
            "tools/dim.py",
            "tools/vocab.py",
            "tools/mods.py",
            "tools/resolve.py",
            "tools/facts.py",
            "tools/items.py",
            "data/derived/term-items.json",
            "data/derived/mod-variants.json",
            "data/derived/moves.json",
            "data/derived/artifact-icons.json",
        ),
        "EditOrigins": self_file
        + entity
        + edit_jsons
        + edit_pages
        + files(
            "tools/editmap.py",
            "tools/facts.py",
            "tools/resolve.py",
            "tools/shell.py",
            "tools/markup.py",
            "functions/api/index.js",
        ),
        "CellSplitting": self_file
        + docs_md
        + keys_md
        + files("tools/rows.py", "tools/markup.py", "site/admin/dialect.js"),
        "BuildKeys": self_file
        + entity
        + builds_json
        + build_pages
        + files(
            "tools/convert-build.py",
            "tools/vocab.py",
            "tools/migrate.py",
            "tools/resolve.py",
            "tools/facts.py",
            "site/builds/vocab.json.gz",
        ),
        "MarkerIndex": self_file + docs_md + keys_md + files("tools/markup.py"),
        "BuildSourceShape": self_file
        + builds_json
        + files("tools/migrate.py", "tools/convert-build.py", "site/builds/source.js"),
        "PatchesPipeline": self_file
        + all_facts
        + keys_md
        + files(
            "tools/patches.py",
            "tools/build-patches.py",
            "tools/iconpacks.py",
            "data/upstream/patches/archive.json.gz",
            "data/upstream/type-icons.json",
            "references/docs/seasons.md",
            "data/authored/patches/rules.json",
            "data/authored/patches/manual.json",
            "data/authored/patches/zh.json",
            "site/patches/data.json.gz",
            "site/patches/en.json.gz",
            "site/assets/packs/index.json.gz",
        ),
    }
    cache: dict[str, bytes] = {}
    return {
        name: _build_orch.digest_files(paths, cache) for name, paths in deps.items()
    }


_JSON_PREFIX = "__STARSIDE_TEST_JSON__:"
_SHARD_GROUPS: tuple[tuple[str, ...], ...] = (
    ("WeaponPage",),
    ("DimExport", "Generated", "IconPacks", "PerkProseGate", "CellSplitting", "MarkerIndex"),
)


def _partition_classes(active: list[str], jobs: int) -> list[list[str]]:
    if jobs <= 1 or len(active) <= 1:
        return [active] if active else []
    active_set = set(active)
    shards: list[list[str]] = []
    assigned: set[str] = set()
    for group in _SHARD_GROUPS:
        picked = [name for name in group if name in active_set]
        if picked:
            shards.append(picked)
            assigned.update(picked)
    rest = [name for name in active if name not in assigned]
    if rest:
        if len(shards) < jobs:
            shards.append(rest)
        else:
            shards[-1].extend(rest)
    while len(shards) > jobs:
        tail = shards.pop()
        shards[-1].extend(tail)
    return shards


def _run_classes_in_process(
    mod, class_names: list[str], corpus_names: set[str]
) -> tuple[int, set[str], bool]:
    loader = unittest.defaultTestLoader
    suite = unittest.TestSuite()
    for name in class_names:
        obj = getattr(mod, name, None)
        if (
            isinstance(obj, type)
            and issubclass(obj, unittest.TestCase)
            and obj is not Isolated
        ):
            suite.addTests(loader.loadTestsFromTestCase(obj))
    runner = unittest.TextTestRunner(verbosity=0)
    result = runner.run(suite)
    failed_classes: set[str] = set()
    for test, _ in (*result.failures, *result.errors):
        cls_name = getattr(test.__class__, "__name__", "")
        if cls_name:
            failed_classes.add(cls_name)
        desc = str(test)
        for name in corpus_names:
            if name in desc:
                failed_classes.add(name)
    return result.testsRun, failed_classes, result.wasSuccessful()


def _run_cli() -> int:
    argv = list(sys.argv[1:])
    force = False
    json_summary = False
    only_classes: list[str] | None = None
    jobs: int | None = None
    rest: list[str] = []
    i = 0
    while i < len(argv):
        arg = argv[i]
        if arg in ("--all", "--force"):
            force = True
        elif arg == "--json-summary":
            json_summary = True
        elif arg == "--classes" and i + 1 < len(argv):
            only_classes = [c.strip() for c in argv[i + 1].split(",") if c.strip()]
            i += 1
        elif arg == "--jobs" and i + 1 < len(argv):
            jobs = max(1, int(argv[i + 1]))
            i += 1
        else:
            rest.append(arg)
        i += 1
    if rest:
        unittest.main(argv=[sys.argv[0], *rest], verbosity=0)
        return 0

    root = TOOLS.parent
    mod = sys.modules[__name__]
    all_classes = [
        name
        for name, obj in vars(mod).items()
        if isinstance(obj, type)
        and issubclass(obj, unittest.TestCase)
        and obj is not Isolated
    ]

    if only_classes is not None:
        unknown = [c for c in only_classes if c not in all_classes]
        if unknown:
            print("unknown test classes: %s" % ", ".join(unknown), file=sys.stderr)
            return 2
        ran, failed, ok = _run_classes_in_process(mod, only_classes, set(only_classes))
        if json_summary:
            print(
                _JSON_PREFIX
                + json.dumps(
                    {"ran": ran, "failed": sorted(failed), "ok": ok},
                    ensure_ascii=False,
                ),
                flush=True,
            )
        return 0 if ok else 1

    prev: dict[str, str] = {} if force else _load_test_stamp(root)
    current = _corpus_digests(root)
    skipped = {name for name, sig in current.items() if prev.get(name) == sig}
    active = [name for name in all_classes if name not in skipped]

    if skipped:
        print(
            "  skip  %d corpus suites (%s)"
            % (len(skipped), ", ".join(sorted(skipped))),
            file=sys.stderr,
        )

    eff_jobs = jobs if jobs is not None else (3 if "WeaponPage" in active and len(active) > 1 else 1)
    shards = _partition_classes(active, eff_jobs)

    if len(shards) <= 1:
        _, failed_classes, ok = _run_classes_in_process(mod, active, set(current))
    else:
        t0 = time.perf_counter()
        script = str(Path(__file__).resolve())

        def _run_shard(classes: list[str]) -> tuple[int, str, str]:
            proc = subprocess.run(
                [sys.executable, script, "--json-summary", "--classes", ",".join(classes)],
                cwd=root,
                capture_output=True,
                text=True,
            )
            return proc.returncode, proc.stdout, proc.stderr

        with ThreadPoolExecutor(max_workers=len(shards)) as pool:
            shard_results = list(pool.map(_run_shard, shards))

        total_ran = 0
        failed_classes = set()
        ok = True
        for classes, (rc, out, err) in zip(shards, shard_results):
            payload = None
            for line in out.splitlines():
                if line.startswith(_JSON_PREFIX):
                    payload = json.loads(line[len(_JSON_PREFIX) :])
            if payload is not None:
                total_ran += int(payload["ran"])
                failed_classes.update(payload["failed"])
                if not payload["ok"]:
                    ok = False
            elif rc != 0:
                ok = False
                failed_classes.update(classes)
            if rc != 0:
                if out.strip():
                    for line in out.splitlines():
                        if not line.startswith(_JSON_PREFIX):
                            print(line, file=sys.stderr)
                if err.strip():
                    print(err.rstrip(), file=sys.stderr)
        dt = time.perf_counter() - t0
        print(
            "\nRan %d tests in %.3fs\n\n%s"
            % (total_ran, dt, "OK" if ok else "FAILED"),
            file=sys.stderr,
        )

    _save_test_stamp(root, _merge_test_stamp(prev, current, failed_classes))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(_run_cli())
