#!/usr/bin/env python3
"""生成全站无重复二进制图标包（site/assets/packs/*.bin）与 Service Worker 清单。

用法：python3 tools/build-icon-packs.py
"""

from __future__ import annotations

import argparse
import gzip
import json
import sys
from pathlib import Path

import iconpacks
import shell


def write_if_changed(path: Path, data: bytes) -> bool:
    if path.is_file() and path.read_bytes() == data:
        return False
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return True


def build(site_dir: str | Path = shell.SITE) -> dict:
    site_root = Path(site_dir).resolve()
    wpn_dir = site_root / "weapons"
    index_obj = json.loads(
        gzip.decompress((wpn_dir / "index.json.gz").read_bytes()).decode("utf-8")
    )
    pool_obj = json.loads(
        gzip.decompress((wpn_dir / "pool.json.gz").read_bytes()).decode("utf-8")
    )

    packs, dir_map = iconpacks.site_partition(index_obj, pool_obj, site_root)
    out_dir = site_root / "assets" / "packs"
    out_dir.mkdir(parents=True, exist_ok=True)

    versions: dict[str, str] = {}
    written = 0
    total_bytes = 0
    total_icons = 0
    live_bins: set[str] = set()

    for pid, rels in sorted(packs.items()):
        blob = iconpacks.build_pack_bytes(rels, site_root)
        ver = iconpacks.pack_version(blob)
        versions[pid] = ver
        fname = f"{pid}.bin"
        live_bins.add(fname)
        if write_if_changed(out_dir / fname, blob):
            written += 1
        total_bytes += len(blob)
        total_icons += len(rels)

    # 清理不再存在的旧包，避免远端与 git 残留孤儿 .bin
    removed = 0
    for stale in sorted(out_dir.glob("*.bin")):
        if stale.name not in live_bins:
            stale.unlink()
            removed += 1

    page_packs = iconpacks.page_cold_packs(packs, site_root)
    manifest = iconpacks.build_manifest(packs, versions, dir_map, page_packs)
    manifest_raw = json.dumps(
        manifest, ensure_ascii=False, separators=(",", ":")
    ).encode("utf-8")
    manifest_gz = gzip.compress(manifest_raw, compresslevel=9, mtime=0)
    write_if_changed(out_dir / "index.json.gz", manifest_gz)

    sw_ver_js = ('self.SS_PACK_VER = "%s";\n' % manifest["ver"]).encode("utf-8")
    write_if_changed(out_dir / "sw-ver.js", sw_ver_js)

    return {
        "packs": len(packs),
        "icons": total_icons,
        "bytes": total_bytes,
        "manifest_gz": len(manifest_gz),
        "written": written,
        "removed": removed,
        "ver": manifest["ver"],
    }


def main() -> int:
    argparse.ArgumentParser(description=__doc__, allow_abbrev=False).parse_args()
    stats = build()
    extra = f"，更新 {stats['written']} 包" if stats["written"] else "（全量命中未改）"
    if stats["removed"]:
        extra += f"，清理 {stats['removed']} 旧包"
    print(
        "assets/packs —— %d 包，%d 张图，%.2f MB（清单 %.1f KB gz，ver %s）%s"
        % (
            stats["packs"],
            stats["icons"],
            stats["bytes"] / 1024 / 1024,
            stats["manifest_gz"] / 1024,
            stats["ver"],
            extra,
        )
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
