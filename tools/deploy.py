#!/usr/bin/env python3
"""增量部署：只发自上次部署以来改过的文件。

站上 3958 个文件里 3735 个是图标，文件名即内容哈希、改内容必然换名，所以
每次整目录重发是把不会变的那 3735 个又传一遍。改动清单由 git 现算：上次发到
哪个 commit 记在 .git 的 refs/deploy 上，与 HEAD 一 diff 即得。

    python3 tools/deploy.py            # 发改动
    python3 tools/deploy.py --dry-run  # 只列要发什么
    python3 tools/deploy.py --all      # 整站重发，首次部署或对不上账时用
    python3 tools/deploy.py --all --prune  # 整站重发，并删掉远端多出来的文件
"""

import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
from collections.abc import Iterable, Sequence

ROOT = pathlib.Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
REF = "refs/deploy"
CLOUD = "destiny2-starside"  # 静态托管上的挂载路径，与 tcb app deploy 的 --deploy-path 相同
# 只发 site/ 下的文件，上传时去掉这一层：仓库里的 site/index.html 在站上是
# destiny2-starside/index.html。源稿、工具、data/ 与云函数都在 site/ 之外。
PREFIX = "site/"
# 不上传静态托管的本地文件：
# 1. rotation/*.json 由云函数定时写到托管上，本地只是快照，上传会覆盖线上较新数据；
# 2. 以下 10 份大体积 .js 兜底副本仅留作本地离线单测与 file:// 降级，线上已统一走对应 .json.gz。
SKIP = {
    "site/rotation/eververse.json",
    "site/rotation/xur.json",
    "site/builds/desc.js",
    "site/builds/vocab.js",
    "site/builds/catalog.js",
    "site/builds/shards/s29.js",
    "site/weapons/text.js",
    "site/weapons/pool.js",
    "site/weapons/index.js",
    "site/assets/search.js",
    "site/admin/terms.js",
    "site/assets/pinyin.js",
}
DELETE_WORKERS = 6


def keep(path: str) -> bool:
    """git 给的仓库相对路径发不发。"""
    return path.startswith(PREFIX) and path not in SKIP


# 字符串字面量里的 /* 与 */。剥注释前先拿它探一遍：命中就整个文件原样发。
RISK = re.compile(r"""(['"])(?:\\.|(?!\1)[^\\\n])*\1""")
BLOCK = re.compile(r"/\*.*?\*/", re.S)


def uncomment(text: str) -> str:
    """块注释换成等量换行：读者不必下设计依据，行号仍与源稿对得上。

    只动 /* */，不碰 //——app.js 里有 'http://www.w3.org/2000/svg'，按 // 剥会剥坏它。
    换行不删，是为了让 devtools 报的位置照旧落在源稿的同一行上；比删干净只多付
    788 字节 gzip。
    """
    return BLOCK.sub(lambda m: "\n" * m.group(0).count("\n"), text)


def strippable(text: str) -> bool:
    """字符串字面量里冒出 /* 或 */ 就不许剥。

    search.js 与 desc.js 是从源稿生成的，正文里写一句「伤害 100/*不含*加成」，
    那对括号就进了数据字符串。正则会从那里一路吃到下一个 */，而吃完往往仍是合法
    JS（{"x":"a/*b"},{"x":"c*/d"} → {"x":"ad"}），语法闸门查不出来，页面也看不出来，
    只是搜不到东西。所以判据下在剥之前，且**跳过该文件、不中止部署**——剥注释是
    优化，不该有能力挡住发版。
    """
    return not any("/*" in m.group(0) or "*/" in m.group(0) for m in RISK.finditer(text))


def dedent(text: str) -> str:
    """每行去掉行首缩进与行尾空白，换行一个不删：行号仍与源稿对得上，列号左移缩进那么多。

    只认空格与制表符。NBSP 在 CSS 里是标识符字符、不是空白，不带参数的 str.strip()
    会连它一起剥掉，改掉以 NBSP 开头的标识符。行内的空格一个不动：`a :hover` 与
    `a:hover` 选中的不是同一批元素，calc() 的加减号两边必须有空格。
    """
    return "\n".join(line.strip(" \t") for line in text.split("\n"))


