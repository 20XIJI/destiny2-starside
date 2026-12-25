#!/usr/bin/env python3
"""构建名片图鉴（site/emblems/）：从双语 Manifest 抽取全量名片载荷与页壳。"""

from __future__ import annotations

import argparse
import colorsys
import hashlib
import json
import os
from pathlib import Path
from typing import Any

import io_util
import markup
import shell

OUT_DIR = os.path.join(shell.SITE, "emblems")
PAGE_TITLE = "名片图鉴 · Starside"
PAGE_DESC_TMPL = "Destiny 2 全量 %s 张名片中英双语图鉴：支持中文、英文原名与拼音检索、官方收藏分类、主色色系筛选、一键复制名片名与游戏名片预览。"
STAMP = "2026.12.11"

ICON_MAP_PATH = os.path.join(shell.ROOT, "data", "catalog", "emblem-icons.json")
EMBLEM_DATA_CACHE = os.path.join(shell.ROOT, "data", "catalog", "emblems.json")


def _resolve_manifest_root(manifest_dir: str | Path | None = None) -> Path:
    raw = str(manifest_dir or os.environ.get("D2_MANIFEST_DIR") or "").strip()
    if not raw:
        raise FileNotFoundError(
            "缺少 Manifest 目录：请设置环境变量 D2_MANIFEST_DIR 或传入 --manifest-dir <manifest_raw 目录>"
        )
    return Path(raw)

CAT_ORDER = (
    "突袭",
    "赛季",
    "奥斯里斯试炼",
    "多人竞技",
    "铁旗",
    "打击",
    "智谋",
    "世界",
    "账户",
    "赛雀联赛",
    "综合",
    "其他",
)

# 7 档主色色系桶（直接由官方 backgroundColor RGB 量化，用于外观配色检索）
HUES: tuple[dict[str, str], ...] = (
    {"id": "dark", "name": "黑灰", "swatch": "#242936"},
    {"id": "light", "name": "白银", "swatch": "#cfd6e0"},
    {"id": "red", "name": "红", "swatch": "#b84048"},
    {"id": "amber", "name": "橙金", "swatch": "#c98a3b"},
    {"id": "green", "name": "绿", "swatch": "#4a8e62"},
    {"id": "blue", "name": "青蓝", "swatch": "#3e78a8"},
    {"id": "purple", "name": "紫粉", "swatch": "#825aa8"},
)


# 社区公认高稀有度 / 高人气 / 高颜值名片置顶序（按英文原名小写精确匹配）
FEATURED_EN: tuple[str, ...] = (
    # 首屏混排顶奢限定 + 标志性突袭/试炼荣誉，避免首两行全部同质化
    "Metagalactic Bloom",
    "Scientia Illuminata",
    "Wish Ascended",
    "The Levante Prize",
    "Flawless Empyrean",
    "We Begin in the Stars",
    "Exotemporal",
    "Scientia Obscura",
    "Darkest Day",
    "Carrhae",
    "Heliotrope Warren",
    "Emblem of the Hibiscus",
    "Felis Galaxias",
    "Sign of Connection",
    "First Mark of the Collector",
    "Second Mark of the Collector",
    "System of Peace",
    "Planet of Peace",
    "The Visionary",
    "Share a Glass",
    "Confluence of Light",
    "Sonic Simulation",
    "Circumflex Diacritic",
    "Universal Hero",
    "Heretic",
    "Hallowed Coronation",
    "Aurora Clash",
    "Tangled Web",
    "Galactic Magpie",
    # 社区创作 / 时装 / 官方荣誉（AOTW · MOTW · 悬赏）
    "Artist in Residence",
    "Anamnesis",
    "Outside the Lines",
    "Lens of Fate",
    "Threads of Light",
    "Bounty of Good",
    "Bungie Foundation Emblem",
    # 首日竞速 / 单人无瑕 / 试炼巅峰
    "The Cleaver",
    "No Power in the Verse Can Stop Me",
    "After the Nightfall",
    "The Eternal Return",
    "Prophetic Visionary",
    "Untouched by Opulence",
    "Light for the Lost",
    "Chasing Perfection",
    "The First Wave",
    "Stand Together",
)
FEATURED_RANK = {name.lower(): idx for idx, name in enumerate(FEATURED_EN)}

