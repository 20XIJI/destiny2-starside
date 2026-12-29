#!/usr/bin/env python3
"""Bungie 官方补丁日志抓取、章节树解析、核心沙盒实体归属与中文改写校对工具。

数据源：
  - 不可变原文归档：data/upstream/patches/archive.json.gz（英文官方正文，含 NewsArticles ∪ 旧版 Content/Search）
  - 规则与手工补录：data/authored/patches/rules.json、manual.json
  - Starside 中文库：data/authored/patches/zh.json（按单行英文内容哈希索引，支持增量翻译）

用法：
  python3 tools/patches.py --pull [--full]            拉取/增量更新官方英文补丁归档
  python3 tools/patches.py --audit                    跑全量解析与实体覆盖审计
  python3 tools/patches.py --export-todo <dir>        导出未翻译唯一条目批次（附精准 Manifest 词表）
  python3 tools/patches.py --verify-zh                校验中文改写覆盖率、数值保真与术语正名
"""

from __future__ import annotations

import argparse
from collections import Counter, defaultdict
from dataclasses import dataclass, field
import hashlib
import html as html_lib
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import re
import sys
import time
from typing import Any
import unicodedata
import urllib.request

import io_util
import resolve
import shell

ROOT = Path(shell.ROOT)
ARCHIVE_PATH = ROOT / "data" / "upstream" / "patches" / "archive.json.gz"
RULES_PATH = ROOT / "data" / "authored" / "patches" / "rules.json"
MANUAL_PATH = ROOT / "data" / "authored" / "patches" / "manual.json"
ZH_PATH = ROOT / "data" / "authored" / "patches" / "zh.json"
SEASONS_PATH = ROOT / "references" / "docs" / "seasons.md"

QUOTE_MAP = str.maketrans(
    {
        "\u2018": "'",
        "\u2019": "'",
        "\u201a": "'",
        "\u2032": "'",
        "\u201c": '"',
        "\u201d": '"',
        "\u2013": "-",
        "\u2014": "-",
        "\u00a0": " ",
        "\u200b": "",
        "\ufeff": "",
    }
)
LEET_MAP = str.maketrans({"0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t"})


# ---------------------------------------------------------------------------
# 1. Text Normalization & Hashing
# ---------------------------------------------------------------------------
def clean_text(s: str) -> str:
    s = html_lib.unescape(s or "").translate(QUOTE_MAP)
    s = unicodedata.normalize("NFKC", s)
    return re.sub(r"\s+", " ", s).strip()


def fold_ascii(s: str) -> str:
    nfkd = unicodedata.normalize("NFKD", clean_text(s))
    return "".join(ch for ch in nfkd if not unicodedata.combining(ch))


def line_hash(en_line: str) -> str:
    """Deterministic 10-hex content key for a single normalized English bullet line."""
    return hashlib.md5(clean_text(en_line).encode("utf-8")).hexdigest()[:10]


def norm_key(s: str, *, strip_plural: bool = True, leet: bool = False) -> str:
    s = fold_ascii(s).lower()
    s = re.sub(r"\s*\([^)]*\)\s*$", "", s)
    s = re.sub(r"'s\b", "", s)
    s = re.sub(r"s'(?=\s|$)", "s", s)
    s = re.sub(r"[^a-z0-9\s]", " ", s)
    if leet:
        s = s.translate(LEET_MAP)
    words = s.split()
    if strip_plural:
        out = []
        for w in words:
            if len(w) >= 4 and w.endswith("s") and not w.endswith("ss"):
                w = w[:-1]
            out.append(w)
        words = out
    joined = "".join(words)
    if strip_plural and len(joined) >= 4 and joined.endswith("s") and not joined.endswith("ss"):
        joined = joined[:-1]
    return joined


def damerau_levenshtein(a: str, b: str, max_dist: int = 2) -> int:
    if abs(len(a) - len(b)) > max_dist:
        return max_dist + 1
    la, lb = len(a), len(b)
    prev2 = list(range(lb + 1))
    prev = list(range(lb + 1))
    for i in range(1, la + 1):
        curr = [i] + [0] * lb
        row_min = i
        ai = a[i - 1]
        for j in range(1, lb + 1):
            cost = 0 if ai == b[j - 1] else 1
            v = min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost)
            if i > 1 and j > 1 and ai == b[j - 2] and a[i - 2] == b[j - 1]:
                v = min(v, prev2[j - 2] + cost)
            curr[j] = v
            if v < row_min:
                row_min = v
        if row_min > max_dist:
            return max_dist + 1
        prev2, prev = prev, curr
    return prev[lb]


def load_rules() -> dict[str, Any]:
    return json.loads(RULES_PATH.read_text(encoding="utf-8"))


def load_manual() -> list[dict[str, Any]]:
    if not MANUAL_PATH.is_file():
        return []
    return list(json.loads(MANUAL_PATH.read_text(encoding="utf-8")).get("patches") or [])


def load_zh() -> dict[str, str]:
    if not ZH_PATH.is_file():
        return {}
    return dict(json.loads(ZH_PATH.read_text(encoding="utf-8")))


# ---------------------------------------------------------------------------
# 2. Bungie API Pull (NewsArticles ∪ Legacy Content/Search)
# ---------------------------------------------------------------------------
def _load_api_key() -> str:
    env_key = os.environ.get("BUNGIE_API_KEY", "").strip()
    if env_key:
        return env_key
    env_file = ROOT / ".env.local"
    if env_file.is_file():
        for line in env_file.read_text(encoding="utf-8").splitlines():
            s = line.strip()
            if s.startswith("BUNGIE_API_KEY="):
                return s.split("=", 1)[1].strip()
    raise RuntimeError("缺少 BUNGIE_API_KEY（请配置环境变量或 .env.local）")


def _api_get(path: str, api_key: str, retries: int = 3) -> dict[str, Any]:
    url = "https://www.bungie.net/Platform" + path
    for attempt in range(retries):
        req = urllib.request.Request(
            url,
            headers={"X-API-Key": api_key, "User-Agent": "StarsidePatches/1.0"},
        )
        try:
            with urllib.request.urlopen(req, timeout=25) as r:
                data = json.loads(r.read().decode("utf-8"))
                if data.get("ErrorCode") != 1:
                    raise RuntimeError(f"Bungie API error {data.get('ErrorCode')}: {data.get('Message')}")
                return data["Response"]
        except Exception:
            if attempt == retries - 1:
                raise
            time.sleep(0.8 * (attempt + 1))
    raise RuntimeError("unreachable")


def is_real_d2_patch(art: dict[str, Any], exclude_res: list[re.Pattern[str]]) -> bool:
    pub = (art.get("PubDate") or art.get("date") or "")[:10]
    if pub < "2017-09-01":
        return False
    title = clean_text(art.get("Title") or art.get("title") or "")
    link = (art.get("Link") or art.get("link") or "").lower()
    tl = title.lower()
    if "marathon" in tl or "marathon" in link:
        return False
    for rx in exclude_res:
        if rx.search(tl):
            return False
    return bool(
        re.search(r"\b(hotfix|update|patch\s+notes?)\b", tl)
        and ("destiny" in tl or "destiny" in link or re.search(r"\b(hotfix|update)\s+\d+\.\d+", tl))
    )


