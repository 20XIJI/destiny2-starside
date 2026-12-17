#!/usr/bin/env python3
"""一轮发版：本地纠正 → 对账 → 构建 → 全量回归 → 真浏览器校验 → 提交 → 并行部署与推送。

用法：tools/ship.sh "提交信息"
工作区没有改动时不必给信息，直接走部署与推送。任一步失败即停并展开现场。
"""

from __future__ import annotations

import hashlib
import re
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
INDENT = " " * 16


def row(sym: str, stage: str, dt: float, summary: str) -> None:
    print("%s %-6s %4.1fs  %s" % (sym, stage, dt, summary), flush=True)


def detail(line: str) -> None:
    print("%s%s" % (INDENT, line), flush=True)


def run_cmd(cmd: list[str]) -> tuple[int, str, str, float]:
    t0 = time.perf_counter()
    p = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True)
    return p.returncode, p.stdout, p.stderr, time.perf_counter() - t0


def fail(stage: str, dt: float, summary: str, out: str = "", err: str = "") -> int:
    row("✗", stage, dt, summary)
    if out.strip():
        print(out.rstrip(), file=sys.stderr)
    if err.strip():
        print(err.rstrip(), file=sys.stderr)
    return 1


def git_out(*args: str) -> str:
    p = subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True)
    return p.stdout.strip() if p.returncode == 0 else ""


ALLOWED_UNTRACKED_PREFIXES = (
    "site/",
    "references/",
    "data/",
    "tools/",
    "functions/",
    ".agents/",
    ".github/",
)
FORBIDDEN_UNTRACKED_RE = re.compile(
    r"(^|/)\.env(\.|$)|(^|/)\.DS_Store$|\.(log|tmp|bak|swp)$|(^|/)(\.ruff_cache|\.hypothesis|__pycache__)(/|$)",
    re.I,
)


def _git_status() -> tuple[int, list[str], list[str], str, str]:
    p = subprocess.run(
        ["git", "status", "--porcelain", "-uall", "-z"],
        cwd=ROOT,
        capture_output=True,
        text=True,
    )
    if p.returncode != 0:
        return p.returncode, [], [], p.stdout, p.stderr
    tracked: list[str] = []
    untracked: list[str] = []
    entries = p.stdout.split("\0")
    i = 0
    while i < len(entries):
        entry = entries[i]
        i += 1
        if not entry:
            continue
        if entry.startswith("?? "):
            untracked.append(entry[3:])
        else:
            tracked.append(entry[3:])
            if entry[0] in ("R", "C") or (len(entry) > 1 and entry[1] in ("R", "C")):
                i += 1
    return 0, tracked, untracked, "", ""


def stage_changes(untracked: list[str] | None = None) -> tuple[int, str, str]:
    """安全暂存：已追踪改动走 git add -u，未追踪文件须落在已知目录白名单内，拒绝误提交游离文件。"""
    if untracked is None:
        rc, _, untracked, out, err = _git_status()
        if rc != 0:
            return rc, out, err
    stray = [
        path
        for path in untracked
        if not path.startswith(ALLOWED_UNTRACKED_PREFIXES)
        or FORBIDDEN_UNTRACKED_RE.search(path)
    ]
    if stray:
        return (
            1,
            "",
            "发现预期外的未追踪文件，已中止提交（请先清理或手动暂存）：\n  "
            + "\n  ".join(stray),
        )
    c1, o1, e1, _ = run_cmd(["git", "add", "-u"])
    if c1 != 0:
        return c1, o1, e1
    if untracked:
        c2, o2, e2, _ = run_cmd(["git", "add", "--", *untracked])
        if c2 != 0:
            return c2, o2, e2
    return 0, "", ""


DATA_TABLES = (
    "catalog/items.json",
    "catalog/perks.json",
    "catalog/traits.json",
    "catalog/stats.json",
    "catalog/sets.json",
    "authored/entities.json",
)


