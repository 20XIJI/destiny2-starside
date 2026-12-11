#!/usr/bin/env python3
"""全站无重复二进制图标包（SSIP v1）的分区与编解码。

格式（无损拼接，零重编码，确定性输出）：
  [4B magic "SSIP"][4B header_len LE][UTF-8 JSON [[rel_path, byte_len], ...]][原始字节拼接]

分区原则：每张站内引用到的图标只归属一个包（1 图标 -> 1 包，零重复），
装备库 boot_script 与全站 Service Worker 共享同一套 .bin 文件与 Cache API 桶。
"""

from __future__ import annotations

import collections
import gzip
import hashlib
import json
import os
import re
import struct
from pathlib import Path

MAGIC = b"SSIP"
WEAPONS_BOOT_CARDS = 120
EMBLEMS_BOOT_CARDS = 90
WEAPONS_POOL_SHARDS = 2
WEAPONS_REST_SHARDS = 3
DOCS_ASSETS_SHARD_BYTES = 750 * 1024
LOCAL_DIR_MIN_FILES = 15
COLD_PACK_MIN_ICONS = 20
COLD_PACK_MIN_RATIO = 0.35

SEMANTIC_SKIP = frozenset(
    {
        "assets/icons/dust.webp",
        "assets/icons/coin.webp",
        "assets/icons/glimmer.webp",
        "assets/icons/silver.webp",
    }
)

_IMG_SRC = re.compile(r'<img\b[^>]*\bsrc="([^"]+)"')
_WEAPONS_PACK_IDS = (
    "wpn-boot",
    "wpn-armor",
    "sets",
    *(f"wpn-pool-{i}" for i in range(WEAPONS_POOL_SHARDS)),
    *(f"wpn-rest-{i}" for i in range(WEAPONS_REST_SHARDS)),
)
SHELL_ASSET_SKIP = frozenset({"sw.js", "assets/packs/sw-ver.js"})
_SHELL_EXCLUDE_PREFIXES = ("admin/", "rotation/")


def is_shell_asset(rel: str) -> bool:
    """判断站点相对路径是否属于 SW 壳资源表管理的非管理端 JS/CSS。"""
    return (
        rel.endswith((".js", ".css"))
        and rel not in SHELL_ASSET_SKIP
        and not rel.startswith(_SHELL_EXCLUDE_PREFIXES)
    )


def bucket(key: str, n: int) -> int:
    """稳定哈希分桶：同一图标跨构建固定落在同一个分片，减小增量 diff。"""
    return int(hashlib.md5(key.encode("utf-8")).hexdigest()[:8], 16) % n


def encode_pack(entries: list[tuple[str, bytes]]) -> bytes:
    """把 [(rel_path, raw_bytes), ...] 编成确定性 SSIP v1 二进制包。"""
    ordered = sorted(entries, key=lambda kv: kv[0])
    header = json.dumps(
        [[k, len(raw)] for k, raw in ordered],
        ensure_ascii=False,
        separators=(",", ":"),
    ).encode("utf-8")
    parts = [MAGIC, struct.pack("<I", len(header)), header]
    parts.extend(raw for _, raw in ordered)
    return b"".join(parts)


def decode_pack(blob: bytes) -> dict[str, bytes]:
    """解包 SSIP v1 二进制，校验头与截断边界。"""
    if len(blob) < 8 or blob[:4] != MAGIC:
        raise ValueError("invalid SSIP magic")
    (hlen,) = struct.unpack("<I", blob[4:8])
    if 8 + hlen > len(blob):
        raise ValueError("truncated SSIP header")
    entries = json.loads(blob[8 : 8 + hlen].decode("utf-8"))
    off = 8 + hlen
    out: dict[str, bytes] = {}
    for key, length in entries:
        if length < 0 or off + length > len(blob):
            raise ValueError(f"truncated SSIP entry: {key}")
        out[key] = blob[off : off + length]
        off += length
    if off != len(blob):
        raise ValueError("trailing bytes in SSIP pack")
    return out