def extract_version(title: str, date_iso: str) -> str:
    m = re.search(r"\b(\d+\.\d+(?:\.\d+){0,2})\b", title)
    if m:
        return m.group(1)
    return date_iso


def _normalize_article(art: dict[str, Any], source: str) -> dict[str, Any]:
    pub = (art.get("PubDate") or art.get("date") or "")[:10]
    title = clean_text(art.get("Title") or art.get("title") or "")
    link = art.get("Link") or art.get("link") or ""
    if link.startswith("https://www.bungie.net"):
        link = link[len("https://www.bungie.net") :]
    uid = str(art.get("UniqueIdentifier") or art.get("uid") or link)
    html = art.get("HtmlContent") or art.get("html") or ""
    return {
        "uid": uid,
        "date": pub,
        "ver": extract_version(title, pub),
        "title": title,
        "link": link,
        "source": source,
        "html": html,
    }


def pull_archive(*, full: bool = False, seed_file: Path | None = None) -> list[dict[str, Any]]:
    rules = load_rules()
    exclude_res = [re.compile(p, re.I) for p in rules.get("exclude_title_re") or []]
    api_key = _load_api_key()

    by_uid: dict[str, dict[str, Any]] = {}
    if not full and ARCHIVE_PATH.is_file():
        existing = io_util.read_json_gz(ARCHIVE_PATH)
        for p in existing.get("patches") or []:
            if is_real_d2_patch(p, exclude_res):
                by_uid[p["uid"]] = p

    if seed_file is not None and seed_file.is_file():
        raw_seed = json.loads(seed_file.read_text(encoding="utf-8"))
        for a in raw_seed:
            if is_real_d2_patch(a, exclude_res) and (a.get("HtmlContent") or "").strip():
                rec = _normalize_article(a, "news")
                by_uid[rec["uid"]] = rec

    # 1. Fetch categoryfilter=updates (incremental stops once page is fully seen)
    tok: str | None = "0"
    while tok is not None:
        resp = _api_get(
            f"/Content/Rss/NewsArticles/{tok}/?includebody=true&categoryfilter=updates&lc=en",
            api_key,
        )
        arts = resp.get("NewsArticles") or []
        if not arts:
            break
        new_in_page = 0
        for a in arts:
            if is_real_d2_patch(a, exclude_res):
                rec = _normalize_article(a, "news")
                if rec["uid"] not in by_uid:
                    by_uid[rec["uid"]] = rec
                    new_in_page += 1
        if not full and seed_file is None and by_uid and new_in_page == 0:
            break
        nxt = resp.get("NextPaginationToken")
        tok = str(nxt) if nxt is not None and str(nxt) != tok else None

    # 2. Scan unfiltered NewsArticles to catch untagged patches (first 4 pages incremental, or full back to 2017-09)
    max_pages = 55 if full else 4
    tok = "0"
    pages = 0
    untagged_needed: list[tuple[str, dict[str, Any]]] = []
    while tok is not None and pages < max_pages:
        resp = _api_get(
            f"/Content/Rss/NewsArticles/{tok}/?includebody=false&lc=en",
            api_key,
        )
        arts = resp.get("NewsArticles") or []
        if not arts:
            break
        pages += 1
        oldest = min((a.get("PubDate") or "9999")[:10] for a in arts)
        for a in arts:
            uid = str(a.get("UniqueIdentifier") or a.get("Link"))
            if uid not in by_uid and is_real_d2_patch(a, exclude_res):
                untagged_needed.append((tok, a))
        if oldest < "2017-09-01":
            break
        nxt = resp.get("NextPaginationToken")
        tok = str(nxt) if nxt is not None and str(nxt) != tok else None

    if untagged_needed:
        tokens_to_fetch: set[str] = set()
        for page_tok, a in untagged_needed:
            m = re.search(r"/Article/(\d+)$", a.get("Link") or "")
            if m:
                cid = m.group(1)
                r = _api_get(f"/Content/GetContentById/{cid}/en/", api_key)
                html = (r.get("properties") or {}).get("Content") or ""
                if html.strip():
                    a2 = dict(a, HtmlContent=html)
                    rec = _normalize_article(a2, "legacy_untagged")
                    by_uid[rec["uid"]] = rec
                    continue
            tokens_to_fetch.add(page_tok)
        wanted_uids = {str(a.get("UniqueIdentifier") or a.get("Link")) for _, a in untagged_needed} - set(by_uid)
        for page_tok in sorted(tokens_to_fetch, key=int):
            resp = _api_get(
                f"/Content/Rss/NewsArticles/{page_tok}/?includebody=true&lc=en",
                api_key,
            )
            for a in resp.get("NewsArticles") or []:
                uid = str(a.get("UniqueIdentifier") or a.get("Link"))
                if uid in wanted_uids and (a.get("HtmlContent") or "").strip():
                    by_uid[uid] = _normalize_article(a, "news_untagged")

    # 3. Union legacy CMS patches missed during Contentstack migration (Content/GetContentById)
    existing_links = {p["link"] for p in by_uid.values()}
    for cid in rules.get("legacy_patch_ids") or []:
        cid_s = str(cid)
        link = f"/7/en/News/Article/{cid_s}"
        if f"legacy:{cid_s}" in by_uid or link in existing_links:
            continue
        r = _api_get(f"/Content/GetContentById/{cid_s}/en/", api_key)
        props = r.get("properties") or {}
        html = props.get("Content") or ""
        title = clean_text(props.get("Title") or "")
        pub = (r.get("creationDate") or "")[:10]
        if html.strip():
            rec = {
                "uid": f"legacy:{cid_s}",
                "date": pub,
                "ver": extract_version(title, pub),
                "title": title,
                "link": link,
                "source": "legacy",
                "html": html,
            }
            by_uid[rec["uid"]] = rec

    # Deduplicate by (date, norm_key(title)) in case a legacy ID was later migrated with a blt UID
    dedup: dict[tuple[str, str], dict[str, Any]] = {}
    for rec in sorted(by_uid.values(), key=lambda x: (x["date"], x["uid"]), reverse=True):
        k = (rec["date"], norm_key(rec["title"], strip_plural=False))
        if k not in dedup or len(rec["html"]) > len(dedup[k]["html"]):
            dedup[k] = rec

    patches = sorted(dedup.values(), key=lambda x: (x["date"], x["ver"], x["title"]), reverse=True)
    ARCHIVE_PATH.parent.mkdir(parents=True, exist_ok=True)
    io_util.atomic_write(ARCHIVE_PATH, io_util.dump_json_gz({"patches": patches}))
    print(f"archive.json.gz —— {len(patches)} 篇（{ARCHIVE_PATH.stat().st_size / 1024:.1f} KB）")
    return patches


