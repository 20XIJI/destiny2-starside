#!/usr/bin/env python3
"""Formal verification checks against live tools/sync.py code.

1. Z3 SMT proof over unbounded integer hashes proving the 3-way reconciliation
   specification (P1–P8) is total, deterministic, and satisfies every safety property.
2. Exhaustive quotient check importing the real tools/sync.py::plan(d, r, b) across
   all 64 canonical equivalence classes ({None, 'h1', 'h2', 'h3'}^3), which is an exact
   complete quotient of ({None} U String)^3 under equality.
3. Live-code contract check of tools/sync.py::sync_recs() verifying that baseHash sent
   to rpush/rdrop in the heads=True fast path equals the stored SHA-1 hash rather than
   double-hashing sha1(hash) (matching functions/api/routes/edits.js::rpull/rpush/rdrop,
   validating rpush against rec-schema.json and rdrop against REC_DROP_ID including legacy keys).
4. Live-code replay of the TLC NoSilentOverwrite trace against
   tools/sync.py::take_docs([doc_id], mine=True) with a local edit, mirroring
   functions/api/routes/edits.js::pull(heads=1) and ::push CAS semantics.
5. Live-code replay of tools/sync.py::take_docs([doc_id], mine=True) with a local delete,
   mirroring functions/api/routes/edits.js::pull(heads=1) and
   functions/api/routes/builds.js::drop CAS + subsHash semantics (doc conflict, approval
   snapshot conflict, and matching commit).
6. Live-code check of tools/sync.py::sync_recs() pulling remote `<domain>/<EntityRef>` records
   onto an empty local entity (empty authored.domain_flat()), plus authored.apply_rec()
   sparse round-trip and empty-record cleanup.
7. Live first publication: compare the raw approval hash, then bind the normalized
   build's landing receipt to the version returned by creation, even across ABA.
"""

from __future__ import annotations

import base64
import gzip
import importlib.util
import json
import pathlib
import re
import sys
import tempfile
from types import ModuleType
from typing import Any, NamedTuple
from unittest import mock

import z3

REPO_ROOT = pathlib.Path(__file__).resolve().parents[4]
SYNC_PY = REPO_ROOT / "tools" / "sync.py"
TOOLS_DIR = REPO_ROOT / "tools"
REC_SCHEMA_PATH = REPO_ROOT / "functions" / "api" / "rec-schema.json"
REC_DROP_ID_RE = re.compile(r"^[a-z0-9][a-z0-9/_:-]*$")


class _TakeMineResult(NamedTuple):
    cas_rejected: bool
    pull_heads: list[bool]
    calls: list[dict[str, Any]]
    docs_store: dict[str, dict[str, str]]
    base: dict[str, str]
    vr1_hash: str
    vr2: str


def load_sync_module() -> ModuleType:
    if str(TOOLS_DIR) not in sys.path:
        sys.path.insert(0, str(TOOLS_DIR))
    spec = importlib.util.spec_from_file_location("starside_sync_under_test", SYNC_PY)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def spec_action_z3(d: z3.ArithRef, r: z3.ArithRef, b: z3.ArithRef) -> z3.ArithRef:
    """Formal specification of plan(d, r, b) over unbounded hashes (0 == None, >0 == hash).

    Codes: 0=same, 1=push, 2=pull, 3=drop, 4=stuck.
    """
    return z3.If(
        d == r,
        0,
        z3.If(
            b == 0,
            z3.If(r == 0, 1, 4),
            z3.If(
                z3.And(d != b, r != b),
                4,
                z3.If(
                    d != b,
                    z3.If(d == 0, 3, 1),
                    z3.If(r == 0, 4, 2),
                ),
            ),
        ),
    )


