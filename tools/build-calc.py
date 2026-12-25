#!/usr/bin/env python3
"""构建增伤与减伤计算器（site/calc/）：校验声明式规则并产出确定性载荷与页壳。"""

from __future__ import annotations

import hashlib
import html
import json
import os
import posixpath
import re
import sys
from typing import Any, TypeGuard
from urllib.parse import quote, urlsplit

import io_util
import items
import markup
import resolve
import rows
import shell

DR_RULES = os.path.join(shell.ROOT, "data", "authored", "calc", "dr.json")
WD_RULES = os.path.join(shell.ROOT, "data", "authored", "calc", "wd.json")
OUT_DIR = os.path.join(shell.SITE, "calc")
ART_MD = os.path.join(shell.KEY_DIR, "artifact-mods.md")
SHARDS_DIR = os.path.join(shell.SITE, "builds", "shards")
MOD_VARIANTS = os.path.join(shell.ROOT, "data", "derived", "mod-variants.json")

PAGE_TITLE = "增伤与减伤计算器 · Starside"
PAGE_DESC_TMPL = (
    "Destiny 2 武器增伤 & 易伤（%d 条）与伤害抗性 & 有效生命（%d 条）交互计算器："
    "支持 8 类目标档位、单神器硬互斥、活动压光与威胁倍率、配装一键导入与链接分享。"
)
STAMP = "2026.12.7"

CODE_RE = re.compile(r"^[a-z0-9]{1,3}$")
ART_HEAD_RE = re.compile(r"^##\s+神器：(.+)$")

COURT_URL = "https://docs.google.com/spreadsheets/u/0/d/1i1KUwgVkd8qhwYj481gkV9sZNJQCE-C3Q-dpQutPCi4/htmlview"
KAIO_URL = "https://docs.google.com/spreadsheets/d/12MW36h6eL8hmvYe5OcKPjadXVRcJvJuPKFgGOv3-4po/edit"

VALID_DR_FORMULAS = frozenset(
    {
        "none",
        "const",
        "table",
        "linear",
        "modPoly",
        "resistPoly",
        "superSwitch",
        "requiresFlag",
        "spark",
        "frostArmor",
        "facetProtection",
        "techeun",
        "yearningEcho",
        "expDecay",
    }
)

VALID_WD_FORMULAS = frozenset(
    {
        "const",
        "table",
        "linear",
        "modeTable",
        "weaken",
        "radiant",
        "surge",
        "weaponsStat",
        "primaryHoning",
        "expandingAbyss",
        "targetMap",
        "modeTargetMap",
        "modeStackTable",
        "modeStackLinear",
        "dmt",
        "torch",
        "wrecker",
        "inverseLinear",
        "lerp",
        "stepThreshold",
        "nlb",
        "outbreak",
    }
)


_STACK_FORMULAS = frozenset(
    {
        "table",
        "linear",
        "modPoly",
        "resistPoly",
        "frostArmor",
        "techeun",
        "yearningEcho",
        "expDecay",
        "modeStackTable",
        "modeStackLinear",
        "dmt",
        "inverseLinear",
        "lerp",
        "stepThreshold",
        "nlb",
        "outbreak",
        "weaken",
        "surge",
    }
)


_FIXED_FORMULA_PEAKS: dict[str, float] = {
    "weaken": 0.35,
    "radiant": 0.20,
    "surge": 0.25,
    "weaponsStat": 0.15,
    "primaryHoning": 0.12,
    "expandingAbyss": 0.087,
    "torch": 0.20,
    "wrecker": 2.00,
    "dmt": 0.45,
    "nlb": 0.73,
    "outbreak": 3.00,
    "resistPoly": 0.50,
    "frostArmor": 0.50,
    "modPoly": 0.30,
    "spark": 0.25,
    "facetProtection": 0.25,
    "techeun": 0.15,
    "yearningEcho": 0.15,
}


def load_s29_artifacts(path: str = ART_MD) -> list[str]:
    """从 references/keys/artifact-mods.md 读取当前赛季（s29）全部神器名。"""
    if not os.path.isfile(path):
        markup.die("找不到神器源稿：%s" % path)
    with open(path, encoding="utf-8") as f:
        text = f.read()
    arts = [m.group(1).strip() for ln in text.splitlines() if (m := ART_HEAD_RE.match(ln.strip()))]
    if not arts:
        markup.die("%s 中未解析出任何神器章节" % path)
    return arts