# ---------------------------------------------------------------------------
# 3. Seasons & Core Sandbox Entity Catalog
# ---------------------------------------------------------------------------
def load_seasons() -> list[tuple[str, str, str, str]]:
    txt = SEASONS_PATH.read_text(encoding="utf-8")
    out: list[tuple[str, str, str, str]] = []
    for line in txt.splitlines():
        m = re.match(
            r"^\|\s*(S\d+)\s*\|\s*\*\*(.+?)\*\*\\.*?\|\s*(\d{4})\.(\d{1,2})\.(\d{1,2})\s*[–-]\s*(?:(\d{4})\.(\d{1,2})\.(\d{1,2})|进行中)",
            line,
        )
        if m:
            code, zh = m.group(1), m.group(2).strip()
            start = f"{int(m.group(3)):04d}-{int(m.group(4)):02d}-{int(m.group(5)):02d}"
            end = f"{int(m.group(6)):04d}-{int(m.group(7)):02d}-{int(m.group(8)):02d}" if m.group(6) else "9999-12-31"
            out.append((start, end, code, zh))
    out.sort()
    return out


def date_to_season(iso_date: str, seasons: list[tuple[str, str, str, str]]) -> tuple[str, str]:
    for start, end, code, zh in seasons:
        if start <= iso_date < end:
            return code, zh
    return "S0", "未知赛季"


@dataclass
class Entity:
    ref: str
    kind: str  # exotic_weapon, exotic_armor, exotic_spirit, weapon_perk, weapon_frame, ability, keyword, weapon_type
    zh: str
    en: str
    icon: str = ""
    page_url: str = ""
    sub_kind: str = ""
    parent_ref: str = ""
    aliases_en: list[str] = field(default_factory=list)


def _parse_key_file(path: Path) -> list[tuple[str, str, str]]:
    out: list[tuple[str, str, str]] = []
    sec = ""
    sub = ""
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.startswith("## "):
            sec = re.sub(r"!\[[^\]]*\]\([^)]*\)\s*", "", line[3:]).strip()
            sub = ""
        elif line.startswith("== ") and line.endswith(" =="):
            sub = line[3:-3].strip()
        elif re.match(r"^(?:item|perk|trait|stat|set|site):[^\s]+\s{2,}", line):
            left, zh = re.split(r"\s{2,}", line.strip(), maxsplit=1)
            primary = left.split()[0]
            out.append((f"{sec}/{sub}" if sub else sec, primary, zh.strip()))
    return out


def build_catalog(facts: resolve.Facts, rules: dict[str, Any] | None = None) -> dict[str, Entity]:
    rules = rules or load_rules()
    entities: dict[str, Entity] = {}
    seen_ability_en: set[str] = set()

    def add(ref: str, kind: str, zh_fallback: str, page_url: str, sub_kind: str = "") -> None:
        rec = facts.at(ref)
        en = resolve.text(rec, "name", "en") if rec else ""
        zh = resolve.text(rec, "name", "zh-CN") if rec else zh_fallback
        if not en:
            return
        # Deduplicate Prismatic copies of base-element abilities so one ability isn't split across two IDs
        if kind == "ability":
            ek = norm_key(en, strip_plural=False)
            if ek in seen_ability_en:
                return
            seen_ability_en.add(ek)
        if ref not in entities:
            ico = facts.icon_local(ref) or ""
            entities[ref] = Entity(
                ref=ref,
                kind=kind,
                zh=zh or zh_fallback,
                en=en,
                icon=ico,
                page_url=page_url,
                sub_kind=sub_kind,
            )

    for sec, ref, zh in _parse_key_file(ROOT / "references/keys/exotic-weapon.md"):
        add(ref, "exotic_weapon", zh, f"../exotic-weapon/index.html?q={zh}", sec)

    for sec, ref, zh in _parse_key_file(ROOT / "references/keys/exotic-armor.md"):
        add(ref, "exotic_armor", zh, f"../exotic-armor/index.html?q={zh}", sec)

    for h, rec in facts.items.items():
        en = resolve.text(rec, "name", "en")
        if en.startswith("Spirit of "):
            cref = facts.canonical("item:" + h)
            if cref not in entities and facts.mechanic(cref):
                zh = resolve.text(rec, "name", "zh-CN")
                add(cref, "exotic_spirit", zh, f"../exotic-armor/index.html?q={zh}", "职业金之灵")

    for sec, ref, zh in _parse_key_file(ROOT / "references/keys/weapon-perks.md"):
        if ref.startswith("stat:"):
            continue
        if "固有" in sec:
            add(ref, "weapon_frame", zh, f"../weapon-perks/index.html?q={zh}", sec)
        elif "模组" in sec:
            continue
        else:
            add(ref, "weapon_perk", zh, f"../weapon-perks/index.html?q={zh}", sec)

    # Load base elements BEFORE prismatic so base element ref wins as canonical!
    for slug in ("arc", "solar", "void", "stasis", "strand", "class-abilities", "prismatic"):
        p = ROOT / "references/keys" / f"{slug}.md"
        if not p.is_file():
            continue
        page_base = f"../elements/{slug}/index.html"
        for sec, ref, zh in _parse_key_file(p):
            if ref.startswith("site:mech-class-") or ref.startswith("stat:"):
                continue
            if ref.startswith("trait:"):
                add(ref, "keyword", zh, f"{page_base}?q={zh}", f"{slug}/{sec}")
            else:
                add(ref, "ability", zh, f"{page_base}?q={zh}", f"{slug}/{sec}")

    for ref, zh, names in rules.get("weapon_types") or []:
        entities[ref] = Entity(
            ref=ref,
            kind="weapon_type",
            zh=zh,
            en=names[0],
            icon="",
            page_url="../weapon-frames/index.html",
            sub_kind="武器枪型",
            aliases_en=list(names[1:]),
        )

    armor_by_key = {norm_key(e.en): e.ref for e in entities.values() if e.kind == "exotic_armor"}
    for e in entities.values():
        if e.kind == "exotic_spirit" and e.en.startswith("Spirit of "):
            tail = re.sub(r"^Spirit of (?:the )?", "", e.en)
            k = norm_key(tail)
            if k in armor_by_key:
                e.parent_ref = armor_by_key[k]

    by_en = {e.en: e for e in entities.values()}
    for canonical_en, als in (rules.get("entity_aliases") or {}).items():
        if canonical_en in by_en:
            by_en[canonical_en].aliases_en.extend(als)

    return entities


# ---------------------------------------------------------------------------
# 4. Tolerant Multi-Era HTML Tree Parser
# ---------------------------------------------------------------------------
@dataclass
class BulletNode:
    text: str
    section_path: tuple[str, ...]
    children: list["BulletNode"] = field(default_factory=list)


class PatchHTMLParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.headings: list[tuple[int, str]] = []
        self.roots: list[BulletNode] = []

        self._ul_stack: list[list[BulletNode]] = []
        self._li_stack: list[BulletNode] = []
        self._last_li_per_ul: list[BulletNode | None] = []

        self._in_heading: int | None = None
        self._heading_buf: list[str] = []

        self._in_block_buf: list[str] | None = None
        self._block_has_bold: bool = False
        self._block_nonbold_len: int = 0
        self._bold_depth: int = 0
        self._bold_buf: list[str] = []
        self._block_tag_stack: list[str] = []

    def _sec_path(self) -> tuple[str, ...]:
        return tuple(t for _, t in self.headings if t)

    def _push_heading(self, level: int, raw_text: str) -> None:
        t = clean_text(raw_text).rstrip(":").strip()
        if not t or len(t) > 90:
            return
        while self.headings and self.headings[-1][0] >= level:
            self.headings.pop()
        self.headings.append((level, t))

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        if t in ("h1", "h2", "h3", "h4", "h5", "h6"):
            self._flush_block()
            self._in_heading = int(t[1])
            self._heading_buf = []
        elif t in ("ul", "ol"):
            self._flush_block()
            if self._li_stack:
                parent_list = self._li_stack[-1].children
            elif self._last_li_per_ul and self._last_li_per_ul[-1] is not None:
                parent_list = self._last_li_per_ul[-1].children
            elif self._ul_stack:
                parent_list = self._ul_stack[-1]
            else:
                parent_list = self.roots
            self._ul_stack.append(parent_list)
            self._last_li_per_ul.append(None)
        elif t == "li":
            if not self._ul_stack:
                self._ul_stack.append(self.roots)
                self._last_li_per_ul.append(None)
            node = BulletNode(text="", section_path=self._sec_path())
            self._ul_stack[-1].append(node)
            self._last_li_per_ul[-1] = node
            self._li_stack.append(node)
        elif t in ("b", "strong"):
            self._bold_depth += 1
            if not self._li_stack and self._in_heading is None:
                self._bold_buf = []
            if self._in_block_buf is not None:
                self._block_has_bold = True
        elif t in ("p", "div") and not self._li_stack and self._in_heading is None:
            self._flush_block()
            self._in_block_buf = []
            self._block_has_bold = False
            self._block_nonbold_len = 0
            self._block_tag_stack.append(t)
        elif t == "br":
            if self._li_stack:
                self._li_stack[-1].text += "\n"
            elif self._in_block_buf is not None:
                self._flush_block()
                self._in_block_buf = []
                self._block_has_bold = False
                self._block_nonbold_len = 0

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t in ("h1", "h2", "h3", "h4", "h5", "h6") and self._in_heading is not None:
            self._push_heading(self._in_heading, "".join(self._heading_buf))
            self._in_heading = None
            self._heading_buf = []
        elif t in ("ul", "ol"):
            if self._ul_stack:
                self._ul_stack.pop()
                self._last_li_per_ul.pop()
        elif t == "li":
            if self._li_stack:
                n = self._li_stack.pop()
                n.text = clean_text(n.text)
        elif t in ("b", "strong"):
            self._bold_depth = max(0, self._bold_depth - 1)
            # Handle 2018 inline bold class/section headers (e.g. <b>Titan</b> directly before <ul>)
            if self._bold_depth == 0 and not self._li_stack and self._in_heading is None:
                bt = clean_text("".join(self._bold_buf)).rstrip(":").strip()
                if bt in (
                    "Titan",
                    "Hunter",
                    "Warlock",
                    "Weapons",
                    "Armor",
                    "Exotic Armor",
                    "Exotic Weapons",
                    "Abilities",
                    "General",
                    "Activities",
                    "Crucible",
                    "Gambit",
                ):
                    self._push_heading(5, bt)
                self._bold_buf = []
        elif t in ("p", "div") and self._block_tag_stack and self._block_tag_stack[-1] == t:
            self._flush_block()
            self._block_tag_stack.pop()

    def _flush_block(self) -> None:
        if self._in_block_buf is None:
            return
        txt = clean_text("".join(self._in_block_buf))
        if txt and self._block_has_bold and self._block_nonbold_len <= 3 and len(txt) <= 75 and not txt.endswith("."):
            self._push_heading(5, txt)
        self._in_block_buf = None
        self._block_has_bold = False
        self._block_nonbold_len = 0

    def handle_data(self, data: str) -> None:
        if self._in_heading is not None:
            self._heading_buf.append(data)
        elif self._li_stack:
            self._li_stack[-1].text += data
        else:
            if self._bold_depth > 0:
                self._bold_buf.append(data)
            if self._in_block_buf is not None:
                self._in_block_buf.append(data)
                if self._bold_depth == 0 and data.strip():
                    self._block_nonbold_len += len(data.strip())


def parse_patch_tree(html: str) -> list[BulletNode]:
    p = PatchHTMLParser()
    p.feed(html or "")
    p.close()

    def _clean(nodes: list[BulletNode]) -> list[BulletNode]:
        out = []
        for n in nodes:
            n.text = clean_text(n.text)
            n.children = _clean(n.children)
            if n.text or n.children:
                out.append(n)
        return out

    return _clean(p.roots)


# ---------------------------------------------------------------------------
# 5. Section Classifier & Fast 3-Layer Typo-Tolerant Entity Matcher
# ---------------------------------------------------------------------------
NON_SANDBOX_SEC_RE = re.compile(
    r"\b(customization|ornaments?|eververse|cosmetics?|emotes?|shaders?|finishers?"
    r"|audio|sound|localization|collections?|triumphs?|titles?|seals?|bounties"
    r"|quests?|campaigns?|vendors?|store|accessibility|platforms?|pc|console"
    r"|networking|settings?|ui\s*/\s*ux|user\s+interface|expressions?|social|clans?"
    r"|fireteam\s+finder|pathfinder|guardian\s+ranks?|commendations?|transmog"
    r"|silver|bright\s+dust|holochips?|ghost\s+shells?|sparrows?|ships?)\b",
    re.I,
)

SANDBOX_SEC_RE = re.compile(
    r"\b(sandbox|gameplay|combat|weapons?|armor|armour|abilities|ability|exotics?"
    r"|perks?|traits?|archetypes?|subclasses?|classes?|titan|hunter|warlock"
    r"|arc|solar|void|stasis|strand|prismatic|supers?|grenades?|melees?"
    r"|aspects?|fragments?|tuning|gear|glaives?|swords?|bows?|hand\s+cannons?)\b",
    re.I,
)

COSMETIC_TEXT_RE = re.compile(
    r"\b(ornament|holochip|shader|emote|transmog|clipping|visual\s+glitch|model\s+was\s+partially"
    r"|inspection\s+menu|icon\s+was|typo\s+in|missing\s+from\s+collections|available\s+for\s+purchase"
    r"|eververse|universal\s+ornament)\b",
    re.I,
)

TOOLTIP_TEXT_RE = re.compile(
    r"^(updated\s+the\s+(definition|description|tooltip|text)\s+of|fixed\s+a\s+typo\s+in\s+the\s+description)",
    re.I,
)

FIX_TEXT_RE = re.compile(
    r"^(fixed\s+an?\s+issue|fixed\s+a\s+bug|fixed\s+where|fixed\s+several|resolved\s+an?\s+issue"
    r"|addressed\s+an?\s+issue|re-?enabled\b|disabled\b|the\s+issues?\s+regarding\b)",
    re.I,
)