def dedentable(rel: str, text: str) -> bool:
    """行首空白是内容的文件不许去缩进。text 是剥完块注释的那一份。

    行首空白只在跨行的字面量里算内容，跨行只有两条路：JS 的模板字符串（反引号），
    与行尾反斜杠续行的字符串（CSS 与 JS 都有）。前者按整个 .js 文件里有没有反引号判，
    后者按去掉行尾空白后是不是以反斜杠结尾判：行尾是「反斜杠 + 空格」的，空格剥掉后
    反斜杠就转义了换行，同样不许。判得宽：// 注释与字符串里的反引号也算，这类文件
    只剥注释、照旧发。
    """
    if rel.endswith(".js") and "`" in text:
        return False
    return not any(line.rstrip(" \t").endswith("\\") for line in text.split("\n"))


def git(*args: str) -> str:
    r = subprocess.run(["git", *args], cwd=ROOT, text=True, capture_output=True)
    if r.returncode:
        sys.exit(f"git {' '.join(args)} 失败：{r.stderr.strip()}")
    return r.stdout


def listing(out: str) -> list[str]:
    """git 的 -z 输出 → 要发的文件，相对站点根（即站上的路径）。"""
    return [p[len(PREFIX):] for p in out.split("\0") if p and keep(p)]


def tcb(*args: str, env: str, confirm: bool = False) -> None:
    # --prune 会弹一句 y/N。脚本这一侧替你按 y——闸门是命令行上那个显式的 --prune，
    # 不是这一问；stdin 交给 tcb 时它在非交互场景下读到 EOF 当 N，静默不清理。
    r = subprocess.run(["tcb", *args, "-e", env], cwd=ROOT,
                       input="y\n" if confirm else None, text=True,
                       capture_output=True)
    if r.returncode:
        sys.stderr.write(getattr(r, "stdout", None) or "")
        sys.stderr.write(getattr(r, "stderr", None) or "")
        sys.exit("tcb 失败，refs/deploy 不动，改完重跑即可")


def stage_one(rel: str, dst: pathlib.Path) -> bool:
    """把一个文件放进暂存目录。CSS 与 JS 顺手剥掉块注释与缩进，别的原样复制。
    返回该文件是否为被改写过、需要做语法校验的 .js。
    """
    if not rel.endswith((".css", ".js")):
        shutil.copy2(SITE / rel, dst)
        return False
    text = (SITE / rel).read_text(encoding="utf-8")
    out = text
    if "/*" in text:
        if not strippable(text):
            print(f"  ! {rel} 的字符串里有 /* 或 */，原样发")
            shutil.copy2(SITE / rel, dst)
            return False
        out = uncomment(text)
    if dedentable(rel, out):
        out = dedent(out)
    else:
        print(f"  ! {rel} 有反引号或行尾反斜杠，只剥注释、不去缩进")
    if out == text:
        shutil.copy2(SITE / rel, dst)
        return False
    dst.write_text(out, encoding="utf-8")
    return rel.endswith(".js")


def check_staged_js(staged_js: list[tuple[str, pathlib.Path]]) -> None:
    """校验所有被改写过的暂存 .js。单文件走 node --check，多文件合并一次 node 进程批量校验。"""
    if not staged_js:
        return
    if len(staged_js) == 1:
        rel, dst = staged_js[0]
        r = subprocess.run(["node", "--check", str(dst)], cwd=ROOT, text=True, capture_output=True)
        if r.returncode:
            sys.exit(f"{rel} 剥完注释与缩进后 node --check 不过，未部署，refs/deploy 不变：\n"
                     f"{r.stderr.strip()}")
        return
    script = (
        "const fs=require('fs'),vm=require('vm'),cp=require('child_process');"
        "for(const [rel,p] of JSON.parse(process.argv[1])){"
        "const code=fs.readFileSync(p,'utf8');"
        "try{new vm.Script(code,{filename:rel})}"
        "catch(e){"
        "if(/\\b(?:import|export)\\b/.test(code)){"
        "const r=cp.spawnSync(process.execPath,['--check',p],{encoding:'utf8'});"
        "if(r.status===0)continue;"
        "console.error(rel+': '+(r.stderr||e.message).trim());process.exit(1);}"
        "console.error(rel+': '+e.message);process.exit(1)}}"
    )
    payload = json.dumps([[rel, str(dst)] for rel, dst in staged_js])
    r = subprocess.run(["node", "-e", script, payload], cwd=ROOT, text=True, capture_output=True)
    if r.returncode:
        sys.exit(f"剥完注释与缩进后 JS 语法校验不过，未部署，refs/deploy 不变：\n"
                 f"{r.stderr.strip()}")


