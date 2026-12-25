#!/usr/bin/env python3
"""构建 T 级表生成工具（site/tier/）：从全站数据抽取多分类素材池并生成页壳。"""

from __future__ import annotations

import hashlib
import json
import os
import re
from collections.abc import Iterator
from typing import Any

from PIL import Image

import io_util
import markup
import pagedex
import resolve
import shell

OUT_DIR = os.path.join(shell.SITE, "tier")
PAGE_TITLE = "从夯到拉 生成器 · Starside"
PAGE_DESC = (
    "Destiny 2 中文 T 级表生成工具：内置全量异域护甲、异域武器、传说武器、护甲套装、"
    "神器模组、护甲模组、武器特长与分支能力图标库，支持 S–F / T0–T3 / 从夯到拉预设、"
    "拖拽排榜、自定义样式与高清 PNG 导图。"
)
STAMP = "2026.12.10"

CATS: list[dict[str, Any]] = [
    {"id": "exotic-armor", "name": "异域护甲", "filters": ["cls", "part"]},
    {"id": "exotic-weapon", "name": "异域武器", "filters": ["slot", "ty", "el"]},
    {"id": "legendary-weapon", "name": "传说武器", "filters": ["slot", "ty", "el"]},
    {"id": "armor-set", "name": "护甲套装", "filters": ["grp"]},
    {"id": "artifact-mod", "name": "神器模组", "filters": ["grp"]},
    {"id": "armor-mod", "name": "护甲模组", "filters": ["grp"]},
    {"id": "weapon-perk", "name": "武器特长", "filters": ["grp"]},
    {"id": "ability", "name": "分支能力", "filters": ["el", "grp"]},
]
CAT_INDEX = {c["id"]: i for i, c in enumerate(CATS)}

PART_BY_SUBTYPE = {26: "头盔", 27: "臂铠", 28: "胸甲", 29: "腿甲", 30: "职业物品"}
EL_BY_DAMAGE = {1: "动能", 2: "电弧", 3: "烈日", 4: "虚空", 6: "冰影", 7: "缚丝"}
WEAPON_SUBTYPES = {
    6: "自动步枪",
    7: "霰弹枪",
    8: "机枪",
    9: "手炮",
    10: "火箭发射器",
    11: "融合步枪",
    12: "狙击步枪",
    13: "脉冲步枪",
    14: "斥候步枪",
    17: "手枪",
    18: "刀剑",
    22: "线性融合步枪",
    23: "榴弹发射器",
    24: "微型冲锋枪",
    25: "追踪步枪",
    31: "战斗弓箭",
    33: "偃月",
}
ABILITY_FILES = (
    ("solar.md", "烈日"),
    ("arc.md", "电弧"),
    ("void.md", "虚空"),
    ("stasis.md", "冰影"),
    ("strand.md", "缚丝"),
    ("prismatic.md", "棱镜"),
    ("class-abilities.md", "通用"),
)

HEAD_IMG_RE = re.compile(r"!\[[^\]]*\]\([^)]+\)\s*")
KEY_LINE_RE = re.compile(r"^(\s*)((?:item:\d+|site:[a-z0-9][a-z0-9-]+))  (.+)$")
SET_LINE_RE = re.compile(r"^set:(\d+)\s+(.+)$")
SET_PERK_RE = re.compile(r"^\s+perk:(\d+)\s+")

_ALPHA_CACHE: dict[str, bool] = {}


def _is_alpha(rel_icon: str) -> bool:
    if rel_icon not in _ALPHA_CACHE:
        full = os.path.join(shell.SITE, rel_icon.lstrip("/"))
        if not os.path.isfile(full):
            _ALPHA_CACHE[rel_icon] = False
        else:
            with Image.open(full) as im:
                a = im.convert("RGBA").getchannel("A")
                w, h = a.size
                pts = ((2, 2), (max(0, w - 3), 2), (2, max(0, h - 3)), (max(0, w - 3), max(0, h - 3)))
                vals = [int(v) for p in pts if isinstance((v := a.getpixel(p)), (int, float))]
                _ALPHA_CACHE[rel_icon] = bool(vals) and max(vals) < 128
    return _ALPHA_CACHE[rel_icon]


def _zh_en(rec: dict[str, Any]) -> tuple[str, str]:
    i18n = rec.get("i18n") or {}
    return (
        str((i18n.get("zh-CN") or {}).get("name") or "").strip(),
        str((i18n.get("en") or {}).get("name") or "").strip(),
    )


def _clean_head(raw: str) -> str:
    return HEAD_IMG_RE.sub("", raw).strip()