TRUE_COMMON = {
    "truth",
    "thorn",
    "whisper",
    "ruin",
    "symmetry",
    "duality",
    "bastion",
    "chaperone",
    "colony",
    "prospector",
    "merciless",
    "crimson",
    "anarchy",
    "divinity",
    "navigator",
    "determinism",
    "hierarchy",
    "parasite",
    "obligation",
    "malfeasance",
    "outbreak",
    "lament",
    "salvation",
    "void",
    "arc",
    "solar",
    "stasis",
    "strand",
    "prismatic",
    "blink",
    "rift",
    "well",
    "surge",
    "focus",
    "impact",
    "tempo",
    "slide",
    "grace",
    "nova",
    "flash",
    "spark",
    "pulse",
    "burst",
    "dodge",
    "shield",
    "blade",
    "lance",
    "frenzy",
    "harmony",
    "rampage",
    "encore",
    "discord",
    "thresh",
    "adagio",
    "barricade",
    "thruster",
    "phoenix",
    "radiant",
    "cure",
    "restoration",
    "devour",
    "blind",
    "jolt",
    "scorch",
    "ignite",
    "shatter",
    "freeze",
    "slow",
    "sever",
    "suspend",
    "unravel",
    "weaken",
    "suppress",
    "volatile",
    "amplified",
    "invisibility",
    "overshield",
}


def classify_section(sec_path: tuple[str, ...]) -> str:
    for seg in reversed(sec_path):
        if NON_SANDBOX_SEC_RE.search(seg):
            return "non_sandbox"
        if SANDBOX_SEC_RE.search(seg):
            return "sandbox"
    joined = " > ".join(sec_path)
    if NON_SANDBOX_SEC_RE.search(joined):
        return "non_sandbox"
    if SANDBOX_SEC_RE.search(joined):
        return "sandbox"
    return "general"


def classify_change(text: str, children_texts: list[str]) -> str:
    all_t = [text] + children_texts
    if TOOLTIP_TEXT_RE.search(text):
        return "tooltip"
    if all(FIX_TEXT_RE.search(t) for t in (children_texts or [text]) if t):
        return "fix"
    if FIX_TEXT_RE.search(text) and not children_texts:
        return "fix"
    if re.search(r"\brework(ed)?\b|\bcompletely\s+redesigned\b", " ".join(all_t), re.I):
        return "rework"
    return "balance"


class EntityMatcher:
    def __init__(self, entities: dict[str, Entity], rules: dict[str, Any]) -> None:
        self.entities = entities
        self.exact_map: dict[str, list[Entity]] = defaultdict(list)
        self.leet_map: dict[str, list[Entity]] = defaultdict(list)
        self.fuzzy_deny = {norm_key(x, strip_plural=False) for x in (rules.get("fuzzy_deny") or [])}

        for e in entities.values():
            for nm in [e.en] + e.aliases_en:
                k = norm_key(nm, strip_plural=True)
                if k:
                    self.exact_map[k].append(e)
                kl = norm_key(nm, strip_plural=True, leet=True)
                if kl:
                    self.leet_map[kl].append(e)

        # Build fast token-indexed prose mention matcher (~10x faster than scanning 800 regexes per bullet)
        self._prose_by_word: dict[str, list[tuple[re.Pattern[str], Entity]]] = defaultdict(list)
        self._prose_patterns_by_ref: dict[str, list[re.Pattern[str]]] = defaultdict(list)
        seen_pat: set[tuple[str, str]] = set()
        for e in entities.values():
            if e.kind not in ("exotic_weapon", "exotic_armor", "exotic_spirit", "weapon_perk", "ability"):
                continue
            for nm in [e.en] + e.aliases_en:
                clean = fold_ascii(nm)
                if len(clean) < 5:
                    continue
                low = clean.lower()
                is_multi = " " in clean or "-" in clean
                if not is_multi and low in TRUE_COMMON:
                    continue
                if e.kind in ("weapon_perk", "ability") and not is_multi:
                    continue
                tokens = re.split(r"[\s\-]+", clean)
                parts = []
                for idx, tok in enumerate(tokens):
                    base = re.sub(r"'s$", "", tok)
                    if re.fullmatch(r"(?:[A-Za-z]\.){2,}[A-Za-z]?", base):
                        letters = re.findall(r"[A-Za-z]", base)
                        esc = r"\.?".join(re.escape(ch) for ch in letters) + r"\.?"
                    else:
                        esc = re.escape(base)
                        if tok.endswith("'s"):
                            esc += r"(?:'s|s)?"
                        elif idx == 0 and len(tokens) >= 2 and e.kind in ("exotic_armor", "exotic_weapon"):
                            esc += r"(?:'s|s)?"
                        elif idx == len(tokens) - 1 and len(base) >= 4:
                            esc += r"(?:'s|s|')?"
                    parts.append(esc)
                pat_str = r"(?<![A-Za-z0-9])" + r"[\s\-]+".join(parts) + r"(?![A-Za-z0-9])"
                sig = (e.ref, pat_str)
                if sig in seen_pat:
                    continue
                seen_pat.add(sig)
                rx = re.compile(pat_str, re.I)
                # Index by longest alphanumeric anchor stem (strip dots/apostrophes so D.A.R.C.I. -> darc)
                anchor_tok = max(
                    (re.sub(r"[^a-z0-9]", "", re.sub(r"'s$", "", t.lower())) for t in tokens),
                    key=len,
                    default="",
                )
                if len(anchor_tok) >= 4:
                    stem = anchor_tok[:4]
                    self._prose_by_word[stem].append((rx, e))
                    self._prose_patterns_by_ref[e.ref].append(rx)

        self.heading_keys: list[tuple[str, Entity]] = [(k, es[0]) for k, es in self.leet_map.items() if len(k) >= 5]

    def match_heading(self, text: str, sec_path: tuple[str, ...]) -> tuple[list[Entity], str]:
        raw = clean_text(text).rstrip(":").strip()
        if not raw or len(raw) > 95:
            return [], ""
        # Don't treat "Fusion Rifles: 7%" numeric leaves as headings
        if re.search(r":\s*[+-]?\d+(?:\.\d+)?%?\s*$", raw):
            return [], ""

        sec_l = " ".join(sec_path).lower()

        def pick_best(es: list[Entity]) -> Entity:
            if len(es) == 1:
                return es[0]
            for e in es:
                if "armor" in sec_l and e.kind in ("exotic_armor", "exotic_spirit"):
                    return e
                if "weapon" in sec_l and e.kind in ("exotic_weapon", "weapon_perk", "weapon_type", "weapon_frame"):
                    return e
                if ("abilit" in sec_l or "subclass" in sec_l) and e.kind in ("ability", "keyword"):
                    return e
            prio = {
                "exotic_armor": 0,
                "exotic_weapon": 1,
                "exotic_spirit": 2,
                "ability": 3,
                "weapon_perk": 4,
                "weapon_type": 5,
                "weapon_frame": 6,
                "keyword": 7,
            }
            return sorted(es, key=lambda x: prio.get(x.kind, 9))[0]

        def match_one(cand: str) -> tuple[Entity | None, str]:
            cand = cand.strip()
            if not cand:
                return None, ""
            k = norm_key(cand, strip_plural=True)
            if k in self.exact_map:
                return pick_best(self.exact_map[k]), "exact"
            kl = norm_key(cand, strip_plural=True, leet=True)
            if kl in self.leet_map:
                return pick_best(self.leet_map[kl]), "leet"
            # Skip fuzzy match on deny list or generic "All ..." headings
            if norm_key(cand, strip_plural=False) in self.fuzzy_deny or re.match(r"^all\s+", cand, re.I):
                return None, ""
            if 8 <= len(kl) <= 35:
                max_d = 2 if len(kl) >= 12 else 1
                best_e: Entity | None = None
                best_d = max_d + 1
                for hk, e in self.heading_keys:
                    d = damerau_levenshtein(kl, hk, max_d)
                    if d < best_d:
                        best_d = d
                        best_e = e
                if best_e is not None:
                    return best_e, f"fuzzy({best_d})"
            return None, ""

        stripped = re.sub(
            r"^(?:(?:Titan|Hunter|Warlock|All\s+Classes?)\s+)?(?:Exotic(?:\s+(?:Armor|Weapon))?|Aspect|Fragment|Super|Melee|Grenade|Perk|Weapon|Armor)\s*:\s*",
            "",
            raw,
            flags=re.I,
        )
        extra_targets: list[str] = []
        m_and = re.search(r"\(\s*(?:and|&)\s+([^)]+)\)\s*$", stripped, re.I)
        if m_and:
            extra_targets.append(m_and.group(1).strip())
            stripped = stripped[: m_and.start()].strip()

        parts: list[str] = [stripped] + extra_targets
        if " - " in stripped and len(stripped.split(" - ", 1)[1]) >= 4:
            parts.append(stripped.split(" - ", 1)[1].strip())
        if " / " in stripped and len(stripped) <= 60:
            parts.extend(p.strip() for p in stripped.split(" / "))

        matched: list[Entity] = []
        seen_ref: set[str] = set()
        modes: list[str] = []
        for p in parts:
            e, md = match_one(p)
            if e and e.ref not in seen_ref:
                seen_ref.add(e.ref)
                matched.append(e)
                modes.append(md)
            elif not e and re.match(r"^Spirit of the ", p, re.I):
                e2, md2 = match_one(re.sub(r"^Spirit of the ", "Spirit of ", p, flags=re.I))
                if e2 and e2.ref not in seen_ref:
                    seen_ref.add(e2.ref)
                    matched.append(e2)
                    modes.append(md2)
        return matched, (modes[0] if modes else "")

    def match_prose_mentions(self, text: str) -> list[Entity]:
        t = fold_ascii(text)
        if not t:
            return []
        t_low = t.lower()
        stems = {w[:4] for w in re.findall(r"[a-z0-9]{4,}", t_low)}
        if "." in t_low:
            nodot = re.sub(r"(?<=[a-z])\.(?=[a-z])", "", t_low)
            stems.update(w[:4] for w in re.findall(r"[a-z0-9]{4,}", nodot))
        found: dict[str, Entity] = {}
        for st in stems:
            cands = self._prose_by_word.get(st)
            if not cands:
                continue
            for rx, e in cands:
                if e.ref not in found and rx.search(t):
                    found[e.ref] = e
        spirits = [e for e in found.values() if e.kind == "exotic_spirit" and e.parent_ref in found]
        for sp in spirits:
            cleaned = re.sub(re.escape(fold_ascii(sp.en)), "", t, flags=re.I)
            still = any(rx.search(cleaned) for rx in self._prose_patterns_by_ref.get(sp.parent_ref, ()))
            if not still:
                found.pop(sp.parent_ref, None)
        return list(found.values())