# 官方通用免费名片兑换码（英文原名小写 → 9 位 Bungie 兑换码）
FREE_CODES: dict[str, str] = {
    "adventurous spirit": "9FY-KDD-PRT",
    "a classy order": "YRC-C3D-YNC",
    "runner": "DXL-XHC-X37",
    "take the mantle": "JA9-PRC-XKX",
    "gloriabundus": "F6K-D44-JH4",
    "tethered storm": "9NG-KDD-PNG",
    "lofty wail": "7LD-PLJ-FN3",
    "little light": "FCX-P94-JCV",
    "broken and bruised": "VMG-HXK-VAL",
    "last blush": "JRR-7YA-CCC",
    "red shift returning": "J64-HYC-HTD",
    "secret signal": "JGN-PX4-DFN",
    "ever forward": "JXJ-HVA-RCX",
    "conqueror of infinity": "VHT-6A7-3MM",
    "year of the snake": "HG7-YRG-HHF",
    "risen": "THR-33A-YKC",
    "out the airlock": "L3P-XXR-GJ4",
    "archived": "PTD-GKG-CVN",
    "folding space": "3J9-AMM-7MG",
    "gone home": "3CV-D6K-RD4",
    "myopia": "FMM-44A-RKP",
    "tigris fati": "6AJ-XFR-9ND",
    "bulbul tarang": "A67-C7X-3GN",
    "harmonic commencement": "VXN-V3T-MRP",
    "m:\\>start": "JND-HLR-L69",
    "airlock invitation": "HN3-7K9-93G",
    "jade's burrow": "TNN-DKM-6LG",
    "соняшник": "JVG-VNT-GGG",
    "be true": "ML3-FD4-ND9",
    "schrödinger's gun": "9LX-7YC-6TX",
    "seraphim's gauntlets": "XVX-DKJ-CVM",
    "stag's spirit": "T67-JXY-PH6",
    "crushed gamma": "D97-YCX-7JK",
    "heliotrope warren": "L7T-CVV-3RD",
    "tangled web": "PKH-JL6-L4R",
    "cryonautics": "RA9-XPH-6KJ",
    "future in shadow": "7LV-GTK-T7J",
    "countdown to convergence": "PHV-6LF-9CP",
    "sneer of the oni": "6LJ-GH7-TPA",
    "sequence flourish": "7D4-PKR-MD7",
    "the visionary": "XFV-KHP-N97",
    "liminal nadir": "VA7-L7H-PNC",
    "shadow's light": "F99-KPX-NCF",
    "galilean excursion": "JYN-JAA-Y7D",
    "neon mirage": "YAA-37T-FCN",
    "visio spei": "993-H3H-M6K",
    "in urbe inventa": "XVK-RLA-RAM",
    "in vino mendacium": "J6P-9YH-LLP",
    "limitless horizon": "XMY-G9M-6XH",
}

DAYONE_EN: dict[str, str] = {
    "wish ascended": "最后一愿",
    "scourge of nothing": "往日之苦",
    "heavy is the crown": "忧愁王冠",
    "dive into darkness": "救赎花园",
    "long slow whisper": "深岩墓室",
    "exotemporal": "玻璃拱顶",
    "the cleaver": "门徒誓约",
    "tyrant": "国王的陨落",
    "a good night's sleep": "梦魇根源",
    "a broken throne": "克洛塔的末日",
    "hunker down": "救赎的边缘",
    "timeline's blade": "永恒沙漠",
    "fractured timeline": "永恒沙漠 · 史诗",
    "vespertine": "晚星之主",
    "last erasure": "分离教义",
    "dredgen's descent": "平衡",
}


def _sort_rows(rows: list[list[Any]]) -> list[list[Any]]:
    fallback = len(FEATURED_RANK)
    cat_rank = {name: idx for idx, name in enumerate(CAT_ORDER)}
    return sorted(
        rows,
        key=lambda x: (
            FEATURED_RANK.get(str(x[1]).lower(), fallback),
            cat_rank.get(str(x[2]), len(CAT_ORDER)),
            0 if x[4] else 1,
            x[0],
            x[1],
            x[7],
        ),
    )