def load_shard_vers(shards_dir: str = SHARDS_DIR) -> dict[str, str]:
    """扫描 site/builds/shards/*.json.gz 读取全部配装分片版本号。"""
    if not os.path.isdir(shards_dir):
        markup.die("找不到配装分片目录：%s" % shards_dir)
    out: dict[str, str] = {}
    for name in sorted(os.listdir(shards_dir)):
        if not name.endswith(".json.gz"):
            continue
        stem = name[: -len(".json.gz")]
        path = os.path.join(shards_dir, name)
        data = io_util.read_json_gz(path)
        ver = str(data.get("ver") or "").strip()
        if not ver:
            markup.die("%s 缺少 ver 字段" % path)
        out[stem] = ver
    if not out:
        markup.die("%s 中未找到任何 .json.gz 配装分片" % shards_dir)
    return out


def _check_g1(loc: str, text: str | None, errs: list[str]) -> None:
    if not text:
        return
    for _, wrong, right in items.misspelled(text):
        errs.append("%s 使用了禁用词「%s」，正名是「%s」" % (loc, wrong, right))


def _check_href(loc: str, href: str, errs: list[str]) -> None:
    if "bungie.net" in href or href.startswith(("http://", "https://")):
        errs.append("%s href 含外链：%s" % (loc, href))
        return
    parsed = urlsplit(href)
    if not parsed.path:
        errs.append("%s href 缺少目标路径：%s" % (loc, href))
        return
    rel = posixpath.normpath(posixpath.join("calc", parsed.path))
    if rel.startswith(".."):
        errs.append("%s href 越出站点目录：%s" % (loc, href))
        return
    full = os.path.join(shell.SITE, rel)
    if not os.path.isfile(full):
        errs.append("%s href 目标文件不存在：%s（%s）" % (loc, href, rel))
    if "#" in href and not parsed.fragment:
        errs.append("%s href 含空锚点：%s" % (loc, href))


def _resolve_rec(ref: str, facts: resolve.Facts) -> tuple[str, dict[str, Any]] | None:
    r = resolve.parse_ref(ref)
    if r.startswith("item:"):
        r = facts.canonical(r)
    rec = facts.at(r)
    return (r, rec) if rec is not None else None


def _resolve_full_info(s: dict[str, Any], facts: resolve.Facts) -> str | None:
    set_hash = s.get("setHash")
    if set_hash is not None:
        sref = str(set_hash)
        sbare = sref[4:] if sref.startswith("set:") else sref
        rec = facts.sets.get(sbare)
        if rec is not None:
            want_pieces = s.get("setPieces")
            for sp in rec.get("setPerks") or ():
                if not isinstance(sp, dict):
                    continue
                if want_pieces and sp.get("requiredSetCount") != want_pieces:
                    continue
                pref = sp.get("perk")
                if isinstance(pref, str) and pref.startswith("perk:"):
                    rg = facts.mechanic(pref).get("details")
                    if rg and rg.strip():
                        return rg.strip()
            rg = facts.mechanic("set:" + sbare).get("details")
            if rg and rg.strip():
                return rg.strip()
    refs = s.get("refs")
    if isinstance(refs, list):
        for ref in refs:
            resolved = _resolve_rec(str(ref), facts)
            if resolved is None:
                continue
            ref_key, rec = resolved
            if (
                ref_key.startswith("item:")
                and (rec.get("inventory") or {}).get("tierType") == 6
                and rec.get("itemType") in (2, 3)
            ):
                exo = rows.exotic_text(
                    ref_key, str(facts.mechanic(ref_key).get("details") or "")
                ).strip()
                if exo:
                    return exo
            rg = facts.mechanic(ref_key).get("details")
            if rg and rg.strip():
                return rg.strip()
        for ref in refs:
            resolved = _resolve_rec(str(ref), facts)
            if resolved is None or not resolved[0].startswith("item:"):
                continue
            rec = resolved[1]
            if rec.get("itemType") == 19:
                for perk in rec.get("perks") or ():
                    ph = perk.get("perkHash")
                    if not ph:
                        continue
                    rg = facts.mechanic("perk:%s" % ph).get("details")
                    if rg and rg.strip():
                        return rg.strip()
    return None


_ALLY_ENEMY_RE = re.compile(r"\{enemy\|(盟友|自己)\}")


def _render_info_html(raw_text: str) -> str:
    parts: list[str] = []
    for chunk in re.split(r"\\\\|\r?\n", raw_text):
        ln = chunk.strip()
        if not ln:
            continue
        is_bul = bool(re.match(r"^[·•]\s*", ln))
        safe = html.escape(_ALLY_ENEMY_RE.sub(r"\1", ln), quote=False)
        rendered = markup.inline(safe, rich=True)
        parts.append('<p class="bul">%s</p>' % rendered if is_bul else "<p>%s</p>" % rendered)
    return "".join(parts)


