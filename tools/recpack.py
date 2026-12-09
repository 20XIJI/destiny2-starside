#!/usr/bin/env python3
"""RecPack 编译器与读取器：将全部 20 个 NEW 记录块页编成确定性 .json.gz，供 engine.js 与构建下游共用。

所有 Destiny 领域逻辑留在 Python（rows.py / render.py / markup.py）；
RecPack 只保存预解好的语义结构、去重表（icons/plugs/paths/lbls/recs/e）与源稿方言串。
"""

from __future__ import annotations

from dataclasses import dataclass
import gzip
import hashlib
import json
import os
import re
from typing import Any, Callable, Iterator

import editmap
import icons as icons_mod
import markup
import render as layout
import rows
import shell

RECPACK_PAGES = frozenset(
    {
        "weapon-perks",
        "farming-sets",
        "legendary-primary",
        "legendary-special",
        "legendary-heavy",
        "shopping-primary",
        "shopping-special",
        "shopping-heavy",
        "shopping-other",
        "exotic-armor",
        "exotic-armors",
        "exotic-weapon",
        "exotic-weapons",
        "arc",
        "solar",
        "void",
        "stasis",
        "strand",
        "prismatic",
        "class-abilities",
    }
)

REC_DIR = os.path.join(shell.SITE, "assets", "rec")

_PACK_ATTR = re.compile(
    r'<main\b[^>]*\bdata-rec-pack="([^"]+)"[^>]*\bdata-rec-page="([^"]+)"'
)
_BR_RE = re.compile(r"<br\s*/?>")
_IMG_TOKEN_RE = re.compile(r"!\[i:\d+(?::[a-z-]+)?\]")


def pack_rel_from_site(slug: str) -> str:
    return "assets/rec/%s.json.gz" % slug


def pack_abs_path(slug: str) -> str:
    return os.path.join(shell.SITE, "assets", "rec", "%s.json.gz" % slug)


def detect_pack(html_text: str) -> tuple[str, str] | None:
    """若 HTML 壳带 RecPack 引导属性，返回 (data-rec-pack, data-rec-page)，否则 None。"""
    m = _PACK_ATTR.search(html_text)
    return (m.group(1), m.group(2)) if m else None


def load_pack(path: str) -> dict[str, Any]:
    with open(path, "rb") as f:
        return json.loads(gzip.decompress(f.read()).decode("utf-8"))


def resolve_pack_path(page_html_path: str, pack_attr: str) -> str:
    return os.path.normpath(os.path.join(os.path.dirname(page_html_path), pack_attr))