def prove_plan_with_z3() -> list[str]:
    failures: list[str] = []
    d, r, b = z3.Ints("d r b")
    domain = z3.And(d >= 0, r >= 0, b >= 0)
    act = spec_action_z3(d, r, b)

    properties = [
        ("P1_Converged", z3.Implies(d == r, act == 0)),
        (
            "P2_NoSilentOverwriteOnPush",
            z3.Implies(act == 1, z3.And(d > 0, z3.Or(r == b, z3.And(b == 0, r == 0)))),
        ),
        (
            "P3_NoLocalClobberOnPull",
            z3.Implies(act == 2, z3.And(r > 0, b > 0, d == b, r != b)),
        ),
        (
            "P4_NoUnilateralRemoteDelete",
            z3.Implies(act == 3, z3.And(d == 0, b > 0, r == b, r > 0)),
        ),
        (
            "P5_NoUnilateralLocalDelete",
            z3.Implies(z3.And(d > 0, r == 0, d == b), act == 4),
        ),
        (
            "P6_TrueConflictAlwaysStuck",
            z3.Implies(z3.And(d != r, b > 0, d != b, r != b), act == 4),
        ),
        (
            "P7_UntrackedRemoteAlwaysStuck",
            z3.Implies(z3.And(b == 0, r > 0, d != r), act == 4),
        ),
        ("P8_ValidActionRange", z3.And(act >= 0, act <= 4)),
    ]

    for name, prop in properties:
        s = z3.Solver()
        s.add(domain)
        s.add(z3.Not(prop))
        res = s.check()
        if res != z3.unsat:
            failures.append(f"Z3 {name} FAILED: counterexample {s.model()}")
        else:
            print(f"  [Z3 PASS] {name}")
    return failures


def check_live_plan_quotient(sync_mod: Any) -> list[str]:
    """Check all 64 canonical tuples against Z3 spec (complete quotient under equality)."""
    code_to_name = {0: "same", 1: "push", 2: "pull", 3: "drop", 4: "stuck"}
    vals = [(0, None), (1, "h1"), (2, "h2"), (3, "h3")]
    failures: list[str] = []
    for di, dv in vals:
        for ri, rv in vals:
            for bi, bv in vals:
                simplified = z3.simplify(spec_action_z3(z3.IntVal(di), z3.IntVal(ri), z3.IntVal(bi)))
                assert isinstance(simplified, z3.IntNumRef)
                expected = code_to_name[simplified.as_long()]
                actual = sync_mod.plan(dv, rv, bv)
                if actual != expected:
                    failures.append(f"plan({dv!r}, {rv!r}, {bv!r}) returned {actual!r}, expected {expected!r}")
    if not failures:
        print("  [LIVE PASS] tools/sync.py:plan matches Z3 spec on all 64 canonical quotient classes")
    return failures


def _load_rec_validators() -> tuple[re.Pattern[str], dict[str, tuple[set[str], list[re.Pattern[str]]]]]:
    schema = json.loads(REC_SCHEMA_PATH.read_text(encoding="utf-8"))
    id_re = re.compile(schema["idPattern"])
    domains: dict[str, tuple[set[str], list[re.Pattern[str]]]] = {}
    for dom, spec in schema["domains"].items():
        leaves = set(spec.get("leaves") or [])
        nested = [
            re.compile("^" + r"\d+".join(re.escape(part) for part in pat.split("*")) + "$")
            for pat in (spec.get("nested") or [])
        ]
        domains[dom] = (leaves, nested)
    return id_re, domains


def _validate_rpush_row(
    rec_id_re: re.Pattern[str],
    domains: dict[str, tuple[set[str], list[re.Pattern[str]]]],
    rid: str,
    raw_json: str,
    sync_mod: Any,
) -> None:
    m = rec_id_re.match(rid)
    if not m:
        raise RuntimeError(f"bad rec id: {rid!r}")
    dom = m.group(1)
    leaves, nested = domains[dom]
    flat = json.loads(raw_json)
    if not isinstance(flat, dict) or any(not isinstance(v, str) for v in flat.values()):
        raise RuntimeError(f"bad rec payload: {rid!r}")
    if any(k not in leaves and not any(rx.match(k) for rx in nested) for k in flat):
        raise RuntimeError(f"bad rec path: {rid!r} keys={list(flat)}")
    if sync_mod.facts.canon(flat) != raw_json:
        raise RuntimeError(f"non-canonical rec json: {rid!r}")


