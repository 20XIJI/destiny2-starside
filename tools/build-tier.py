#!/usr/bin/env python3
"""构建 T 级表生成工具（site/tier/）：从全站数据抽取多分类素材池并生成页壳。"""

from __future__ import annotations

import gzip
import hashlib
import json
import os
import re
from typing import Any

from PIL import Image

import io_util
import markup
import resolve
import shell

OUT_DIR = os.path.join(shell.SITE, "tier")
PAGE_TITLE = "T 级表生成器 · Starside"
PAGE_DESC = (
    "Destiny 2 中文 T 级表生成工具：内置全量异域护甲、异域武器、传说武器、护甲套装、"
    "神器模组、护甲模组、武器特长与分支能力图标库，支持 S–F / T0–Tx / 从夯到拉预设、"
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

CLASS_NAMES = {0: "泰坦", 1: "猎人", 2: "术士"}
PART_BY_SUBTYPE = {26: "头盔", 27: "臂铠", 28: "胸甲", 29: "腿甲", 30: "职业物品"}
PART_BY_BUCKET = {
    3448274439: "头盔",
    3551918588: "臂铠",
    14239492: "胸甲",
    20886954: "腿甲",
    1585787867: "职业物品",
}
SLOT_BY_BUCKET = {
    1498876634: "主手",
    2465295065: "副手",
    953998645: "威能",
}
EL_BY_DAMAGE = {
    1: "动能",
    2: "电弧",
    3: "烈日",
    4: "虚空",
    6: "冰影",
    7: "缚丝",
}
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
KEY_LINE_RE = re.compile(r"^(\s*)(\d{7,10})(?:\s+\d{7,10})*\s+(.+)$")

_ALPHA_CACHE: dict[str, bool] = {}


def _is_alpha(rel_icon: str) -> bool:
    if rel_icon in _ALPHA_CACHE:
        return _ALPHA_CACHE[rel_icon]
    full = os.path.join(shell.SITE, rel_icon.lstrip("/"))
    if not os.path.isfile(full):
        _ALPHA_CACHE[rel_icon] = False
        return False
    with Image.open(full) as im:
        alpha = im.convert("RGBA").getchannel("A")
        w, h = alpha.size
        pts = ((2, 2), (max(0, w - 3), 2), (2, max(0, h - 3)), (max(0, w - 3), max(0, h - 3)))
        vals = [int(v) for p in pts if isinstance((v := alpha.getpixel(p)), (int, float))]
        res = bool(vals) and max(vals) < 128
    _ALPHA_CACHE[rel_icon] = res
    return res


def _compact_icon(rel_icon: str) -> str:
    clean = rel_icon.lstrip("/")
    if clean.startswith("assets/icons/") and clean.endswith(".webp"):
        return clean[len("assets/icons/") : -len(".webp")]
    return "/" + clean


def _zh_en(rec: dict[str, Any]) -> tuple[str, str]:
    i18n = rec.get("i18n") or {}
    zh = (i18n.get("zh-CN") or {}).get("name") or ""
    en = (i18n.get("en") or {}).get("name") or ""
    return str(zh).strip(), str(en).strip()


def _clean_head(raw: str) -> str:
    return HEAD_IMG_RE.sub("", raw).strip()


class _PoolBuilder:
    def __init__(self) -> None:
        self.dicts: dict[str, list[str]] = {
            "cls": ["泰坦", "猎人", "术士"],
            "part": ["头盔", "臂铠", "胸甲", "腿甲", "职业物品"],
            "slot": ["主手", "副手", "威能"],
            "el": ["动能", "电弧", "烈日", "虚空", "冰影", "缚丝", "棱镜", "通用"],
            "ty": [],
            "grp": [],
        }
        self._dict_idx: dict[str, dict[str, int]] = {
            k: {v: i for i, v in enumerate(vals)} for k, vals in self.dicts.items()
        }
        self.items: list[list[Any]] = []
        self._seen_ids: set[str] = set()

    def intern(self, key: str, val: str) -> int:
        m = self._dict_idx[key]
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
        if not item_id or not name or not icon_local:
            return
        if item_id in self._seen_ids:
            return
        if not os.path.isfile(os.path.join(shell.SITE, icon_local.lstrip("/"))):
            return
        self._seen_ids.add(item_id)
        f_idx = {k: self.intern(k, v) for k, v in filters.items() if v}
        self.items.append(
            [
                item_id,
                name,
                en if en != name else "",
                CAT_INDEX[cat_id],
                _compact_icon(icon_local),
                mode,
                f_idx,
            ]
        )


def _collect_equipment(pb: _PoolBuilder, inv: dict[str, Any]) -> None:
    # 异域护甲：按 (name, class, part) 去重，保留 hash 最大的最新条目
    ex_armor_best: dict[tuple[str, str, str], tuple[int, str, dict[str, Any]]] = {}
    # 异域武器：按 name 去重
    ex_wpn_best: dict[str, tuple[int, str, dict[str, Any]]] = {}
    # 传说武器：按 (name, slot, el) 去重，保留最新版本（避免同一把枪跨赛季重复 4 次）
    leg_wpn_best: dict[tuple[str, str, str], tuple[int, str, dict[str, Any]]] = {}

    for h, rec in inv.items():
        if not rec.get("icon_local"):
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
            cls = CLASS_NAMES.get(cls_id, "")
            part = PART_BY_SUBTYPE.get(sub_id) or PART_BY_BUCKET.get(bucket, "")
            if not cls or not part:
                continue
            key = (zh, cls, part)
            prev = ex_armor_best.get(key)
            if prev is None or idx_num > prev[0]:
                ex_armor_best[key] = (idx_num, h, rec)
        elif it_type == 3 and tier in (5, 6):
            slot = SLOT_BY_BUCKET.get(bucket, "")
            ty = WEAPON_SUBTYPES.get(sub_id, "")
            el = EL_BY_DAMAGE.get(dmg_id, "")
            if not slot or not ty or not el:
                continue
            if tier == 6:
                prev = ex_wpn_best.get(zh)
                if prev is None or idx_num > prev[0]:
                    ex_wpn_best[zh] = (idx_num, h, rec)
            else:
                lkey = (zh, slot, el)
                prev = leg_wpn_best.get(lkey)
                if prev is None or idx_num > prev[0]:
                    leg_wpn_best[lkey] = (idx_num, h, rec)

    for (zh, cls, part), (_, h, rec) in sorted(ex_armor_best.items(), key=lambda kv: (kv[0][1], kv[0][2], kv[0][0])):
        _, en = _zh_en(rec)
        pb.add(f"i:{h}", zh, en, "exotic-armor", rec["icon_local"], 0, {"cls": cls, "part": part})

    for zh, (_, h, rec) in sorted(ex_wpn_best.items(), key=lambda kv: kv[0]):
        _, en = _zh_en(rec)
        inv_meta = rec.get("inventory") or {}
        slot = SLOT_BY_BUCKET[inv_meta["bucketTypeHash"]]
        ty = WEAPON_SUBTYPES[rec["itemSubType"]]
        el = EL_BY_DAMAGE[rec["defaultDamageType"]]
        pb.add(
            f"i:{h}",
            zh,
            en,
            "exotic-weapon",
            rec["icon_local"],
            0,
            {"slot": slot, "ty": ty, "el": el},
        )

    for (zh, slot, el), (_, h, rec) in sorted(leg_wpn_best.items(), key=lambda kv: (kv[0][1], kv[0][2], kv[0][0])):
        _, en = _zh_en(rec)
        ty = WEAPON_SUBTYPES[rec["itemSubType"]]
        pb.add(
            f"i:{h}",
            zh,
            en,
            "legendary-weapon",
            rec["icon_local"],
            0,
            {"slot": slot, "ty": ty, "el": el},
        )


SET_LINE_RE = re.compile(r"^set:(\d+)\s+(.+)$")
SET_PERK_RE = re.compile(r"^\s+perk:(\d+)\s+")


def _collect_sets(pb: _PoolBuilder, facts: resolve.Facts) -> None:
    sets_tbl = facts.tables["equipable-item-sets"]
    md_path = os.path.join(shell.KEY_DIR, "armor-sets.md")
    if not os.path.isfile(md_path):
        return
    cur_grp = ""
    cur_set: tuple[str, str] | None = None
    bonus_idx = 0
    captured: set[str] = set()

    with open(md_path, encoding="utf-8") as f:
        for line in f:
            if line.startswith("## "):
                cur_grp = _clean_head(line[3:])
                cur_set = None
                continue
            ms = SET_LINE_RE.match(line)
            if ms:
                cur_set = (ms.group(1), ms.group(2).strip())
                continue
            mp = SET_PERK_RE.match(line)
            if mp and cur_set:
                bonus_idx += 1
                sh, sname = cur_set
                if sh in captured:
                    continue
                bare = mp.group(1)
                icon_local = ""
                for cand in (
                    f"armor-sets/icons/{bare}.png",
                    f"armor-sets/icons/{bonus_idx:03d}.png",
                ):
                    if os.path.isfile(os.path.join(shell.SITE, cand)):
                        icon_local = cand
                        break
                if not icon_local:
                    rec = sets_tbl.get(sh) or {}
                    for sp in rec.get("setPerks") or ():
                        ic = resolve.icon_path(facts.ref(sp["perk"]))
                        if ic:
                            stem = os.path.splitext(os.path.basename(ic))[0]
                            cand = f"assets/icons/{stem}.webp"
                            if os.path.isfile(os.path.join(shell.SITE, cand)):
                                icon_local = cand
                                break
                if icon_local:
                    rec = sets_tbl.get(sh) or {}
                    zh, en = _zh_en(rec)
                    mode = 4 if _is_alpha(icon_local) else 0
                    pb.add(
                        f"s:{sh}",
                        zh or sname,
                        en,
                        "armor-set",
                        icon_local,
                        mode,
                        {"grp": cur_grp or "其他套装"},
                    )
                    captured.add(sh)


def _collect_artifact_mods(pb: _PoolBuilder, inv: dict[str, Any]) -> None:
    path = os.path.join(shell.KEY_DIR, "artifact-mods.md")
    if not os.path.isfile(path):
        return
    cur_art = ""
    with open(path, encoding="utf-8") as f:
        for line in f:
            if line.startswith("## 神器："):
                cur_art = _clean_head(line[len("## 神器：") :])
                continue
            if line.startswith("## "):
                cur_art = ""
                continue
            if not cur_art:
                continue
            m = KEY_LINE_RE.match(line)
            if not m:
                continue
            indent, h, label = m.group(1), m.group(2), m.group(3).strip()
            # 跳过顶格的神器本体，只收缩进的神器模组
            if not indent:
                continue
            rec = inv.get(h)
            if not rec or not rec.get("icon_local"):
                continue
            zh, en = _zh_en(rec)
            name = zh or re.sub(r"^[一二三四五]级\s*·\s*", "", label).strip()
            # 全部神器模组均为透明青绿图标，直接统一用 mode=3 避免边角光效误判
            pb.add(f"a:{h}", name, en, "artifact-mod", rec["icon_local"], 3, {"grp": cur_art})


def _collect_armor_mods(pb: _PoolBuilder, inv: dict[str, Any], minted: dict[str, Any]) -> None:
    path = os.path.join(shell.KEY_DIR, "armor-mods.md")
    if not os.path.isfile(path):
        return
    cur_grp = ""
    with open(path, encoding="utf-8") as f:
        for line in f:
            if line.startswith("## "):
                cur_grp = _clean_head(line[3:])
                continue
            if not cur_grp or cur_grp in ("导语", "说明", "提示"):
                continue
            m = KEY_LINE_RE.match(line)
            if not m:
                continue
            h = m.group(2)
            rec = inv.get(h) or minted.get(h)
            if not rec or not rec.get("icon_local"):
                continue
            zh, en = _zh_en(rec)
            name = zh or m.group(3).strip()
            # 护甲模组图标自带内嵌灰方框，统一用 mode=1 放大裁掉外圈透明边
            pb.add(f"m:{h}", name, en, "armor-mod", rec["icon_local"], 1, {"grp": cur_grp})


def _collect_weapon_perks(pb: _PoolBuilder, inv: dict[str, Any], perks_tbl: dict[str, Any]) -> None:
    path = os.path.join(shell.KEY_DIR, "weapon-perks.md")
    if not os.path.isfile(path):
        return
    cur_grp = ""
    skip_groups = {"导语", "说明", "提示", "重型弩机制", "偃月机制", "刀剑格挡机制"}
    with open(path, encoding="utf-8") as f:
        for line in f:
            if line.startswith("## "):
                cur_grp = _clean_head(line[3:])
                continue
            if not cur_grp or cur_grp in skip_groups:
                continue
            m = KEY_LINE_RE.match(line)
            if not m:
                continue
            h = m.group(2)
            rec = inv.get(h) or perks_tbl.get(h)
            if not rec or not rec.get("icon_local"):
                continue
            zh, en = _zh_en(rec)
            name = zh or m.group(3).strip()
            mode = 2 if _is_alpha(rec["icon_local"]) else 0
            pb.add(f"p:{h}", name, en, "weapon-perk", rec["icon_local"], mode, {"grp": cur_grp})


def _collect_abilities(
    pb: _PoolBuilder, inv: dict[str, Any], perks_tbl: dict[str, Any], minted: dict[str, Any]
) -> None:
    for fname, el_name in ABILITY_FILES:
        path = os.path.join(shell.KEY_DIR, fname)
        if not os.path.isfile(path):
            continue
        cur_grp = ""
        with open(path, encoding="utf-8") as f:
            for line in f:
                if line.startswith("## "):
                    cur_grp = _clean_head(line[3:])
                    continue
                if not cur_grp or cur_grp in ("导语", "说明", "提示", "效果"):
                    continue
                m = KEY_LINE_RE.match(line)
                if not m:
                    continue
                h = m.group(2)
                rec = inv.get(h) or perks_tbl.get(h) or minted.get(h)
                if not rec or not rec.get("icon_local"):
                    continue
                zh, en = _zh_en(rec)
                name = zh or m.group(3).strip()
                if name in ("固有 Perk", "固有特长"):
                    continue
                mode = 5 if _is_alpha(rec["icon_local"]) else 0
                pb.add(
                    f"b:{h}",
                    name,
                    en,
                    "ability",
                    rec["icon_local"],
                    mode,
                    {"el": el_name, "grp": cur_grp},
                )


def build_pool() -> tuple[str, bytes, dict[str, int]]:
    facts = resolve.shared()[0]
    inv = facts.tables["inventory-items"]
    perks_tbl = facts.tables["sandbox-perks"]
    minted = facts.tables.get("minted") or {}

    pb = _PoolBuilder()
    _collect_equipment(pb, inv)
    _collect_sets(pb, facts)
    _collect_artifact_mods(pb, inv)
    _collect_armor_mods(pb, inv, minted)
    _collect_weapon_perks(pb, inv, perks_tbl)
    _collect_abilities(pb, inv, perks_tbl, minted)

    counts: dict[str, int] = {c["id"]: 0 for c in CATS}
    for row in pb.items:
        counts[CATS[row[3]]["id"]] += 1

    body = {
        "cats": CATS,
        "dict": pb.dicts,
        "items": pb.items,
    }
    raw_no_ver = json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    ver = hashlib.sha256(raw_no_ver).hexdigest()[:8]
    payload = {"ver": ver, **body}
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    gz = gzip.compress(raw, compresslevel=9, mtime=0)
    return ver, gz, counts


def render_html(ver: str, total: int) -> str:
    pre_pool = shell.emit_sspre(
        "starside-data-v1",
        'new URL("pool.json.gz?v="+%s,document.baseURI).href' % json.dumps(ver),
    )
    head = shell.head(
        PAGE_TITLE,
        PAGE_DESC,
        sky=True,
        sheets=["style.css"],
        pre_head=pre_pool,
    )
    scripts = "\n".join(
        [
            '<script src="../assets/boot.js" defer></script>',
            '<script src="app.js" defer></script>',
            "</head>",
        ]
    )
    head = head.replace("</head>", scripts, 1)

    nav = shell.nav("T 级表生成器")
    page_head = (
        '<header class="page-head" data-sky-end=".tier-bar">\n'
        "<h1>T 级表生成器</h1>\n"
        '<p class="page-sub">全站 %d 项装备、特长与模组图标即选即排，支持 S–F / T0–Tx / 从夯到拉预设、自定义样式与高清 PNG 导图。</p>\n'
        "</header>\n" % total
    )
    main = (
        '<main id="tier-app" class="tier-app" data-pool-ver="%s">\n'
        '<section id="tier-workspace" aria-label="T 级表工作区">\n'
        '<noscript><p class="empty">T 级表生成器需启用 JavaScript 运行（共收录 %d 项素材）。</p></noscript>\n'
        "</section>\n"
        "</main>\n" % (ver, total)
    )
    foot = shell.foot(STAMP, "", source=shell.COMPENDIUM_SRC)
    return "\n".join([head, nav, page_head, main, foot])


def build(outdir: str = OUT_DIR) -> tuple[str, int]:
    ver, gz, counts = build_pool()
    total = sum(counts.values())
    page_html = render_html(ver, total)
    markup.assert_shape(page_html, "tier/index.html")

    os.makedirs(outdir, exist_ok=True)
    io_util.atomic_write(os.path.join(outdir, "pool.json.gz"), gz)
    io_util.atomic_write(os.path.join(outdir, "index.html"), page_html)

    breakdown = " ".join(f"{k}={v}" for k, v in counts.items())
    print(
        "tier/index.html —— %.1f KB；pool.json.gz %.1f KB（共 %d 项，v=%s；%s）"
        % (len(page_html.encode("utf-8")) / 1024, len(gz) / 1024, total, ver, breakdown)
    )
    return ver, total


def main() -> None:
    build()


if __name__ == "__main__":
    main()