class PackBuilder:
    """单页 RecPack 的去重表与编译器。"""

    def __init__(self, outdir: str, origins: editmap.Origins) -> None:
        self.outdir = outdir
        self.origins = origins
        self._icon_checker = markup.Icons(outdir, 0)
        self.icons: list[Any] = []
        self._icon_at: dict[str, int] = {}
        self.plugs: list[list[Any]] = []
        self._plug_at: dict[tuple[str, int | None], int] = {}
        self.paths: list[str] = []
        self._path_at: dict[str, int] = {}
        self._e_inline_before: dict[int, str] = {}

    def add_icon(self, site_rel: str | None, sized: bool = False) -> int | None:
        """校验图标存在与内容哈希，登记进 icons[]（站点根相对路径；sized 时附带宽高）并返回下标。"""
        if not site_rel:
            return None
        norm = site_rel.replace("\\", "/").lstrip("/")
        if norm in self._icon_at:
            idx = self._icon_at[norm]
            if sized and isinstance(self.icons[idx], str):
                abs_path = os.path.join(shell.SITE, norm)
                rel_from_page = os.path.relpath(abs_path, self.outdir).replace(
                    os.sep, "/"
                )
                self._icon_checker.html(rel_from_page)
                w, h = self._icon_checker.size[rel_from_page]
                self.icons[idx] = [norm, w, h]
            return idx
        abs_path = os.path.join(shell.SITE, norm)
        if not os.path.exists(abs_path):
            return None
        rel_from_page = os.path.relpath(abs_path, self.outdir).replace(os.sep, "/")
        self._icon_checker.html(rel_from_page)
        w, h = self._icon_checker.size[rel_from_page]
        idx = len(self.icons)
        self.icons.append([norm, w, h] if sized else norm)
        self._icon_at[norm] = idx
        return idx

    def icon_for_key(self, p: layout.Page, key: str, sized: bool = False) -> int | None:
        got = rows.icon_file(key)
        if not got or not os.path.exists(os.path.join(shell.SITE, got)):
            rows.PROBLEMS.append(rows.Problem(p.page, p.name(key), "图标", "%s 没有图" % key))
            return None
        return self.add_icon(got, sized=sized)

    def rewrite_md_imgs(
        self, md: str, from_outdir: bool = False, cls: str = "inl", sized: bool = True
    ) -> str:
        """把源稿或记录里的 ![](path) 登记进 icons[] 并改写为 ![i:idx] 或 ![i:idx:cls]。"""
        if "![" not in md:
            return md

        def sub(m: re.Match[str]) -> str:
            raw = m.group(1)
            if from_outdir:
                abs_p = os.path.normpath(os.path.join(self.outdir, raw))
                site_rel = os.path.relpath(abs_p, shell.SITE).replace(os.sep, "/")
            else:
                site_rel = raw
            idx = self.add_icon(site_rel, sized=sized)
            if idx is None:
                return ""
            return "![i:%d:%s]" % (idx, cls) if cls else "![i:%d]" % idx

        return markup.IMG.sub(sub, md)

    def add_plug(self, name: str, icon_idx: int | None) -> int:
        k = (name, icon_idx)
        if k in self._plug_at:
            return self._plug_at[k]
        idx = len(self.plugs)
        self.plugs.append([name, icon_idx] if icon_idx is not None else [name])
        self._plug_at[k] = idx
        return idx

    def _add_path(self, path: str) -> int:
        if path in self._path_at:
            return self._path_at[path]
        idx = len(self.paths)
        self.paths.append(path)
        self._path_at[path] = idx
        return idx

    def spots(
        self,
        *items: tuple[str, str, str] | None,
        inline_text: str | None = None,
    ) -> list[int] | None:
        ids: list[int] = []
        for sp in items:
            if sp:
                n = self.origins.one(*sp)
                if n not in ids:
                    ids.append(n)
                if inline_text is not None and self.origins.rows[n][2] == inline_text:
                    self._e_inline_before[n] = inline_text
        return ids or None

    def title_md(self, p: layout.Page, key: str) -> str:
        if (rows.facts().at(key) or {}).get("onSets"):
            return self.rewrite_md_imgs(p.name(key))
        got = p.titles.get(key)
        if got:
            return self.rewrite_md_imgs(got)
        return self.rewrite_md_imgs(
            markup.spaced(markup.strip_pua(rows.name_of(key) or "").strip())
        )

    def name_md(self, key: str) -> str:
        return self.rewrite_md_imgs(
            markup.spaced(markup.strip_pua(rows.name_of(key) or "").strip())
        )

    def _compile_author_fields(
        self, p: layout.Page, a: dict[str, Any], key: str, who: str
    ) -> list[list[Any]]:
        got_fields = [
            (k, v)
            for k, v in sorted(a.items())
            if v
            and not k.startswith(("explanation_", "aegis_", "lgpig_"))
            and k not in layout.AU_PARAS
            and k not in layout.AU_SKIP
        ]
        fields: list[list[Any]] = []
        for k, v in got_fields:
            txt = self.rewrite_md_imgs(str(v))
            e_ids = self.spots(layout.au_spot(p, key, who, k), inline_text=txt)
            fields.append([str(layout.AU_LABEL.get(k) or k), txt, e_ids])
        return fields

    def _compile_author_paras(
        self,
        p: layout.Page,
        a: dict[str, Any],
        key: str,
        who: str,
        paired: list[str] | tuple[str, ...] = (),
        role_k: str = "role",
        role_raw: str | None = None,
    ) -> list[dict[str, Any]]:
        paras_raw = [
            (k, a[k]) for k in layout.AU_PARAS if a.get(k) and str(a[k]).strip()
        ]
        if who == "LGpig":
            for tk in ("lgpig_tier_explanation", "评级理由"):
                if a.get(tk) and str(a[tk]).strip():
                    paras_raw.insert(0, (tk, a[tk]))
        is_paired = bool(paired and len(paired) == len(paras_raw))
        paras: list[dict[str, Any]] = []
        if is_paired:
            role_e = self.spots(layout.au_spot(p, key, who, role_k))
            for t, (k, one) in zip(paired, paras_raw):
                md_s = self.rewrite_md_imgs(str(one))
                paras.append(
                    {
                        "tag": self.rewrite_md_imgs(t),
                        "te": role_e,
                        "md": md_s,
                        "e": self.spots(
                            layout.au_spot(p, key, who, k), inline_text=md_s
                        ),
                    }
                )
        else:
            for k, one in paras_raw:
                md_s = self.rewrite_md_imgs(str(one))
                paras.append(
                    {
                        "md": md_s,
                        "e": self.spots(
                            layout.au_spot(p, key, who, k), inline_text=md_s
                        ),
                    }
                )
        return paras

    def _author_rows(
        self, p: layout.Page, key: str, first: str | None = None
    ) -> list[dict[str, Any]]:
        rec = rows.facts().at(key) or {}
        au = rows.authors_of(rec)
        out: list[dict[str, Any]] = []
        for who, label, tier_key, cls in sorted(
            layout.AUTHORS, key=lambda x: x[0] != first
        ):
            a = au.get(who)
            if not a:
                continue
            tier_k = (
                tier_key if tier_key in a else ("评级" if "评级" in a else tier_key)
            )
            role_k = "role" if "role" in a else ("定位" if "定位" in a else "role")
            tier = a.get(tier_k)
            role_raw = a.get(role_k)
            role = [
                x.strip()
                for x in (role_raw or "").split(markup.CELL_BREAK)
                if x.strip()
            ]
            fields = self._compile_author_fields(p, a, key, who)
            paras = self._compile_author_paras(p, a, key, who, role, role_k, role_raw)
            paired = bool(paras and "tag" in paras[0])

            tags_obj = None
            if not paired and role:
                role_items = [self.rewrite_md_imgs(t) for t in role]
                tags_obj = {
                    "items": role_items,
                    "e": self.spots(
                        layout.au_spot(p, key, who, role_k),
                        inline_text=markup.CELL_BREAK.join(role_items),
                    )
                    if role_raw
                    else None,
                }

            tier_obj = None
            tier_long = None
            if tier and len(tier) <= 4:
                tier_obj = {
                    "t": str(tier),
                    "c": cls,
                    "e": self.spots(
                        layout.au_spot(p, key, who, tier_k), inline_text=str(tier)
                    ),
                }
            elif tier:
                t_md = self.rewrite_md_imgs(str(tier))
                tier_long = {
                    "md": t_md,
                    "e": self.spots(
                        layout.au_spot(p, key, who, tier_k), inline_text=t_md
                    ),
                }

            if not (tier_obj or tier_long or tags_obj or fields or paras):
                continue
            row_obj: dict[str, Any] = {"w": who.lower(), "l": label}
            if tier_obj:
                row_obj["t"] = tier_obj
            if tier_long:
                row_obj["tl"] = tier_long
            if tags_obj:
                row_obj["tg"] = tags_obj
            if fields:
                row_obj["f"] = fields
            if paras:
                row_obj["p"] = paras
            out.append(row_obj)
        return out

    def _compile_exotic_au_box(
        self, p: layout.Page, key: str, au: dict[str, Any], with_label: bool
    ) -> dict[str, Any] | None:
        if not au:
            return None
        tier_k = (
            "lgpig_tier"
            if "lgpig_tier" in au
            else ("评级" if "评级" in au else "lgpig_tier")
        )
        role_k = "role" if "role" in au else ("定位" if "定位" in au else "role")
        tier_raw = au.get(tier_k) or ""
        role_raw = au.get(role_k) or ""
        role_list = [x.strip() for x in role_raw.split(markup.CELL_BREAK) if x.strip()]

        pills: list[list[Any]] = []
        if tier_raw:
            t_mark = self.spots(layout.au_spot(p, key, "LGpig", tier_k))
            for seg in tier_raw.split(markup.CELL_BREAK):
                seg = seg.strip()
                if seg:
                    pills.append([self.rewrite_md_imgs(seg), t_mark])
        f_row = self._compile_author_fields(p, au, key, "LGpig")
        verdict = self._compile_author_paras(
            p, au, key, "LGpig", role_list, role_k, role_raw
        )
        has_why = bool(verdict and "tag" in verdict[0])
        if not pills and role_list and not has_why:
            r_mark = self.spots(layout.au_spot(p, key, "LGpig", role_k))
            for seg in role_list:
                pills.append([self.rewrite_md_imgs(seg), r_mark])
        if not (pills or f_row or verdict):
            return None
        box: dict[str, Any] = {}
        if with_label:
            box["lbl"] = 1
        if pills:
            box["pills"] = pills
        if f_row:
            box["f"] = f_row
        if verdict:
            box["p"] = verdict
        return box

    def _compile_stats(self, p: layout.Page, key: str) -> list[list[Any]]:
        rec = rows.facts().at(key) or {}
        if layout.kind(key) in ("plug", "exotic", "weapon", "armor"):
            return []
        out: list[list[Any]] = []
        cost = (rec.get("plug") or {}).get("energyCost")
        if cost is None and p.zh(key).get("费用"):
            md = self.rewrite_md_imgs(str(p.zh(key)["费用"]))
            e_ids = self.spots(p.spot(key, "i18n/zh-CN/费用", "费用"), inline_text=md)
            out.append(["cost_md", md, e_ids])
        elif cost is not None:
            out.append(
                ["cost", "碎片消耗" if layout.kind(key) == "fragment" else "费用", cost]
            )
        if rec.get("onSets"):
            got = rows.set_count(key)
            if got:
                out.append(["set", got])
        if rec.get("site_superTier"):
            out.append(["super", rec["site_superTier"]])
        if rec.get("site_cooldownSeconds") is not None:
            pvp = rec.get("site_cooldownSecondsPvp")
            out.append(
                [
                    "cd",
                    str(rec["site_cooldownSeconds"]),
                    str(pvp) if pvp is not None else None,
                ]
            )
        if rec.get("site_recoveryMultiplier") is not None:
            out.append(["rec", str(rec["site_recoveryMultiplier"])])
        attributes = p.zh(key).get("属性变化")
        if attributes:
            md = self.rewrite_md_imgs(str(attributes))
            e_ids = self.spots(
                p.spot(key, "i18n/zh-CN/属性变化", "属性变化"), inline_text=md
            )
            out.append(["attr", md, e_ids])
        for s in rec.get("investmentStats") or ():
            name = rows.zh(rows.facts().stats.get(str(s["statTypeHash"])) or {}).get(
                "name", ""
            )
            if name == "星相能量容量":
                out.append(["slots", int(s["value"])])
            elif not attributes and name and "消耗" not in name and s["value"]:
                out.append(["stat", name, int(s["value"])])
        return out

    def _compile_members(self, p: layout.Page, key: str) -> list[list[Any]]:
        got = [str(m) for m in (rows.facts().at(key) or {}).get("members") or ()]
        return [[self.icon_for_key(p, m, sized=True), self.name_md(m)] for m in got]

    def _compile_member_text(self, p: layout.Page, key: str) -> list[list[Any]]:
        rec = rows.facts().at(key) or {}
        if not rows.combo(rec) or p.page not in rows.BODY:
            return []
        own = set(rows.heads(p.page))
        out: list[list[Any]] = []
        seen: set[str] = set()
        for m in (rec.get("members") or ())[1:]:
            got = rows.zh(rows.facts().at(str(m))).get("realgame_details", "").strip()
            if got and str(m) not in own and got not in seen:
                seen.add(got)
                md = self.rewrite_md_imgs(got)
                e_ids = self.spots(
                    p.spot(str(m), "i18n/zh-CN/realgame_details", "说明"),
                    inline_text=md,
                )
                out.append([md, e_ids])
        return out

    def _compile_subs(
        self, p: layout.Page, key: str, include_enh_wt: bool = True
    ) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        if include_enh_wt:
            for i, e in enumerate((rows.facts().at(key) or {}).get("enhanced") or []):
                by_list = [
                    [
                        self.icon_for_key(p, str(b), sized=True),
                        layout.elem_token(str(b)),
                        self.name_md(str(b)),
                    ]
                    for b in e["by"]
                ]
                md = self.rewrite_md_imgs(str(e["realgame_details"]))
                e_ids = self.spots(
                    p.spot(key, "enhanced/%d/realgame_details" % i, "星相强化"),
                    inline_text=md,
                )
                out.append(
                    {
                        "t": "enh",
                        "dn": "%s（%s）"
                        % (p.name(key), "、".join(p.name(str(b)) for b in e["by"])),
                        "by": by_list,
                        "md": md,
                        "e": e_ids,
                    }
                )
            names = rows.type_names()
            for i, w in enumerate(
                (rows.facts().at(key) or {}).get("weaponTypes") or []
            ):
                who = "、".join(names.get(t, str(t)) for t in w["itemSubType"])
                md = self.rewrite_md_imgs(str(w["realgame_details"]))
                e_ids = self.spots(
                    p.spot(
                        key,
                        "weaponTypes/%d/realgame_details" % i,
                        "%s 上的说明" % who,
                    ),
                    inline_text=md,
                )
                out.append(
                    {
                        "t": "wt",
                        "dn": "%s（%s）" % (p.name(key), who),
                        "who": who,
                        "md": md,
                        "e": e_ids,
                    }
                )
        for k in rows.subs_of(p.page, key):
            z = p.zh(k)
            if not z.get("site_when"):
                markup.die("组合 %s 画成子行却没写 site_when" % k)
            mem = [str(m) for m in (rows.facts().at(k) or {}).get("members") or ()][1:]
            wh = self.rewrite_md_imgs(str(z["site_when"]))
            we = self.spots(
                p.spot(k, "i18n/zh-CN/site_when", "子行标题"), inline_text=wh
            )
            md = self.rewrite_md_imgs(str(z.get("realgame_details", "")))
            e_ids = self.spots(
                p.spot(k, "i18n/zh-CN/realgame_details", "说明"), inline_text=md
            )
            mtxt = self._compile_member_text(p, k)
            cb_obj: dict[str, Any] = {
                "t": "cb",
                "dn": p.name(k),
                "wh": wh,
                "we": we,
                "mem": [
                    [self.icon_for_key(p, m, sized=True), self.name_md(m)] for m in mem
                ],
                "md": md,
                "e": e_ids,
            }
            if mtxt:
                cb_obj["mtxt"] = mtxt
            out.append(cb_obj)
        return out

    def _compile_perk_chips(self, p: layout.Page, key: str) -> dict[str, Any] | None:
        got = rows.exotic_perks(key)
        picked = {n for group in got.picks for n in group}
        fix = [
            [
                self.icon_for_key(p, got.icons[n], sized=True),
                markup.strip_pua(n),
            ]
            for n in got.names
            if n not in picked
        ]
        picks = [
            [
                [
                    self.icon_for_key(p, got.icons[n], sized=True),
                    markup.strip_pua(n),
                ]
                for n in group
            ]
            for group in got.picks
        ]
        if not fix and not picks:
            return None
        res: dict[str, Any] = {}
        if fix:
            res["fix"] = fix
        if picks:
            res["picks"] = picks
        return res

    def _compile_catalyst_meta(self, key: str) -> list[str | None] | None:
        ci = ((rows.facts().at(key) or {}).get("derived") or {}).get("catalystInfo")
        if not ci:
            return None
        src = ci.get("source")
        prog = ci.get("progress")
        if not src and not prog:
            return None
        return [src, prog]

    def _weapon_au_spot(
        self, p: layout.Page, key: str, who: str, field: str
    ) -> tuple[str, str, str]:
        return p.spot(
            key,
            "i18n/zh-CN/site_authors/%s/%s" % (who, field),
            layout.au_label(who, field),
        )

    def compile_weapon(
        self, p: layout.Page, key: str, rank: int, author: str
    ) -> dict[str, Any]:
        rec = rows.facts().at(key) or {}
        au_all = rows.authors_of(rec)
        A, L = au_all.get("Aegis") or {}, au_all.get("LGpig") or {}
        d = rec.get("derived") or {}
        arch = d.get("archetype")
        frame = p.name(str(arch)) if arch else ""
        rate = (
            ((rows.facts().at(str(arch)) or {}).get("derived") or {})
            .get("rate", {})
            .get(str(rec.get("itemSubType")))
            if arch
            else None
        )
        el = rows.ELEMENT.get(rec.get("defaultDamageType") or 0)
        ammo = rows.stat_of(rec, rows.AMMO_GEN)
        gun_ico = self.icon_for_key(p, key)

        mini: list[dict[str, Any]] = []
        if el:
            el_ico = self.add_icon(
                layout.stem(icons_mod.ELEM[rec["defaultDamageType"]])
            )
            mini.append({"i": el_ico, "c": el[0], "t": el[1]})
        if rate:
            mini.append({"k": "射速", "v": str(rate)})
        if ammo is not None:
            mini.append({"k": "弹药生成", "v": str(ammo)})
        if d.get("season"):
            mini.append({"k": "赛季", "v": str(d["season"])})

        facts_rows: list[list[Any]] = []
        if frame:
            short = frame
            for tail in ("框架", "热量武器"):
                if short.endswith(tail) and len(short) > len(tail):
                    short = short[: -len(tail)]
            facts_rows.append(
                ["框架", {"i": self.icon_for_key(p, str(arch)), "t": short}]
            )
        if d.get("breakerType"):
            facts_rows.append(
                [
                    "勇士",
                    {
                        "i": self.add_icon(rows.champ_path(d["breakerType"])),
                        "t": layout.BREAKER_SHORT[d["breakerType"]],
                    },
                ]
            )
        src = A.get("aegis_source") or L.get("lgpig_source")
        if src:
            src_md = self.rewrite_md_imgs(str(src))
            src_e = self.spots(
                layout.au_spot(p, key, "Aegis", "aegis_source")
                if A.get("aegis_source")
                else layout.au_spot(p, key, "LGpig", "lgpig_source"),
                inline_text=src_md,
            )
            facts_rows.append(["来源", {"md": src_md, "e": src_e}])

        slots: list[dict[str, Any]] = []
        for _, field in layout.SLOTS:
            a, l_ = layout.picks(A.get(field)), layout.picks(L.get(field))
            mark = dict(l_)
            mark.update(dict(a))
            order = [n for n, _ in a] + [n for n, _ in l_ if n not in dict(a)]
            la, ll = {n for n, _ in a}, {n for n, _ in l_}
            slot_items: list[list[Any]] = []
            for n in order:
                got = rows.resolve.perk_key(rows.facts(), [key], n)
                if got is None:
                    slot_items.append([n])
                else:
                    path = next(
                        (rows.icon_file(h) for h in got if rows.icon_file(h)), None
                    )
                    p_ico = self.add_icon(path) if path else None
                    p_idx = self.add_plug(n, p_ico)
                    by = "al" if n in la and n in ll else "a" if n in la else "l"
                    slot_items.append([p_idx, 1 if mark[n] else 0, by])
            slot_e = self.spots(
                self._weapon_au_spot(p, key, "Aegis", field),
                self._weapon_au_spot(p, key, "LGpig", field)
                if (field in L or field in ("perk1", "perk2"))
                else None,
            )
            slot_obj: dict[str, Any] = {"p": slot_items}
            if slot_e:
                slot_obj["e"] = slot_e
            slots.append(slot_obj)

        mws = [
            x.strip()
            for x in (A.get("masterwork") or "")
            .replace("\n", markup.CELL_BREAK)
            .split(markup.CELL_BREAK)
            if x.strip()
        ]
        mw_items: list[list[Any]] = []
        for mw in mws:
            mwp = layout.masterwork_plug(key, mw)
            if mwp:
                mw_ico = self.icon_for_key(p, mwp)
                mw_name = p.name(mwp).split("：", 1)[1]
                mw_items.append([mw_ico, mw_name])
            else:
                mw_items.append([None, mw])
        mw_e = self.spots(self._weapon_au_spot(p, key, "Aegis", "masterwork"))
        mw_obj: dict[str, Any] = {"mw": mw_items}
        if mw_e:
            mw_obj["e"] = mw_e
        slots.append(mw_obj)

        au_rows = self._author_rows(p, key, author)
        au_empty: list[list[Any]] = []
        for who, who_label, req_fields in (
            ("Aegis", "Aegis", ("aegis_tier", "aegis_source", "explanation_1")),
            ("LGpig", "小棒猪", ("lgpig_tier", "lgpig_source", "lgpig_tier_explanation")),
        ):
            blk = A if who == "Aegis" else L
            missing = [
                self._weapon_au_spot(p, key, who, fk)
                for fk in req_fields
                if not (blk.get(fk) and str(blk.get(fk)).strip())
            ]
            if missing:
                e_ids = self.spots(*missing)
                if e_ids:
                    au_empty.append([who_label, e_ids])
        n_au = len(au_rows)
        au_cls = " has-au has-au2" if n_au >= 2 else (" has-au" if n_au == 1 else "")

        pri_tier = (
            A.get("aegis_tier") if author == "Aegis" else L.get("lgpig_tier")
        ) or ""
        pri_tier_s = markup.text_of(markup.inline(pri_tier)).strip()
        base_tier = re.sub(r"[（(][^）)]*[）)]", "", pri_tier_s).strip()
        t_cls = "by-a" if author == "Aegis" else "by-l"
        rank_obj: dict[str, Any] = {"n": rank}
        if base_tier and len(base_tier) <= 4:
            rank_obj["t"] = base_tier
            rank_obj["tc"] = t_cls

        attrs: dict[str, list[str]] = {}
        if base_tier and len(base_tier) <= 4:
            attrs["tier"] = [base_tier]
        if el:
            attrs["elem"] = [el[1]]
        if d.get("breakerType"):
            attrs["champ"] = [layout.BREAKER_SHORT[d["breakerType"]]]
        attrs["both"] = ["双推" if (A and L) else "单评"]

        id_obj: dict[str, Any] = {
            "i": gun_ico,
            "nm": self.title_md(p, key),
            "mini": mini,
        }
        if key.isdigit():
            id_obj["href"] = "../weapons/index.html?w=%s" % key

        res: dict[str, Any] = {
            "kind": "r-weapon",
            "key": key,
            "cls": "rec r-weapon" + au_cls,
            "attrs": attrs,
            "rank": rank_obj,
            "id": id_obj,
            "facts": facts_rows,
            "slots": slots,
            "au": au_rows,
        }
        if au_empty:
            res["au_e"] = au_empty
        return res

    def compile_plain(
        self,
        p: layout.Page,
        key: str,
        cols: list[str],
        narrow: str,
        fam: str,
    ) -> dict[str, Any]:
        z = p.zh(key)
        field = (
            "realgame_details"
            if z.get("realgame_details") or not z.get("效果")
            else "效果"
        )
        raw_body = markup.strip_pua(
            z.get("realgame_details") or z.get("效果") or z.get("database_details", "")
        )
        body_md = self.rewrite_md_imgs(raw_body)
        body_e = self.spots(
            p.spot(key, "i18n/zh-CN/" + field, "说明"), inline_text=body_md
        )
        mem = self._compile_members(p, key)
        mtxt = self._compile_member_text(p, key)
        subs = self._compile_subs(p, key, include_enh_wt=True)

        id_obj: dict[str, Any] = {
            "i": self.icon_for_key(p, key, sized=True),
            "nm": self.title_md(p, key),
        }

        if fam == "r-farm-exo":
            au_rec = (rows.authors_of(rows.facts().at(key) or {}) or {}).get("LGpig") or {}
            au_box = self._compile_exotic_au_box(p, key, au_rec, with_label=True)
            attrs: dict[str, list[str]] = (
                {"slot": ["永劫教派"]}
                if z.get("itemTypeDisplayName") == "永劫教派模组"
                else {}
            )
            obj: dict[str, Any] = {
                "kind": "r-farm-plain",
                "key": key,
                "cls": "rec r-farm-exo",
                "id": id_obj,
                "body": [body_md, body_e],
            }
            if attrs:
                obj["attrs"] = attrs
            if mem:
                obj["mem"] = mem
            if mtxt:
                obj["mtxt"] = mtxt
            if subs:
                obj["subs"] = subs
            if au_box:
                obj["au_box"] = au_box
            return obj

        au_rows = self._author_rows(p, key, "LGpig")
        cls = "rec r-plain r-c%d%s%s" % (
            len(cols),
            narrow,
            " has-au" if au_rows else "",
        )
        obj = {
            "kind": "r-plain",
            "key": key,
            "cls": cls,
            "id": id_obj,
            "body": [body_md, body_e],
        }
        if mem:
            obj["mem"] = mem
        if mtxt:
            obj["mtxt"] = mtxt
        if subs:
            obj["subs"] = subs
        if "st" in cols:
            obj["st"] = self._compile_stats(p, key)
        if "src" in cols:
            src_k = "site_source" if z.get("site_source") else "来源"
            src_raw = z.get(src_k) or ""
            src_md = self.rewrite_md_imgs(str(src_raw)) if src_raw else ""
            src_e = (
                self.spots(
                    p.spot(key, "i18n/zh-CN/" + src_k, "来源"), inline_text=src_md
                )
                if src_raw
                else None
            )
            obj["src"] = [src_md, src_e]
        if au_rows:
            obj["au"] = au_rows
        return obj

    def compile_exotic_farm(
        self, p: layout.Page, key: str, rank: int
    ) -> dict[str, Any]:
        rec = rows.facts().at(key) or {}
        z = p.zh(key)
        au = (rows.authors_of(rec) or {}).get("LGpig") or {}
        d = rec.get("derived") or {}
        season = d.get("season")
        el = rows.ELEMENT.get(rec.get("defaultDamageType") or 0)
        is_armor = rec.get("itemType") == 2 or p.page == "exotic-armors"
        href = (
            (
                "../weapons/index.html?s=armor&w=%s" % key
                if is_armor
                else "../weapons/index.html?w=%s" % key
            )
            if key.isdigit()
            else None
        )
        gun_ico = self.icon_for_key(p, key, sized=True)
        id_subs = [x for x in (z.get("itemTypeDisplayName"), "赛季 %s" % season if season else "") if x]
        mini: list[dict[str, Any]] = []
        if el and not is_armor:
            mini.append(
                {
                    "i": self.add_icon(
                        layout.stem(icons_mod.ELEM[rec["defaultDamageType"]])
                    ),
                    "c": el[0],
                    "t": el[1],
                }
            )
        if d.get("breakerType"):
            mini.append(
                {
                    "i": self.add_icon(rows.champ_path(d["breakerType"])),
                    "t": layout.BREAKER_SHORT[d["breakerType"]],
                }
            )
        id_obj: dict[str, Any] = {
            "i": gun_ico,
            "nm": self.title_md(p, key),
            "idx": rank,
        }
        if id_subs:
            id_obj["subs"] = id_subs
        if mini:
            id_obj["mini"] = mini
        if href:
            id_obj["href"] = href

        au_box = self._compile_exotic_au_box(p, key, au, with_label=False)
        perk = (
            self._compile_perk_chips(p, key) if layout.kind(key) == "exotic" else None
        )

        parts: list[list[Any]] = []
        if layout.kind(key) == "exotic":
            for k, t in rows.exotic_parts(key, z.get("realgame_details", "")):
                md_s = self.rewrite_md_imgs(str(t))
                e_ids = self.spots(
                    p.spot(k, "i18n/zh-CN/realgame_details", "说明"), inline_text=md_s
                )
                parts.append([md_s, e_ids])
        else:
            field = (
                "realgame_details"
                if z.get("realgame_details") or not z.get("效果")
                else "效果"
            )
            raw_t = markup.strip_pua(
                z.get("realgame_details")
                or z.get("效果")
                or z.get("database_details", "")
            )
            if raw_t:
                md_s = self.rewrite_md_imgs(raw_t)
                e_ids = self.spots(
                    p.spot(key, "i18n/zh-CN/" + field, "说明"), inline_text=md_s
                )
                parts.append([md_s, e_ids])

        subs = self._compile_subs(p, key, include_enh_wt=False)
        cat = self._compile_catalyst_meta(key)

        tier_k = (
            "lgpig_tier"
            if "lgpig_tier" in au
            else ("评级" if "评级" in au else "lgpig_tier")
        )
        role_k = "role" if "role" in au else ("定位" if "定位" in au else "role")
        tiers, scenes, pairs = layout._farm_tiers_scenes(
            au.get(tier_k) or "", au.get(role_k) or ""
        )
        attrs: dict[str, list[str]] = {}
        if scenes:
            attrs["scene"] = scenes
        if is_armor:
            slot = z.get("itemTypeDisplayName") or ""
            if slot == "固有":
                attrs["slot"] = ["职业金"]
            elif key in ("796577360", "859709617", "2615220262"):
                attrs["slot"] = [slot, "永劫教派"] if slot else ["永劫教派"]
            elif slot:
                attrs["slot"] = [slot]
        else:
            if tiers:
                attrs["tier"] = tiers
            if pairs:
                attrs["pairs"] = pairs
            if el:
                attrs["elem"] = [el[1]]
            if d.get("breakerType"):
                attrs["champ"] = [layout.BREAKER_SHORT[d["breakerType"]]]

        obj: dict[str, Any] = {
            "kind": "r-farm-exo",
            "key": key,
            "cls": "rec r-farm-exo",
            "id": id_obj,
        }
        if attrs:
            obj["attrs"] = attrs
        if au_box:
            obj["au_box"] = au_box
        if perk:
            obj["perk"] = perk
        if cat:
            obj["cat"] = cat
        if parts:
            obj["parts"] = parts
        if subs:
            obj["subs"] = subs
        return obj

    def compile_exotic(self, p: layout.Page, key: str) -> dict[str, Any]:
        rec = rows.facts().at(key) or {}
        z = p.zh(key)
        au = (rows.authors_of(rec) or {}).get("LGpig") or {}
        d = rec.get("derived") or {}
        season = d.get("season")
        el = rows.ELEMENT.get(rec.get("defaultDamageType") or 0)
        is_armor = rec.get("itemType") == 2 or p.page == "exotic-armor"
        href = (
            (
                "../weapons/index.html?s=armor&w=%s" % key
                if is_armor
                else "../weapons/index.html?w=%s" % key
            )
            if key.isdigit()
            else None
        )
        gun_ico = self.icon_for_key(p, key, sized=True)
        id_subs = [x for x in (z.get("itemTypeDisplayName"), "赛季 %s" % season if season else "") if x]
        mini: list[dict[str, Any]] = []
        if el and not is_armor:
            mini.append(
                {
                    "i": self.add_icon(
                        layout.stem(icons_mod.ELEM[rec["defaultDamageType"]])
                    ),
                    "c": el[0],
                    "t": el[1],
                }
            )
        if d.get("breakerType"):
            mini.append(
                {
                    "i": self.add_icon(rows.champ_path(d["breakerType"])),
                    "t": layout.BREAKER_SHORT[d["breakerType"]],
                }
            )
        id_obj: dict[str, Any] = {"i": gun_ico, "nm": self.title_md(p, key)}
        if id_subs:
            id_obj["subs"] = id_subs
        if mini:
            id_obj["mini"] = mini
        if href:
            id_obj["href"] = href

        perk = self._compile_perk_chips(p, key)
        parts: list[list[Any]] = []
        for k, t in rows.exotic_parts(key, z.get("realgame_details", "")):
            md_s = self.rewrite_md_imgs(str(t))
            e_ids = self.spots(
                p.spot(k, "i18n/zh-CN/realgame_details", "说明"), inline_text=md_s
            )
            parts.append([md_s, e_ids])
        subs = self._compile_subs(p, key, include_enh_wt=False)
        cat = self._compile_catalyst_meta(key)
        au_box = self._compile_exotic_au_box(p, key, au, with_label=True)

        tier_k = (
            "lgpig_tier"
            if "lgpig_tier" in au
            else ("评级" if "评级" in au else "lgpig_tier")
        )
        role_k = "role" if "role" in au else ("定位" if "定位" in au else "role")
        tiers, scenes, pairs = layout._farm_tiers_scenes(
            au.get(tier_k) or "", au.get(role_k) or ""
        )
        attrs: dict[str, list[str]] = {}
        if is_armor:
            slot = z.get("itemTypeDisplayName") or ""
            if slot == "固有":
                attrs["slot"] = ["职业金"]
            elif key in ("796577360", "859709617", "2615220262"):
                attrs["slot"] = [slot, "永劫教派"] if slot else ["永劫教派"]
            elif slot:
                attrs["slot"] = [slot]
            if scenes:
                attrs["scene"] = scenes
        else:
            if scenes:
                attrs["scene"] = scenes
            if d.get("breakerType"):
                attrs["champ"] = [layout.BREAKER_SHORT[d["breakerType"]]]
            if tiers:
                attrs["tier"] = tiers
            if pairs:
                attrs["pairs"] = pairs
            if el:
                attrs["elem"] = [el[1]]

        obj: dict[str, Any] = {
            "kind": "r-exotic",
            "key": key,
            "cls": "rec r-farm-exo",
            "id": id_obj,
        }
        if attrs:
            obj["attrs"] = attrs
        if perk:
            obj["perk"] = perk
        if parts:
            obj["parts"] = parts
        if subs:
            obj["subs"] = subs
        if cat:
            obj["cat"] = cat
        if au_box:
            obj["au_box"] = au_box
        return obj

    def compile_set_farm(self, p: layout.Page, key: str, rank: int) -> dict[str, Any]:
        rec = rows.facts().at(key) or {}
        z = p.zh(key)
        au = (rows.authors_of(rec) or {}).get("LGpig") or {}
        pieces = markup.text_of(layout.stats_of(p, key), collapse=True).strip()
        id_obj: dict[str, Any] = {
            "i": self.icon_for_key(p, key, sized=True),
            "nm": self.title_md(p, key),
            "idx": rank,
        }
        if pieces:
            id_obj["piece"] = pieces

        f_row = self._compile_author_fields(p, au, key, "LGpig")
        verdict = self._compile_author_paras(p, au, key, "LGpig")
        field = (
            "realgame_details"
            if z.get("realgame_details") or not z.get("效果")
            else "效果"
        )
        raw_ef = markup.strip_pua(
            z.get("realgame_details") or z.get("效果") or z.get("database_details", "")
        )
        ef_md = self.rewrite_md_imgs(raw_ef)
        ef_e = (
            self.spots(
                p.spot(key, "i18n/zh-CN/" + field, "说明"), inline_text=ef_md
            )
            if raw_ef
            else None
        )

        obj: dict[str, Any] = {
            "kind": "r-farm-set",
            "key": key,
            "cls": "rec r-farm-set",
            "id": id_obj,
        }
        if pieces:
            obj["attrs"] = {"pieces": [pieces]}
        if f_row:
            obj["f"] = f_row
        if verdict:
            obj["p"] = verdict
        if ef_md:
            obj["ef"] = [ef_md, ef_e]
        return obj

    def _compile_spirit(self, p: layout.Page, key: str) -> dict[str, Any]:
        md_s = self.rewrite_md_imgs(str(p.zh(key).get("realgame_details", "")))
        e_ids = (
            self.spots(
                p.spot(key, "i18n/zh-CN/realgame_details", "说明"), inline_text=md_s
            )
            if md_s
            else None
        )
        return {
            "k": key,
            "i": self.icon_for_key(p, key, sized=True),
            "nm": self.title_md(p, key),
            "md": md_s,
            "e": e_ids,
        }

    def compile_class_items(
        self, p: layout.Page, keys: list[str]
    ) -> dict[str, Any]:
        cols: dict[str, tuple[list[str], list[str]]] = {}
        for k in keys:
            got = (rows.facts().at(k) or {}).get("site_perkColumns")
            if not got:
                markup.die("%s 没有 site_perkColumns，两栏画不出来" % k)
            cols[k] = ([str(x) for x in got[0]], [str(x) for x in got[1]])
        shared = [set.intersection(*[set(cols[k][i]) for k in keys]) for i in (0, 1)]

        def make_grp(
            hdr: dict[str, Any], left: list[str], right: list[str]
        ) -> dict[str, Any]:
            items: list[dict[str, Any]] = []
            for i in range(max(len(left), len(right))):
                l_obj = self._compile_spirit(p, left[i]) if i < len(left) else None
                r_obj = self._compile_spirit(p, right[i]) if i < len(right) else None
                items.append(
                    {
                        "kind": "sp-row",
                        "key": (l_obj["k"] if l_obj else (r_obj["k"] if r_obj else "")),
                        "cls": "sp-row rec",
                        "attrs": {"slot": ["职业金"]},
                        "l": l_obj,
                        "r": r_obj,
                    }
                )
            return {"wrap": "ci", "hdr": hdr, "items": items}

        groups_out = [
            make_grp(
                {
                    "icons": [self.icon_for_key(p, k, sized=True) for k in keys],
                    "dim": "三件职业物品都能开出",
                },
                [h for h in cols[keys[0]][0] if h in shared[0]],
                [h for h in cols[keys[0]][1] if h in shared[1]],
            )
        ]
        for k in keys:
            groups_out.append(
                make_grp(
                    {
                        "icons": [self.icon_for_key(p, k, sized=True)],
                        "exo": self.name_md(k),
                        "dim": p.zh(k).get("itemTypeDisplayName", ""),
                    },
                    [h for h in cols[k][0] if h not in shared[0]],
                    [h for h in cols[k][1] if h not in shared[1]],
                )
            )
        return {"head": None, "groups": groups_out, "keys": list(keys)}

    def compile_matrix(
        self, p: layout.Page, section: str
    ) -> list[dict[str, Any]]:
        got = rows.matrix(p.page)
        out: list[dict[str, Any]] = []
        for sec in got or ():
            if sec["节"] != section:
                continue
            cols = [
                [
                    self.add_icon(c["图"], sized=True) if c.get("图") else None,
                    c["名"],
                ]
                for c in sec["列"]
            ]
            mx_rows: list[dict[str, Any]] = []
            for rk, cells in sec["行"].items():
                p.matrix_rows.add(rk)
                mx_rows.append(
                    {
                        "kind": "mx-row",
                        "key": rk,
                        "cls": "mx-row rec",
                        "id": {
                            "i": self.icon_for_key(p, rk, sized=True),
                            "nm": self.name_md(rk),
                        },
                        "cells": [
                            [self.icon_for_key(p, c, sized=True), self.name_md(c)]
                            for c in cells
                        ],
                    }
                )
            out.append({"cols": cols, "rows": mx_rows})
        return out

    def compile_section_blocks(
        self,
        p: layout.Page,
        groups: list[tuple[str | None, list[str]]],
        section: str = "",
        author: str = "Aegis",
    ) -> dict[str, Any] | None:
        keys = [k for _, ks in groups for k in ks]
        if not keys:
            return None
        if all(layout.is_class_item(k) for k in keys):
            return self.compile_class_items(p, keys)

        mx_list = self.compile_matrix(p, section) if rows.matrix(p.page) else []

        kinds = {layout.kind(k) for k in keys}
        main_kind = max(
            kinds, key=lambda k: sum(1 for x in keys if layout.kind(x) == k)
        )
        is_farm_exo = p.page in ("exotic-weapons", "exotic-armors")
        is_farm_set = p.page == "farming-sets"
        fam = (
            "r-farm-exo"
            if is_farm_exo
            or main_kind == "exotic"
            or p.page in ("exotic-weapon", "exotic-armor")
            else "r-farm-set"
            if is_farm_set
            else "r-weapon"
            if main_kind == "weapon"
            else "r-plain"
        )
        cols: list[str] = []
        narrow = ""
        if fam == "r-plain":
            vals = [markup.text_of(layout.stats_of(p, k)) for k in keys]
            if any(vals):
                cols.append("st")
                narrow = " r-narrow" if max(len(v) for v in vals) <= 10 else ""
            if any(
                p.zh(k).get("site_source") or p.zh(k).get("来源") for k in keys
            ):
                cols.append("src")
            heads = layout.HEADS[fam] + [
                (("c", "数值") if c == "st" else ("c", "来源")) for c in cols
            ]
            head_spec: list[Any] = [
                "r-plain r-c%d%s" % (len(cols), narrow),
                [list(pair) for pair in heads],
            ]
        else:
            heads = layout.HEADS[fam]
            if p.page in ("exotic-weapon", "exotic-armor"):
                heads = [("c", "异域装备"), ("l", "异域特性 · 机制详解 · 作者评价")]
            head_spec = [fam, [list(pair) for pair in heads]]

        out_groups: list[dict[str, Any]] = []
        for label, ks in groups:
            items_list: list[dict[str, Any]] = []
            for i, k in enumerate(ks, 1):
                if k in p.matrix_rows:
                    continue
                kd = layout.kind(k)
                if is_farm_exo:
                    items_list.append(self.compile_exotic_farm(p, k, i))
                elif is_farm_set:
                    items_list.append(self.compile_set_farm(p, k, i))
                elif kd == "exotic":
                    items_list.append(self.compile_exotic(p, k))
                elif kd == "weapon":
                    items_list.append(self.compile_weapon(p, k, i, author))
                else:
                    items_list.append(self.compile_plain(p, k, cols, narrow, fam))
            out_groups.append(
                {
                    "l": self.rewrite_md_imgs(label) if label else None,
                    "items": items_list,
                }
            )

        res: dict[str, Any] = {"head": head_spec, "groups": out_groups}
        if mx_list:
            res["mx"] = mx_list
        return res

    def finalize(self, pages: dict[str, Any]) -> tuple[bytes, str]:
        used_recs = {row[0] for row in self.origins.rows}
        recs_out = {r: h for r, h in self.origins.recs.items() if r in used_recs}
        rids = list(recs_out.keys())
        rid_at = {r: i for i, r in enumerate(rids)}
        key_names: dict[str, str] = {}
        for page in pages.values():
            for sec in page.get("secs") or ():
                for grp in sec.get("groups") or ():
                    for it in grp.get("items") or ():
                        if it.get("kind") == "sp-row":
                            for side in (it.get("l"), it.get("r")):
                                if side and side.get("k") and side.get("k") not in key_names:
                                    key_names[side["k"]] = _plain_inline(side.get("nm") or "")
                        else:
                            k = it.get("key")
                            nm = item_display_name(it)
                            if k and nm and k not in key_names:
                                key_names[k] = nm
        lbls: list[str] = []
        lbl_at: dict[str, int] = {}
        e_compact: list[list[Any]] = []
        for idx, (rid, path, before, label) in enumerate(self.origins.rows):
            b_val = None if idx in self._e_inline_before else before
            bare = rid.split("/", 1)[1]
            nm = key_names.get(bare, "")
            pref = nm + " · "
            lbl_val: int | str = label
            if nm and label.startswith(pref):
                suf = label[len(pref) :]
                if suf not in lbl_at:
                    lbl_at[suf] = len(lbls)
                    lbls.append(suf)
                lbl_val = lbl_at[suf]
            e_compact.append([rid_at[rid], self._add_path(path), b_val, lbl_val])
        body: dict[str, Any] = {
            "icons": self.icons,
            "plugs": self.plugs,
            "paths": self.paths,
            "lbls": lbls,
            "recs": recs_out,
            "e": e_compact,
            "pages": pages,
        }
        raw = json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode(
            "utf-8"
        )
        ver = hashlib.md5(raw).hexdigest()[:8]
        final = json.dumps(
            {"v": ver, **body}, ensure_ascii=False, separators=(",", ":")
        ).encode("utf-8")
        gz = gzip.compress(final, compresslevel=9, mtime=0)
        return gz, ver