# ---------------------------------------------------------------------------
# 6. Full Corpus Extraction
# ---------------------------------------------------------------------------
def _flatten_bullets(nodes: list[BulletNode], indent: int = 0) -> list[tuple[int, str]]:
    out: list[tuple[int, str]] = []
    for n in nodes:
        if n.text:
            out.append((indent, n.text))
        out.extend(_flatten_bullets(n.children, indent + 1))
    return out


def extract_all(
    facts: resolve.Facts | None = None,
) -> dict[str, Any]:
    """Run deterministic extraction over archive.json.gz + manual.json.

    Returns {
      "entities": dict[str, Entity],
      "patches": list[dict],          # patch metadata (newest first)
      "events": dict[str, list[dict]],# ref -> list of events (newest first)
      "unique_lines": dict[str, dict],# line_hash -> {"en": str, "refs": set[str]}
      "stats": dict[str, Any],
    }
    """
    facts = facts or resolve.Facts()
    rules = load_rules()
    seasons = load_seasons()
    entities = build_catalog(facts, rules)
    matcher = EntityMatcher(entities, rules)

    if not ARCHIVE_PATH.is_file():
        raise FileNotFoundError(f"找不到补丁归档 {ARCHIVE_PATH}，先运行 python3 tools/patches.py --pull")

    raw_patches: list[dict[str, Any]] = list(io_util.read_json_gz(ARCHIVE_PATH).get("patches") or [])
    records: dict[str, list[dict[str, Any]]] = defaultdict(list)
    patch_summaries: list[dict[str, Any]] = []
    unmatched_headings: Counter[str] = Counter()
    match_modes: Counter[str] = Counter()
    fuzzy_examples: list[tuple[str, str, str]] = []
    skipped_cosmetic = 0

    for p in raw_patches:
        pub = p["date"]
        s_code, s_zh = date_to_season(pub, seasons)
        pmeta = {
            "uid": p["uid"],
            "date": pub,
            "ver": p["ver"],
            "season": s_code,
            "season_zh": s_zh,
            "title": p["title"],
            "link": "https://www.bungie.net" + p["link"] if p["link"].startswith("/") else p["link"],
        }
        patch_hit_refs: set[str] = set()

        def has_descendant_heading(sub: BulletNode, ent_refs: set[str]) -> bool:
            for gch in sub.children:
                if gch.children and len(gch.text) <= 95 and not FIX_TEXT_RE.search(gch.text):
                    g_ents, _ = matcher.match_heading(gch.text, gch.section_path)
                    if g_ents and not any(ge.ref in ent_refs for ge in g_ents):
                        return True
                    if has_descendant_heading(gch, ent_refs):
                        return True
            return False

        def emit_entity_block(
            ents: list[Entity],
            mode: str,
            children: list[BulletNode],
            sec_path: tuple[str, ...],
            raw_heading: str,
            consumed_sec: tuple[str, ...] | None = None,
        ) -> None:
            ent_refs = {e.ref for e in ents}
            match_modes[mode] += 1
            if mode.startswith("fuzzy"):
                fuzzy_examples.append((raw_heading, " + ".join(e.en for e in ents), mode))
            direct_items: list[tuple[int, str]] = []
            sub_children: list[BulletNode] = []
            for ch in children:
                ch_is_hdr = bool(ch.children) and len(ch.text) <= 95 and not FIX_TEXT_RE.search(ch.text)
                ch_ents, _ = matcher.match_heading(ch.text, ch.section_path) if ch_is_hdr else ([], "")
                if ch_ents and not any(ce.ref in ent_refs for ce in ch_ents):
                    sub_children.append(ch)
                elif ch_is_hdr and has_descendant_heading(ch, ent_refs):
                    sub_children.append(ch)
                else:
                    ch_flat = [(0, ch.text)] + _flatten_bullets(ch.children, 1)
                    direct_items.extend(ch_flat)
                    full_ch = " ".join(x[1] for x in ch_flat)
                    if not COSMETIC_TEXT_RE.search(full_ch):
                        primary = ents[0]
                        for rel in matcher.match_prose_mentions(full_ch):
                            if rel.ref not in ent_refs:
                                patch_hit_refs.add(rel.ref)
                                records[rel.ref].append(
                                    {
                                        **pmeta,
                                        "role": "related",
                                        "via": primary.zh,
                                        "via_ref": primary.ref,
                                        "change": classify_change(ch.text, [x[1] for x in ch_flat[1:]]),
                                        "section": " > ".join(ch.section_path),
                                        "lines": ch_flat,
                                    }
                                )
            if direct_items and not COSMETIC_TEXT_RE.search(" ".join(x[1] for x in direct_items)):
                for ent in ents:
                    patch_hit_refs.add(ent.ref)
                    records[ent.ref].append(
                        {
                            **pmeta,
                            "role": "direct",
                            "via": "",
                            "via_ref": "",
                            "change": classify_change(
                                direct_items[0][1],
                                [x[1] for x in direct_items[1:]],
                            ),
                            "section": " > ".join(sec_path),
                            "lines": direct_items,
                        }
                    )
            if sub_children:
                walk(sub_children, consumed_sec=consumed_sec)

        def walk(nodes: list[BulletNode], *, consumed_sec: tuple[str, ...] | None = None) -> None:
            nonlocal skipped_cosmetic
            i = 0
            while i < len(nodes):
                node = nodes[i]
                sec_cls = classify_section(node.section_path)
                if sec_cls == "non_sandbox":
                    skipped_cosmetic += 1
                    i += 1
                    continue

                # Handle <p><strong>Entity</strong></p> / <h4>Entity</h4> headings pushed into section_path
                if (
                    sec_cls == "sandbox"
                    and node.section_path
                    and node.section_path != consumed_sec
                ):
                    last_h = node.section_path[-1]
                    sec_ents, sec_mode = matcher.match_heading(last_h, node.section_path[:-1])
                    if sec_ents:
                        j = i + 1
                        while j < len(nodes) and nodes[j].section_path == node.section_path:
                            j += 1
                        emit_entity_block(
                            sec_ents,
                            sec_mode,
                            nodes[i:j],
                            node.section_path[:-1],
                            last_h,
                            consumed_sec=node.section_path,
                        )
                        i = j
                        continue

                i += 1
                is_hdr = bool(node.children) and len(node.text) <= 95 and not FIX_TEXT_RE.search(node.text)
                if is_hdr:
                    ents, mode = matcher.match_heading(node.text, node.section_path)
                    if ents:
                        emit_entity_block(
                            ents,
                            mode,
                            node.children,
                            node.section_path,
                            node.text,
                            consumed_sec=consumed_sec,
                        )
                        continue
                    else:
                        if sec_cls == "sandbox" and len(node.text) <= 45 and not re.search(r"[.!?]$", node.text):
                            unmatched_headings[node.text] += 1
                        walk(node.children, consumed_sec=consumed_sec)
                        continue

                if not node.text:
                    continue
                flat = [(0, node.text)] + _flatten_bullets(node.children, 1)
                full_text = " ".join(x[1] for x in flat)
                if COSMETIC_TEXT_RE.search(full_text) or TOOLTIP_TEXT_RE.search(node.text):
                    skipped_cosmetic += 1
                    continue
                mentions = matcher.match_prose_mentions(full_text)
                if mentions:
                    chg = classify_change(node.text, [x[1] for x in flat[1:]])
                    for m_ent in mentions:
                        others = sorted({x.zh for x in mentions if x.ref != m_ent.ref and x.zh != m_ent.zh})
                        patch_hit_refs.add(m_ent.ref)
                        records[m_ent.ref].append(
                            {
                                **pmeta,
                                "role": "direct" if not others else "related",
                                "via": "" if not others else " / ".join(others),
                                "via_ref": "",
                                "change": chg,
                                "section": " > ".join(node.section_path),
                                "lines": flat,
                            }
                        )
                elif node.children:
                    walk(node.children, consumed_sec=consumed_sec)

        walk(parse_patch_tree(p.get("html") or ""))
        patch_summaries.append({**pmeta, "entity_count": len(patch_hit_refs)})

    # Merge optional manual patches from data/authored/patches/manual.json
    for mp in load_manual():
        pub = mp["date"]
        s_code, s_zh = date_to_season(pub, seasons)
        pmeta = {
            "uid": mp["uid"],
            "date": pub,
            "ver": mp.get("ver") or pub,
            "season": s_code,
            "season_zh": s_zh,
            "title": mp["title"],
            "link": mp.get("link") or "",
        }
        hit_refs = set()
        for entry in mp.get("entries") or []:
            ref = facts.canonical(resolve.parse_ref(entry["ref"]))
            if ref not in entities:
                raise ValueError(
                    f"manual.json 补丁 {mp['uid']} 引用了不在沙盒目录中的实体：{entry['ref']!r}（规范化后 {ref!r}）"
                )
            via_ref = ""
            if entry.get("via_ref"):
                via_ref = facts.canonical(resolve.parse_ref(entry["via_ref"]))
                if via_ref not in entities:
                    raise ValueError(
                        f"manual.json 补丁 {mp['uid']} 的 via_ref 不在沙盒目录中：{entry['via_ref']!r}"
                    )
            hit_refs.add(ref)
            records[ref].append(
                {
                    **pmeta,
                    "role": entry.get("role", "direct"),
                    "via": entry.get("via", ""),
                    "via_ref": via_ref,
                    "change": entry.get("change", "balance"),
                    "section": entry.get("section", "Sandbox"),
                    "lines": [(0, ln) if isinstance(ln, str) else (int(ln[0]), str(ln[1])) for ln in entry["lines"]],
                }
            )
        patch_summaries.append({**pmeta, "entity_count": len(hit_refs)})

    patch_summaries.sort(key=lambda x: (x["date"], x["ver"], x["title"]), reverse=True)

    # Deduplicate same (uid, first_line) per entity and collect unique lines
    unique_lines: dict[str, dict[str, Any]] = {}
    for ref in list(records.keys()):
        seen_ev: set[tuple[str, str]] = set()
        deduped = []
        for ev in records[ref]:
            first = ev["lines"][0][1] if ev["lines"] else ""
            sig = (ev["uid"], first)
            if sig in seen_ev:
                continue
            seen_ev.add(sig)
            deduped.append(ev)
            for _, ln in ev["lines"]:
                h = line_hash(ln)
                slot = unique_lines.setdefault(h, {"en": clean_text(ln), "refs": set()})
                slot["refs"].add(ref)
        deduped.sort(key=lambda x: 0 if x["role"] == "direct" else 1)
        deduped.sort(key=lambda x: x["date"], reverse=True)
        records[ref] = deduped

    return {
        "entities": entities,
        "patches": patch_summaries,
        "events": dict(records),
        "unique_lines": unique_lines,
        "stats": {
            "patch_count": len(patch_summaries),
            "entity_total": len(entities),
            "entity_matched": len(records),
            "event_total": sum(len(v) for v in records.values()),
            "unique_line_count": len(unique_lines),
            "skipped_cosmetic": skipped_cosmetic,
            "match_modes": dict(match_modes),
            "fuzzy_examples": sorted(set(fuzzy_examples)),
            "unmatched_top": unmatched_headings.most_common(30),
        },
    }