_DR_DEFAULTS: tuple[tuple[str, Any], ...] = (
    ("id", None),
    ("code", None),
    ("cat", None),
    ("name", None),
    ("en", None),
    ("icon", None),
    ("glyph", None),
    ("href", None),
    ("tone", None),
    ("kind", None),
    ("stacks", None),
    ("stat", None),
    ("chestMod", False),
    ("element", None),
    ("artifact", None),
    ("setHash", None),
    ("setPieces", 0),
    ("classes", None),
    ("formula", None),
    ("overshield", None),
    ("shieldOnly", False),
    ("appliesTo", None),
    ("resistGrant", 0),
    ("super", None),
    ("disabledInSuper", False),
    ("blockedBy", None),
    ("requires", None),
    ("enemyDebuff", False),
)

_WD_DEFAULTS: tuple[tuple[str, Any], ...] = (
    ("id", None),
    ("code", None),
    ("cat", None),
    ("sub", None),
    ("name", None),
    ("en", None),
    ("icon", None),
    ("glyph", None),
    ("href", None),
    ("tone", None),
    ("kind", None),
    ("group", None),
    ("targets", None),
    ("artifact", None),
    ("setHash", None),
    ("setPieces", 0),
    ("classes", None),
    ("mode", None),
    ("stacks", None),
    ("stat", None),
    ("weakenGrant", 0),
    ("radiant", False),
    ("blessing", False),
    ("surgeGrant", 0),
    ("bossScale", None),
    ("modifierOnly", False),
    ("penalty", False),
    ("formula", None),
)


def _hydrate_source(mode: str, s: dict[str, Any], facts: resolve.Facts) -> dict[str, Any]:
    refs = s.get("refs") if "refs" in s else []
    first_ref: str | None = None
    rec: dict[str, Any] | None = None
    if isinstance(refs, list) and refs:
        cand = str(refs[0])
        if resolve.REF_RE.match(cand):
            first_ref = cand
            rec = facts.at(cand)

    derived_icon = (
        facts.icon_local(first_ref)
        if (first_ref is not None and rec is not None and "icon" not in s and not s.get("glyph"))
        else None
    )
    derived_en = (
        ((resolve.text(rec, "name", resolve.EN) or None) if "i18n" in rec else None)
        if (rec is not None and "en" not in s)
        else None
    )

    defaults = _DR_DEFAULTS if mode == "dr" else _WD_DEFAULTS
    out: dict[str, Any] = {}
    for k, default in defaults:
        if k in s:
            out[k] = s[k]
        elif k == "icon" and derived_icon is not None:
            out[k] = derived_icon
        elif k == "en" and derived_en is not None:
            out[k] = derived_en
        else:
            out[k] = default
    if "info" in s:
        out["info"] = s["info"]
    out["refs"] = list(refs) if isinstance(refs, list) else refs
    for k, v in s.items():
        if k not in out:
            out[k] = v
    return out


def _hydrate_mode(mode: str, raw: dict[str, Any], facts: resolve.Facts) -> None:
    sources = raw.get("sources")
    if isinstance(sources, list):
        raw["sources"] = [
            _hydrate_source(mode, s, facts) if isinstance(s, dict) else s
            for s in sources
        ]