def _iter_key_md(
    filename: str,
    *,
    head_prefix: str = "## ",
    skip_groups: frozenset[str] = frozenset({"导语", "说明", "提示"}),
    require_indent: bool = False,
) -> Iterator[tuple[str, str, str]]:
    path = os.path.join(shell.KEY_DIR, filename)
    if not os.path.isfile(path):
        return
    cur_grp = ""
    with open(path, encoding="utf-8") as f:
        for line in f:
            if line.startswith(head_prefix):
                cur_grp = _clean_head(line[len(head_prefix) :])
                continue
            if line.startswith("## "):
                cur_grp = ""
                continue
            if not cur_grp or cur_grp in skip_groups:
                continue
            m = KEY_LINE_RE.match(line)
            if m and (not require_indent or bool(m.group(1))):
                yield cur_grp, m.group(2), m.group(3).strip()


class _PoolBuilder:
    def __init__(self) -> None:
        self.dicts: dict[str, list[str]] = {
            "cls": ["泰坦", "猎人", "术士"],
            "part": list(markup.ARMOR_PARTS),
            "slot": ["主手", "副手", "威能"],
            "el": ["动能", "电弧", "烈日", "虚空", "冰影", "缚丝", "棱镜", "通用"],
            "ty": [],
            "grp": [],
        }
        self._idx = {k: {v: i for i, v in enumerate(vs)} for k, vs in self.dicts.items()}
        self.items: list[list[Any]] = []
        self._seen: set[str] = set()

    def intern(self, key: str, val: str) -> int:
        m = self._idx[key]
        if val not in m:
            m[val] = len(self.dicts[key])
            self.dicts[key].append(val)
        return m[val]

    def add(
        self,
        item_id: str,
        name: str,
        en: str,
        cat_id: str,
        icon_local: str,
        mode: int,
        filters: dict[str, str],
    ) -> None:
        clean = icon_local.lstrip("/")
        if not (item_id and name and clean) or item_id in self._seen:
            return
        if not os.path.isfile(os.path.join(shell.SITE, clean)):
            return
        self._seen.add(item_id)
        compact = (
            clean[len("assets/icons/") : -len(".webp")]
            if clean.startswith("assets/icons/") and clean.endswith(".webp")
            else "/" + clean
        )
        f_idx = {k: self.intern(k, v) for k, v in filters.items() if v}
        self.items.append([item_id, name, en if en != name else "", CAT_INDEX[cat_id], compact, mode, f_idx])


def _collect_equipment(pb: _PoolBuilder, facts: resolve.Facts) -> None:
    inv = facts.items
    ex_armor: dict[tuple[str, str, str], tuple[int, str, dict[str, Any]]] = {}
    ex_wpn: dict[str, tuple[int, str, dict[str, Any]]] = {}
    leg_wpn: dict[tuple[str, str, str], tuple[int, str, dict[str, Any]]] = {}

    def keep_latest(
        tbl: dict[Any, tuple[int, str, dict[str, Any]]], key: Any, idx: int, h: str, rec: dict[str, Any]
    ) -> None:
        prev = tbl.get(key)
        if prev is None or idx > prev[0]:
            tbl[key] = (idx, h, rec)

    for h, rec in inv.items():
        h_ref = f"item:{h}"
        if not facts.icon_local(h_ref):
            continue
        zh, _ = _zh_en(rec)
        if not zh:
            continue
        it_type = rec.get("itemType")
        inv_meta = rec.get("inventory") or {}
        tier = inv_meta.get("tierType")
        raw_bucket = inv_meta.get("bucketTypeHash")
        bucket = raw_bucket if isinstance(raw_bucket, int) else -1
        raw_cls = rec.get("classType")
        cls_id = raw_cls if isinstance(raw_cls, int) else -1
        raw_sub = rec.get("itemSubType")
        sub_id = raw_sub if isinstance(raw_sub, int) else -1
        raw_dmg = rec.get("defaultDamageType")
        dmg_id = raw_dmg if isinstance(raw_dmg, int) else -1
        idx_num = int(rec.get("index") or 0)

        if it_type == 2 and tier == 6:
            cls = markup.CLASS_BY_TYPE.get(cls_id, "")
            part = PART_BY_SUBTYPE.get(sub_id) or markup.ARMOR_PART_BY_BUCKET.get(bucket, "")
            if cls and part:
                keep_latest(ex_armor, (zh, cls, part), idx_num, h, rec)
        elif it_type == 3 and tier in (5, 6):
            slot, ty, el = markup.WEAPON_SLOTS.get(bucket, ""), WEAPON_SUBTYPES.get(sub_id, ""), EL_BY_DAMAGE.get(dmg_id, "")
            if slot and ty and el:
                if tier == 6:
                    keep_latest(ex_wpn, zh, idx_num, h, rec)
                else:
                    keep_latest(leg_wpn, (zh, slot, el), idx_num, h, rec)

    for (zh, cls, part), (_, h, rec) in sorted(ex_armor.items(), key=lambda kv: (kv[0][1], kv[0][2], kv[0][0])):
        pb.add(f"i:{h}", zh, _zh_en(rec)[1], "exotic-armor", facts.icon_local(f"item:{h}") or "", 0, {"cls": cls, "part": part})
    for zh, (_, h, rec) in sorted(ex_wpn.items(), key=lambda kv: kv[0]):
        inv_meta = rec.get("inventory") or {}
        pb.add(
            f"i:{h}",
            zh,
            _zh_en(rec)[1],
            "exotic-weapon",
            facts.icon_local(f"item:{h}") or "",
            0,
            {
                "slot": markup.WEAPON_SLOTS[inv_meta["bucketTypeHash"]],
                "ty": WEAPON_SUBTYPES[rec["itemSubType"]],
                "el": EL_BY_DAMAGE[rec["defaultDamageType"]],
            },
        )
    for (zh, slot, el), (_, h, rec) in sorted(leg_wpn.items(), key=lambda kv: (kv[0][1], kv[0][2], kv[0][0])):
        pb.add(
            f"i:{h}",
            zh,
            _zh_en(rec)[1],
            "legendary-weapon",
            facts.icon_local(f"item:{h}") or "",
            0,
            {"slot": slot, "ty": WEAPON_SUBTYPES[rec["itemSubType"]], "el": el},
        )