def pack_version(blob: bytes) -> str:
    return hashlib.md5(blob).hexdigest()[:8]


def _icon_rel(stem: str) -> str:
    return f"assets/icons/{stem}.webp"


def _norm_site_rel(base_dir: Path, src: str, site_root: Path) -> str | None:
    if not src or src.startswith(("http://", "https://", "data:", "blob:", "//")):
        return None
    clean = src.split("?", 1)[0].split("#", 1)[0]
    if not clean:
        return None
    resolved = (base_dir / clean).resolve()
    try:
        rel = resolved.relative_to(site_root).as_posix()
    except ValueError:
        return None
    if not resolved.is_file():
        return None
    return rel


def weapons_partition(
    index_obj: dict, pool_obj: dict, site_dir: str | Path
) -> dict[str, list[str]]:
    """计算装备库 8 个图标包的精确无重复分区 {pack_id: sorted([rel_path, ...])}。

    依赖仅限于 weapons 的 index/pool 载荷与盘上图标文件，不依赖其它页面，
    供 build-weapons.py（写入页壳版本号）与 build-icon-packs.py（写出 .bin）共用。
    """
    site_root = Path(site_dir).resolve()
    claimed: set[str] = set()
    packs: dict[str, list[str]] = {pid: [] for pid in _WEAPONS_PACK_IDS}

    def claim(pid: str, rel: str | None) -> None:
        if not rel or rel in claimed or rel in SEMANTIC_SKIP:
            return
        if not (site_root / rel).is_file():
            return
        claimed.add(rel)
        packs[pid].append(rel)

    vocab = index_obj.get("v") or {}
    for wm in vocab.get("wm") or ():
        if wm:
            claim("wpn-boot", _icon_rel(wm))
    for v in (vocab.get("el") or {}).values():
        if len(v) > 2 and v[2]:
            claim("wpn-boot", _icon_rel(v[2]))
    for v in (vocab.get("br") or {}).values():
        if len(v) > 1 and v[1]:
            claim("wpn-boot", _icon_rel(v[1]))
    for v in (vocab.get("o") or {}).values():
        if isinstance(v, str) and v:
            claim("wpn-boot", _icon_rel(v))

    w_rows = index_obj.get("w") or ()
    reps = [r for i, r in enumerate(w_rows) if len(r) > 15 and r[15] == i]
    for r in reps[:WEAPONS_BOOT_CARDS]:
        if r[10]:
            claim("wpn-boot", _icon_rel(r[10]))

    for r in index_obj.get("a") or ():
        if len(r) > 5 and r[5]:
            claim("wpn-armor", _icon_rel(r[5]))

    weapons_dir = site_root / "weapons"
    for r in index_obj.get("t") or ():
        for eff in r[7] if len(r) > 7 else ():
            if len(eff) > 2 and eff[2]:
                claim("sets", _norm_site_rel(weapons_dir, eff[2], site_root))
    sets_dir = site_root / "armor-sets" / "icons"
    if sets_dir.is_dir():
        for p in sorted(sets_dir.glob("*.png")):
            claim("sets", p.relative_to(site_root).as_posix())

    for p in pool_obj.get("p") or ():
        if len(p) > 2 and p[2]:
            rel = _icon_rel(p[2])
            claim(f"wpn-pool-{bucket(rel, WEAPONS_POOL_SHARDS)}", rel)
    for m in pool_obj.get("am") or ():
        if len(m) > 1 and m[1]:
            rel = _icon_rel(m[1])
            claim(f"wpn-pool-{bucket(rel, WEAPONS_POOL_SHARDS)}", rel)

    for r in w_rows:
        if len(r) > 10 and r[10]:
            rel = _icon_rel(r[10])
            claim(f"wpn-rest-{bucket(rel, WEAPONS_REST_SHARDS)}", rel)

    return {pid: sorted(rels) for pid, rels in packs.items() if rels}


