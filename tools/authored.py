"""分域人工数据（data/authored/）的加载、确定性分片路由、稀疏校验与原子写回。"""

from __future__ import annotations

import json
import os
import re
from typing import Any

import io_util
import markup
import shell

AUTHORED_DIR = os.path.join(shell.ROOT, "data", "authored")

MECHANICS_SHARDS = (
    "weapon-perks",
    "abilities",
    "exotics",
    "armor-mods",
    "armor-sets",
    "artifacts",
)

REVIEW_AUTHORS = ("aegis", "lgpig")

ARMORY_FILES = ("perk-fx", "frame-stats", "pvp-summary", "weapon-meta")

_ABILITY_PCI_MARKS = (
    "supers",
    "class_abilities",
    "movement",
    "melee",
    "grenades",
    "aspects",
    "totems",
    "fragments",
    "trinkets",
    "transcendence",
    "prism_grenade",
    "hunter.",
    "titan.",
    "warlock.",
    "shared.",
)

_ARMOR_MOD_PCI_MARKS = (
    "enhancements.v2_",
    "enhancements.artifice",
    "enhancements.raid_",
    "enhancements.season_",
    "enhancements.rivens_curse",
    "armor.mods",
    "v400.plugs.armor",
    "v700.plugs.armor",
    "v900.plugs.armor",
)


KEY_ORDERS: dict[str, tuple[str, ...]] = {
    "reviews/aegis": (
        "tier",
        "name",
        "source",
        "barrel",
        "magazine",
        "perk1",
        "perk2",
        "origin",
        "masterwork",
        "note",
        "covers",
    ),
    "reviews/lgpig": (
        "tier",
        "name",
        "role",
        "source",
        "perk1",
        "perk2",
        "dps",
        "total_damage",
        "swap_dps",
        "tier_reason",
        "reason_1",
        "reason_2",
        "reason_3",
        "notes",
        "covers",
    ),
    "mechanics": (
        "season",
        "emblem",
        "icon",
        "elements",
        "elements_en",
        "weapon_types",
        "weapon_types_en",
        "kind",
        "tags",
        "source",
        "update",
        "cost",
        "cooldown",
        "cooldown_pvp",
        "recovery",
        "super_tier",
        "attr_delta",
        "when",
        "exotic_perk",
        "precision",
        "details",
        "enhanced",
        "weaponTypes",
    ),
    "entities": (
        "name",
        "kind",
        "page",
        "icon",
        "icon_from",
        "members",
        "legacy_id",
    ),
    "armory/frame-stats": (
        "itemSubType",
        "ammoType",
        "tier",
        "add_score",
        "boss_score",
        "ads_falloff_range",
        "true_rpm",
        "base_reload",
        "crit_multi",
        "typical_mdps",
        "typical_bdps",
        "minor_brick",
        "boss_brick",
    ),
    "armory/weapon-meta": ("source", "weapons", "perk_columns"),
}


def _format_spec(path: str) -> tuple[tuple[str, ...], int, int, int, int | None]:
    parts = os.path.abspath(path).replace("\\", "/").split("/")
    parent = parts[-2] if len(parts) >= 2 else ""
    stem = os.path.splitext(parts[-1])[0]
    if parent == "reviews" and stem in ("aegis", "lgpig"):
        return KEY_ORDERS[f"reviews/{stem}"], 1, 2, 100, None
    if parent == "mechanics":
        return KEY_ORDERS["mechanics"], 1, 1, 100, 1
    if stem == "entities":
        return KEY_ORDERS["entities"], 1, 2, 100, None
    if parent == "armory" and stem == "frame-stats":
        return KEY_ORDERS["armory/frame-stats"], 2, 2, 500, None
    if parent == "armory" and stem == "weapon-meta":
        return KEY_ORDERS["armory/weapon-meta"], 1, 1, 100, None
    return (), 1, 1, 100, None