def check_sync_recs_heads_basehash(sync_mod: Any) -> list[str]:
    """Verify sync_recs() in heads=True fast path sends raw stored hash (not sha1(hash)) as baseHash.

    Also mirrors functions/api/routes/edits.js::rpush (REC_ID + isValidPath) and ::rdrop (REC_DROP_ID,
    including legacy key cleanup).
    """
    failures: list[str] = []
    rec_id_re, domains = _load_rec_validators()
    rid = "mechanics/trait:1001"
    legacy_rid = "traits/1001"
    old_json = '{"details":"old"}'
    new_json = '{"details":"new"}'
    old_hash = sync_mod.sha1(old_json)

    cases: list[tuple[str, str, str, dict[str, str], int]] = [
        ("push", "rpush", rid, {rid: new_json}, 2),
        ("drop", "rdrop", rid, {}, 1),
        ("drop-legacy", "rdrop", legacy_rid, {}, 1),
    ]
    for mode, expected_action, target_rid, disk_recs, base_idx in cases:
        sent: list[list[str]] = []

        def fake_api(
            action: str,
            *,
            _expected_action: str = expected_action,
            _target_rid: str = target_rid,
            _sent: list[list[str]] = sent,
            **kw: Any,
        ) -> dict[str, Any]:
            if action == "rpull":
                assert kw.get("heads") == 1, "expected heads=1 fast path"
                return {
                    "recs": [{"_id": _target_rid, "hash": old_hash, "landed": old_hash}],
                    "more": 0,
                }
            if action == _expected_action:
                rows = (
                    json.loads(gzip.decompress(base64.b64decode(kw["gz"])).decode())
                    if action == "rpush"
                    else kw["items"]
                )
                for row in rows:
                    if action == "rpush":
                        _validate_rpush_row(rec_id_re, domains, str(row[0]), str(row[1]), sync_mod)
                    elif not REC_DROP_ID_RE.match(str(row[0])) or not isinstance(row[1], str):
                        raise RuntimeError(f"bad rdrop item: {row!r}")
                _sent.extend(rows)
                return {"ok": 1, "n": len(rows)} if action == "rpush" else {"ok": 1}
            if action == "rlanded":
                return {"ok": 1}
            raise AssertionError(f"unexpected api call: {action} {kw}")

        with (
            mock.patch.object(sync_mod, "recs_on_disk", return_value=disk_recs),
            mock.patch.object(sync_mod, "api", side_effect=fake_api),
            mock.patch.object(sync_mod, "baseline", return_value=None),
        ):
            sync_mod.sync_recs({target_rid: old_hash})

        if not sent:
            failures.append(f"sync_recs({mode}, heads=True): did not emit {expected_action}")
        else:
            got_base = sent[0][base_idx] if len(sent[0]) > base_idx else None
            if got_base != old_hash:
                failures.append(
                    f"FINDING sync_recs({mode}, heads=True): {expected_action} sent baseHash={got_base!r} "
                    f"instead of stored hash {old_hash!r} (double-hashed sha1(old_hash)={sync_mod.sha1(old_hash)!r})"
                )
            else:
                print(f"  [LIVE PASS] sync_recs({mode}, heads=True) baseHash == stored hash")

    return failures


def _mock_pull_docs(docs_store: dict[str, dict[str, str]], heads: bool) -> dict[str, Any]:
    """Mirror functions/api/routes/edits.js::pull(): strip md and prevMd when heads=1."""
    rows: list[dict[str, str]] = []
    for doc_id, state in docs_store.items():
        row = {k: v for k, v in state.items() if k not in ("md", "prevMd")} if heads else dict(state)
        rows.append({"_id": doc_id, **row})
    return {"docs": rows, "more": 0, "landedSnapshot": 2}