def write_pack(slug: str, gz_bytes: bytes) -> str:
    os.makedirs(REC_DIR, exist_ok=True)
    path = pack_abs_path(slug)
    with open(path, "wb") as f:
        f.write(gz_bytes)
    return path


def _strip_img_tokens(md: str) -> str:
    return _IMG_TOKEN_RE.sub("", md) if "![i:" in md else md


def _plain_inline(md: str) -> str:
    if not md:
        return ""
    s = markup.inline(_strip_img_tokens(md).strip(), rich=True).replace(
        markup.CELL_BREAK, " "
    )
    return markup.text_of(_BR_RE.sub(" ", s), collapse=True)


def _plain_prose(md: str) -> str:
    if not md:
        return ""
    parts: list[str] = []
    for para in markup.top_split(md.replace(rows.PARA, "\n\n"), "\n\n"):
        lines = [
            x.strip()
            for x in markup.top_split(para.replace(markup.CELL_BREAK, "\n"), "\n")
            if x.strip()
        ]
        if not lines:
            continue
        if all(x.startswith("- ") for x in lines):
            parts.extend(_plain_inline(x[2:]) for x in lines)
        else:
            parts.extend(_plain_inline(x) for x in lines)
    return " ".join(p for p in parts if p)


def _plain_au_box(box: dict[str, Any] | None) -> list[str]:
    if not box:
        return []
    parts: list[str] = []
    if box.get("lbl"):
        parts.append("小棒猪")
    for pill in box.get("pills") or ():
        parts.append(_plain_inline(pill[0]))
    for fk, fv, _ in box.get("f") or ():
        fv_txt = _plain_inline(str(fv).replace(markup.CELL_BREAK, "、")).replace(
            "、/", " / "
        )
        parts.append("%s %s" % (fk, fv_txt))
    for p_item in box.get("p") or ():
        if p_item.get("tag"):
            parts.append(_plain_inline(p_item["tag"]))
        md = p_item.get("md") or ""
        parts.append(
            " ".join(_plain_inline(seg) for seg in md.split(markup.CELL_BREAK))
        )
    return parts