def plan(full: bool, base: str, target: str) -> "tuple[list[str], list[str]]":
    """这次要发哪些文件、删哪些文件。只问 git，不碰远端，也不写任何东西。

    从 main() 里分出来，是因为「这次要发什么」本来只有一条路问得到：跑 --dry-run
    读它打印的那几行，或者在测试里把整个进程形状复原一遍（工作区状态、HEAD、
    子进程，按调用顺序排好）。它是纯的，就该单独问得到。

    **--no-renames**：站上一堆同构的页面，git 很容易把「删掉一套配装」与
    「新收一套配装」按内容相似度配成一次改名（实测 51% 就配上了）。配成改名
    之后旧路径既不在 files 也不在 gone 里，远端于是一直挂着那个已经删掉的页面。
    """
    if full:
        return listing(git("ls-files", "-z")), []
    files = listing(git("diff", "--no-renames", "--name-only", "-z",
                        "--diff-filter=d", base, target))
    gone = listing(git("diff", "--no-renames", "--name-only", "-z",
                       "--diff-filter=D", base, target))
    return files, gone


def collapse_deletes(gone: Sequence[str], live: Iterable[str]) -> tuple[list[str], list[str]]:
    """把已彻底清空的目录折成整目录删除，避免删整季/整目录时跑数百次 tcb delete。

    只折叠同时满足两条的目录：
    1. 目录下既无任何现存跟踪文件（live），也无任何 SKIP 路径（如 rotation/*.json）；
    2. 至少包含 2 个待删文件（单文件删除直接删文件，不扩大删除半径）。
    返回 (del_dirs, del_files)，均为去重排序列表且 del_dirs 之间互不嵌套。
    """
    if len(gone) < 2:
        return [], sorted(set(gone))
    protected: set[str] = set()
    for p in list(live) + [s[len(PREFIX):] for s in SKIP if s.startswith(PREFIX)]:
        parts = p.split("/")
        protected.add(p)
        for k in range(1, len(parts)):
            protected.add("/".join(parts[:k]))

    groups: dict[str | None, list[str]] = {}
    for p in sorted(set(gone)):
        parts = p.split("/")
        target_dir: str | None = None
        for k in range(1, len(parts)):
            cand = "/".join(parts[:k])
            if cand not in protected:
                target_dir = cand
                break
        groups.setdefault(target_dir, []).append(p)

    del_dirs: list[str] = []
    del_files: list[str] = []
    for d, members in groups.items():
        if d is not None and len(members) >= 2:
            del_dirs.append(d)
        else:
            del_files.extend(members)
    return sorted(del_dirs), sorted(del_files)


def delete_remote(del_dirs: Sequence[str], del_files: Sequence[str], env: str) -> None:
    """执行远端删除：整目录走 --dir，多目标时并发（上限 DELETE_WORKERS）。"""
    ops: list[tuple[tuple[str, ...], bool]] = []
    for d in del_dirs:
        ops.append((("hosting", "delete", f"{CLOUD}/{d}", "--dir"), True))
    for p in del_files:
        ops.append((("hosting", "delete", f"{CLOUD}/{p}"), False))
    if not ops:
        return
    if len(ops) == 1:
        cmd, confirm = ops[0]
        tcb(*cmd, env=env, confirm=confirm)
        return

    def run_one(op: tuple[tuple[str, ...], bool]) -> subprocess.CompletedProcess[str]:
        cmd, confirm = op
        return subprocess.run(
            ["tcb", *cmd, "-e", env],
            cwd=ROOT,
            input="y\n" if confirm else None,
            text=True,
            capture_output=True,
        )

    with ThreadPoolExecutor(max_workers=min(DELETE_WORKERS, len(ops))) as pool:
        results = list(pool.map(run_one, ops))
    for r in results:
        if r.returncode:
            sys.stderr.write(getattr(r, "stdout", None) or "")
            sys.stderr.write(getattr(r, "stderr", None) or "")
            sys.exit("tcb 失败，refs/deploy 不动，改完重跑即可")