def _check_cas(cur: dict[str, str] | None, kw: dict[str, Any]) -> None:
    """Mirror functions/api/routes/edits.js::push and routes/builds.js::drop runTx CAS check."""
    if "baseHash" not in kw:
        return
    expected = str(kw["baseHash"])
    if expected == "":
        if cur is not None:
            raise RuntimeError("conflict")
    elif cur is None or cur["hash"] != expected:
        raise RuntimeError("conflict")


def _subs_hash(sync_mod: Any, subs: list[dict[str, Any]], doc_id: str) -> str:
    """Mirror functions/api/routes/builds.js::drop subsHash calculation."""
    parts = doc_id.split("/")
    season, slug = (parts[1], parts[2]) if len(parts) == 3 and parts[0] == "builds" else ("", "")
    approved = [
        s
        for s in subs
        if int(s.get("ok") or 0) == 1 and s.get("season") == season and s.get("slug") == slug
    ]
    versions = sorted(
        sync_mod.sha1(
            json.dumps(
                [s["_id"], s.get("drop") or 0, s.get("at") or "", s.get("md") or ""],
                ensure_ascii=False,
                separators=(",", ":"),
            )
        )
        for s in approved
    )
    return sync_mod.sha1("".join(versions))


def _run_take_mine_case(
    sync_mod: Any,
    *,
    doc_id: str,
    disk: dict[str, str],
    concurrent_vr2: bool,
    initial_subs: list[dict[str, Any]] | None = None,
    concurrent_sub: dict[str, Any] | None = None,
) -> _TakeMineResult:
    v1 = "# sample\nv1\n"
    vr1 = "# sample\nremote edit 1\n"
    vr2 = "# sample\nremote edit 2 (concurrent)\n"
    vr1_hash = sync_mod.sha1(vr1)

    docs_store: dict[str, dict[str, str]] = {
        doc_id: {
            "md": vr1,
            "prevMd": v1,
            "hash": vr1_hash,
            "landed": sync_mod.sha1(v1),
        }
    }
    subs_store: list[dict[str, Any]] = [dict(s) for s in (initial_subs or [])]
    base = {doc_id: sync_mod.sha1(v1)}
    calls: list[dict[str, Any]] = []
    pull_heads: list[bool] = []
    expect_push = doc_id in disk

    def fake_api(action: str, **kw: Any) -> dict[str, Any]:
        if action == "pull":
            pull_heads.append(bool(kw.get("heads")))
            return _mock_pull_docs(docs_store, heads=bool(kw.get("heads")))
        if action == "list":
            listed = [dict(s) for s in subs_store]
            if concurrent_vr2:
                docs_store[doc_id]["md"] = vr2
                docs_store[doc_id]["hash"] = sync_mod.sha1(vr2)
            if concurrent_sub is not None:
                subs_store.append(dict(concurrent_sub))
            return {"subs": listed}
        if action == "push" and expect_push:
            calls.append(kw)
            _check_cas(docs_store.get(kw["id"]), kw)
            md = gzip.decompress(base64.b64decode(kw["gz"])).decode()
            h = sync_mod.sha1(md)
            docs_store[kw["id"]] = {"md": md, "prevMd": "", "hash": h, "landed": h}
            return {"ok": 1}
        if action == "drop" and not expect_push:
            calls.append(kw)
            _check_cas(docs_store.get(kw["id"]), kw)
            if kw["id"].startswith("builds/") and "subsHash" in kw:
                if kw["subsHash"] != _subs_hash(sync_mod, subs_store, kw["id"]):
                    raise RuntimeError("conflict")
            docs_store.pop(kw["id"], None)
            return {"ok": 1}
        raise AssertionError(f"unexpected api call: {action} {kw}")

    ext = "json" if doc_id.startswith("builds/") else "md"
    cas_rejected = False
    with (
        mock.patch.object(sync_mod, "api", side_effect=fake_api),
        mock.patch.object(sync_mod, "on_disk", return_value=disk),
        mock.patch.object(sync_mod, "baseline", side_effect=lambda save=None: base),
        mock.patch.object(sync_mod, "path_of", return_value=f"/tmp/nonexistent-starside-sample.{ext}"),
    ):
        try:
            sync_mod.take_docs([doc_id], mine=True)
        except RuntimeError as exc:
            if "conflict" in str(exc):
                cas_rejected = True
            else:
                raise

    return _TakeMineResult(cas_rejected, pull_heads, calls, docs_store, base, vr1_hash, vr2)