def _plain_sub(sub: dict[str, Any]) -> str:
    parts: list[str] = []
    t = sub.get("t")
    if t == "enh":
        parts.append(
            "关联星相："
            + " 或 ".join(_plain_inline(b[2]) for b in sub.get("by") or ())
        )
    elif t == "wt":
        parts.append("在 %s 上" % sub.get("who", ""))
    elif t == "cb":
        parts.append(_plain_inline(sub.get("wh") or ""))
        for _, nm in sub.get("mem") or ():
            parts.append(_plain_inline(nm))
    if sub.get("md"):
        parts.append(_plain_prose(sub["md"]))
    for m_md, _ in sub.get("mtxt") or ():
        parts.append(_plain_prose(m_md))
    return re.sub(r"\s+", " ", " ".join(p for p in parts if p)).strip()


def item_display_name(item: dict[str, Any]) -> str:
    if item.get("kind") == "sp-row":
        side = item.get("l") or item.get("r") or {}
        return _plain_inline(side.get("nm") or "")
    id_obj = item.get("id") or {}
    return _plain_inline(id_obj.get("nm") or "")


def item_primary_icon(item: dict[str, Any], pack: dict[str, Any]) -> str:
    if item.get("kind") == "sp-row":
        side = item.get("l") or item.get("r") or {}
        idx = side.get("i")
    else:
        id_obj = item.get("id") or {}
        idx = id_obj.get("i")
    icons = pack.get("icons") or ()
    if isinstance(idx, int) and 0 <= idx < len(icons):
        entry = icons[idx]
        return entry[0] if isinstance(entry, list) else str(entry)
    return ""