def _validate_mode(
    mode: str,
    raw: dict[str, Any],
    facts: resolve.Facts,
    s29_arts: set[str],
    errs: list[str],
) -> None:
    if raw.get("mode") != mode:
        errs.append("%s: 顶层 mode 应为 %r，实际为 %r" % (mode, mode, raw.get("mode")))

    cats = raw.get("categories")
    if not isinstance(cats, list) or not cats:
        errs.append("%s: categories 不能为空" % mode)
        cat_ids: set[str] = set()
    else:
        cat_ids = set()
        for c in cats:
            cid = c.get("id")
            if not cid or cid in cat_ids:
                errs.append("%s: 分类 id 缺失或重复：%r" % (mode, cid))
            else:
                cat_ids.add(cid)
            _check_g1("%s:cat:%s:name" % (mode, cid), c.get("name"), errs)

    raw_arts = raw.get("artifacts")
    if not isinstance(raw_arts, list) or set(raw_arts) != s29_arts:
        errs.append("%s: artifacts 列表与 s29 神器清单不一致" % mode)

    sources = raw.get("sources")
    if not isinstance(sources, list) or not sources:
        errs.append("%s: sources 不能为空" % mode)
        return

    valid_formulas = VALID_DR_FORMULAS if mode == "dr" else VALID_WD_FORMULAS
    seen_ids: set[str] = set()
    seen_codes: set[str] = set()

    for s in sources:
        sid = str(s.get("id") or "")
        loc = "%s:%s" % (mode, sid or "<missing-id>")
        if not sid:
            errs.append("%s: 缺少 id" % loc)
        elif sid in seen_ids:
            errs.append("%s: 重复 id" % loc)
        else:
            seen_ids.add(sid)

        code = s.get("code")
        if not isinstance(code, str) or not CODE_RE.match(code):
            errs.append("%s: 非法 code %r" % (loc, code))
        elif code in seen_codes:
            errs.append("%s: 重复 code %r" % (loc, code))
        else:
            seen_codes.add(code)

        if s.get("cat") not in cat_ids:
            errs.append("%s: 未知分类 %r" % (loc, s.get("cat")))

        formula = s.get("formula")
        if not isinstance(formula, dict) or formula.get("type") not in valid_formulas:
            errs.append("%s: 非法 formula %r" % (loc, formula))
        else:
            ft = formula.get("type")
            kind = s.get("kind")
            raw_st = s.get("stacks")
            st: dict[str, Any] = raw_st if isinstance(raw_st, dict) else {}
            uses_stack_grant = (s.get("resistGrant") == "stacks") or (s.get("surgeGrant") == "stacks")
            if kind == "stacks" and ft not in _STACK_FORMULAS and not uses_stack_grant:
                errs.append("%s: kind=stacks 不能配不吃层数的公式 %r" % (loc, ft))
            opts = st.get("options")
            if isinstance(opts, list) and any(not _is_num(x) for x in opts):
                errs.append("%s: stacks.options 含非数值项 %r" % (loc, opts))
            smax = _stacks_max(s)
            if kind == "stacks" and smax is not None:
                if ft == "linear" and _is_num(formula.get("max")) and formula["max"] != smax:
                    errs.append("%s: linear formula.max=%r 与 stacks 上限 %r 不一致" % (loc, formula["max"], smax))
                if ft == "table":
                    off = formula.get("offset", 1)
                    vals = formula.get("vals")
                    if not isinstance(off, int) or isinstance(off, bool):
                        errs.append("%s: table offset 必须为整数，实际为 %r" % (loc, off))
                    elif not isinstance(vals, list) or (smax - off + 1) != len(vals):
                        errs.append("%s: table 长度 %d 与 stacks 上限 %r (offset=%d) 不一致" % (loc, len(vals or ()), smax, off))
            if ft in ("table", "modeTable"):
                vals = formula.get("vals")
                enh = formula.get("enhanced")
                if enh is not None and (not isinstance(enh, list) or not isinstance(vals, list) or len(enh) != len(vals)):
                    errs.append("%s: %s enhanced 长度与 vals 不一致" % (loc, ft))
            if ft == "modeStackLinear":
                modes = formula.get("modes")
                enh_modes = formula.get("enhancedModes")
                raw_mode = s.get("mode")
                mode_opts = raw_mode.get("options") if isinstance(raw_mode, dict) else None
                if not isinstance(modes, list) or not modes:
                    errs.append("%s: modeStackLinear 缺少有效 modes" % loc)
                else:
                    if isinstance(mode_opts, list) and len(modes) != len(mode_opts):
                        errs.append("%s: modeStackLinear modes 长度 %d 与 mode.options 长度 %d 不一致" % (loc, len(modes), len(mode_opts)))
                    if enh_modes is not None and (not isinstance(enh_modes, list) or len(enh_modes) != len(modes)):
                        errs.append("%s: modeStackLinear enhancedModes 长度与 modes 不一致" % loc)

        refs = s.get("refs")
        if not isinstance(refs, list):
            errs.append("%s: refs 必须为数组" % loc)
        else:
            for ref in refs:
                rs = str(ref)
                if not resolve.REF_RE.match(rs):
                    errs.append("%s: 非法 EntityRef %r" % (loc, ref))
                elif facts.at(rs) is None:
                    errs.append("%s: ref %s 在 data/ 事实表中不存在" % (loc, rs))
                elif s.get("sub") == "异域武器" and rs.startswith("item:"):
                    rec = facts.at(rs) or {}
                    pci = str((rec.get("plug") or {}).get("plugCategoryIdentifier") or "")
                    if ".aspects" in pci or ".fragments" in pci:
                        errs.append("%s: 异域武器误引用分支星相/碎片 %s" % (loc, rs))

        set_hash = s.get("setHash")
        set_pieces = s.get("setPieces", 0)
        if set_hash is not None:
            sref = str(set_hash)
            if not sref.startswith("set:") or sref[4:] not in facts.sets:
                errs.append("%s: setHash %s 在 sets.json 中不存在" % (loc, sref))
            if set_pieces not in (2, 4):
                errs.append("%s: setPieces 应为 2 或 4，实际为 %r" % (loc, set_pieces))

        art = s.get("artifact")
        if art is not None and art not in s29_arts:
            errs.append("%s: 神器「%s」不在 s29 7 件神器内" % (loc, art))

        icon = s.get("icon")
        if icon is not None:
            if not isinstance(icon, str) or not icon:
                errs.append("%s: icon 必须为非空字符串或 null" % loc)
            elif "bungie.net" in icon or icon.startswith(("http://", "https://")):
                errs.append("%s: icon 含外链：%s" % (loc, icon))
            elif not os.path.isfile(os.path.join(shell.SITE, icon)):
                errs.append("%s: 本地图标不存在：site/%s" % (loc, icon))

        href = s.get("href")
        if href is not None:
            if not isinstance(href, str) or not href:
                errs.append("%s: href 必须为非空字符串或 null" % loc)
            else:
                _check_href(loc, href, errs)

        raw_info: str | None = _resolve_full_info(s, facts)
        if raw_info is None:
            if isinstance(s.get("info"), str) and str(s.get("info")).strip():
                raw_info = str(s.get("info")).strip()
            else:
                errs.append("%s: 缺少 details 且无内联 info" % loc)

        if raw_info is not None:
            _check_g1("%s:info" % loc, raw_info, errs)
            s["info"] = _render_info_html(raw_info)

        _check_g1("%s:name" % loc, s.get("name"), errs)

    serialized = json.dumps(raw, ensure_ascii=False)
    if "bungie.net" in serialized:
        errs.append("%s: 载荷中残留 bungie.net 外链" % mode)


