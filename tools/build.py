#!/usr/bin/env python3
"""资料页、军械库、首页、搜索、词表与三道闸门。

用法：python3 tools/build.py [--force | --all | --normalize-only]
产物图：源稿 + 生成器 + facts 的内容哈希变了才渲染；Facts 只构造一次。
无改动时只哈希、不拉起生成器。闸门只在有产物写出之后跑。
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import hashlib
import importlib.util
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path
from types import ModuleType

import io_util


ROOT = Path(__file__).resolve().parent.parent
_REAL_ROOT = ROOT
_TOOL_MODS: dict[str, ModuleType] = {}


def _tool_mod(filename: str) -> ModuleType:
    mod = _TOOL_MODS.get(filename)
    if mod is None:
        name = "starside_meta_" + filename.replace(".py", "").replace("-", "_")
        spec = importlib.util.spec_from_file_location(name, _REAL_ROOT / "tools" / filename)
        assert spec is not None and spec.loader is not None
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        _TOOL_MODS[filename] = mod
    return mod


def _rel_to_root(path: str | Path) -> str:
    p = Path(path).resolve()
    for base in (Path(ROOT).resolve(), _REAL_ROOT):
        try:
            return p.relative_to(base).as_posix()
        except ValueError:
            pass
    raise ValueError("path outside repo root: %s" % path)


def builds_bundle_rels() -> tuple[str, ...]:
    mod = _tool_mod("convert-build.py")
    view_srcs: tuple[str, ...] = getattr(mod, "VIEW_BUNDLE_SRCS")
    return tuple(f"site/{rel}" for rel in view_srcs)


def terms_copy_rels() -> tuple[str, ...]:
    mod = _tool_mod("build-terms.py")
    copies: list[tuple[str, str]] = getattr(mod, "COPIES")
    return tuple(_rel_to_root(src) for src, _dst in copies)


def _git_dir(root: Path) -> Path:
    dot_git = root / ".git"
    if dot_git.is_file():
        lines = dot_git.read_text(encoding="utf-8").splitlines()
        first = lines[0].strip() if lines else ""
        if first.startswith("gitdir:"):
            target = Path(first[len("gitdir:") :].strip())
            return target if target.is_absolute() else (root / target).resolve()
    return dot_git


def stamp_path() -> Path:
    return _git_dir(Path(ROOT)) / "starside-build.json"


SHARED = (
    "tools/io_util.py",
    "tools/markup.py",
    "tools/shell.py",
    "tools/editorial.py",
    "tools/raid.py",
    "tools/recpack.py",
    "tools/rows.py",
    "tools/resolve.py",
    "tools/authored.py",
    "tools/render.py",
    "tools/pagedex.py",
    "tools/editmap.py",
    "tools/facts.py",
    "tools/icons.py",
)
ORCH = "tools/build.py"

CORE_FACTS = (
    "data/catalog/items.json",
    "data/catalog/perks.json",
    "data/catalog/traits.json",
    "data/catalog/stats.json",
    "data/authored/entities.json",
    "data/authored/aliases.json",
)
SET_FACTS = (
    "data/catalog/sets.json",
    "data/authored/mechanics/armor-sets.json",
)
LOOKUP_FACTS = (
    "data/catalog/lookup/plug-sets.json",
    "data/catalog/lookup/socket-types.json",
    "data/catalog/lookup/stat-groups.json",
)

PAGE_AUTHORED_DEPS: dict[str, tuple[str, ...]] = {
    "weapon-perks": (
        "data/authored/mechanics/weapon-perks.json",
        "data/authored/mechanics/abilities.json",
        "data/authored/armory/frame-stats.json",
        "data/authored/armory/weapon-meta.json",
    ),
    "armor-mods": ("data/authored/mechanics/armor-mods.json",),
    "armor-sets": ("data/authored/mechanics/armor-sets.json",),
    "artifact-mods": ("data/authored/mechanics/artifacts.json",),
    "exotic-weapon": (
        "data/authored/mechanics/exotics.json",
        "data/authored/mechanics/weapon-perks.json",
        "data/authored/reviews/lgpig.json",
        "data/authored/armory/weapon-meta.json",
    ),
    "exotic-armor": (
        "data/authored/mechanics/exotics.json",
        "data/authored/mechanics/weapon-perks.json",
        "data/authored/reviews/lgpig.json",
        "data/authored/armory/weapon-meta.json",
    ),
    "exotic-weapons": (
        "data/authored/mechanics/exotics.json",
        "data/authored/mechanics/weapon-perks.json",
        "data/authored/reviews/lgpig.json",
        "data/authored/armory/weapon-meta.json",
    ),
    "exotic-armors": (
        "data/authored/mechanics/exotics.json",
        "data/authored/mechanics/weapon-perks.json",
        "data/authored/reviews/lgpig.json",
        "data/authored/armory/weapon-meta.json",
    ),
    "farming-sets": (
        "data/authored/mechanics/armor-sets.json",
        "data/authored/reviews/lgpig.json",
    ),
    "shopping-primary": (
        "data/authored/reviews/aegis.json",
        "data/authored/reviews/lgpig.json",
        "data/authored/armory/weapon-meta.json",
    ),
    "shopping-special": (
        "data/authored/reviews/aegis.json",
        "data/authored/reviews/lgpig.json",
        "data/authored/armory/weapon-meta.json",
    ),
    "shopping-heavy": (
        "data/authored/reviews/aegis.json",
        "data/authored/reviews/lgpig.json",
        "data/authored/armory/weapon-meta.json",
    ),
    "shopping-other": (
        "data/authored/reviews/aegis.json",
        "data/authored/reviews/lgpig.json",
        "data/authored/armory/weapon-meta.json",
    ),
    "legendary-primary": (
        "data/authored/reviews/lgpig.json",
        "data/authored/reviews/aegis.json",
        "data/authored/armory/weapon-meta.json",
    ),
    "legendary-special": (
        "data/authored/reviews/lgpig.json",
        "data/authored/reviews/aegis.json",
        "data/authored/armory/weapon-meta.json",
    ),
    "legendary-heavy": (
        "data/authored/reviews/lgpig.json",
        "data/authored/reviews/aegis.json",
        "data/authored/armory/weapon-meta.json",
    ),
    "arc": ("data/authored/mechanics/abilities.json",),
    "solar": ("data/authored/mechanics/abilities.json",),
    "void": ("data/authored/mechanics/abilities.json",),
    "stasis": ("data/authored/mechanics/abilities.json",),
    "strand": ("data/authored/mechanics/abilities.json",),
    "prismatic": ("data/authored/mechanics/abilities.json",),
    "class-abilities": ("data/authored/mechanics/abilities.json",),
}


def authored_all() -> list[Path]:
    d = ROOT / "data" / "authored"
    return sorted(d.rglob("*.json")) if d.is_dir() else []


def digest_files(
    paths,
    cache: dict[str, bytes] | None = None,
    extra: str = "",
    stat_cache: dict[str, list] | None = None,
    next_stat: dict[str, list] | None = None,
) -> str:
    """路径集合 + 各自字节 → sha1。输入文件必须存在，缺失当场抛 FileNotFoundError。"""
    h = hashlib.sha1()
    if extra:
        h.update(extra.encode())
        h.update(b"\0")
    root_path = Path(ROOT)
    root_prefix = root_path.as_posix().rstrip("/") + "/"
    for raw in sorted({str(p) for p in paths}):
        entry = None if cache is None else cache.get(raw)
        if entry is None:
            if raw.startswith(root_prefix):
                rel = raw[len(root_prefix) :]
            else:
                p = Path(raw)
                rel = p.as_posix()
                try:
                    rel = p.resolve().relative_to(root_path).as_posix()
                except (ValueError, OSError):
                    pass
            st = os.stat(raw)
            sig = [st.st_mtime_ns, st.st_size]
            prev = stat_cache.get(rel) if stat_cache is not None else None
            if prev is not None and len(prev) == 3 and prev[0] == sig[0] and prev[1] == sig[1]:
                entry = bytes.fromhex(prev[2])
            else:
                fh = hashlib.sha1()
                fh.update(rel.encode())
                fh.update(b"\0")
                with open(raw, "rb") as f:
                    fh.update(f.read())
                entry = fh.digest()
            if next_stat is not None:
                next_stat[rel] = [sig[0], sig[1], entry.hex()]
            if cache is not None:
                cache[raw] = entry
        h.update(entry)
    return h.hexdigest()


def facts_groups() -> tuple[list[Path], list[Path], list[Path]]:
    core = [ROOT / r for r in CORE_FACTS if (ROOT / r).is_file()]
    sets = [ROOT / r for r in SET_FACTS if (ROOT / r).is_file()]
    lookup = [ROOT / r for r in LOOKUP_FACTS if (ROOT / r).is_file()]
    return core, sets, lookup


def source_files() -> list[Path]:
    out = []
    for sub in ("docs", "keys"):
        out.extend(sorted((ROOT / "references" / sub).glob("*.md")))
    builds = ROOT / "references" / "builds"
    if builds.is_dir():
        out.extend(sorted(builds.glob("*/*.json")))
    return out


def load_stamp() -> dict:
    try:
        return json.loads(stamp_path().read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}


def save_stamp(stamp: dict) -> None:
    io_util.atomic_write(stamp_path(), json.dumps(stamp, indent=0, sort_keys=True) + "\n")


def load_tool(filename: str):
    name = "starside_" + filename.replace(".py", "").replace("-", "_")
    spec = importlib.util.spec_from_file_location(name, Path(ROOT) / "tools" / filename)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def invoke(mod, extra_args: tuple[str, ...] = ()) -> None:
    old = sys.argv
    sys.argv = [str(Path(mod.__file__).resolve()), *extra_args]
    t0 = time.perf_counter()
    try:
        code = mod.main()
    finally:
        sys.argv = old
    name = Path(mod.__file__).resolve().name
    print("  · %-28s %4.1fs" % (name, time.perf_counter() - t0), flush=True)
    if code not in (0, None):
        sys.exit(code)


_DEFAULT_LOAD_TOOL = load_tool
_DEFAULT_INVOKE = invoke


def _run_gates(gates: list[tuple[str, tuple[str, ...]]]) -> None:
    if invoke is not _DEFAULT_INVOKE or load_tool is not _DEFAULT_LOAD_TOOL:
        for name, extra_args in gates:
            invoke(load_tool(name), extra_args)
        return

    def _run_one(item: tuple[str, tuple[str, ...]]) -> tuple[str, int, str, str, float]:
        name, extra_args = item
        t0 = time.perf_counter()
        proc = subprocess.run(
            [sys.executable, str(Path(ROOT) / "tools" / name), *extra_args],
            cwd=ROOT,
            capture_output=True,
            text=True,
        )
        return name, proc.returncode, proc.stdout, proc.stderr, time.perf_counter() - t0

    with ThreadPoolExecutor(max_workers=len(gates)) as pool:
        results = list(pool.map(_run_one, gates))

    first_fail: int | None = None
    for name, code, out, err, dt in results:
        if out:
            sys.stdout.write(out)
            sys.stdout.flush()
        if err:
            sys.stderr.write(err)
            sys.stderr.flush()
        print("  · %-28s %4.1fs" % (name, dt), flush=True)
        if code not in (0, None) and first_fail is None:
            first_fail = code
    if first_fail is not None:
        sys.exit(first_fail)


def _scan_site(site_dir: Path) -> tuple[list[Path], list[Path], list[Path]]:
    import iconpacks

    icon_files: list[Path] = []
    css_files: list[Path] = []
    pack_shell_files: list[Path] = []
    if not site_dir.is_dir():
        return icon_files, css_files, pack_shell_files
    for dirpath, dirnames, filenames in os.walk(site_dir):
        dirnames.sort()
        rel_dir = os.path.relpath(dirpath, site_dir)
        rel_prefix = "" if rel_dir == "." else rel_dir.replace(os.sep, "/") + "/"
        in_packs = rel_prefix.startswith("packs/") or "/packs/" in rel_prefix
        base = Path(dirpath)
        for name in sorted(filenames):
            if name.endswith((".webp", ".png")):
                if not in_packs:
                    icon_files.append(base / name)
            elif name.endswith((".css", ".js", ".svg")):
                p = base / name
                if name.endswith(".css"):
                    css_files.append(p)
                if iconpacks.is_shell_asset(rel_prefix + name):
                    pack_shell_files.append(p)
    return icon_files, css_files, pack_shell_files


def under(*rel) -> list[Path]:
    return [ROOT / r for r in rel]


_CARD_RE = re.compile(r"^卡片：(.*)$", re.M)
_LINK_RE = re.compile(r"\[[^\]]+\]\((?!http)([^)#?]+/index\.html)\)")
_WHERE_RE = re.compile(r"^路径：(.*)$", re.M)
_LAYOUT_RE = re.compile(r"^版式：(.*)$", re.M)


def doc_refs(src: Path, slug: str, shell_mod=None) -> list[Path]:
    """解析单篇资料源稿的跨页、样式与护甲套装/副本封面依赖。"""
    if shell_mod is None:
        import shell as shell_mod
    src_path = Path(src)
    text = src_path.read_text(encoding="utf-8")
    refs: list[str] = []
    for m in _CARD_RE.finditer(text):
        refs.extend(s.strip() for s in m.group(1).split("、") if s.strip())
    for m in _LINK_RE.finditer(text):
        refs.append(Path(m.group(1)).parent.name)
    seen: dict[Path, None] = {}
    for ref_slug in refs:
        p = shell_mod.source_path(ref_slug)
        if p is not None:
            seen[Path(p)] = None
    wm = _WHERE_RE.search(text)
    where = wm.group(1).strip() if wm else slug
    page_css = Path(ROOT) / "site" / where / "style.css"
    if page_css.is_file():
        seen[page_css] = None
    lm = _LAYOUT_RE.search(text)
    layout = lm.group(1).strip() if lm is not None else ""
    if slug == "farming-sets" or layout == "副本":
        for rel in (
            "data/catalog/sets.json",
            "data/authored/mechanics/armor-sets.json",
            "data/index/armor-sets.json",
            "references/docs/raid-guides.md",
        ):
            extra_p = Path(ROOT) / rel
            if extra_p.is_file():
                seen[extra_p] = None
    if layout == "公告":
        cl_p = Path(ROOT) / "references" / "docs" / "changelog.md"
        if cl_p.is_file():
            seen[cl_p] = None
    return sorted(seen)


def gate_inputs(
    shared: list[Path],
    entity_facts: list[Path],
    sources: list[Path],
    css_files: list[Path],
    rec_gz_files: list[Path],
) -> list[Path]:
    """从三道门禁动态聚合 gates_dirty 监听文件列表。"""
    import check_shell
    import check_terms
    import check_type

    site_rels = (
        set(check_terms.HANDWRITTEN_G1)
        | set(check_shell.SHELL_PARTS)
        | set(check_type.handwritten())
        | {"assets/engine.js"}
    )
    site_files = [
        Path(ROOT) / "site" / rel
        for rel in sorted(site_rels)
        if (Path(ROOT) / "site" / rel).is_file()
    ]
    return (
        under(
            "tools/check_shell.py",
            "tools/deploy.py",
            "tools/check_terms.py",
            "tools/check_type.py",
            "tools/items.py",
            "data/derived/term-items.json",
            "data/derived/term-perks.json",
            "design.md",
        )
        + site_files
        + shared
        + entity_facts
        + sources
        + css_files
        + rec_gz_files
    )


def doc_slugs(shell) -> list[tuple[str, Path]]:
    out = []
    for slug, path in shell.sources():
        if "%s/index.html" % slug in shell.FIXED:
            continue
        out.append((slug, Path(path)))
    return out


def main() -> int:
    t0 = time.perf_counter()
    force = "--force" in sys.argv[1:] or "--all" in sys.argv[1:]
    normalize_only = "--normalize-only" in sys.argv[1:]
    if "--help" in sys.argv[1:]:
        print(__doc__)
        return 0

    stamp = {} if force else load_stamp()
    stat_cache: dict[str, list] = {} if force else (stamp.get("_files") or {})
    next_stat: dict[str, list] = {}
    next_stamp: dict = {"_files": next_stat}
    file_cache: dict[str, bytes] = {}
    ran = False
    executed = 0
    skipped = 0

    def dirty(key: str, paths, *, extra: str = "") -> bool:
        got = digest_files(paths, file_cache, extra=extra, stat_cache=stat_cache, next_stat=next_stat)
        next_stamp[key] = got
        return force or stamp.get(key) != got

    orch = under(ORCH)
    shared = under(*SHARED)
    core_facts, set_facts, lookup_facts = facts_groups()
    all_authored = authored_all()
    entity_facts = sorted(set(core_facts + set_facts + all_authored))
    all_facts = entity_facts + lookup_facts
    sources = source_files()

    if dirty("orch", orch) and not force:
        force = True
        stamp = {}
        stat_cache.clear()

    norm_deps = (
        under("tools/items.py", "data/derived/term-items.json", "data/derived/term-perks.json")
        + shared
        + entity_facts
    )
    if dirty("normalize", sources + norm_deps):
        items = load_tool("items.py")
        t = time.perf_counter()
        items.normalize()
        print("  · %-28s %4.1fs" % ("items.py", time.perf_counter() - t), flush=True)
        ran = True
        executed += 1
        file_cache.clear()
        sources = source_files()
        next_stamp["normalize"] = digest_files(sources + norm_deps, file_cache, next_stat=next_stat)
    else:
        skipped += 1
    if normalize_only:
        # 纠色只能更新已有的成功记录，不能把上次中断的构建标成成功。
        if stamp and ran:
            stat_cache.update(next_stat)
            stamp["_files"] = stat_cache
            stamp["normalize"] = next_stamp["normalize"]
            save_stamp(stamp)
        return 0

    import shell

    pre_icons, _, _ = _scan_site(ROOT / "site")
    icons_by_dir: dict[Path, list[Path]] = {}
    for ip in pre_icons:
        icons_by_dir.setdefault(ip.parent, []).append(ip)
    assets_icons = icons_by_dir.get(ROOT / "site" / "assets" / "icons", [])

    art_dirty = dirty(
        "artifact-mods",
        [
            ROOT / "references" / "keys" / "artifact-mods.md",
            *shared,
            *core_facts,
            *assets_icons,
            *icons_by_dir.get(ROOT / "site" / "artifact-mods" / "icons", []),
            *under("tools/convert-artifact-mods.py"),
            *([ROOT / "data" / "authored" / "mechanics" / "artifacts.json"]
              if (ROOT / "data" / "authored" / "mechanics" / "artifacts.json").is_file()
              else []),
        ],
    )
    sets_dirty = dirty(
        "armor-sets",
        [
            ROOT / "references" / "keys" / "armor-sets.md",
            *shared,
            *core_facts,
            *set_facts,
            *assets_icons,
            *icons_by_dir.get(ROOT / "site" / "armor-sets" / "icons", []),
            *under(
                "tools/convert-armor-sets.py",
                "tools/items.py",
                "data/derived/term-items.json",
                "tools/mods.py",
                "tools/vocab.py",
            ),
        ],
    )

    facts_loaded = False
    started = False

    def generator(filename: str, needs_facts: bool):
        nonlocal started, facts_loaded
        if not started:
            # 生成器原地写产物；中断后即使源稿回退，也必须重新生成。
            stamp_path().unlink(missing_ok=True)
            started = True
        if needs_facts and not facts_loaded:
            import resolve

            resolve.shared()
            facts_loaded = True
        return load_tool(filename)

    def run_step(
        is_dirty: bool,
        filename: str,
        extra_args: tuple[str, ...] = (),
        *,
        needs_facts: bool = False,
    ) -> bool:
        nonlocal ran, executed, skipped
        if not is_dirty:
            skipped += 1
            return False
        invoke(generator(filename, needs_facts), extra_args)
        ran = True
        executed += 1
        return True

    run_step(art_dirty, "convert-artifact-mods.py", needs_facts=True)
    if run_step(sets_dirty, "convert-armor-sets.py", needs_facts=True):
        file_cache.pop(str(ROOT / "data" / "index" / "armor-sets.json"), None)
        stat_cache.pop("data/index/armor-sets.json", None)

    slugs = doc_slugs(shell)
    page_gen = shared + under(
        "tools/convert-doc.py",
        "tools/editorial.py",
        "references/pages/prismatic.json",
        "references/keys/armor-sets.md",
    )
    page_dirty: list[str] = []
    for slug, path in slugs:
        key = "page:%s" % slug
        extra_auth = [ROOT / r for r in PAGE_AUTHORED_DEPS.get(slug, ()) if (ROOT / r).is_file()]
        wm = _WHERE_RE.search(path.read_text(encoding="utf-8"))
        where = wm.group(1).strip() if wm else slug
        page_icon_files = list(icons_by_dir.get(ROOT / "site" / where / "icons", []))
        if where.startswith("raid-guides/"):
            for d in ("raid-guides", "armor-sets", "rotation"):
                page_icon_files.extend(icons_by_dir.get(ROOT / "site" / d / "icons", []))
        if dirty(
            key,
            [
                path,
                *doc_refs(path, slug, shell),
                *page_gen,
                *core_facts,
                *lookup_facts,
                *extra_auth,
                *assets_icons,
                *page_icon_files,
            ],
        ):
            page_dirty.append(slug)

    if page_dirty:
        cdoc = generator("convert-doc.py", needs_facts=True)
        t = time.perf_counter()
        if len(page_dirty) > 3:
            shell.hush_emit(True)
        try:
            for slug in page_dirty:
                cdoc.build(slug)
            cdoc.unbuilt()
        finally:
            shell.hush_emit(False)
        label = "convert-doc.py (%d pages)" % len(page_dirty)
        print("  · %-28s %4.1fs" % (label, time.perf_counter() - t), flush=True)
        ran = True
        executed += 1
    else:
        skipped += 1

    catalog_rel = "data/index/builds-catalog.json"
    builds_catalog_idx = ROOT / catalog_rel
    index_dir = builds_catalog_idx.parent
    build_index_inputs = [p for p in index_dir.glob("*.json") if p != builds_catalog_idx]
    build_index_inputs.extend(index_dir.glob("*/*.json"))
    build_json = sorted((ROOT / "references" / "builds").glob("*/*.json"))
    builds_dirty = dirty(
        "builds",
        build_json
        + build_index_inputs
        + assets_icons
        + icons_by_dir.get(ROOT / "site" / "builds" / "icons", [])
        + under(
            "tools/convert-build.py",
            "tools/vocab.py",
            "tools/dim.py",
            "tools/mods.py",
            "tools/migrate.py",
            "tools/items.py",
            "data/derived/term-items.json",
            "data/derived/term-perks.json",
            "data/derived/mod-variants.json",
            "data/derived/moves.json",
            "data/derived/artifact-icons.json",
            *builds_bundle_rels(),
        )
        + shared
        + all_facts,
    ) or not builds_catalog_idx.is_file()
    if run_step(builds_dirty, "convert-build.py"):
        file_cache.pop(str(builds_catalog_idx), None)
        stat_cache.pop(catalog_rel, None)

    icon_files, css_files, pack_shell_files = _scan_site(ROOT / "site")
    wpn_icon_dirs = {
        ROOT / "site" / "assets" / "icons",
        ROOT / "site" / "armor-sets" / "icons",
        ROOT / "site" / "elements" / "class-abilities" / "icons",
    }
    wpn_icon_files = [p for p in icon_files if p.parent in wpn_icon_dirs]

    weapons_stamp_keys = [
        p
        for p in under(
            "references/keys/artifact-mods.md",
            "references/keys/exotic-armor.md",
            "references/keys/exotic-armors.md",
            "references/keys/exotic-weapon.md",
            "references/keys/exotic-weapons.md",
            "references/keys/farming-sets.md",
            "references/keys/legendary-heavy.md",
            "references/keys/legendary-primary.md",
            "references/keys/legendary-special.md",
            "references/keys/shopping-heavy.md",
            "references/keys/shopping-other.md",
            "references/keys/shopping-primary.md",
            "references/keys/shopping-special.md",
        )
        if p.is_file()
    ]
    weapons_dirty = (
        dirty(
            "weapons",
            all_facts
            + build_index_inputs
            + build_json
            + wpn_icon_files
            + weapons_stamp_keys
            + under(
                "tools/build-weapons.py",
                "tools/iconpacks.py",
                "data/upstream/type-icons.json",
                "tools/items.py",
                "data/derived/term-items.json",
                "data/derived/term-perks.json",
                "references/docs/ammo.md",
                "references/docs/weapon-frames.md",
                catalog_rel,
            )
            + shared,
        )
        or builds_dirty
        or not (ROOT / "site" / "weapons" / "index.html").is_file()
        or not (ROOT / "site" / "weapons" / "index.json.gz").is_file()
        or not (ROOT / "site" / "weapons" / "pool.json.gz").is_file()
        or not (ROOT / "site" / "weapons" / "text.json.gz").is_file()
    )
    run_step(weapons_dirty, "build-weapons.py")

    shard_gz_files = sorted((ROOT / "site" / "builds" / "shards").glob("*.json.gz"))
    calc_icon_files = [
        p for p in icon_files if p.parent == ROOT / "site" / "calc" / "icons"
    ]
    calc_dirty = (
        dirty(
            "calc",
            entity_facts
            + calc_icon_files
            + assets_icons
            + shard_gz_files
            + under(
                "tools/build-calc.py",
                "data/authored/calc/dr.json",
                "data/authored/calc/wd.json",
                "data/derived/mod-variants.json",
                "data/catalog/lookup/plug-sets.json",
                "tools/items.py",
                "data/derived/term-items.json",
                "data/derived/term-perks.json",
                "references/keys/artifact-mods.md",
            )
            + shared,
        )
        or builds_dirty
        or not (ROOT / "site" / "calc" / "index.html").is_file()
        or not (ROOT / "site" / "calc" / "dr.json.gz").is_file()
        or not (ROOT / "site" / "calc" / "wd.json.gz").is_file()
    )
    run_step(calc_dirty, "build-calc.py", needs_facts=True)

    tier_key_files = [
        p
        for p in under(
            "references/keys/armor-sets.md",
            "references/keys/artifact-mods.md",
            "references/keys/armor-mods.md",
            "references/keys/weapon-perks.md",
            "references/keys/solar.md",
            "references/keys/arc.md",
            "references/keys/void.md",
            "references/keys/stasis.md",
            "references/keys/strand.md",
            "references/keys/prismatic.md",
            "references/keys/class-abilities.md",
        )
        if p.is_file()
    ]
    tier_icon_files = [
        p
        for sub in (
            ("armor-sets", "icons"),
            ("armor-mods", "icons"),
            ("elements", "prismatic", "icons"),
            ("elements", "void", "icons"),
        )
        for p in icons_by_dir.get(ROOT.joinpath("site", *sub), [])
    ]
    tier_sets_idx = ROOT / "data" / "index" / "armor-sets.json"
    tier_dirty = (
        dirty(
            "tier",
            entity_facts
            + tier_key_files
            + assets_icons
            + tier_icon_files
            + ([tier_sets_idx] if tier_sets_idx.is_file() else [])
            + under("tools/build-tier.py")
            + shared,
        )
        or sets_dirty
        or not (ROOT / "site" / "tier" / "index.html").is_file()
        or not (ROOT / "site" / "tier" / "pool.json.gz").is_file()
    )
    run_step(tier_dirty, "build-tier.py", needs_facts=True)

    poster_dirty = (
        dirty("poster", under("tools/build-poster.py") + shared)
        or not (ROOT / "site" / "poster" / "index.html").is_file()
    )
    run_step(poster_dirty, "build-poster.py")

    emblems_inputs = [
        p for p in under("tools/build-emblems.py", "data/catalog/emblems.json") if p.is_file()
    ]
    emblems_ready = (ROOT / "data" / "catalog" / "emblems.json").is_file()
    emblems_dirty = emblems_ready and (
        dirty("emblems", emblems_inputs + shared)
        or not (ROOT / "site" / "emblems" / "index.html").is_file()
        or not (ROOT / "site" / "emblems" / "data.json.gz").is_file()
    )
    run_step(emblems_dirty, "build-emblems.py")

    patches_inputs = [
        p
        for p in under(
            "tools/build-patches.py",
            "tools/patches.py",
            "data/upstream/type-icons.json",
            "data/upstream/patches/archive.json.gz",
            "data/authored/patches/rules.json",
            "data/authored/patches/manual.json",
            "data/authored/patches/zh.json",
            "references/docs/seasons.md",
            "references/keys/exotic-weapon.md",
            "references/keys/exotic-armor.md",
            "references/keys/weapon-perks.md",
            "references/keys/arc.md",
            "references/keys/solar.md",
            "references/keys/void.md",
            "references/keys/stasis.md",
            "references/keys/strand.md",
            "references/keys/prismatic.md",
            "references/keys/class-abilities.md",
        )
        if p.is_file()
    ]
    patches_ready = (ROOT / "data" / "upstream" / "patches" / "archive.json.gz").is_file()
    patches_dirty = patches_ready and (
        dirty("patches", patches_inputs + entity_facts + shared + assets_icons)
        or not (ROOT / "site" / "patches" / "index.html").is_file()
        or not (ROOT / "site" / "patches" / "data.json.gz").is_file()
        or not (ROOT / "site" / "patches" / "en.json.gz").is_file()
    )
    run_step(patches_dirty, "build-patches.py", needs_facts=True)

    notices_page = ROOT / "site" / "notices" / "index.html"
    home_icon_files = [
        p
        for d in ("assets", "calc", "dps-ranking", "emblems", "raid-guides", "rotation")
        for p in icons_by_dir.get(ROOT / "site" / d / "icons", [])
    ]
    home_inputs = (
        under("tools/build-home.py", "tools/editorial.py", "site/assets/rota.js")
        + home_icon_files
        + [
            ROOT / "site" / "index.html",
            ROOT / "references" / "docs" / "raid-guides.md",
            ROOT / "references" / "docs" / "notices.md",
            *([notices_page] if notices_page.is_file() else []),
        ]
    )
    home_dirty = (
        dirty("home", home_inputs)
        or art_dirty
        or sets_dirty
        or bool(page_dirty)
        or builds_dirty
        or weapons_dirty
        or calc_dirty
        or tier_dirty
        or poster_dirty
        or emblems_dirty
        or patches_dirty
    )
    if run_step(home_dirty, "build-home.py"):
        for p in home_inputs:
            file_cache.pop(str(p), None)
            try:
                stat_cache.pop(p.relative_to(ROOT).as_posix(), None)
            except ValueError:
                pass
        next_stamp["home"] = digest_files(home_inputs, file_cache, next_stat=next_stat)

    search_data_deps = [
        p
        for p in under(
            "site/weapons/index.json.gz",
            "site/weapons/pool.json.gz",
            "site/calc/dr.json.gz",
            "site/calc/wd.json.gz",
            "site/emblems/data.json.gz",
            "site/patches/data.json.gz",
        )
        if p.is_file()
    ]
    search_inputs = (
        entity_facts
        + shared
        + search_data_deps
        + under(
            "tools/build-search.py",
            "tools/pinyin.py",
            "data/upstream/pinyin.json",
            "site/assets/pinyin-match.js",
            "site/eververse/index.html",
            catalog_rel,
        )
    )
    search_dirty = (
        dirty("search", search_inputs)
        or art_dirty
        or sets_dirty
        or bool(page_dirty)
        or builds_dirty
        or weapons_dirty
        or calc_dirty
        or tier_dirty
        or poster_dirty
        or emblems_dirty
        or patches_dirty
        or not (ROOT / "site" / "assets" / "search.json.gz").is_file()
        or not (ROOT / "site" / "assets" / "pinyin-dict.json.gz").is_file()
        or not (ROOT / "site" / "assets" / "pinyin-match.js").is_file()
    )
    if run_step(search_dirty, "build-search.py"):
        for rel_out in (
            "site/index.html",
            "site/assets/pinyin-match.js",
            "site/assets/search.json.gz",
        ):
            file_cache.pop(str(ROOT / rel_out), None)
            stat_cache.pop(rel_out, None)
        next_stamp["home"] = digest_files(home_inputs, file_cache, next_stat=next_stat)
        next_stamp["search"] = digest_files(search_inputs, file_cache, next_stat=next_stat)

    rec_gz_files = sorted((ROOT / "site" / "assets" / "rec").glob("*.json.gz"))
    packs_dirty = (
        dirty(
            "icon_packs",
            under(
                "tools/iconpacks.py",
                "tools/build-icon-packs.py",
                "site/assets/rota.js",
                "site/eververse/index.html",
                "site/builds/vocab.json.gz",
                "site/builds/catalog.json.gz",
                "site/builds/desc-live.json.gz",
                "site/builds/desc-form.json.gz",
                catalog_rel,
                "site/weapons/index.json.gz",
                "site/weapons/pool.json.gz",
                "site/weapons/text.json.gz",
                "site/calc/dr.json.gz",
                "site/calc/wd.json.gz",
                "site/tier/pool.json.gz",
            )
            + [
                p
                for p in under(
                    "site/emblems/data.json.gz",
                    "site/patches/data.json.gz",
                    "site/patches/en.json.gz",
                    "site/assets/search.json.gz",
                )
                if p.is_file()
            ]
            + shard_gz_files
            + rec_gz_files
            + icon_files
            + pack_shell_files,
        )
        or art_dirty
        or sets_dirty
        or bool(page_dirty)
        or builds_dirty
        or weapons_dirty
        or calc_dirty
        or tier_dirty
        or poster_dirty
        or emblems_dirty
        or patches_dirty
        or home_dirty
        or search_dirty
        or not (ROOT / "site" / "assets" / "packs" / "index.json.gz").is_file()
        or not (ROOT / "site" / "assets" / "packs" / "sw-ver.js").is_file()
    )
    run_step(packs_dirty, "build-icon-packs.py")

    terms_dirty = (
        dirty(
            "terms",
            all_facts
            + shared
            + css_files
            + under(
                "tools/build-terms.py",
                "tools/convert-armor-sets.py",
                "tools/items.py",
                "data/derived/term-items.json",
                "data/derived/term-perks.json",
                "tools/check_terms.py",
                "site/index.html",
                *terms_copy_rels(),
            )
            + sources,
        )
        or not (ROOT / "site" / "admin" / "terms.json.gz").is_file()
        or not (ROOT / "site" / "admin" / "pages.js").is_file()
        or not (ROOT / "functions" / "api" / "dialect.js").is_file()
        or not (ROOT / "functions" / "api" / "source.js").is_file()
        or not (ROOT / "functions" / "api" / "rec-schema.json").is_file()
        or not (ROOT / "functions" / "api" / "xur-recs.json").is_file()
    )
    run_step(terms_dirty, "build-terms.py")

    gates_dirty = dirty(
        "gates",
        gate_inputs(shared, entity_facts, sources, css_files, rec_gz_files),
    )
    if ran or gates_dirty:
        gate_args = ("--all",) if force else ()
        _run_gates(
            [
                ("check_shell.py", ()),
                ("check_terms.py", gate_args),
                ("check_type.py", ()),
            ]
        )
        ran = True
        executed += 1
    else:
        skipped += 1

    save_stamp(next_stamp)
    dt = time.perf_counter() - t0
    if ran:
        tail = "（跳过 %d 步）" % skipped if skipped else ""
        print("✓ %-6s %4.1fs  执行 %d 步%s" % ("build", dt, executed, tail), flush=True)
    else:
        print("· %-6s %4.1fs  无改动（跳过 %d 步）" % ("build", dt, skipped), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