def _tree_digest(include_data: bool = False) -> str:
    h = hashlib.sha1()
    paths: list[Path] = []
    for sub in ("docs", "keys"):
        d = ROOT / "references" / sub
        if d.is_dir():
            paths.extend(sorted(d.glob("*.md")))
    builds = ROOT / "references" / "builds"
    if builds.is_dir():
        paths.extend(sorted(builds.glob("*/*.json")))
    if include_data:
        for name in DATA_TABLES:
            p = ROOT / "data" / name
            if p.is_file():
                paths.append(p)
        auth_dir = ROOT / "data" / "authored"
        if auth_dir.is_dir():
            paths.extend(sorted(auth_dir.rglob("*.json")))
    for p in paths:
        h.update(p.relative_to(ROOT).as_posix().encode())
        h.update(b"\0")
        h.update(p.read_bytes())
        h.update(b"\0")
    return h.hexdigest()


def _run_build() -> tuple[int, str, str, float]:
    c, out, err, dt = run_cmd([sys.executable, "tools/build.py"])
    if c != 0:
        return c, out, err, dt
    build_lines = [ln for ln in out.splitlines() if ln.strip()]
    summary_line = build_lines[-1] if build_lines else ""
    if summary_line.startswith(("✓ ", "· ")):
        print(summary_line, flush=True)
        for ln in build_lines[:-1]:
            if ln.lstrip().startswith("· "):
                detail(ln.strip())
    else:
        row("✓", "build", dt, summary_line or "完成")
    return 0, out, err, dt