def _collect_sets(pb: _PoolBuilder, facts: resolve.Facts) -> None:
    sets_tbl = facts.tables["equipable-item-sets"]
    md_path = os.path.join(shell.KEY_DIR, "armor-sets.md")
    if not os.path.isfile(md_path):
        return
    dex = pagedex.read("armor-sets")
    icon_by_ref: dict[str, str] = {}
    if dex:
        for entry in dex.get("entries") or ():
            ic = (entry.get("icon") or "").lstrip("/")
            if not ic:
                continue
            for k in entry.get("keys") or ():
                icon_by_ref.setdefault(str(k), ic)
    cur_grp, cur_set, captured = "", None, set()
    with open(md_path, encoding="utf-8") as f:
        for line in f:
            if line.startswith("## "):
                cur_grp, cur_set = _clean_head(line[3:]), None
            elif ms := SET_LINE_RE.match(line):
                cur_set = (ms.group(1), ms.group(2).strip())
            elif (mp := SET_PERK_RE.match(line)) and cur_set:
                sh, sname = cur_set
                if sh in captured:
                    continue
                bare = mp.group(1)
                cands: list[str] = []
                for ref_k in (f"perk:{bare}", f"set:{sh}"):
                    if mapped := icon_by_ref.get(ref_k):
                        cands.append(mapped)
                cands.append(f"armor-sets/icons/{bare}.png")
                rec = sets_tbl.get(sh) or {}
                if ic := resolve.icon_path(facts.ref(f"perk:{bare}")):
                    cands.append(f"assets/icons/{os.path.splitext(os.path.basename(ic))[0]}.webp")
                for sp in rec.get("setPerks") or ():
                    pref = str(sp["perk"])
                    if ic := resolve.icon_path(facts.ref(pref if ":" in pref else f"perk:{pref}")):
                        cands.append(f"assets/icons/{os.path.splitext(os.path.basename(ic))[0]}.webp")
                icon_local = next((c for c in cands if os.path.isfile(os.path.join(shell.SITE, c))), "")
                if icon_local:
                    zh, en = _zh_en(rec)
                    pb.add(
                        f"s:{sh}",
                        zh or sname,
                        en,
                        "armor-set",
                        icon_local,
                        4 if _is_alpha(icon_local) else 0,
                        {"grp": cur_grp or "其他套装"},
                    )
                    captured.add(sh)