def build_pack_bytes(rel_paths: list[str], site_dir: str | Path) -> bytes:
    site_root = Path(site_dir).resolve()
    entries = [(rel, (site_root / rel).read_bytes()) for rel in sorted(rel_paths)]
    return encode_pack(entries)


def weapons_pack_versions(
    index_obj: dict, pool_obj: dict, site_dir: str | Path
) -> dict[str, str]:
    """供 build-weapons.py 直接算出装备库各包的内容版本号（8 位 md5）。"""
    part = weapons_partition(index_obj, pool_obj, site_dir)
    return {
        pid: pack_version(build_pack_bytes(rels, site_dir))
        for pid, rels in part.items()
    }


def _scan_html_icons(site_root: Path) -> tuple[set[str], set[str], set[str], set[str]]:
    """扫描全站 HTML、RecPack 与词表引用的图标：
    返回 (首页与配装用 assets/icons, 填表词表用 assets/icons, 其它页用 assets/icons, 全部本地目录图标)。"""
    builds_assets: set[str] = set()
    picker_assets: set[str] = set()
    other_assets: set[str] = set()
    local_icons: set[str] = set()

    for html in sorted(site_root.rglob("*.html")):
        rel_html = html.relative_to(site_root).as_posix()
        is_builds_or_home = rel_html == "index.html" or rel_html.startswith("builds/")
        txt = html.read_text(encoding="utf-8", errors="ignore")
        for src in _IMG_SRC.findall(txt):
            rel = _norm_site_rel(html.parent, src, site_root)
            if not rel or rel in SEMANTIC_SKIP:
                continue
            if not rel.endswith((".webp", ".png")):
                continue
            if rel.startswith("assets/icons/"):
                if is_builds_or_home:
                    builds_assets.add(rel)
                else:
                    other_assets.add(rel)
            else:
                local_icons.add(rel)

    rota_js = site_root / "assets" / "rota.js"
    if rota_js.is_file():
        rota_txt = rota_js.read_text(encoding="utf-8", errors="ignore")
        for m in re.findall(r"['\"]([0-9a-f]{10})['\"]", rota_txt):
            cand = site_root / "rotation" / "icons" / f"{m}.webp"
            if cand.is_file():
                local_icons.add(f"rotation/icons/{m}.webp")
        for m in re.findall(
            r"['\"]((?:(?:\.\./)?[a-z0-9-]+/)?icons/[0-9a-f]{10}\.webp)['\"]", rota_txt
        ):
            rel = _norm_site_rel(site_root / "rotation", m, site_root)
            if rel:
                local_icons.add(rel)

    home_html = site_root / "index.html"
    if home_html.is_file():
        home_txt = home_html.read_text(encoding="utf-8", errors="ignore")
        for attr in re.findall(r'data-icons="([^"]+)"', home_txt):
            for h in re.findall(r"[0-9a-f]{10}", attr):
                cand = site_root / "rotation" / "icons" / f"{h}.webp"
                if cand.is_file():
                    local_icons.add(f"rotation/icons/{h}.webp")

    def _add_build_icon(raw_src: str) -> None:
        if not isinstance(raw_src, str) or not raw_src:
            return
        rel = _norm_site_rel(site_root, raw_src, site_root)
        if not rel or rel in SEMANTIC_SKIP or not rel.endswith((".webp", ".png")):
            return
        if rel.startswith("assets/icons/"):
            builds_assets.add(rel)
        else:
            local_icons.add(rel)

    cat_json = site_root.parent / "data" / "index" / "builds-catalog.json"
    cat_gz = site_root / "builds" / "catalog.json.gz"
    cat_obj = None
    if cat_json.is_file():
        cat_obj = json.loads(cat_json.read_text(encoding="utf-8"))
    elif cat_gz.is_file():
        cat_obj = json.loads(gzip.decompress(cat_gz.read_bytes()).decode("utf-8"))
    if cat_obj:
        for ic in cat_obj.get("icons") or ():
            _add_build_icon(ic)

    shards_dir = site_root / "builds" / "shards"
    if shards_dir.is_dir():
        for shard_gz in sorted(shards_dir.glob("*.json.gz")):
            shard_obj = json.loads(gzip.decompress(shard_gz.read_bytes()).decode("utf-8"))
            for entry in (shard_obj.get("pool") or {}).values():
                if len(entry) > 4:
                    _add_build_icon(entry[4])
            for ic in (shard_obj.get("moves") or {}).values():
                _add_build_icon(ic)
            for ic in (shard_obj.get("arts") or {}).values():
                _add_build_icon(ic)

    vocab_gz = site_root / "builds" / "vocab.json.gz"
    if vocab_gz.is_file():
        vocab_obj = json.loads(gzip.decompress(vocab_gz.read_bytes()).decode("utf-8"))
        for rows in (vocab_obj.get("lists") or {}).values():
            for row in rows:
                if len(row) > 3 and isinstance(row[3], str) and row[3]:
                    rel = _norm_site_rel(site_root, row[3], site_root)
                    if not rel or rel in SEMANTIC_SKIP:
                        continue
                    if rel.startswith("assets/icons/"):
                        picker_assets.add(rel)
                    else:
                        local_icons.add(rel)

    rec_dir = site_root / "assets" / "rec"
    if rec_dir.is_dir():
        for rec_gz in sorted(rec_dir.glob("*.json.gz")):
            rec_obj = json.loads(gzip.decompress(rec_gz.read_bytes()).decode("utf-8"))
            for entry in rec_obj.get("icons") or ():
                raw_src = entry[0] if isinstance(entry, list) else entry
                if not isinstance(raw_src, str) or not raw_src:
                    continue
                rel = _norm_site_rel(site_root, raw_src, site_root)
                if not rel or rel in SEMANTIC_SKIP or not rel.endswith((".webp", ".png")):
                    continue
                if rel.startswith("assets/icons/"):
                    other_assets.add(rel)
                else:
                    local_icons.add(rel)

    calc_dir = site_root / "calc"
    for name in ("dr.json.gz", "wd.json.gz"):
        calc_gz = calc_dir / name
        if not calc_gz.is_file():
            continue
        calc_obj = json.loads(gzip.decompress(calc_gz.read_bytes()).decode("utf-8"))
        for src in calc_obj.get("sources") or ():
            raw_icon = src.get("icon") if isinstance(src, dict) else None
            if not isinstance(raw_icon, str) or not raw_icon:
                continue
            rel = _norm_site_rel(site_root, raw_icon, site_root)
            if not rel or rel in SEMANTIC_SKIP or not rel.endswith((".webp", ".png")):
                continue
            if rel.startswith("assets/icons/"):
                other_assets.add(rel)
            else:
                local_icons.add(rel)

    return builds_assets, picker_assets, other_assets, local_icons