def unchanged(target: str) -> None:
    if git("rev-parse", "HEAD").strip() != target or git("status", "--porcelain").strip():
        sys.exit("部署准备期间 HEAD 或工作区变了，未继续部署，refs/deploy 不变")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--all", action="store_true", help="整站重发")
    parser.add_argument("--dry-run", action="store_true", help="只列清单，不同步或发送")
    parser.add_argument("--prune", action="store_true", help="配合 --all 删除远端额外文件")
    parser.add_argument("--no-sync", action="store_true", help="跳过对账（外层 ship.sh 刚对过账时用）")
    args = parser.parse_args()
    full, dry, prune, no_sync = args.all, args.dry_run, args.prune, args.no_sync
    if prune and not full:
        parser.error("--prune 只跟 --all 一起用：增量那份清单不是完整的一版，会把没改的文件全删了")
    env = json.loads((ROOT / "cloudbaserc.json").read_text())["envId"]
    print(f"模式：{'全量' if full else '增量'}；环境：{env}；挂载：{CLOUD}；"
          f"预演：{'是' if dry else '否'}；prune：{'开启' if prune else '关闭'}")
    if full and prune and dry:
        print("远端额外文件将在实际部署时由 tcb 删除；本次预演未查询远端，不提供待删清单")

    if not dry and git("status", "--porcelain").strip():
        sys.exit("工作区不干净：先 npm run build 再 commit，然后部署")

    base = subprocess.run(["git", "rev-parse", "--verify", REF], cwd=ROOT, text=True, capture_output=True).stdout.strip()
    if not full and not base:
        sys.exit("没有上次部署的记录，先跑一次：python3 tools/deploy.py --all")
    if not dry and not no_sync:
        # 即使没有静态文件差异也要对账；失败或落盘改稿都不能继续发布旧产出。
        result = subprocess.run([sys.executable, "tools/sync.py"], cwd=ROOT)
        if result.returncode:
            sys.exit("同步失败，未部署，refs/deploy 不变；同步可能已有部分完成，见上方回执")
        if git("status", "--porcelain").strip():
            sys.exit("同步改动了源稿：先 npm run build 再 commit，然后部署")
    target = git("rev-parse", "HEAD").strip()
    files, gone = plan(full, base, target)
    if len(gone) >= 2:
        live = [p[len(PREFIX):] for p in git("ls-files", "-z").split("\0") if p.startswith(PREFIX)]
        del_dirs, del_files = collapse_deletes(gone, live)
    else:
        del_dirs, del_files = [], list(gone)

    if del_dirs:
        del_note = f"，删 {len(gone)} 个（折为 {len(del_dirs)} 目录 + {len(del_files)} 文件）"
    elif gone:
        del_note = f"，删 {len(gone)} 个"
    else:
        del_note = ""
    print(f"发 {len(files)} 个文件{del_note}")
    for p in files:
        print("  + " + p)
    for d in del_dirs:
        cnt = sum(1 for p in gone if p.startswith(d + "/"))
        print(f"  - {d}/（整目录，{cnt} 个文件）")
    for p in del_files:
        print("  - " + p)
    if dry:
        return

    if not files and not gone:
        return

    unchanged(target)
    if files:
        stage = pathlib.Path(tempfile.mkdtemp(prefix="starside-deploy-"))
        try:
            staged_js: list[tuple[str, pathlib.Path]] = []
            for p in files:
                dst = stage / p
                dst.parent.mkdir(parents=True, exist_ok=True)
                if stage_one(p, dst):
                    staged_js.append((p, dst))
            check_staged_js(staged_js)
            extra = ["--prune", "--safe"] if prune else []
            unchanged(target)
            tcb("hosting", "deploy", str(stage), CLOUD, *extra, env=env, confirm=prune)
        finally:
            shutil.rmtree(stage, ignore_errors=True)
    if prune:
        # rotation/ 下那两份 JSON 由云函数定时写入，不在 site/ 里，--prune 会把它们当多余文件删掉。
        # 重发库里已持久化的有效快照，不重抓上游；两项独立执行，避免一项失败连带跳过另一项。
        import sync
        errs = []
        for action in ("sync_rotation", "sync_xur"):
            try:
                print(f"重新发布 {action}：{sync.api(action, republish=True)}")
            except Exception as why:
                errs.append(f"{action}: {why}")
        if errs:
            raise RuntimeError("重新发布轮换快照失败：" + "; ".join(errs))
    if del_dirs or del_files:
        unchanged(target)
        delete_remote(del_dirs, del_files, env)

    git("update-ref", REF, target)
    print(f"已记下 refs/deploy = {target[:7]}")


if __name__ == "__main__":
    main()