def main() -> int:
    t_total = time.perf_counter()
    prev_deploy = git_out("rev-parse", "--verify", "refs/deploy")
    if not prev_deploy:
        return fail("ship", time.perf_counter() - t_total, "无法读取 refs/deploy，请先恢复部署基线")
    msg = sys.argv[1] if len(sys.argv) > 1 else ""

    t0 = time.perf_counter()
    c1, o1, e1, _ = run_cmd([sys.executable, "tools/build.py", "--normalize-only"])
    if c1 != 0:
        return fail("sync", time.perf_counter() - t0, "源稿纠正失败", o1, e1)
    c2, o2, e2, _ = run_cmd([sys.executable, "tools/sync.py"])
    dt_sync = time.perf_counter() - t0
    if c2 != 0:
        return fail("sync", dt_sync, "对账失败或存在冲突", o2, e2)
    sync_lines = [ln.strip() for ln in o2.splitlines() if ln.strip()]
    row("✓", "sync", dt_sync, sync_lines[-1] if sync_lines else "完成")
    for ln in sync_lines[:-1]:
        detail(ln)

    refs_before = _tree_digest(include_data=False)
    c, out, err, dt = _run_build()
    if c != 0:
        return fail("build", dt, "构建失败", out, err)
    if _tree_digest(include_data=False) != refs_before:
        all_before = _tree_digest(include_data=True)
        t_resync = time.perf_counter()
        rc, ro, re_, _ = run_cmd([sys.executable, "tools/sync.py"])
        dt_resync = time.perf_counter() - t_resync
        if rc != 0:
            return fail("sync", dt_resync, "构建纠色后回推同步失败或存在冲突", ro, re_)
        resync_lines = [ln.strip() for ln in ro.splitlines() if ln.strip()]
        row("✓", "sync", dt_resync, resync_lines[-1] if resync_lines else "回推完成")
        for ln in resync_lines[:-1]:
            detail(ln)
        if _tree_digest(include_data=True) != all_before:
            c, out, err, dt = _run_build()
            if c != 0:
                return fail("build", dt, "二次同步后重建失败", out, err)

    c, out, err, dt = run_cmd([sys.executable, "tools/run_tests.py", "--all"])
    if c != 0:
        if out.strip():
            print(out.rstrip(), flush=True)
        if err.strip():
            print(err.rstrip(), file=sys.stderr)
        return c
    if out.strip():
        print(out.rstrip(), flush=True)

    vc, vout, verr, vdt = run_cmd(["node", "tools/verify_site.cjs", "--all"])
    if vc != 0:
        return fail("verify", vdt, "真浏览器全站校验失败", vout, verr)
    vlines = [ln.strip() for ln in vout.splitlines() if ln.strip()]
    if vlines and vlines[-1].startswith(("✓ ", "· ")):
        print(vlines[-1], flush=True)
    else:
        row("✓", "verify", vdt, vlines[-1] if vlines else "完成")

    t0 = time.perf_counter()
    st_rc, tracked, untracked, st_out, st_err = _git_status()
    if st_rc != 0:
        return fail("commit", time.perf_counter() - t0, "读取 git status 失败", st_out, st_err)
    if tracked or untracked:
        if not msg:
            return fail(
                "commit",
                time.perf_counter() - t0,
                '工作区有改动，需要提交信息：tools/ship.sh "…"',
            )
        c1, o1, e1 = stage_changes(untracked)
        if c1 != 0:
            return fail("commit", time.perf_counter() - t0, "安全暂存失败", o1, e1)
        c2, o2, e2, _ = run_cmd(["git", "commit", "-q", "-m", msg])
        dt_c = time.perf_counter() - t0
        if c2 != 0:
            return fail("commit", dt_c, "git commit 失败", o2, e2)
        row("✓", "commit", dt_c, git_out("rev-parse", "--short", "HEAD"))
    else:
        row("·", "commit", time.perf_counter() - t0, "无改动")

    with ThreadPoolExecutor(max_workers=2) as pool:
        f_dep = pool.submit(run_cmd, [sys.executable, "tools/deploy.py", "--no-sync"])
        f_push = pool.submit(run_cmd, ["git", "push", "--porcelain"])
        dc, dout, derr, ddt = f_dep.result()
        pc, pout, perr, pdt = f_push.result()

    if dc != 0:
        if pc == 0:
            return fail("deploy", ddt, "部署失败（git push 已完成）", dout, derr)
        push_detail = "\n".join(x for x in (pout.rstrip(), perr.rstrip()) if x)
        err_all = derr.rstrip()
        if push_detail:
            err_all = (err_all + "\n" if err_all else "") + "[git push]\n" + push_detail
        return fail("deploy", ddt, "部署失败（git push 也失败，exit %d）" % pc, dout, err_all)
    dep_items = [ln.strip() for ln in dout.splitlines() if re.match(r"^\s+[+-]\s+", ln)]
    ref_m = re.search(r"refs/deploy = ([0-9a-f]+)", dout)
    if dep_items:
        ref_tail = " → %s" % ref_m.group(1) if ref_m else ""
        row("✓", "deploy", ddt, "增量 %d 个文件%s" % (len(dep_items), ref_tail))
        for item in dep_items:
            detail(item)
    else:
        row("·", "deploy", ddt, "无静态文件变更")

    if pc != 0:
        return fail("push", pdt, "推送失败", pout, perr)
    push_lines = [
        ln.strip()
        for ln in pout.splitlines()
        if ln.strip() and not ln.startswith(("To ", "Done"))
    ]
    if any("[up to date]" in ln for ln in push_lines):
        row("·", "push", pdt, "已是最新")
    else:
        brief = push_lines[0].split("\t")[-1] if push_lines else "main -> origin/main"
        row("✓", "push", pdt, brief)

    if git_out("diff", "--name-only", "%s..HEAD" % prev_deploy, "--", "functions/api/"):
        print(
            "! %-6s         functions/api/ 有改动，按需执行：tcb fn deploy api --force"
            % "api",
            flush=True,
        )

    print("─" * 58, flush=True)
    row("─", "ship", time.perf_counter() - t_total, "完成")
    return 0


if __name__ == "__main__":
    sys.exit(main())