def replay_take_docs_mine_cas(sync_mod: Any) -> list[str]:
    """Replay TLC NoSilentOverwrite trace against tools/sync.py::take_docs([doc_id], mine=True).

    When remote changes between take_docs's pull(heads=1) (vr1) and push() (vr2), push must
    carry baseHash=sha1(vr1) so CloudBase rejects the stale overwrite instead of clobbering vr2.
    """
    doc_id = "docs/sample"
    vl = "# sample\nlocal edit\n"
    res = _run_take_mine_case(sync_mod, doc_id=doc_id, disk={doc_id: vl}, concurrent_vr2=True)

    if (
        res.cas_rejected
        and res.pull_heads == [True]
        and len(res.calls) == 1
        and res.calls[0].get("baseHash") == res.vr1_hash
        and res.docs_store[doc_id]["md"] == res.vr2
    ):
        print(
            "  [LIVE PASS] take_docs(--mine, local edit) pulled heads=1 (md/prevMd stripped), "
            "sent push baseHash=sha1(vr1), and CAS rejected concurrent vr2 overwrite"
        )
        return []

    if res.docs_store[doc_id]["md"] == vl:
        return [
            "FINDING take_docs(--mine): replay confirmed TLC counterexample — "
            f"push omitted baseHash (keys={sorted(res.calls[0].keys()) if res.calls else []}) "
            "and silently overwrote concurrent remote edit vr2 with local edit vl"
        ]
    return [
        "take_docs(--mine) replay did not exercise expected CAS rejection: "
        f"cas_rejected={res.cas_rejected}, pull_heads={res.pull_heads}, push_calls={len(res.calls)}, "
        f"baseHash={res.calls[0].get('baseHash') if res.calls else None}, "
        f"remote_is_vr2={res.docs_store[doc_id]['md'] == res.vr2}"
    ]