def _emblem_icons(site_root: Path) -> tuple[list[str], list[str]]:
    """读取 emblems/data.json.gz 中引用的本地名片图，按首屏批次与余量分两组。"""
    em_gz = site_root / "emblems" / "data.json.gz"
    if not em_gz.is_file():
        return [], []
    em_obj = json.loads(gzip.decompress(em_gz.read_bytes()).decode("utf-8"))
    boot: list[str] = []
    rest: list[str] = []
    seen: set[str] = set()
    for idx, row in enumerate(em_obj.get("items") or ()):
        if not isinstance(row, list) or len(row) <= 6 or not isinstance(row[6], str):
            continue
        rel = _norm_site_rel(site_root, f"emblems/icons/{row[6]}", site_root)
        if not rel or rel in seen:
            continue
        seen.add(rel)
        if idx < EMBLEMS_BOOT_CARDS:
            boot.append(rel)
        else:
            rest.append(rel)
    return boot, rest


def site_partition(
    index_obj: dict, pool_obj: dict, site_dir: str | Path
) -> tuple[dict[str, list[str]], dict[str, str]]:
    """全站零重复图标分区。

    返回 (packs, dir_map)：
      - packs: {pack_id: sorted([rel_path, ...])}
      - dir_map: {dir_prefix_with_slash: pack_id}，目录内全部引用图标均归属同一包时
        可由前缀直接映射，大幅压缩 SW 清单体积。
    """
    site_root = Path(site_dir).resolve()
    packs = weapons_partition(index_obj, pool_obj, site_root)
    claimed = {rel for rels in packs.values() for rel in rels}

    builds_assets, picker_assets, other_assets, local_icons = _scan_html_icons(site_root)

    builds_only = sorted(builds_assets - claimed)
    if builds_only:
        packs["builds-core"] = builds_only
        claimed.update(builds_only)

    picker_only = sorted(picker_assets - claimed)
    if picker_only:
        packs["builds-picker"] = picker_only
        claimed.update(picker_only)

    docs_only = sorted(other_assets - claimed)
    if docs_only:
        total_b = sum((site_root / rel).stat().st_size for rel in docs_only)
        n_shards = max(
            1, (total_b + DOCS_ASSETS_SHARD_BYTES - 1) // DOCS_ASSETS_SHARD_BYTES
        )
        if n_shards == 1:
            packs["docs-assets"] = docs_only
        else:
            buckets: dict[int, list[str]] = collections.defaultdict(list)
            for rel in docs_only:
                buckets[bucket(rel, n_shards)].append(rel)
            for idx in sorted(buckets):
                packs[f"docs-assets-{idx}"] = sorted(buckets[idx])
        claimed.update(docs_only)

    by_dir: dict[str, list[str]] = collections.defaultdict(list)
    for rel in sorted(local_icons - claimed):
        parent = os.path.dirname(rel)
        by_dir[parent].append(rel)

    dir_map: dict[str, str] = {}
    if "sets" in packs:
        dir_map["armor-sets/icons/"] = "sets"

    misc: list[str] = []
    for parent, rels in sorted(by_dir.items()):
        if len(rels) >= LOCAL_DIR_MIN_FILES and parent:
            slug = parent.removesuffix("/icons").replace("/", "-")
            pid = f"local-{slug}"
            packs[pid] = sorted(rels)
            dir_map[parent + "/"] = pid
            claimed.update(rels)
        else:
            misc.extend(rels)

    misc = sorted(set(misc) - claimed)
    if misc:
        packs["site-misc"] = misc
        claimed.update(misc)

    em_boot, em_rest = _emblem_icons(site_root)
    em_boot_only = sorted(set(em_boot) - claimed)
    if em_boot_only:
        packs["emblems-boot"] = em_boot_only
        claimed.update(em_boot_only)
    em_rest_only = sorted(set(em_rest) - claimed)
    if em_rest_only:
        total_b = sum((site_root / rel).stat().st_size for rel in em_rest_only)
        n_shards = max(
            1, (total_b + DOCS_ASSETS_SHARD_BYTES - 1) // DOCS_ASSETS_SHARD_BYTES
        )
        if n_shards == 1:
            packs["emblems-0"] = em_rest_only
        else:
            em_buckets: dict[int, list[str]] = collections.defaultdict(list)
            for rel in em_rest_only:
                em_buckets[bucket(rel, n_shards)].append(rel)
            for idx in sorted(em_buckets):
                packs[f"emblems-{idx}"] = sorted(em_buckets[idx])
        claimed.update(em_rest_only)

    return packs, dir_map