# ---------------------------------------------------------------------------
# 7. Translation Batch Export & Quality Verification
# ---------------------------------------------------------------------------
def export_todo_batches(out_dir: Path, batch_size: int = 160) -> int:
    facts = resolve.Facts()
    res = extract_all(facts)
    entities: dict[str, Entity] = res["entities"]
    zh_map = load_zh()

    todo: list[tuple[str, str, list[str]]] = []
    for h, info in sorted(res["unique_lines"].items()):
        if h not in zh_map or not zh_map[h].strip():
            todo.append((h, info["en"], sorted(info["refs"])))

    out_dir.mkdir(parents=True, exist_ok=True)
    # Remove stale batch files
    for old in out_dir.glob("batch_*.json"):
        old.unlink()

    if not todo:
        print("全部条目已完成中文改写，无待翻项。")
        return 0

    n_batches = (len(todo) + batch_size - 1) // batch_size
    for bi in range(n_batches):
        chunk = todo[bi * batch_size : (bi + 1) * batch_size]
        # Collect exact entity glossary relevant to this batch
        glossary: dict[str, str] = {}
        batch_text = "\n".join(en for _, en, _ in chunk).lower()
        for _, _, refs in chunk:
            for r in refs:
                if r in entities:
                    e = entities[r]
                    glossary[e.en] = e.zh
        # Also catch additional entities mentioned by name in the batch text
        for e in entities.values():
            if len(e.en) >= 5 and e.en.lower() in batch_text:
                glossary.setdefault(e.en, e.zh)

        payload = {
            "batch": bi,
            "count": len(chunk),
            "glossary": dict(sorted(glossary.items())),
            "items": [
                {
                    "h": h,
                    "en": en,
                    "ctx": [entities[r].zh for r in refs[:3] if r in entities],
                }
                for h, en, refs in chunk
            ],
        }
        (out_dir / f"batch_{bi:03d}.json").write_text(
            json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8"
        )
    print(f"导出 {len(todo)} 条待改写条目 → {n_batches} 个批次（{out_dir}）")
    return n_batches