def replay_take_docs_mine_drop_cas(sync_mod: Any) -> list[str]:
    """Replay tools/sync.py::take_docs([doc_id], mine=True) when local file was deleted (disk absent).

    Verifies tools/sync.py::take_docs sends drop with baseHash and subsHash from pull(heads=1)+list,
    matching functions/api/routes/builds.js::drop runTx CAS + subsHash semantics on doc conflict,
    concurrent approval conflict, and matching commit.
    """
    failures: list[str] = []
    doc_id = "builds/s29/sample"
    sub_v1 = {
        "_id": "sub-1",
        "ok": 1,
        "drop": 0,
        "season": "s29",
        "slug": "sample",
        "at": "2026-12-16T00:00:00Z",
        "md": "# sample\nv1\n",
    }
    sub_v2 = {
        "_id": "sub-2",
        "ok": 1,
        "drop": 0,
        "season": "s29",
        "slug": "sample",
        "at": "2026-12-17T00:00:00Z",
        "md": "# sample\nremote edit 2\n",
    }
    expected_subs_hash = _subs_hash(sync_mod, [sub_v1], doc_id)

    res_a = _run_take_mine_case(
        sync_mod, doc_id=doc_id, disk={}, concurrent_vr2=True, initial_subs=[sub_v1]
    )
    if not (
        res_a.cas_rejected
        and res_a.pull_heads == [True]
        and len(res_a.calls) == 1
        and res_a.calls[0].get("baseHash") == res_a.vr1_hash
        and res_a.calls[0].get("subsHash") == expected_subs_hash
        and doc_id in res_a.docs_store
        and res_a.docs_store[doc_id]["md"] == res_a.vr2
        and doc_id in res_a.base
    ):
        failures.append(
            "take_docs(--mine, local delete) doc CAS conflict check failed: "
            f"cas_rejected={res_a.cas_rejected}, drop_calls={res_a.calls}, "
            f"remote_present={doc_id in res_a.docs_store}, base_kept={doc_id in res_a.base}"
        )

    res_sub = _run_take_mine_case(
        sync_mod,
        doc_id=doc_id,
        disk={},
        concurrent_vr2=False,
        initial_subs=[sub_v1],
        concurrent_sub=sub_v2,
    )
    if not (
        res_sub.cas_rejected
        and res_sub.pull_heads == [True]
        and len(res_sub.calls) == 1
        and res_sub.calls[0].get("baseHash") == res_sub.vr1_hash
        and res_sub.calls[0].get("subsHash") == expected_subs_hash
        and doc_id in res_sub.docs_store
        and doc_id in res_sub.base
    ):
        failures.append(
            "take_docs(--mine, local delete) subsHash conflict check failed: "
            f"cas_rejected={res_sub.cas_rejected}, drop_calls={res_sub.calls}, "
            f"remote_present={doc_id in res_sub.docs_store}, base_kept={doc_id in res_sub.base}"
        )

    res_b = _run_take_mine_case(
        sync_mod, doc_id=doc_id, disk={}, concurrent_vr2=False, initial_subs=[sub_v1]
    )
    if not (
        not res_b.cas_rejected
        and res_b.pull_heads == [True]
        and len(res_b.calls) == 1
        and res_b.calls[0].get("baseHash") == res_b.vr1_hash
        and res_b.calls[0].get("subsHash") == expected_subs_hash
        and doc_id not in res_b.docs_store
        and doc_id not in res_b.base
    ):
        failures.append(
            "take_docs(--mine, local delete) CAS commit check failed: "
            f"drop_calls={res_b.calls}, remote_gone={doc_id not in res_b.docs_store}, "
            f"base_popped={doc_id not in res_b.base}"
        )

    if not failures:
        print(
            "  [LIVE PASS] take_docs(--mine, local delete) sends drop baseHash+subsHash "
            "(rejects concurrent doc edit and approval change; commits and clears baseline when matching)"
        )
    return failures