_ELEM_ORDER = {
    "void": 0,
    "solar": 1,
    "arc": 2,
    "stasis": 3,
    "strand": 4,
    "prismatic": 5,
    "prism": 5,
    "neutral": 6,
}
_CLS_ORDER = {"titan": 0, "hunter": 1, "warlock": 2}
_PCI_RANKS = (
    (".supers", 0),
    (".class_abilities", 1),
    (".melee", 2),
    (".grenades", 3),
    (".aspects", 4),
    (".totems", 4),
    (".fragments", 5),
)


def _is_num(v: Any) -> TypeGuard[int | float]:
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def _stacks_max(s: dict[str, Any]) -> float | None:
    raw_st = s.get("stacks")
    if not isinstance(raw_st, dict):
        return None
    opts = raw_st.get("options")
    if isinstance(opts, list) and opts and all(_is_num(x) for x in opts):
        return float(max(opts))
    raw_inp = raw_st.get("input")
    if isinstance(raw_inp, dict) and _is_num(raw_inp.get("max")):
        return float(raw_inp["max"])
    return None


def _peak_value(mode: str, s: dict[str, Any]) -> float:
    f = s.get("formula") or {}
    ft = f.get("type")
    val = 0.0

    def _max_num(obj: Any) -> float:
        if _is_num(obj):
            return float(obj)
        if isinstance(obj, list):
            nums = [_max_num(x) for x in obj]
            return max(nums) if nums else 0.0
        if isinstance(obj, dict):
            nums = [_max_num(v) for v in obj.values()]
            return max(nums) if nums else 0.0
        return 0.0

    if ft in ("const", "requiresFlag"):
        val = max(float(f.get("val") or 0.0), float(f.get("enhanced") or 0.0))
    elif ft in ("table", "modeTable"):
        val = max(_max_num(f.get("vals")), _max_num(f.get("enhanced")))
    elif ft == "linear":
        base = float(f.get("base") or 0.0)
        slope = max(float(f.get("slope") or 0.0), float(f.get("enhancedSlope") or 0.0))
        sub = float(f.get("sub") or 0.0)
        fmax = f.get("max")
        mx = float(fmax) if _is_num(fmax) else (_stacks_max(s) or 1.0)
        val = max(base, base + slope * max(0.0, mx - sub))
        cap = f.get("cap")
        if _is_num(cap):
            val = min(val, float(cap))
    elif ft == "inverseLinear":
        val = float(f.get("maxVal") or 0.0) * float(f.get("slope") or 0.0)
    elif ft == "targetMap":
        val = max(_max_num(f.get("map")), float(f.get("default") or 0.0))
    elif ft == "modeTargetMap":
        val = max(
            (max(_max_num(m.get("map")), float(m.get("default") or 0.0)) for m in (f.get("modes") or ()) if isinstance(m, dict)),
            default=0.0,
        )
    elif ft == "modeStackTable":
        val = _max_num(f.get("modes"))
    elif ft == "modeStackLinear":
        mx = float(_stacks_max(s) or 1.0)
        all_modes = list(f.get("modes") or ()) + list(f.get("enhancedModes") or ())
        vals: list[float] = []
        for cfg in all_modes:
            if not isinstance(cfg, dict):
                continue
            y = float(cfg.get("base") or 0.0) + float(cfg.get("slope") or 0.0) * mx
            cap = cfg.get("cap")
            if _is_num(cap):
                y = min(y, float(cap))
            vals.append(y)
        val = max(vals) if vals else 0.0
    elif ft == "lerp":
        vals = [
            max(float(m.get("minY") or 0.0), float(m.get("maxY") or 0.0))
            for m in (f.get("modes") or ())
            if isinstance(m, dict)
        ]
        val = max(vals) if vals else max(float(f.get("minY") or 0.0), float(f.get("maxY") or 0.0))
    elif ft == "stepThreshold":
        step_vals = [float(pair[1]) for pair in (f.get("steps") or ()) if isinstance(pair, list) and len(pair) >= 2]
        val = max(step_vals + [float(f.get("default") or 0.0)])
    elif ft == "superSwitch":
        val = max(float(f.get("normal") or 0.0), float(f.get("inSuper") or 0.0))
    elif ft == "expDecay":
        base = float(f.get("base") or 0.5)
        mx_opt = _stacks_max(s)
        val = 1.0 - (base ** mx_opt) if mx_opt is not None else 1.0 - base
    elif ft in _FIXED_FORMULA_PEAKS:
        val = _FIXED_FORMULA_PEAKS[ft]

    if mode == "dr" and val == 0.0:
        rg = s.get("resistGrant")
        if isinstance(rg, (int, float)) and rg > 0:
            val = float(rg) * 0.05
        elif s.get("overshield"):
            val = 0.01

    if mode == "wd" and val == 0.0:
        wg = s.get("weakenGrant")
        if isinstance(wg, (int, float)) and wg > 0:
            val = float(wg) / 100.0
        elif s.get("blessing"):
            val = 0.35
        elif s.get("radiant"):
            val = 0.20
        elif s.get("surgeGrant"):
            sg = s.get("surgeGrant")
            tier = 0
            if isinstance(sg, (int, float)):
                tier = int(sg)
            elif sg == "stacks":
                tier = int(_stacks_max(s) or 1)
            elif isinstance(sg, dict) and isinstance(sg.get("byMode"), list) and sg["byMode"]:
                tier = int(max(sg["byMode"]))
            surge_vals = (0.10, 0.17, 0.22, 0.25)
            val = surge_vals[max(0, min(3, tier - 1))] if tier > 0 else 0.10
    if s.get("penalty"):
        val = -abs(val)
    return val


