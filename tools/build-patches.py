#!/usr/bin/env python3
"""构建沙盒改动轨迹页（site/patches/）：编译核心沙盒物品 2017–2026 完整改动时间轴与按版本汇总载荷。

用法：python3 tools/build-patches.py
"""

from __future__ import annotations

import hashlib
import json
import os
from typing import Any

import io_util
import markup
import patches as patches_mod
import resolve
import shell

OUT_DIR = os.path.join(shell.SITE, "patches")
PAGE_TITLE = "改动轨迹 · Starside"
PAGE_DESC_TMPL = (
    "Destiny 2 历代沙盒改动轨迹：收录 %d 个官方更新与热修复（2017–2026），"
    "覆盖 %d 件异域装备、武器 Perk、职业技能星相与武器枪型，支持按物品查全生命周期改动/修复时间轴、按版本汇总检索与英文原文对照。"
)
STAMP = "2026.12.29"

TYPE_ICONS_PATH = os.path.join(shell.ROOT, "data", "upstream", "type-icons.json")
WEAPON_TYPE_GLYPH: dict[str, str] = {
    "site:wt-hand-cannon": "hand_cannon",
    "site:wt-auto-rifle": "auto_rifle",
    "site:wt-pulse-rifle": "pulse_rifle",
    "site:wt-scout-rifle": "scout_rifle",
    "site:wt-sidearm": "sidearm",
    "site:wt-smg": "smg",
    "site:wt-bow": "bow",
    "site:wt-shotgun": "shotgun",
    "site:wt-fusion-rifle": "fusion_rifle",
    "site:wt-sniper-rifle": "sniper_rifle",
    "site:wt-trace-rifle": "trace_rifle",
    "site:wt-grenade-launcher": "grenade_launcher",
    "site:wt-glaive": "glaive",
    "site:wt-sword": "sword_heavy",
    "site:wt-rocket-launcher": "rocket_launcher",
    "site:wt-lfr": "wire_rifle",
    "site:wt-machine-gun": "machinegun",
}

KIND_META: tuple[tuple[str, str], ...] = (
    ("ability", "技能与星相"),
    ("weapon_perk", "武器 Perk"),
    ("exotic_weapon", "异域武器"),
    ("exotic_armor", "异域护甲"),
    ("exotic_spirit", "职业金之灵"),
    ("weapon_type", "枪型与框架"),
)
KIND_MAP: dict[str, int] = {
    "ability": 0,
    "keyword": 0,
    "weapon_perk": 1,
    "exotic_weapon": 2,
    "exotic_armor": 3,
    "exotic_spirit": 4,
    "weapon_type": 5,
    "weapon_frame": 5,
}
ROLE_MAP = {"direct": 0, "related": 1}
CHANGE_MAP = {"balance": 0, "fix": 1, "rework": 2}