def item_primary_grade(item: dict[str, Any]) -> str:
    rank = item.get("rank") or {}
    if rank.get("t"):
        return str(rank["t"])
    au_box = item.get("au_box") or {}
    if au_box.get("pills"):
        return _plain_inline(au_box["pills"][0][0])
    for au in item.get("au") or ():
        if au.get("t"):
            return str(au["t"].get("t") or "")
        if au.get("tl"):
            return _plain_inline(au["tl"].get("md") or "")
        if au.get("tg") and au["tg"].get("items"):
            return _plain_inline(au["tg"]["items"][0])
    return ""


@dataclass(frozen=True)
class FieldDesc:
    """单类字段在纯文本提取（item_plain_text）与方言遍历（iter_dialect_strings）中的统一声明。"""

    name: str
    plain: Callable[[dict[str, Any], dict[str, Any]], list[str]]
    dialect: Callable[[dict[str, Any], str], Iterator[tuple[str, Any]]] | None = None


def _plain_sp_sides(item: dict[str, Any], _pack: dict[str, Any]) -> list[str]:
    out: list[str] = []
    for side in (item.get("l"), item.get("r")):
        if not side:
            continue
        out.append(_plain_inline(side.get("nm") or ""))
        out.append(_plain_prose(side.get("md") or ""))
    return out