def _ability_rank(s: dict[str, Any], facts: resolve.Facts) -> int:
    for ref in s.get("refs") or ():
        rs = str(ref)
        if not rs.startswith("item:"):
            continue
        rec = facts.items.get(rs[5:])
        if not rec:
            continue
        pci = str((rec.get("plug") or {}).get("plugCategoryIdentifier") or "")
        if not pci:
            continue
        if ".transcendence" in pci:
            return 0
        for suffix, rank in _PCI_RANKS:
            if pci.endswith(suffix) or (suffix + ".") in pci:
                return rank
    sid = str(s.get("id") or "")
    if sid in ("banner-shield", "weapons-of-light"):
        return 0
    return 9


def _cls_rank(s: dict[str, Any]) -> int:
    classes = s.get("classes") or []
    if isinstance(classes, list) and len(classes) == 1:
        return _CLS_ORDER.get(str(classes[0]), 3)
    return 3


def _sort_sources(mode: str, raw: dict[str, Any], facts: resolve.Facts) -> None:
    sources = raw.get("sources")
    if not isinstance(sources, list) or not sources:
        return

    def key_fn(pair: tuple[int, dict[str, Any]]) -> tuple[Any, ...]:
        idx, s = pair
        name = str(s.get("name") or "")
        peak = _peak_value(mode, s)
        cls_r = _cls_rank(s)
        elem_r = _ELEM_ORDER.get(str(s.get("element") or s.get("tone") or ""), 9)
        if mode == "wd":
            sub = str(s.get("sub") or "")
            if sub == "通用效果":
                return (0, idx)
            debuff_r = 0 if s.get("cat") == "debuffs" else 1
            if sub == "护甲套装":
                return (3, int(s.get("setPieces") or 9), -peak, name)
            sec_r = 1 if sub == "技能与分支职业" else (2 if sub == "异域护甲" else 4)
            ab_r = _ability_rank(s, facts) if sec_r == 1 else 0
            return (sec_r, debuff_r, -peak, elem_r, ab_r, cls_r, name)

        cat = str(s.get("cat") or "")
        if cat == "general":
            return (0, idx)
        ft = (s.get("formula") or {}).get("type")
        tail_r = 0
        if ft == "none" or (ft == "requiresFlag" and bool(s.get("overshield"))):
            tail_r = 1 if s.get("resistGrant") else (2 if s.get("overshield") else 3)
            os_val = s.get("overshield")
            if tail_r == 2 and isinstance(os_val, (int, float)):
                peak = float(os_val)
        if cat == "sets":
            return (5, int(s.get("setPieces") or 9), tail_r, -peak, name)
        sec_r = {"subclass": 1, "supers": 2, "exotics": 3, "mods": 4}.get(cat, 6)
        return (sec_r, tail_r, -peak, elem_r, cls_r, name)

    for rank, (_, s) in enumerate(sorted(enumerate(sources), key=key_fn)):
        s["ord"] = rank