def _page_key(rel_html: str) -> str:
    """将站内 HTML 相对路径归一化为 SW referrer 匹配的目录键（""、"dps-ranking/" 等）。"""
    if rel_html == "index.html":
        return ""
    if rel_html.endswith("/index.html"):
        return rel_html[: -len("index.html")]
    return rel_html


def page_cold_packs(
    packs: dict[str, list[str]], site_dir: str | Path
) -> dict[str, list[str]]:
    """计算每个页面允许 SW 在冷态直接拉取整包的 pack_id 白名单。

    只在单页命中某包的图标数 >= COLD_PACK_MIN_ICONS 或有效字节占比 >= COLD_PACK_MIN_RATIO
    时放行整包冷拉；其余稀疏命中页面（如攻略页、首页、单套配装页）走单图直出，
    避免 1–3 张图标拖下 800–966 KB 跨区大包。
    """
    site_root = Path(site_dir).resolve()
    rel_to_pack: dict[str, str] = {}
    file_sizes: dict[str, int] = {}
    pack_sizes: dict[str, int] = {}
    for pid, rels in packs.items():
        total = 0
        for rel in rels:
            rel_to_pack[rel] = pid
            sz = (site_root / rel).stat().st_size
            file_sizes[rel] = sz
            total += sz
        pack_sizes[pid] = total

    page_icons: dict[str, set[str]] = collections.defaultdict(set)

    def _add(pkey: str, raw_src: str, base_dir: Path) -> None:
        if not isinstance(raw_src, str) or not raw_src:
            return
        rel = _norm_site_rel(base_dir, raw_src, site_root)
        if rel and rel in rel_to_pack:
            page_icons[pkey].add(rel)

    rec_page_re = re.compile(r'data-rec-page="([^"]+)"')
    for html in sorted(site_root.rglob("*.html")):
        rel_html = html.relative_to(site_root).as_posix()
        pkey = _page_key(rel_html)
        txt = html.read_text(encoding="utf-8", errors="ignore")
        for src in _IMG_SRC.findall(txt):
            _add(pkey, src, html.parent)
        m_rec = rec_page_re.search(txt)
        if m_rec:
            rec_gz = site_root / "assets" / "rec" / f"{m_rec.group(1)}.json.gz"
            if rec_gz.is_file():
                rec_obj = json.loads(
                    gzip.decompress(rec_gz.read_bytes()).decode("utf-8")
                )
                for entry in rec_obj.get("icons") or ():
                    raw_src = entry[0] if isinstance(entry, list) else entry
                    _add(pkey, raw_src, site_root)

    cat_json = site_root.parent / "data" / "index" / "builds-catalog.json"
    cat_gz = site_root / "builds" / "catalog.json.gz"
    cat_obj = None
    if cat_json.is_file():
        cat_obj = json.loads(cat_json.read_text(encoding="utf-8"))
    elif cat_gz.is_file():
        cat_obj = json.loads(gzip.decompress(cat_gz.read_bytes()).decode("utf-8"))
    if cat_obj:
        for ic in cat_obj.get("icons") or ():
            _add("builds/", ic, site_root)
            _add("builds/sets/", ic, site_root)

    vocab_gz = site_root / "builds" / "vocab.json.gz"
    if vocab_gz.is_file():
        vocab_obj = json.loads(gzip.decompress(vocab_gz.read_bytes()).decode("utf-8"))
        for rows in (vocab_obj.get("lists") or {}).values():
            for row in rows:
                if len(row) > 3 and isinstance(row[3], str) and row[3]:
                    _add("builds/new/", row[3], site_root)
                    _add("builds/new/set/", row[3], site_root)

    rota_js = site_root / "assets" / "rota.js"
    if rota_js.is_file():
        rota_txt = rota_js.read_text(encoding="utf-8", errors="ignore")
        for h in re.findall(r"['\"]([0-9a-f]{10})['\"]", rota_txt):
            _add("rotation/", f"rotation/icons/{h}.webp", site_root)
        for m in re.findall(
            r"['\"]((?:(?:\.\./)?[a-z0-9-]+/)?icons/[0-9a-f]{10}\.webp)['\"]", rota_txt
        ):
            _add("rotation/", m, site_root / "rotation")

    calc_dir = site_root / "calc"
    for name in ("dr.json.gz", "wd.json.gz"):
        calc_gz = calc_dir / name
        if not calc_gz.is_file():
            continue
        calc_obj = json.loads(gzip.decompress(calc_gz.read_bytes()).decode("utf-8"))
        for src in calc_obj.get("sources") or ():
            raw_icon = src.get("icon") if isinstance(src, dict) else None
            if isinstance(raw_icon, str) and raw_icon:
                _add("calc/", raw_icon, site_root)

    em_boot, em_rest = _emblem_icons(site_root)
    for rel in em_boot:
        _add("emblems/", rel, site_root)
    for rel in em_rest:
        _add("emblems/", rel, site_root)

    allow: dict[str, list[str]] = {}
    for pkey, rels in sorted(page_icons.items()):
        by_pack: dict[str, list[str]] = collections.defaultdict(list)
        for rel in rels:
            by_pack[rel_to_pack[rel]].append(rel)
        chosen: list[str] = []
        for pid, prs in sorted(by_pack.items()):
            pb = pack_sizes.get(pid, 0)
            if pb <= 0:
                continue
            used = sum(file_sizes[r] for r in prs)
            if len(prs) >= COLD_PACK_MIN_ICONS or (used / pb) >= COLD_PACK_MIN_RATIO:
                chosen.append(pid)
        if chosen:
            allow[pkey] = chosen
    return allow