def _dialect_sp_sides(item: dict[str, Any], pfx: str) -> Iterator[tuple[str, Any]]:
    for side_k in ("l", "r"):
        side = item.get(side_k)
        if side:
            yield "%s.%s.nm" % (pfx, side_k), side.get("nm")
            yield "%s.%s.md" % (pfx, side_k), side.get("md")


def _plain_id_nm(item: dict[str, Any], _pack: dict[str, Any]) -> list[str]:
    nm = item_display_name(item)
    return [nm] if nm else []


def _dialect_id_nm(item: dict[str, Any], pfx: str) -> Iterator[tuple[str, Any]]:
    yield "%s.nm" % pfx, (item.get("id") or {}).get("nm")


def _plain_mx_cells(item: dict[str, Any], _pack: dict[str, Any]) -> list[str]:
    return [_plain_inline(nm) for _, nm in item.get("cells") or ()]


def _dialect_mx_cells(item: dict[str, Any], pfx: str) -> Iterator[tuple[str, Any]]:
    for ci, cell in enumerate(item.get("cells") or ()):
        yield "%s.c[%d]" % (pfx, ci), cell[1]


def _plain_rank(item: dict[str, Any], _pack: dict[str, Any]) -> list[str]:
    rank = item.get("rank") or {}
    if rank.get("t"):
        return ["%s#%s" % (rank["t"], rank["n"])]
    if rank.get("n") is not None:
        return [str(rank["n"])]
    return []


def _plain_id_mini_kv(item: dict[str, Any], _pack: dict[str, Any]) -> list[str]:
    out: list[str] = []
    for m in (item.get("id") or {}).get("mini") or ():
        if "t" in m:
            out.append(str(m["t"]))
        elif "k" in m:
            out.append("%s %s" % (m["k"], m["v"]))
    return out


def _plain_facts(item: dict[str, Any], _pack: dict[str, Any]) -> list[str]:
    out: list[str] = []
    for dt, dd in item.get("facts") or ():
        out.append(str(dt))
        if isinstance(dd, dict):
            if "md" in dd:
                out.append(_plain_inline(dd["md"]))
            elif "t" in dd:
                out.append(str(dd["t"]))
    return out


def _dialect_facts(item: dict[str, Any], pfx: str) -> Iterator[tuple[str, Any]]:
    facts_list: list[Any] = item.get("facts") or []
    for fi, (_, dd) in enumerate(facts_list):
        if isinstance(dd, dict) and dd.get("md"):
            yield "%s.fact[%d]" % (pfx, fi), dd["md"]


def _plain_slots(item: dict[str, Any], pack: dict[str, Any]) -> list[str]:
    out: list[str] = []
    plugs: list[Any] = pack.get("plugs") or []
    for slot in item.get("slots") or ():
        if "p" in slot:
            for entry in slot["p"]:
                if len(entry) == 1:
                    out.append(str(entry[0]))
                else:
                    p_idx = entry[0]
                    if 0 <= p_idx < len(plugs):
                        out.append(str(plugs[p_idx][0]))
        elif "mw" in slot:
            for _, mw_name in slot["mw"]:
                out.append(str(mw_name))
    return out


