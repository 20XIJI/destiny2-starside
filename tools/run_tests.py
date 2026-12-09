#!/usr/bin/env python3
"""并行运行 Python 与 Node 离线回归测试，统一输出单行摘要，失败时完整展开日志。

用法：
  python3 tools/run_tests.py          # 日常增量（常跑层全跑，未变动语料校验跳过）
  python3 tools/run_tests.py --all    # 强制无缓存全量（发版使用）
"""

from __future__ import annotations

import os
import re
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
_PY_RAN = re.compile(r"Ran (\d+) tests?")
_PY_SKIP = re.compile(r"skip\s+(\d+)\s+corpus")
_NODE_PASS = re.compile(r"(\d+)/(\d+)\s+quality regressions passed")
_NODE_MOD_RE = re.compile(r"['\"]([\w-]+\.cjs)['\"]")

_NODE_SHARD_GROUPS: tuple[tuple[str, ...], ...] = (
    ("edit-studio.cjs", "api.cjs", "rotation.cjs", "frontend.cjs"),
    ("recpack-equiv.cjs", "weapons.cjs", "admin.cjs"),
    ("builds-dim.cjs", "builds-equiv.cjs", "calc.cjs"),
)


def _node_shards() -> list[list[str]]:
    src = (ROOT / "tools" / "check_quality.cjs").read_text(encoding="utf-8")
    m = re.search(r"const\s+MODULES\s*=\s*\[(.*?)\]", src, re.S)
    available = _NODE_MOD_RE.findall(m.group(1)) if m else []
    if not available:
        return [[]]
    avail_set = set(available)
    shards: list[list[str]] = []
    assigned: set[str] = set()
    for group in _NODE_SHARD_GROUPS:
        picked = [mod for mod in group if mod in avail_set]
        if picked:
            shards.append(picked)
            assigned.update(picked)
    extra = [mod for mod in available if mod not in assigned]
    if extra:
        if shards:
            shards[-1].extend(extra)
        else:
            shards.append(extra)
    return shards


def _run(
    label: str, cmd: list[str], extra_env: dict[str, str] | None = None
) -> tuple[str, int, str, str, float]:
    t0 = time.perf_counter()
    env = {**os.environ, **extra_env} if extra_env else None
    proc = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, env=env)
    return label, proc.returncode, proc.stdout, proc.stderr, time.perf_counter() - t0


def _py_summary(code: int, out: str, err: str) -> str:
    text = out + "\n" + err
    ran = _PY_RAN.search(text)
    n = ran.group(1) if ran else "?"
    skip = _PY_SKIP.search(text)
    if code != 0:
        return "python FAIL"
    if skip:
        return "python %s/%s（跳过 %s 组语料）" % (n, n, skip.group(1))
    return "python %s/%s" % (n, n)


def _node_summary(shard_results: list[tuple[str, int, str, str, float]]) -> str:
    if any(r[1] != 0 for r in shard_results):
        return "node FAIL"
    passed = 0
    total = 0
    matched = 0
    for _, _, out, err, _ in shard_results:
        m = _NODE_PASS.search(out + "\n" + err)
        if m:
            passed += int(m.group(1))
            total += int(m.group(2))
            matched += 1
    if matched == len(shard_results) and total > 0:
        return "node %d/%d" % (passed, total)
    return "node OK"


def _tool_summary(label: str, code: int) -> str:
    return "%s %s" % (label, "OK" if code == 0 else "FAIL")


def main() -> int:
    t0 = time.perf_counter()
    py_args = [a for a in sys.argv[1:] if a != "--"]
    full = "--all" in py_args or "--force" in py_args
    py_cmd = [sys.executable, "tools/check_quality.py", *py_args]
    if full and "--jobs" not in py_args:
        py_cmd.extend(["--jobs", "2"])
    node_env = {"STARSIDE_DIM_WORKERS": "2"} if full else None
    tasks: list[tuple[str, list[str], dict[str, str] | None]] = [
        ("python", py_cmd, None),
    ]
    node_labels: list[str] = []
    for idx, mods in enumerate(_node_shards(), 1):
        label = "node#%d" % idx if mods else "node"
        node_labels.append(label)
        tasks.append((label, ["node", "tools/check_quality.cjs", *mods], node_env))
    if full:
        py_files = sorted(
            p.relative_to(ROOT).as_posix() for p in (ROOT / "tools").glob("*.py")
        )
        tasks.extend(
            [
                ("ruff", ["ruff", "check", *py_files], None),
                ("pyright", ["pyright", *py_files], None),
                (
                    "oxlint",
                    [
                        "oxlint",
                        "--type-aware",
                        "--type-check",
                        "--deny-warnings",
                        "site/",
                        "functions/",
                        "tools/",
                    ],
                    None,
                ),
            ]
        )
    with ThreadPoolExecutor(max_workers=len(tasks)) as pool:
        results = dict((r[0], r) for r in pool.map(lambda item: _run(*item), tasks))

    _, py_code, py_out, py_err, _ = results["python"]
    node_results = [results[label] for label in node_labels]
    dt = time.perf_counter() - t0
    order = [label for label, _, _ in tasks]
    ok = all(results[label][1] == 0 for label in order)
    parts = [
        _py_summary(py_code, py_out, py_err),
        _node_summary(node_results),
    ]
    if full:
        for label in ("ruff", "pyright", "oxlint"):
            parts.append(_tool_summary(label, results[label][1]))
    mode = "（全量）" if full and ok else ""
    summary = " · ".join(parts) + mode
    print("%s %-6s %4.1fs  %s" % ("✓" if ok else "✗", "test", dt, summary), flush=True)

    if not ok:
        first_fail = 1
        for label in order:
            _, code, out, err, _ = results[label]
            if code != 0:
                if first_fail == 1:
                    first_fail = code
                print("\n── %s 失败现场 ──" % label, file=sys.stderr)
                if out.strip():
                    print(out.rstrip(), file=sys.stderr)
                if err.strip():
                    print(err.rstrip(), file=sys.stderr)
        return first_fail
    return 0


if __name__ == "__main__":
    sys.exit(main())