def check_empty_local_rec_pull_and_authored_roundtrip(sync_mod: Any) -> list[str]:
    """Verify sync_recs() pulls a remote domain rec onto an empty local rec and authored.apply_rec round-trips cleanly."""
    failures: list[str] = []
    rid = "reviews/lgpig/item:1034055198"
    aegis_rid = "reviews/aegis/item:70083888"
    lgpig_rid = "reviews/lgpig/item:70083888"
    remote_flat = {"reason_1": "实战强力理由"}
    remote_json = sync_mod.facts.canon(remote_flat)
    remote_hash = sync_mod.sha1(remote_json)

    with tempfile.TemporaryDirectory() as td:
        root = pathlib.Path(td)
        for rel in (
            "catalog/items.json",
            "catalog/perks.json",
            "catalog/traits.json",
            "catalog/stats.json",
            "catalog/sets.json",
            "catalog/lookup/stat-groups.json",
            "catalog/lookup/plug-sets.json",
            "catalog/lookup/socket-types.json",
            "authored/entities.json",
            "authored/reviews/aegis.json",
            "authored/reviews/lgpig.json",
        ):
            p = root / rel
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text("{}\n", encoding="utf-8")
        (root / "catalog/items.json").write_text(
            json.dumps(
                {
                    "1034055198": {"itemType": 3, "i18n": {"zh-CN": {"name": "坏疽"}}},
                    "70083888": {"itemType": 3, "i18n": {"zh-CN": {"name": "野兽国度"}}},
                },
                ensure_ascii=False,
            ),
            encoding="utf-8",
        )
        base: dict[str, str] = {}
        rlanded_calls: list[list[str]] = []
        aegis_json = sync_mod.facts.canon({"tier": "S"})
        aegis_hash = sync_mod.sha1(aegis_json)
        lgpig_json = sync_mod.facts.canon({"tier": "T1"})
        lgpig_hash = sync_mod.sha1(lgpig_json)

        def fake_api(action: str, **kw: Any) -> dict[str, Any]:
            if action == "rpull":
                rows = [
                    {"_id": rid, "hash": remote_hash, "json": remote_json, "landed": ""},
                    {"_id": aegis_rid, "hash": aegis_hash, "json": aegis_json, "landed": ""},
                    {"_id": lgpig_rid, "hash": lgpig_hash, "json": lgpig_json, "landed": ""},
                ]
                if kw.get("heads"):
                    return {"recs": [{"_id": r["_id"], "hash": r["hash"], "landed": ""} for r in rows], "more": 0}
                return {"recs": [{"_id": r["_id"], "json": r["json"], "landed": ""} for r in rows], "more": 0}
            if action == "rlanded":
                rlanded_calls.extend(kw["items"])
                return {"ok": 1}
            raise AssertionError(f"unexpected api call: {action} {kw}")

        with (
            mock.patch.object(sync_mod, "_data_root", return_value=str(root)),
            mock.patch.object(sync_mod, "api", side_effect=fake_api),
            mock.patch.object(sync_mod, "baseline", side_effect=lambda save=None: base),
        ):
            stuck = sync_mod.sync_recs(base)

        if stuck:
            failures.append(f"sync_recs(empty local rec) got unexpected stuck={stuck}")
        f = sync_mod.resolve.Facts(str(root))
        actual_flat = sync_mod.authored.domain_flat(f, "reviews/lgpig", "item:1034055198")
        if actual_flat != remote_flat:
            failures.append(f"apply_rec mismatch: {actual_flat!r} != {remote_flat!r}")
        if sync_mod.authored.domain_flat(f, "reviews/aegis", "item:70083888") != {"tier": "S"}:
            failures.append("concurrent aegis review did not land cleanly")
        if sync_mod.authored.domain_flat(f, "reviews/lgpig", "item:70083888") != {"tier": "T1"}:
            failures.append("concurrent lgpig review did not land cleanly")
        if base.get(rid) != remote_hash:
            failures.append(f"baseline not updated: {base.get(rid)!r} != {remote_hash!r}")

        sync_mod.authored.apply_rec(f, rid, {}, str(root / "authored"))
        if sync_mod.authored.domain_flat(f, "reviews/lgpig", "item:1034055198") != {}:
            failures.append("apply_rec empty delete left non-empty domain_flat")
        saved_lg = json.loads((root / "authored/reviews/lgpig.json").read_text(encoding="utf-8"))
        if "item:1034055198" in saved_lg:
            failures.append("apply_rec empty delete left empty record key in reviews/lgpig.json")
        saved_cat = json.loads((root / "catalog/items.json").read_text(encoding="utf-8"))
        if saved_cat["1034055198"]["i18n"]["zh-CN"].get("name") != "坏疽":
            failures.append("apply_rec damaged catalog manifest name")

    if not failures:
        print(
            "  [LIVE PASS] sync_recs() pulls domain recs (incl. concurrent aegis+lgpig) and authored.apply_rec round-trips cleanly"
        )
    return failures