def pack_payload(raw: dict[str, Any]) -> tuple[str, bytes]:
    """生成带 8 位内容 md5 版本号的确定性 gzip 载荷。"""
    body = {k: v for k, v in raw.items() if k != "ver"}
    canon = json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    ver = hashlib.md5(canon).hexdigest()[:8]
    with_ver = {"ver": ver, **body}
    gz = io_util.dump_json_gz(with_ver)
    return ver, gz


def render_html(
    dr_ver: str,
    wd_ver: str,
    shard_vers: dict[str, str],
    dr_count: int,
    wd_count: int,
) -> str:
    """生成 site/calc/index.html 薄壳。"""
    pre_calc = shell.emit_sspre(
        shell.DATA_CACHE,
        'new URL((dr?"dr.json.gz?v="+%s:"wd.json.gz?v="+%s),document.baseURI).href'
        % (json.dumps(dr_ver), json.dumps(wd_ver)),
        init_js='var dr=(new URLSearchParams(location.search)).get("m")==="dr";',
    )
    head = shell.head(
        PAGE_TITLE,
        PAGE_DESC_TMPL % (wd_count, dr_count),
        sky=True,
        sheets=["../assets/controls.css", "style.css"],
        pre_head=pre_calc,
    )
    scripts = "\n".join(
        [
            '<script src="../assets/boot.js" defer></script>',
            '<script src="engine.js" defer></script>',
            '<script src="app.js" defer></script>',
            "</head>",
        ]
    )
    head = head.replace("</head>", scripts, 1)

    nav = shell.nav("增伤与减伤计算器")
    mode_bar = (
        '<div class="tab-bar calc-mode" role="tablist" aria-label="计算模式">'
        '<button type="button" class="toggle" role="tab" data-mode="wd" aria-pressed="true">'
        '武器增伤 &amp; 易伤<span class="calc-mode-cnt" hidden></span></button>'
        '<button type="button" class="toggle" role="tab" data-mode="dr" aria-pressed="false">'
        '伤害抗性 &amp; 有效生命<span class="calc-mode-cnt" hidden></span></button>'
        "</div>"
    )
    page_head = (
        '<header class="page-head" data-sky-end=".calc-mode">\n'
        "<h1>增伤与减伤计算器</h1>\n"
        "%s\n"
        "</header>\n" % mode_bar
    )

    shards_attr = html.escape(json.dumps(shard_vers, separators=(",", ":")), quote=True)
    main = (
        '<main id="calc-app" class="calc" data-dr-ver="%s" data-wd-ver="%s" data-shards="%s">\n'
        '<section id="calc-sources" aria-label="增伤与减伤来源">\n'
        '<noscript><div class="tool-empty"><p>增伤与减伤计算器需启用 JavaScript 运行'
        "（共收录 %d 条增伤来源、%d 条减伤来源）。</p></div></noscript>\n"
        "</section>\n"
        "</main>\n" % (dr_ver, wd_ver, shards_attr, wd_count, dr_count)
    )

    thanks = (
        '<a href="%s" target="_blank" rel="noopener">CourtProjects（Destiny 2 Damage Buffs/Debuffs）</a>'
        '与 <a href="%s" target="_blank" rel="noopener">Kaio But Stupid（Destiny 2 Damage Resistance Table）</a>'
        "整理增伤、易伤与抗性实测表" % (COURT_URL, KAIO_URL)
    )
    foot = shell.foot(STAMP, "", source=shell.COMPENDIUM_SRC, thanks=thanks)
    return "\n".join([head, nav, page_head, main, foot])