def build_data(
    facts: resolve.Facts | None = None,
) -> tuple[str, bytes, str, bytes, dict[str, int]]:
    facts = facts or resolve.Facts()
    res = patches_mod.extract_all(facts)
    entities: dict[str, patches_mod.Entity] = res["entities"]
    patch_list: list[dict[str, Any]] = res["patches"]
    events_by_ref: dict[str, list[dict[str, Any]]] = res["events"]
    zh_map = patches_mod.load_zh()

    # Keep only patches with >=1 sandbox entity hit for version overview, while tracking total archive count
    p_uid_to_idx: dict[str, int] = {}
    out_patches: list[list[Any]] = []
    for p in patch_list:
        if p["entity_count"] <= 0:
            continue
        p_uid_to_idx[p["uid"]] = len(out_patches)
        out_patches.append(
            [
                p["uid"],
                p["date"],
                p["ver"],
                p["season"],
                p["season_zh"],
                p["title"],
                p["link"],
                p["entity_count"],
            ]
        )

    # Order matched entities: most events desc, then kind order, then zh name
    matched_refs = sorted(
        events_by_ref.keys(),
        key=lambda r: (
            -len(events_by_ref[r]),
            KIND_MAP.get(entities[r].kind, 9),
            entities[r].zh,
        ),
    )
    ref_to_eidx = {r: i for i, r in enumerate(matched_refs)}

    # Deduplicated line tables: zh in main data.json.gz, en split into on-demand en.json.gz
    line_hash_to_idx: dict[str, int] = {}
    out_lines_zh: list[str] = []
    out_lines_en: list[str] = []
    zh_covered = 0

    def intern_line(en_text: str) -> int:
        nonlocal zh_covered
        clean_en = patches_mod.clean_text(en_text)
        h = patches_mod.line_hash(clean_en)
        idx = line_hash_to_idx.get(h)
        if idx is None:
            idx = len(out_lines_zh)
            line_hash_to_idx[h] = idx
            zh_text = (zh_map.get(h) or "").strip()
            if zh_text:
                zh_covered += 1
            out_lines_zh.append(zh_text or clean_en)
            out_lines_en.append(clean_en)
        return idx

    # Map parent exotic <-> spirits
    spirit_by_parent: dict[str, list[int]] = {}
    for r in matched_refs:
        e = entities[r]
        if e.parent_ref and e.parent_ref in ref_to_eidx:
            spirit_by_parent.setdefault(e.parent_ref, []).append(ref_to_eidx[r])

    with open(TYPE_ICONS_PATH, encoding="utf-8") as f:
        all_glyphs: dict[str, list[str]] = json.load(f)
    used_glyphs: dict[str, list[str]] = {}

    out_entities: list[list[Any]] = []
    total_nodes = 0
    for r in matched_refs:
        e = entities[r]
        evs = events_by_ref[r]
        icon_val = e.icon
        if not icon_val and r in WEAPON_TYPE_GLYPH:
            gk = WEAPON_TYPE_GLYPH[r]
            if gk in all_glyphs:
                used_glyphs[gk] = all_glyphs[gk]
                icon_val = "svg:" + gk
        # Group events by patch (1 timeline node per patch, direct before related)
        by_patch: dict[int, list[dict[str, Any]]] = {}
        patch_order: list[int] = []
        for ev in evs:
            pidx = p_uid_to_idx.get(ev["uid"])
            if pidx is None:
                continue
            if pidx not in by_patch:
                by_patch[pidx] = []
                patch_order.append(pidx)
            by_patch[pidx].append(ev)

        patch_order.sort()  # pIdx is already newest-first
        timeline: list[list[Any]] = []
        for pidx in patch_order:
            grp = sorted(
                by_patch[pidx],
                key=lambda x: (ROLE_MAP.get(x["role"], 1), CHANGE_MAP.get(x["change"], 0)),
            )
            entries: list[list[Any]] = []
            for ev in grp:
                via_idx = ref_to_eidx.get(ev["via_ref"], -1) if ev.get("via_ref") else -1
                l_items = [[ind, intern_line(ln)] for ind, ln in ev["lines"]]
                entries.append(
                    [
                        ROLE_MAP.get(ev["role"], 0),
                        CHANGE_MAP.get(ev["change"], 0),
                        ev.get("via") or "",
                        via_idx,
                        ev.get("section") or "",
                        l_items,
                    ]
                )
            timeline.append([pidx, entries])
            total_nodes += 1

        parent_idx = ref_to_eidx.get(e.parent_ref, -1) if e.parent_ref else -1
        spirits = spirit_by_parent.get(r, [])
        last_date = out_patches[patch_order[0]][1] if patch_order else ""
        # [ref, kindIdx, zh, en, iconRel, pageUrl, subKind, parentIdx, spiritIdxs, patchCount, eventCount, lastDate, timeline]
        out_entities.append(
            [
                r,
                KIND_MAP.get(e.kind, 5),
                e.zh,
                e.en,
                icon_val,
                e.page_url,
                e.sub_kind,
                parent_idx,
                spirits,
                len(timeline),
                len(evs),
                last_date,
                timeline,
            ]
        )

    en_body = {"lines": out_lines_en}
    en_ver = hashlib.sha256(json.dumps(en_body, ensure_ascii=False, separators=(",", ":")).encode("utf-8")).hexdigest()[:8]
    en_gz = io_util.dump_json_gz({"ver": en_ver, **en_body})

    body = {
        "enVer": en_ver,
        "totalPatches": len(patch_list),
        "kinds": [[k, lbl] for k, lbl in KIND_META],
        "glyphs": used_glyphs,
        "patches": out_patches,
        "lines": out_lines_zh,
        "entities": out_entities,
    }
    ver = hashlib.sha256(json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode("utf-8")).hexdigest()[:8]
    gz = io_util.dump_json_gz({"ver": ver, **body})
    summary = {
        "total_patches": len(patch_list),
        "sandbox_patches": len(out_patches),
        "entities": len(out_entities),
        "nodes": total_nodes,
        "lines": len(out_lines_zh),
        "zh_covered": zh_covered,
    }
    return ver, gz, en_ver, en_gz, summary