def _sort_key(k: str) -> tuple[int, str, int, str]:
    ns, sep, rest = k.partition(":")
    if sep and rest.isdigit():
        return (0, ns, int(rest), k)
    if k.isdigit():
        return (1, "", int(k), k)
    return (2, ns, 0, k)


def validate_sparse(obj: Any, where: str = "") -> None:
    """递归校验稀疏契约：禁止写入空字符串占位。"""
    if isinstance(obj, str):
        if obj == "":
            markup.die("authored 稀疏校验失败，禁止空字符串：%s" % where)
        return
    if isinstance(obj, dict):
        for k, v in obj.items():
            validate_sparse(v, "%s/%s" % (where, k) if where else str(k))
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            validate_sparse(v, "%s/%d" % (where, i) if where else str(i))


def dump_map(path: str, payload: dict[str, Any]) -> int:
    """按路径自动推断语义字段序与展开模式确定性写入 JSON，写前执行稀疏校验。"""
    validate_sparse(payload, os.path.basename(path))
    if not payload:
        io_util.atomic_write(path, "{}\n")
        return os.path.getsize(path)
    ordered = {k: payload[k] for k in sorted(payload, key=_sort_key)}
    key_order, key_order_depth, expand_depth, max_inline, max_inline_keys = _format_spec(path)
    io_util.dump_smart_json(
        path,
        ordered,
        key_order=key_order,
        key_order_depth=key_order_depth,
        max_inline=max_inline,
        expand_depth=expand_depth,
        max_inline_keys=max_inline_keys,
    )
    return os.path.getsize(path)


def load_json(rel_path: str, root: str = AUTHORED_DIR) -> dict[str, Any]:
    path = os.path.join(root, rel_path)
    if not os.path.exists(path):
        norm_rel = rel_path.replace("\\", "/")
        if os.path.abspath(root) == os.path.abspath(AUTHORED_DIR) and norm_rel in {
            "mechanics/%s.json" % s for s in MECHANICS_SHARDS
        }:
            markup.die("缺少核心 authored 分片：%s" % path)
        return {}
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def save_json(rel_path: str, payload: dict[str, Any], root: str = AUTHORED_DIR) -> int:
    path = os.path.join(root, rel_path)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    return dump_map(path, payload)


def shard_of(
    ref: str,
    items: dict[str, dict[str, Any]],
    sets: dict[str, dict[str, Any]],
    entities: dict[str, dict[str, Any]],
    on_items: dict[str, list[int]] | None = None,
    on_sets: dict[str, list[int]] | None = None,
) -> str:
    """确定性路由任意 EntityRef 到 mechanics/ 的 6 个固定分片之一。"""
    s = str(ref).strip()
    ns, sep, bare = s.partition(":")
    if not sep or ns not in ("item", "perk", "set", "trait", "stat", "site") or not bare:
        markup.die("shard_of 需要合法 EntityRef：%r" % (ref,))
    if ns == "site":
        if not re.match(r"^[a-z0-9][a-z0-9-]+$", bare):
            markup.die("shard_of 非法 site EntityRef：%r" % (ref,))
    elif not bare.isdigit():
        markup.die("shard_of 非法数字 EntityRef：%r" % (ref,))
    ref = s

    if ns == "set":
        return "armor-sets"
    if ns in ("trait", "stat"):
        return "abilities"
    if ns == "site":
        ent = entities.get(ref) or entities.get(bare) or {}
        page = ent.get("page") or ""
        if page == "armor-mods":
            return "armor-mods"
        if page in ("exotic-weapon", "exotic-armor", "exotic-weapons", "exotic-armors"):
            return "exotics"
        if page.startswith("elements/") or page == "class-abilities":
            return "abilities"
        if page == "artifact-mods":
            return "artifacts"
        if page == "armor-sets":
            return "armor-sets"
        return "weapon-perks"
    if ns == "perk":
        if on_sets and on_sets.get(bare):
            return "armor-sets"
        if any(
            p.get("perk") == ref
            for s in sets.values() for p in s.get("setPerks") or ()
        ):
            return "armor-sets"
        owners = (on_items or {}).get(bare) or []
        if owners:
            for ih in owners:
                it = items.get(str(ih)) or {}
                pci = (it.get("plug") or {}).get("plugCategoryIdentifier") or ""
                if pci == "artifact_perks":
                    return "artifacts"
                if (it.get("inventory") or {}).get("tierType") == 6:
                    return "exotics"
                if any(m in pci for m in _ARMOR_MOD_PCI_MARKS):
                    return "armor-mods"
                if any(m in pci for m in _ABILITY_PCI_MARKS):
                    return "abilities"
        if bare == "2677449002":
            return "armor-mods"
        return "exotics"

    it = items.get(bare) or {}
    derived = it.get("derived") or {}
    pci = (it.get("plug") or {}).get("plugCategoryIdentifier") or ""
    if derived.get("tiers") or pci == "artifact_perks":
        return "artifacts"
    if any(m in pci for m in _ARMOR_MOD_PCI_MARKS):
        return "armor-mods"
    if (it.get("inventory") or {}).get("tierType") == 6:
        return "exotics"
    if any(m in pci for m in _ABILITY_PCI_MARKS):
        return "abilities"
    return "weapon-perks"