def replay_approval_landing(sync_mod: Any) -> list[str]:
    """Create through real sync(), then race the receipt with a newer identical publication."""
    doc_id = "builds/s29-test/sample"
    raw = "# 例子\n推荐人：甲\n场景：突袭\n分支：棱镜\n强度：强力\n核心：装备\n\n## 职业\n职业：猎人\n"
    sub = {"_id": "approved", "ok": 1, "season": "s29-test", "slug": "sample", "md": raw}
    canonical = sync_mod.migrate.write(sync_mod.migrate.parse(raw))
    digest = sync_mod.sha1(canonical)
    failures = []
    for race in ("none", "withdraw", "aba"):
        with (
            tempfile.TemporaryDirectory() as td,
            mock.patch.object(sync_mod, "REFS", td),
            mock.patch.object(sync_mod, "BASE", td + "/base.json"),
        ):
            path = pathlib.Path(sync_mod.path_of(doc_id))
            path.parent.mkdir(parents=True)
            docs = {}
            receipts = []

            def fake_api(action: str, **kw: Any) -> dict[str, Any]:
                if action == "pull":
                    return _mock_pull_docs(docs, heads=bool(kw.get("heads")))
                if action == "list":
                    return {"subs": [sub]}
                if action == "push":
                    if path.exists() or sync_mod.baseline() or kw.get("baseHash") != "" or kw.get("id") != doc_id:
                        failures.append(f"{race}: first publication did not start with a conditional remote create")
                    if kw.get("approval") != {"id": sub["_id"], "hash": sync_mod.sha1(raw)}:
                        failures.append(f"{race}: create did not bind the original approval body")
                    if race == "withdraw":
                        raise RuntimeError("conflict")
                    if gzip.decompress(base64.b64decode(kw["gz"])).decode() != canonical:
                        failures.append(f"{race}: noncanonical published build")
                    docs[doc_id] = {
                        "md": canonical, "hash": digest, "landed": "", "landedVersion": "created", "landingPending": True,
                    }
                    return {"ok": 1, "landedVersion": "created"}
                if action == "landed":
                    receipts.append(kw)
                    cur = docs[doc_id]
                    if sync_mod.on_disk().get(doc_id) != canonical or kw["hash"] != digest:
                        failures.append(f"{race}: receipt does not describe the on-disk build")
                    if race == "aba":
                        cur.update(landed=digest, landedVersion="republished", landingPending=False)
                    if kw.get("baseLandedVersion") != cur["landedVersion"]:
                        raise RuntimeError("conflict")
                    cur.update(landed=kw["hash"], landedVersion="confirmed", landingPending=False)
                    return {"ok": 1}
                raise AssertionError(action)

            conflict = False
            with (
                mock.patch.object(sync_mod, "api", side_effect=fake_api),
                mock.patch.object(sync_mod, "sync_recs", return_value=[]),
            ):
                try:
                    if sync_mod.sync() != 0:
                        failures.append(f"{race}: unexpected sync failure")
                except RuntimeError as exc:
                    if str(exc) != "conflict":
                        raise
                    conflict = True
            if conflict != (race != "none"):
                failures.append(f"{race}: expected conflict={race != 'none'}, got {conflict}")
            if race == "withdraw":
                if docs or path.exists() or sync_mod.baseline() or receipts:
                    failures.append("withdraw: unexpected published state")
            elif len(receipts) != 1 or sync_mod.baseline().get(doc_id) != digest:
                failures.append(f"{race}: missing landing receipt or durable baseline")
    if not failures:
        print("  [LIVE PASS] approval CAS precedes disk write; versioned receipt rejects stale ABA")
    return failures


def main() -> int:
    sync_mod = load_sync_module()
    failures: list[str] = []
    failures.extend(prove_plan_with_z3())
    failures.extend(check_live_plan_quotient(sync_mod))
    failures.extend(check_sync_recs_heads_basehash(sync_mod))
    failures.extend(replay_take_docs_mine_cas(sync_mod))
    failures.extend(replay_take_docs_mine_drop_cas(sync_mod))
    failures.extend(check_empty_local_rec_pull_and_authored_roundtrip(sync_mod))
    failures.extend(replay_approval_landing(sync_mod))
    if failures:
        print("\nFORMAL CHECK FAILURES / FINDINGS:", file=sys.stderr)
        for msg in failures:
            print(f"  - {msg}", file=sys.stderr)
        return 1
    print("\nAll Z3 + live-code sync checks passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