def render_html(ver: str, summary: dict[str, int]) -> str:
    pre_data = shell.emit_sspre(
        shell.DATA_CACHE,
        'new URL("data.json.gz?v="+%s,document.baseURI).href' % json.dumps(ver),
    )
    head = shell.head(
        PAGE_TITLE,
        PAGE_DESC_TMPL % (summary["total_patches"], summary["entities"]),
        sky=True,
        sheets=["style.css"],
        pre_head=pre_data,
    ).replace(
        "</head>",
        '<script src="../assets/boot.js" defer></script>\n<script src="app.js" defer></script>\n</head>',
        1,
    )
    page_head = shell.page_head(
        "改动轨迹",
        attrs=' data-sky-end=".pt-bar"',
    )
    main = (
        '<main id="pt-app" data-ver="%s">\n'
        '<div class="pt-bar" id="pt-bar" aria-label="视图、筛选与检索"></div>\n'
        '<div class="pt-layout" id="pt-layout">\n'
        '<aside class="pt-rail" id="pt-rail" aria-label="目录列表"></aside>\n'
        '<section class="pt-stage" id="pt-stage" aria-label="改动时间轴">\n'
        '<noscript><p class="tool-empty">改动轨迹页需启用 JavaScript 运行（共收录 %d 篇官方补丁、%d 件核心沙盒条目）。</p></noscript>\n'
        "</section>\n"
        "</div>\n"
        "</main>\n" % (ver, summary["total_patches"], summary["entities"])
    )
    return "\n".join(
        [
            head,
            shell.nav("改动轨迹"),
            page_head,
            main,
            shell.foot(
                STAMP,
                "范围覆盖核心沙盒（异域装备、武器 Perk、技能与星相、枪型框架），含 2017 年起全部更新与热修复；可切换英文原文对照。",
            ),
        ]
    )


def build(outdir: str = OUT_DIR, *, facts: resolve.Facts | None = None) -> tuple[str, dict[str, int]]:
    ver, gz, en_ver, en_gz, summary = build_data(facts=facts)
    page_html = render_html(ver, summary)
    markup.assert_shape(page_html, "patches/index.html")
    os.makedirs(outdir, exist_ok=True)
    io_util.atomic_write(os.path.join(outdir, "data.json.gz"), gz)
    io_util.atomic_write(os.path.join(outdir, "en.json.gz"), en_gz)
    io_util.atomic_write(os.path.join(outdir, "index.html"), page_html)
    print(
        "patches/index.html —— %.1f KB；data.json.gz %.1f KB + en.json.gz %.1f KB（%d 篇补丁 / %d 件条目 / %d 条文，中文覆盖 %d/%d，v=%s/%s）"
        % (
            len(page_html.encode("utf-8")) / 1024,
            len(gz) / 1024,
            len(en_gz) / 1024,
            summary["total_patches"],
            summary["entities"],
            summary["lines"],
            summary["zh_covered"],
            summary["lines"],
            ver,
            en_ver,
        )
    )
    return ver, summary


def main() -> None:
    build()


if __name__ == "__main__":
    main()