def _extract_nums(s: str) -> list[str]:
    # Normalize "0.5" vs ".5", "+10%" vs "10%", "1.4x" vs "1.4"
    nums = re.findall(r"(?<![A-Za-z])\d+(?:\.\d+)?", s)
    out = []
    for n in nums:
        if "." in n:
            n = n.rstrip("0").rstrip(".")
        out.append(n)
    return out


def verify_zh() -> int:
    res = extract_all()
    zh_map = load_zh()
    unique_lines = res["unique_lines"]

    missing = [h for h in unique_lines if not (zh_map.get(h) or "").strip()]
    orphan = [h for h in zh_map if h not in unique_lines]

    # Check numeric fidelity & banned G1 terms via items.misspelled()
    import items  # type: ignore

    num_warnings: list[tuple[str, str, str, list[str]]] = []
    g1_errors: list[tuple[str, str, str]] = []
    for h, info in unique_lines.items():
        zh = (zh_map.get(h) or "").strip()
        if not zh:
            continue
        en_nums = Counter(_extract_nums(info["en"]))
        zh_nums = Counter(_extract_nums(zh))
        dropped = [n for n, c in en_nums.items() if zh_nums[n] < c]
        if dropped:
            num_warnings.append((h, info["en"], zh, dropped))
        for _, bad, good in items.misspelled(zh):
            g1_errors.append((h, f"{bad} -> {good}", zh))

    print(f"唯一条目总数：{len(unique_lines)}")
    print(f"已覆盖：{len(unique_lines) - len(missing)}，缺失：{len(missing)}，孤立旧键：{len(orphan)}")
    print(f"G1 禁用词命中：{len(g1_errors)}，数值差异提示：{len(num_warnings)}")
    for h, rule, zh in g1_errors[:15]:
        print(f"  [G1] {h} ({rule}): {zh[:100]}")
    for h, en, zh, dropped in num_warnings[:15]:
        print(f"  [NUM] {h} missing={dropped}\n    EN: {en[:110]}\n    ZH: {zh[:110]}")
    return 1 if (missing or g1_errors) else 0


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--pull", action="store_true", help="拉取/更新官方英文补丁归档")
    ap.add_argument("--full", action="store_true", help="配合 --pull 执行全量重拉（含全部历史页）")
    ap.add_argument("--seed-file", type=Path, default=None, help="可选：从已有原始 JSON 种子导入再补齐遗漏")
    ap.add_argument("--audit", action="store_true", help="运行解析与覆盖审计")
    ap.add_argument("--export-todo", type=Path, default=None, help="导出未翻译批次到指定目录")
    ap.add_argument("--batch-size", type=int, default=160, help="导出每批条数（默认 160）")
    ap.add_argument("--verify-zh", action="store_true", help="校验中文改写覆盖与质量")
    args = ap.parse_args()

    if args.pull:
        pull_archive(full=args.full, seed_file=args.seed_file)
    if args.audit:
        t0 = time.time()
        res = extract_all()
        st = res["stats"]
        print(
            f"解析耗时 {time.time() - t0:.2f}s | 补丁 {st['patch_count']} 篇 | "
            f"实体 {st['entity_matched']}/{st['entity_total']} | 事件 {st['event_total']} | "
            f"唯一条文 {st['unique_line_count']} | 跳过杂项 {st['skipped_cosmetic']}"
        )
        print("匹配方式：", st["match_modes"])
        print("模糊匹配样本：", len(st["fuzzy_examples"]))
        for raw, matched, md in st["fuzzy_examples"]:
            print(f"  {raw!r} -> {matched!r} [{md}]")
    if args.export_todo is not None:
        export_todo_batches(args.export_todo, batch_size=args.batch_size)
    if args.verify_zh:
        sys.exit(verify_zh())


if __name__ == "__main__":
    main()