def load_mechanics(root: str = AUTHORED_DIR) -> dict[str, dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {}
    for shard in MECHANICS_SHARDS:
        data = load_json(os.path.join("mechanics", shard + ".json"), root)
        for k, v in data.items():
            if k in out:
                markup.die("mechanics 分片重复主键：%s（%s）" % (k, shard))
            out[k] = v
    return out


def load_reviews(root: str = AUTHORED_DIR) -> dict[str, dict[str, dict[str, Any]]]:
    return {author: load_json(os.path.join("reviews", author + ".json"), root) for author in REVIEW_AUTHORS}


def load_armory(root: str = AUTHORED_DIR) -> dict[str, dict[str, Any]]:
    return {name: load_json(os.path.join("armory", name + ".json"), root) for name in ARMORY_FILES}


def load_entities(root: str = AUTHORED_DIR) -> dict[str, dict[str, Any]]:
    return load_json("entities.json", root)


def load_aliases(root: str = AUTHORED_DIR) -> dict[str, list[str]]:
    return load_json("aliases.json", root)


def flatten(rec: dict[str, Any] | list[Any]) -> dict[str, str]:
    """将一条 authored 记录扁平化为 `{path: str}`。"""
    out: dict[str, str] = {}

    def walk(v: Any, path: list[str]) -> None:
        if isinstance(v, str):
            out["/".join(path)] = v
        elif isinstance(v, dict):
            for k, x in v.items():
                walk(x, path + [str(k)])
        elif isinstance(v, list):
            for i, x in enumerate(v):
                walk(x, path + [str(i)])

    walk(rec, [])
    return out


SCHEMA_PATH = os.path.join(AUTHORED_DIR, "schema", "rec-fields.json")
_SCHEMA_CACHE: dict[str, Any] | None = None
_REC_ID_RE: re.Pattern[str] | None = None
_NESTED_RES: dict[str, tuple[re.Pattern[str], ...]] = {}
_PROSE_RES: dict[str, tuple[re.Pattern[str], ...]] = {}


def _compile_glob(pattern: str) -> re.Pattern[str]:
    parts = [re.escape(p) for p in pattern.split("*")]
    return re.compile(r"\A" + r"\d+".join(parts) + r"\Z")


def load_schema() -> dict[str, Any]:
    global _SCHEMA_CACHE, _REC_ID_RE
    if _SCHEMA_CACHE is None:
        with open(SCHEMA_PATH, encoding="utf-8") as f:
            schema: dict[str, Any] = json.load(f)
        _SCHEMA_CACHE = schema
        _REC_ID_RE = re.compile(schema["idPattern"])
        for dom, spec in schema["domains"].items():
            _NESTED_RES[dom] = tuple(_compile_glob(p) for p in spec.get("nested") or ())
            _PROSE_RES[dom] = tuple(_compile_glob(p) for p in spec.get("prose") or ())
    return _SCHEMA_CACHE


def parse_rec_id(rid: str) -> tuple[str, str]:
    """校验并拆分 `<domain>/<EntityRef>`，返回 `(domain, ref)`。"""
    load_schema()
    assert _REC_ID_RE is not None
    if "\n" in rid or "\r" in rid:
        markup.die("非法 rec _id：%r" % (rid,))
    m = _REC_ID_RE.match(rid)
    if not m:
        markup.die("非法 rec _id：%r" % (rid,))
    domain = m.group(1)
    ref = rid[len(domain) + 1 :]
    return domain, ref


def is_rec_id(rid: str) -> bool:
    if "\n" in rid or "\r" in rid:
        return False
    load_schema()
    assert _REC_ID_RE is not None
    return bool(_REC_ID_RE.match(rid))


def is_valid_field(domain: str, path: str) -> bool:
    schema = load_schema()
    spec = schema["domains"].get(domain)
    if not spec:
        return False
    if path in spec["leaves"]:
        return True
    return any(rx.match(path) for rx in _NESTED_RES.get(domain, ()))


def is_prose_field(domain: str, path: str) -> bool:
    load_schema()
    return any(rx.match(path) for rx in _PROSE_RES.get(domain, ()))


def _mechanics_flat(rec: dict[str, Any], leaves: set[str]) -> dict[str, str]:
    out: dict[str, str] = {}
    for k, v in rec.items():
        if k in leaves and isinstance(v, str) and v:
            out[k] = v
    for i, e in enumerate(rec.get("enhanced") or ()):
        if isinstance(e, dict) and isinstance(e.get("details"), str) and e["details"]:
            out["enhanced/%d/details" % i] = e["details"]
    for i, w in enumerate(rec.get("weaponTypes") or ()):
        if isinstance(w, dict) and isinstance(w.get("details"), str) and w["details"]:
            out["weaponTypes/%d/details" % i] = w["details"]
    return out


def domain_flat(facts: Any, domain: str, ref: str) -> dict[str, str]:
    """按 rec-fields.json 导出单个 `<domain>/<EntityRef>` 的扁平可编辑文本表。"""
    schema = load_schema()
    spec = schema["domains"].get(domain)
    if not spec:
        markup.die("未知编辑域：%r" % (domain,))
    leaves = set(spec["leaves"])
    if domain == "mechanics":
        return _mechanics_flat(facts.mechanics.get(ref) or {}, leaves)
    out: dict[str, str] = {}
    if domain.startswith("reviews/"):
        author = domain.split("/", 1)[1]
        rec = (facts.reviews.get(author) or {}).get(ref) or {}
        for k, v in rec.items():
            if k in leaves and isinstance(v, str) and v:
                out[k] = v
        return out
    markup.die("未知编辑域：%r" % (domain,))
    return out


def all_recs(facts: Any) -> dict[str, dict[str, str]]:
    """导出全仓所有非空可编辑 `<domain>/<EntityRef>` 记录。"""
    out: dict[str, dict[str, str]] = {}
    for ref in facts.mechanics:
        flat = domain_flat(facts, "mechanics", ref)
        if flat:
            out["mechanics/" + ref] = flat
    for author in REVIEW_AUTHORS:
        domain = "reviews/" + author
        for ref in facts.reviews.get(author) or ():
            flat = domain_flat(facts, domain, ref)
            if flat:
                out[domain + "/" + ref] = flat
    return out


def rec_rel_path(facts: Any, domain: str, ref: str) -> str:
    """计算 `<domain>/<EntityRef>` 对应的 `data/authored/` 相对路径。"""
    if domain.startswith("reviews/"):
        author = domain.split("/", 1)[1]
        return os.path.join("reviews", author + ".json")
    sh = shard_of(ref, facts.items, facts.sets, facts.entities, facts._on_items, facts._on_sets)
    return os.path.join("mechanics", sh + ".json")


def apply_rec_to_store(
    facts: Any,
    rid: str,
    flat: dict[str, str],
    store: dict[str, Any],
) -> None:
    """将 `<domain>/<EntityRef>` 的扁平表应用到内存 store 与 facts，并校验无损回环。"""
    domain, ref = parse_rec_id(rid)
    schema = load_schema()
    spec = schema["domains"][domain]
    leaves = set(spec["leaves"])

    cleaned: dict[str, str] = {}
    for path, val in flat.items():
        if not isinstance(val, str):
            markup.die("%s 的 %s 不是字符串" % (rid, path))
        if not is_valid_field(domain, path):
            markup.die("%s 的 %s 不在 rec-fields.json 白名单内" % (rid, path))
        if val.strip() == "":
            continue
        cleaned[path] = val

    if domain.startswith("reviews/"):
        author = domain.split("/", 1)[1]
        rec = {k: v for k, v in (store.get(ref) or {}).items() if k not in leaves}
        for k, v in cleaned.items():
            rec[k] = v
        if rec:
            store[ref] = rec
            facts.reviews[author][ref] = rec
        else:
            store.pop(ref, None)
            facts.reviews[author].pop(ref, None)
    else:
        existing = store.get(ref) or {}
        existing_flat = _mechanics_flat(existing, leaves)
        req_rules = spec.get("required") or {}
        if req_rules:
            for prev_path, prev_val in existing_flat.items():
                if not prev_val.strip() or cleaned.get(prev_path, "").strip():
                    continue
                rule = req_rules.get(prev_path)
                if rule is None:
                    for pat, rval in req_rules.items():
                        if "*" in pat and _compile_glob(pat).match(prev_path):
                            rule = rval
                            break
                if rule == "*":
                    markup.die("%s 的必填字段 %s 不可清空" % (rid, prev_path))
                if rule == "doc:keys/armor-sets|keys/farming-sets":
                    sh = shard_of(ref, facts.items, facts.sets, facts.entities, facts._on_items, facts._on_sets)
                    if sh == "armor-sets" and ref.startswith("perk:"):
                        markup.die("%s 的必填字段 %s 不可清空" % (rid, prev_path))
        rec = {k: v for k, v in existing.items() if k not in leaves}
        for k, v in cleaned.items():
            if "/" not in k:
                rec[k] = v
        for nest_key in ("enhanced", "weaponTypes"):
            if nest_key in existing and isinstance(existing[nest_key], list):
                arr = []
                for i, item in enumerate(existing[nest_key]):
                    if isinstance(item, dict):
                        entry = dict(item)
                        np = "%s/%d/details" % (nest_key, i)
                        if np in cleaned:
                            entry["details"] = cleaned[np]
                        else:
                            entry.pop("details", None)
                        arr.append(entry)
                    else:
                        arr.append(item)
                rec[nest_key] = arr
        if rec:
            store[ref] = rec
            facts.mechanics[ref] = rec
        else:
            store.pop(ref, None)
            facts.mechanics.pop(ref, None)

    got = domain_flat(facts, domain, ref)
    if got != cleaned:
        diff = sorted(k for k in (set(cleaned) | set(got)) if cleaned.get(k) != got.get(k))
        markup.die("%s 写回校验失败，存在未落盘或越界字段：%s" % (rid, ", ".join(diff)))


def apply_rec(
    facts: Any,
    rid: str,
    flat: dict[str, str],
    auth_root: str = AUTHORED_DIR,
) -> None:
    """将 `<domain>/<EntityRef>` 的扁平表写回 `data/authored/` 对应分片（清空键直接删除）。"""
    domain, ref = parse_rec_id(rid)
    rel = rec_rel_path(facts, domain, ref)
    store = load_json(rel, auth_root)
    apply_rec_to_store(facts, rid, flat, store)
    save_json(rel, store, auth_root)