def shell_asset_versions(site_dir: str | Path) -> dict[str, str]:
    """计算全站静态非管理 JS/CSS 的内容哈希表 {rel_path: 8 位 md5}。"""
    site_root = Path(site_dir).resolve()
    out: dict[str, str] = {}
    for p in sorted(site_root.rglob("*")):
        if not p.is_file():
            continue
        rel = p.relative_to(site_root).as_posix()
        if not is_shell_asset(rel):
            continue
        out[rel] = pack_version(p.read_bytes())
    return out


def build_manifest(
    packs: dict[str, list[str]],
    versions: dict[str, str],
    dir_map: dict[str, str],
    page_packs: dict[str, list[str]] | None = None,
    shell_assets: dict[str, str] | None = None,
    data_ver: str = "",
) -> dict:
    """生成给 Service Worker 使用的紧凑清单（dir 前缀 + assets/icons stem 列表 + misc 列表 + 冷拉白名单 + 壳资源哈希表）。"""
    assets_files: dict[str, list[str]] = {}
    misc_files: dict[str, list[str]] = {}

    for pid, rels in sorted(packs.items()):
        stems: list[str] = []
        others: list[str] = []
        for rel in rels:
            parent_dir = os.path.dirname(rel)
            if parent_dir and dir_map.get(parent_dir + "/") == pid:
                continue
            if rel.startswith("assets/icons/") and rel.endswith(".webp"):
                stems.append(rel[len("assets/icons/") : -len(".webp")])
            else:
                others.append(rel)
        if stems:
            assets_files[pid] = stems
        if others:
            misc_files[pid] = others

    norm_pages = {
        k: sorted(v) for k, v in sorted((page_packs or {}).items()) if v
    }
    norm_shell = {
        k: v for k, v in sorted((shell_assets or {}).items()) if k and v
    }
    ver_parts = [f"{pid}:{versions[pid]}" for pid in sorted(versions)]
    if norm_pages:
        ver_parts.append(
            "p:" + json.dumps(norm_pages, ensure_ascii=False, separators=(",", ":"))
        )
    if norm_shell:
        ver_parts.append(
            "s:" + json.dumps(norm_shell, ensure_ascii=False, separators=(",", ":"))
        )
    if data_ver:
        ver_parts.append("d:" + data_ver)
    ver = hashlib.md5("|".join(ver_parts).encode("utf-8")).hexdigest()[:10]
    out: dict = {
        "ver": ver,
        "packs": {pid: versions[pid] for pid in sorted(versions)},
        "dirs": dict(sorted(dir_map.items())),
        "a": assets_files,
        "m": misc_files,
    }
    if norm_pages:
        out["p"] = norm_pages
    if norm_shell:
        out["s"] = norm_shell
    return out