def _plain_id_full(item: dict[str, Any], _pack: dict[str, Any]) -> list[str]:
    id_obj = item.get("id") or {}
    out: list[str] = []
    nm = item_display_name(item)
    if nm:
        out.append(nm)
    for s in id_obj.get("subs") or ():
        out.append(str(s))
    if id_obj.get("idx") is not None:
        out.append("#%s" % id_obj["idx"])
    if id_obj.get("piece"):
        out.append(str(id_obj["piece"]))
    for m in id_obj.get("mini") or ():
        if "t" in m:
            out.append(str(m["t"]))
    return out


def _dialect_au_box(item: dict[str, Any], pfx: str) -> Iterator[tuple[str, Any]]:
    au_box = item.get("au_box") or {}
    for pi, pill in enumerate(au_box.get("pills") or ()):
        yield "%s.au_box.pill[%d]" % (pfx, pi), pill[0]
    for fi, f_row in enumerate(au_box.get("f") or ()):
        yield "%s.au_box.f[%d]" % (pfx, fi), f_row[1]
    for pi, p_item in enumerate(au_box.get("p") or ()):
        yield "%s.au_box.p[%d].tag" % (pfx, pi), p_item.get("tag")
        yield "%s.au_box.p[%d]" % (pfx, pi), p_item.get("md")


def _plain_perk(item: dict[str, Any], _pack: dict[str, Any]) -> list[str]:
    out: list[str] = []
    perk = item.get("perk") or {}
    for _, pn in perk.get("fix") or ():
        out.append(str(pn))
    for grp in perk.get("picks") or ():
        out.append("%d 选 1" % len(grp))
        for _, pn in grp:
            out.append(str(pn))
    return out


def _plain_cat(item: dict[str, Any], _pack: dict[str, Any]) -> list[str]:
    out: list[str] = []
    cat = item.get("cat")
    if cat:
        if cat[0]:
            out.append("催化来源 " + str(cat[0]))
        if cat[1]:
            out.append("解锁进度 " + str(cat[1]))
    return out


def _plain_parts(item: dict[str, Any], _pack: dict[str, Any]) -> list[str]:
    return [_plain_prose(md_s) for md_s, _ in item.get("parts") or ()]


def _dialect_parts(item: dict[str, Any], pfx: str) -> Iterator[tuple[str, Any]]:
    for pi, p_row in enumerate(item.get("parts") or ()):
        yield "%s.parts[%d]" % (pfx, pi), p_row[0]


def _plain_subs(item: dict[str, Any], _pack: dict[str, Any]) -> list[str]:
    return [_plain_sub(sub) for sub in item.get("subs") or ()]


def _dialect_subs(item: dict[str, Any], pfx: str) -> Iterator[tuple[str, Any]]:
    for sub_i, sub in enumerate(item.get("subs") or ()):
        yield "%s.sub[%d].wh" % (pfx, sub_i), sub.get("wh")
        yield "%s.sub[%d].md" % (pfx, sub_i), sub.get("md")
        for m_i, mt_row in enumerate(sub.get("mtxt") or ()):
            yield "%s.sub[%d].mtxt[%d]" % (pfx, sub_i, m_i), mt_row[0]


def _plain_farm_parts_subs(item: dict[str, Any], pack: dict[str, Any]) -> list[str]:
    out: list[str] = []
    if item.get("parts") or item.get("subs"):
        out.append("完整机制与催化剂说明")
    out.extend(_plain_parts(item, pack))
    out.extend(_plain_subs(item, pack))
    return out


def _dialect_farm_parts_subs(
    item: dict[str, Any], pfx: str
) -> Iterator[tuple[str, Any]]:
    yield from _dialect_parts(item, pfx)
    yield from _dialect_subs(item, pfx)


def _plain_farm_f(item: dict[str, Any], _pack: dict[str, Any]) -> list[str]:
    out: list[str] = []
    for fk, fv, _ in item.get("f") or ():
        fv_txt = _plain_inline(str(fv).replace(markup.CELL_BREAK, "、")).replace(
            "、/", " / "
        )
        out.append("%s %s" % (fk, fv_txt))
    return out


def _dialect_farm_f(item: dict[str, Any], pfx: str) -> Iterator[tuple[str, Any]]:
    for fi, f_row in enumerate(item.get("f") or ()):
        yield "%s.f[%d]" % (pfx, fi), f_row[1]


def _plain_farm_p(item: dict[str, Any], _pack: dict[str, Any]) -> list[str]:
    out: list[str] = []
    for p_item in item.get("p") or ():
        md = p_item.get("md") or ""
        out.append(" ".join(_plain_inline(seg) for seg in md.split(markup.CELL_BREAK)))
    return out


def _dialect_farm_p(item: dict[str, Any], pfx: str) -> Iterator[tuple[str, Any]]:
    for pi, p_item in enumerate(item.get("p") or ()):
        yield "%s.p[%d].tag" % (pfx, pi), p_item.get("tag")
        yield "%s.p[%d]" % (pfx, pi), p_item.get("md")


def _plain_ef(item: dict[str, Any], _pack: dict[str, Any]) -> list[str]:
    return [_plain_prose(item["ef"][0])] if item.get("ef") else []


def _dialect_ef(item: dict[str, Any], pfx: str) -> Iterator[tuple[str, Any]]:
    if item.get("ef"):
        yield "%s.ef" % pfx, item["ef"][0]


def _plain_mem(item: dict[str, Any], _pack: dict[str, Any]) -> list[str]:
    return [_plain_inline(m_nm) for _, m_nm in item.get("mem") or ()]


def _dialect_mem(item: dict[str, Any], pfx: str) -> Iterator[tuple[str, Any]]:
    for m_i, m_row in enumerate(item.get("mem") or ()):
        yield "%s.mem[%d]" % (pfx, m_i), m_row[1]


def _plain_body(item: dict[str, Any], _pack: dict[str, Any]) -> list[str]:
    return [_plain_prose(item["body"][0])] if item.get("body") else []


def _dialect_body(item: dict[str, Any], pfx: str) -> Iterator[tuple[str, Any]]:
    if item.get("body"):
        yield "%s.body" % pfx, item["body"][0]


def _plain_mtxt(item: dict[str, Any], _pack: dict[str, Any]) -> list[str]:
    return [_plain_prose(m_md) for m_md, _ in item.get("mtxt") or ()]


def _dialect_mtxt(item: dict[str, Any], pfx: str) -> Iterator[tuple[str, Any]]:
    for mt_i, mt_row in enumerate(item.get("mtxt") or ()):
        yield "%s.mtxt[%d]" % (pfx, mt_i), mt_row[0]


def _plain_st(item: dict[str, Any], _pack: dict[str, Any]) -> list[str]:
    out: list[str] = []
    for st in item.get("st") or ():
        sk = st[0]
        if sk == "cost_md":
            out.append("费用 " + _plain_inline(st[1]))
        elif sk == "cost":
            out.append("%s %s" % (st[1], st[2]))
        elif sk == "set":
            out.append(str(st[1]))
        elif sk == "super":
            out.append("T%s 级超能" % st[1])
        elif sk == "cd":
            out.append(
                "基础冷却 %s%s 秒"
                % (st[1], " [%s]" % st[2] if st[2] is not None else "")
            )
        elif sk == "rec":
            out.append("回复倍率 %s×" % st[1])
        elif sk == "attr":
            out.append(_plain_prose(st[1]))
        elif sk == "slots":
            out.append("碎片槽")
        elif sk == "stat":
            out.append("%s %+d" % (st[1], st[2]))
    return out


def _dialect_st(item: dict[str, Any], pfx: str) -> Iterator[tuple[str, Any]]:
    for st_i, st in enumerate(item.get("st") or ()):
        if st[0] in ("cost_md", "attr"):
            yield "%s.st[%d]" % (pfx, st_i), st[1]


def _plain_src(item: dict[str, Any], _pack: dict[str, Any]) -> list[str]:
    return [_plain_inline(item["src"][0])] if item.get("src") and item["src"][0] else []


def _dialect_src(item: dict[str, Any], pfx: str) -> Iterator[tuple[str, Any]]:
    if item.get("src"):
        yield "%s.src" % pfx, item["src"][0]


def _plain_au(item: dict[str, Any], *, spaced: bool) -> list[str]:
    out: list[str] = []
    for au in item.get("au") or ():
        lbl = str(au.get("l") or "")
        if spaced:
            if au.get("t"):
                out.append("%s %s" % (lbl, au["t"].get("t") or ""))
            else:
                out.append(lbl)
        else:
            out.append(lbl + (str(au["t"].get("t") or "") if au.get("t") else ""))
        if au.get("tl"):
            out.append(_plain_inline(au["tl"].get("md") or ""))
        if au.get("tg"):
            for tg in au["tg"].get("items") or ():
                out.append(_plain_inline(tg))
        for fk, fv, _ in au.get("f") or ():
            if spaced:
                fv_txt = _plain_inline(
                    str(fv).replace(markup.CELL_BREAK, "、")
                ).replace("、/", " / ")
                out.append("%s %s" % (fk, fv_txt))
            else:
                out.append(str(fk) + _plain_inline(str(fv)))
        for p_item in au.get("p") or ():
            if p_item.get("tag"):
                out.append(_plain_inline(p_item["tag"]))
            md = p_item.get("md") or ""
            if spaced:
                out.append(
                    " ".join(_plain_inline(seg) for seg in md.split(markup.CELL_BREAK))
                )
            else:
                out.append(_plain_inline(md))
    return out