def _hue_bucket(r: int, g: int, b: int) -> int:
    h, s, v = colorsys.rgb_to_hsv(r / 255.0, g / 255.0, b / 255.0)
    if s < 0.16 or v < 0.14:
        return 1 if v >= 0.62 else 0
    deg = h * 360.0
    if deg < 18 or deg >= 338:
        return 2
    if deg < 64:
        return 3
    if deg < 162:
        return 4
    if deg < 248:
        return 5
    return 6


def _extract_from_manifest(
    refresh: bool = False, manifest_dir: str | Path | None = None
) -> list[list[Any]]:
    if not refresh and os.path.exists(EMBLEM_DATA_CACHE):
        with open(EMBLEM_DATA_CACHE, encoding="utf-8") as f:
            return json.load(f)
    manifest_root = _resolve_manifest_root(manifest_dir)
    zh_dir = manifest_root / "zh-chs"
    en_dir = manifest_root / "en"
    if not (zh_dir / "DestinyInventoryItemDefinition.json").exists():
        raise FileNotFoundError(
            f"缺少 Manifest 目录 {zh_dir}（检查 D2_MANIFEST_DIR 或 --manifest-dir）且无离线缓存 {EMBLEM_DATA_CACHE}"
        )

    with open(ICON_MAP_PATH, encoding="utf-8") as f:
        icon_map: dict[str, str] = json.load(f)

    iz = json.loads((zh_dir / "DestinyInventoryItemDefinition.json").read_text("utf-8"))
    ie = json.loads((en_dir / "DestinyInventoryItemDefinition.json").read_text("utf-8"))
    cz = json.loads((zh_dir / "DestinyCollectibleDefinition.json").read_text("utf-8"))
    pnz = json.loads((zh_dir / "DestinyPresentationNodeDefinition.json").read_text("utf-8"))

    cat_map: dict[str, str] = {}
    col_root = pnz.get("3790247699", {})
    for c1 in col_root.get("children", {}).get("presentationNodes", []):
        n1 = pnz.get(str(c1["presentationNodeHash"]), {})
        for c2 in n1.get("children", {}).get("presentationNodes", []):
            n2 = pnz.get(str(c2["presentationNodeHash"]), {})
            if (n2.get("displayProperties") or {}).get("name") == "徽标":
                for c3 in n2.get("children", {}).get("presentationNodes", []):
                    n3 = pnz.get(str(c3["presentationNodeHash"]), {})
                    cname = (n3.get("displayProperties") or {}).get("name", "")
                    for cref in n3.get("children", {}).get("collectibles") or []:
                        cat_map[str(cref["collectibleHash"])] = cname

    cat_set = set(CAT_ORDER)
    rows: list[list[Any]] = []
    for v in iz.values():
        if v.get("itemType") != 14:
            continue
        dp = v.get("displayProperties") or {}
        zh = (dp.get("name") or "").strip()
        sec = v.get("secondaryIcon") or ""
        if not zh or not sec:
            continue
        fname = icon_map.get(sec)
        if not fname:
            continue
        h = str(v["hash"])
        en = ((ie.get(h, {}).get("displayProperties") or {}).get("name") or "").strip()
        ch = str(v.get("collectibleHash") or "")
        raw_cat = cat_map.get(ch, "其他")
        cat_name = raw_cat if raw_cat in cat_set else "其他"
        src = (cz.get(ch, {}).get("sourceString") or "").strip()
        if src.startswith("来源："):
            src = src[3:].strip()
        bg = v.get("backgroundColor") or {}
        r, g, b = int(bg.get("red", 15)), int(bg.get("green", 19)), int(bg.get("blue", 29))
        hex_bg = f"#{r:02x}{g:02x}{b:02x}"
        hidx = _hue_bucket(r, g, b)
        # [zh, en, catName, hueIdx, src, hexBg, iconFile, hash]
        rows.append([zh, en, cat_name, hidx, src, hex_bg, fname, int(v["hash"])])

    rows = _sort_rows(rows)
    io_util.dump_flat_list(EMBLEM_DATA_CACHE, rows)
    return rows