def _load_mod_variants(path: str = MOD_VARIANTS) -> dict[str, dict[str, str]]:
    if not os.path.isfile(path):
        return {}
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def _fill_mod_variant_hrefs(
    raw: dict[str, Any], variants: dict[str, dict[str, str]]
) -> None:
    """为护甲模组复合行变体（如 8 枚胸甲抗性模组）补齐 armor-mods 回链。"""
    if not variants:
        return
    for s in raw.get("sources") or ():
        if s.get("href"):
            continue
        meta = variants.get(str(s.get("name") or ""))
        if not meta:
            continue
        row = meta.get("row") or ""
        anchor = meta.get("anchor") or ""
        if row and anchor:
            s["href"] = "../armor-mods/index.html?q=%s#%s" % (quote(row), anchor)


def build(
    dr_path: str = DR_RULES,
    wd_path: str = WD_RULES,
    outdir: str = OUT_DIR,
) -> tuple[str, str]:
    """校验规则并原子写出 site/calc/{dr.json.gz,wd.json.gz,index.html}。"""
    for p in (dr_path, wd_path):
        if not os.path.isfile(p):
            markup.die("找不到规则文件：%s" % p)

    with open(dr_path, encoding="utf-8") as f:
        dr_raw: dict[str, Any] = json.load(f)
    with open(wd_path, encoding="utf-8") as f:
        wd_raw: dict[str, Any] = json.load(f)

    facts = resolve.shared()[0]
    _hydrate_mode("dr", dr_raw, facts)
    _hydrate_mode("wd", wd_raw, facts)
    s29_arts = set(load_s29_artifacts())
    shard_vers = load_shard_vers()
    mod_variants = _load_mod_variants()
    _fill_mod_variant_hrefs(dr_raw, mod_variants)
    _fill_mod_variant_hrefs(wd_raw, mod_variants)

    errs: list[str] = []
    _validate_mode("dr", dr_raw, facts, s29_arts, errs)
    _validate_mode("wd", wd_raw, facts, s29_arts, errs)
    if errs:
        head = "calc 规则校验失败（共 %d 项）：\n  " % len(errs)
        markup.die(head + "\n  ".join(errs[:30]))

    _sort_sources("dr", dr_raw, facts)
    _sort_sources("wd", wd_raw, facts)

    for raw_payload in (dr_raw, wd_raw):
        for s in raw_payload.get("sources") or ():
            if "refs" in s:
                s["hashes"] = [str(r).split(":", 1)[1] for r in s.pop("refs")]
            if isinstance(s.get("setHash"), str) and s["setHash"].startswith("set:"):
                s["setHash"] = s["setHash"][4:]

    dr_ver, dr_gz = pack_payload(dr_raw)
    wd_ver, wd_gz = pack_payload(wd_raw)
    page_html = render_html(
        dr_ver,
        wd_ver,
        shard_vers,
        len(dr_raw["sources"]),
        len(wd_raw["sources"]),
    )
    markup.assert_shape(page_html, "calc/index.html")

    os.makedirs(outdir, exist_ok=True)
    io_util.atomic_write(os.path.join(outdir, "dr.json.gz"), dr_gz)
    io_util.atomic_write(os.path.join(outdir, "wd.json.gz"), wd_gz)
    io_util.atomic_write(os.path.join(outdir, "index.html"), page_html)

    print(
        "calc/index.html —— %.1f KB；dr.json.gz %.1f KB（%d 条，v=%s）；wd.json.gz %.1f KB（%d 条，v=%s）"
        % (
            len(page_html.encode("utf-8")) / 1024,
            len(dr_gz) / 1024,
            len(dr_raw["sources"]),
            dr_ver,
            len(wd_gz) / 1024,
            len(wd_raw["sources"]),
            wd_ver,
        )
    )
    return dr_ver, wd_ver


def main() -> int:
    build()
    return 0


if __name__ == "__main__":
    sys.exit(main())