def _dialect_au(item: dict[str, Any], pfx: str) -> Iterator[tuple[str, Any]]:
    for ai, au in enumerate(item.get("au") or ()):
        if au.get("tl") and au["tl"].get("md"):
            yield "%s.au[%d].tl" % (pfx, ai), au["tl"]["md"]
        if au.get("tg"):
            for ti, tg in enumerate(au["tg"].get("items") or ()):
                yield "%s.au[%d].tg[%d]" % (pfx, ai, ti), tg
        for fi, (_, fv, _) in enumerate(au.get("f") or ()):
            yield "%s.au[%d].f[%d]" % (pfx, ai, fi), fv
        for pi, p_item in enumerate(au.get("p") or ()):
            yield "%s.au[%d].p[%d].tag" % (pfx, ai, pi), p_item.get("tag")
            yield "%s.au[%d].p[%d]" % (pfx, ai, pi), p_item.get("md")


_F_SP_SIDES = FieldDesc("sp_sides", _plain_sp_sides, _dialect_sp_sides)
_F_ID_NM = FieldDesc("id_nm", _plain_id_nm, _dialect_id_nm)
_F_MX_CELLS = FieldDesc("mx_cells", _plain_mx_cells, _dialect_mx_cells)
_F_RANK = FieldDesc("rank", _plain_rank)
_F_ID_MINI_KV = FieldDesc("id_mini_kv", _plain_id_mini_kv)
_F_FACTS = FieldDesc("facts", _plain_facts, _dialect_facts)
_F_SLOTS = FieldDesc("slots", _plain_slots)
_F_ID_FULL = FieldDesc("id_full", _plain_id_full, _dialect_id_nm)
_F_AU_BOX = FieldDesc("au_box", lambda it, _p: _plain_au_box(it.get("au_box")), _dialect_au_box)
_F_PERK = FieldDesc("perk", _plain_perk)
_F_CAT = FieldDesc("cat", _plain_cat)
_F_PARTS = FieldDesc("parts", _plain_parts, _dialect_parts)
_F_SUBS = FieldDesc("subs", _plain_subs, _dialect_subs)
_F_FARM_PARTS_SUBS = FieldDesc(
    "farm_parts_subs", _plain_farm_parts_subs, _dialect_farm_parts_subs
)
_F_FARM_F = FieldDesc("farm_f", _plain_farm_f, _dialect_farm_f)
_F_FARM_P = FieldDesc("farm_p", _plain_farm_p, _dialect_farm_p)
_F_EF = FieldDesc("ef", _plain_ef, _dialect_ef)
_F_MEM = FieldDesc("mem", _plain_mem, _dialect_mem)
_F_BODY = FieldDesc("body", _plain_body, _dialect_body)
_F_MTXT = FieldDesc("mtxt", _plain_mtxt, _dialect_mtxt)
_F_ST = FieldDesc("st", _plain_st, _dialect_st)
_F_SRC = FieldDesc("src", _plain_src, _dialect_src)
_F_AU_SPACED = FieldDesc("au_spaced", lambda it, _p: _plain_au(it, spaced=True), _dialect_au)
_F_AU_COMPACT = FieldDesc("au_compact", lambda it, _p: _plain_au(it, spaced=False), _dialect_au)

RECORD_FIELDS: dict[str, tuple[FieldDesc, ...]] = {
    "sp-row": (_F_SP_SIDES,),
    "mx-row": (_F_ID_NM, _F_MX_CELLS),
    "r-weapon": (
        _F_RANK,
        _F_ID_NM,
        _F_ID_MINI_KV,
        _F_FACTS,
        _F_SLOTS,
        _F_AU_SPACED,
    ),
    "r-farm-exo": (
        _F_ID_FULL,
        _F_AU_BOX,
        _F_PERK,
        _F_CAT,
        _F_FARM_PARTS_SUBS,
    ),
    "r-exotic": (
        _F_ID_FULL,
        _F_PERK,
        _F_PARTS,
        _F_SUBS,
        _F_CAT,
        _F_AU_BOX,
    ),
    "r-farm-set": (
        _F_ID_FULL,
        _F_FARM_F,
        _F_FARM_P,
        _F_EF,
    ),
    "r-plain": (
        _F_ID_FULL,
        _F_MEM,
        _F_BODY,
        _F_MTXT,
        _F_SUBS,
        _F_ST,
        _F_SRC,
        _F_AU_BOX,
        _F_AU_COMPACT,
    ),
    "r-farm-plain": (
        _F_ID_FULL,
        _F_MEM,
        _F_BODY,
        _F_MTXT,
        _F_SUBS,
        _F_ST,
        _F_SRC,
        _F_AU_BOX,
        _F_AU_COMPACT,
    ),
}


def item_plain_text(item: dict[str, Any], pack: dict[str, Any]) -> str:
    """按与 build-search.py::text(article_html) 一致的文本顺序提取条目全文。"""
    kind = str(item.get("kind") or "r-plain")
    descs = RECORD_FIELDS.get(kind, RECORD_FIELDS["r-plain"])
    parts: list[str] = []
    for desc in descs:
        parts.extend(desc.plain(item, pack))
    return re.sub(r"\s+", " ", " ".join(p for p in parts if p)).strip()


def iter_page_sections(
    pack: dict[str, Any], page_slug: str
) -> Iterator[tuple[str, str, list[dict[str, Any]]]]:
    """按分节产出 (sec_id, sec_title, items_list)（含 mx-row 与普通条目）。"""
    page = (pack.get("pages") or {}).get(page_slug) or {}
    for sec in page.get("secs") or ():
        items: list[dict[str, Any]] = []
        for grp in sec.get("groups") or ():
            items.extend(grp.get("items") or ())
        for mx in sec.get("mx") or ():
            items.extend(mx.get("rows") or ())
        yield sec["id"], _plain_inline(sec.get("t") or ""), items


def iter_search_rows(
    pack: dict[str, Any], page_slug: str
) -> Iterator[tuple[str, str, str, str]]:
    """按 build-search.py::items_of() 精确一致的条目集合产出 (sec_id, sec_title, name, full)。"""
    page = (pack.get("pages") or {}).get(page_slug) or {}
    for sec in page.get("secs") or ():
        sid = sec["id"]
        stitle = _plain_inline(sec.get("t") or "")
        articles: list[dict[str, Any]] = []
        for grp in sec.get("groups") or ():
            articles.extend(grp.get("items") or ())
        if not articles:
            continue
        for it in articles:
            yield sid, stitle, item_display_name(it), item_plain_text(it, pack)
        for it in articles:
            for sub in it.get("subs") or ():
                if sub.get("dn"):
                    yield sid, stitle, str(sub["dn"]), _plain_sub(sub)


def iter_dialect_strings(pack: dict[str, Any]) -> Iterator[tuple[str, str]]:
    """遍历 RecPack 中所有源稿方言串，产出 (loc, text) 供 check_terms.py 校验。"""

    def emit(loc: str, txt: Any) -> Iterator[tuple[str, str]]:
        if txt:
            s = _strip_img_tokens(str(txt))
            if s:
                yield loc, s

    def emit_item(item: dict[str, Any], pfx: str) -> Iterator[tuple[str, str]]:
        kind = str(item.get("kind") or "r-plain")
        for desc in RECORD_FIELDS.get(kind, RECORD_FIELDS["r-plain"]):
            if desc.dialect is not None:
                for loc, txt in desc.dialect(item, pfx):
                    yield from emit(loc, txt)

    for slug, page in sorted((pack.get("pages") or {}).items()):
        for sec in page.get("secs") or ():
            sid = sec.get("id", "?")
            yield from emit("%s#%s:title" % (slug, sid), sec.get("t"))
            for bi, blk in enumerate(sec.get("intro") or ()):
                kind = blk[0]
                if kind == "p":
                    yield from emit("%s#%s:intro[%d]" % (slug, sid, bi), blk[2])
                elif kind == "ul":
                    for li_i, it in enumerate(blk[2]):
                        txt = it[1] if isinstance(it, list) else it
                        yield from emit(
                            "%s#%s:intro[%d][%d]" % (slug, sid, bi, li_i), txt
                        )
                elif kind == "dl":
                    for di, pair in enumerate(blk[2]):
                        yield from emit(
                            "%s#%s:intro[%d].dt[%d]" % (slug, sid, bi, di), pair[1]
                        )
                        yield from emit(
                            "%s#%s:intro[%d].dd[%d]" % (slug, sid, bi, di), pair[3]
                        )
            for mi, mx in enumerate(sec.get("mx") or ()):
                for ri, row in enumerate(mx.get("rows") or ()):
                    yield from emit_item(row, "%s#%s:mx[%d][%d]" % (slug, sid, mi, ri))
            for gi, grp in enumerate(sec.get("groups") or ()):
                yield from emit("%s#%s:grp[%d]" % (slug, sid, gi), grp.get("l"))
                for ii, item in enumerate(grp.get("items") or ()):
                    key = item.get("key", str(ii))
                    yield from emit_item(item, "%s#%s:%s" % (slug, sid, key))