def build_data(
    *, refresh: bool = False, manifest_dir: str | Path | None = None
) -> tuple[str, bytes, list[list[Any]]]:
    rows = _sort_rows(
        _extract_from_manifest(refresh=refresh, manifest_dir=manifest_dir)
    )
    cat_idx_map = {name: idx for idx, name in enumerate(CAT_ORDER)}
    used_codes: set[str] = set()
    out_rows: list[list[Any]] = []
    for r in rows:
        en_key = str(r[1]).lower()
        code = FREE_CODES.get(en_key, "")
        if code:
            if code in used_codes:
                code = ""
            else:
                used_codes.add(code)
        cat_idx = cat_idx_map[r[2]]
        out_rows.append([r[0], r[1], cat_idx, *r[3:8], code, DAYONE_EN.get(en_key, "")])
    body = {
        "cats": list(CAT_ORDER),
        "hues": list(HUES),
        "dayone": list(DAYONE_EN.values()),
        "items": out_rows,
    }
    ver = hashlib.sha256(json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode("utf-8")).hexdigest()[:8]
    return ver, io_util.dump_json_gz({"ver": ver, **body}), out_rows


def render_html(ver: str, total: int) -> str:
    pre_data = shell.emit_sspre(
        shell.DATA_CACHE,
        'new URL("data.json.gz?v="+%s,document.baseURI).href' % json.dumps(ver),
    )
    head = shell.head(
        PAGE_TITLE,
        PAGE_DESC_TMPL % f"{total:,}",
        sky=True,
        sheets=["style.css"],
        pre_head=pre_data,
    ).replace(
        "</head>",
        '<script src="../assets/boot.js" defer></script>\n<script src="app.js" defer></script>\n</head>',
        1,
    )
    page_head = shell.page_head(
        "名片图鉴",
        attrs=' data-sky-end=".em-bar"',
    )
    main = (
        '<main id="em-app" data-ver="%s">\n'
        '<div class="em-bar" id="em-bar" aria-label="筛选与检索"></div>\n'
        '<section id="em-stage" aria-label="名片列表">\n'
        '<noscript><p class="tool-empty">名片图鉴需启用 JavaScript 运行（共收录 %d 张名片）。</p></noscript>\n'
        "</section>\n"
        '<dialog id="em-dlg" class="ss-dlg em-dlg" closedby="any" aria-label="名片详情"></dialog>\n'
        "</main>\n" % (ver, total)
    )
    return "\n".join(
        [
            head,
            shell.nav("名片图鉴"),
            page_head,
            main,
            shell.foot(STAMP, ""),
        ]
    )


def build(
    outdir: str = OUT_DIR,
    *,
    refresh: bool = False,
    manifest_dir: str | Path | None = None,
) -> tuple[str, int]:
    ver, gz, rows = build_data(refresh=refresh, manifest_dir=manifest_dir)
    total = len(rows)
    page_html = render_html(ver, total)
    markup.assert_shape(page_html, "emblems/index.html")
    os.makedirs(outdir, exist_ok=True)
    io_util.atomic_write(os.path.join(outdir, "data.json.gz"), gz)
    io_util.atomic_write(os.path.join(outdir, "index.html"), page_html)
    print(
        "emblems/index.html —— %.1f KB；data.json.gz %.1f KB（共 %d 张名片，v=%s）"
        % (
            len(page_html.encode("utf-8")) / 1024,
            len(gz) / 1024,
            total,
            ver,
        )
    )
    return ver, total


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument(
        "--refresh",
        action="store_true",
        help="忽略离线缓存，从 Manifest 目录重抽 data/catalog/emblems.json",
    )
    ap.add_argument(
        "--manifest-dir",
        default=None,
        help="manifest_raw 目录（缺省读环境变量 D2_MANIFEST_DIR）",
    )
    args = ap.parse_args()
    build(refresh=args.refresh, manifest_dir=args.manifest_dir)


if __name__ == "__main__":
    main()