def build_pool() -> tuple[str, bytes, dict[str, int]]:
    facts = resolve.shared()[0]

    pb = _PoolBuilder()
    _collect_equipment(pb, facts)
    _collect_sets(pb, facts)

    def _tid(ref: str) -> str:
        return ref[5:] if ref.startswith("item:") else ref

    for grp, ref, label in _iter_key_md("artifact-mods.md", head_prefix="## 神器：", require_indent=True):
        if (rec := facts.at(ref)) and (ico := facts.icon_local(ref)):
            zh, en = resolve.text(rec), resolve.text(rec, lang="en")
            pb.add(
                f"a:{_tid(ref)}",
                zh or re.sub(r"^[一二三四五]级\s*·\s*", "", label).strip(),
                en,
                "artifact-mod",
                ico,
                3,
                {"grp": grp},
            )

    for grp, ref, label in _iter_key_md("armor-mods.md"):
        if (rec := facts.at(ref)) and (ico := facts.icon_local(ref)):
            zh, en = resolve.text(rec), resolve.text(rec, lang="en")
            pb.add(f"m:{_tid(ref)}", zh or label, en, "armor-mod", ico, 1, {"grp": grp})

    skip_perk = frozenset({"导语", "说明", "提示", "重型弩机制", "偃月机制", "刀剑格挡机制"})
    for grp, ref, label in _iter_key_md("weapon-perks.md", skip_groups=skip_perk):
        rec = facts.at(ref)
        ico = facts.icon_local(ref)
        if rec and ico:
            zh, en = resolve.text(rec), resolve.text(rec, lang="en")
            pb.add(
                f"p:{_tid(ref)}",
                zh or label,
                en,
                "weapon-perk",
                ico,
                2 if _is_alpha(ico) else 0,
                {"grp": grp},
            )

    skip_ab = frozenset({"导语", "说明", "提示", "效果"})
    for fname, el_name in ABILITY_FILES:
        for grp, ref, label in _iter_key_md(fname, skip_groups=skip_ab):
            rec = facts.at(ref)
            ico = facts.icon_local(ref)
            if rec and ico:
                zh, en = resolve.text(rec), resolve.text(rec, lang="en")
                name = zh or label
                if name not in ("固有 Perk", "固有特长"):
                    pb.add(
                        f"b:{_tid(ref)}",
                        name,
                        en,
                        "ability",
                        ico,
                        5 if _is_alpha(ico) else 0,
                        {"el": el_name, "grp": grp},
                    )

    counts = {c["id"]: 0 for c in CATS}
    for row in pb.items:
        counts[CATS[row[3]]["id"]] += 1

    body = {"cats": CATS, "dict": pb.dicts, "items": pb.items}
    ver = hashlib.sha256(json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode("utf-8")).hexdigest()[:8]
    return ver, io_util.dump_json_gz({"ver": ver, **body}), counts


def render_html(ver: str, total: int) -> str:
    pre_pool = shell.emit_sspre(
        shell.DATA_CACHE, 'new URL("pool.json.gz?v="+%s,document.baseURI).href' % json.dumps(ver)
    )
    head = shell.head(PAGE_TITLE, PAGE_DESC, sky=True, sheets=["../assets/controls.css", "style.css"], pre_head=pre_pool).replace(
        "</head>", '<script src="../assets/boot.js" defer></script>\n<script src="app.js" defer></script>\n</head>', 1
    )
    page_head = shell.page_head("从夯到拉 生成器", attrs=' data-sky-end=".tier-bar"')
    main = (
        '<main id="tier-app" class="tier-app" data-pool-ver="%s">\n'
        '<section id="tier-workspace" aria-label="T 级表工作区">\n'
        '<noscript><div class="tool-empty"><p>从夯到拉 生成器需启用 JavaScript 运行（共收录 %d 项素材）。</p></div></noscript>\n'
        "</section>\n</main>\n" % (ver, total)
    )
    return "\n".join(
        [head, shell.nav("从夯到拉 生成器"), page_head, main, shell.foot(STAMP, "", source=shell.COMPENDIUM_SRC)]
    )


def build(outdir: str = OUT_DIR) -> tuple[str, int]:
    ver, gz, counts = build_pool()
    total = sum(counts.values())
    page_html = render_html(ver, total)
    markup.assert_shape(page_html, "tier/index.html")
    os.makedirs(outdir, exist_ok=True)
    io_util.atomic_write(os.path.join(outdir, "pool.json.gz"), gz)
    io_util.atomic_write(os.path.join(outdir, "index.html"), page_html)
    print(
        "tier/index.html —— %.1f KB；pool.json.gz %.1f KB（共 %d 项，v=%s；%s）"
        % (
            len(page_html.encode("utf-8")) / 1024,
            len(gz) / 1024,
            total,
            ver,
            " ".join(f"{k}={v}" for k, v in counts.items()),
        )
    )
    return ver, total


def main() -> None:
    build()


if __name__ == "__main__":
    main()
