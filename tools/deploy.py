#!/usr/bin/env python3
"""增量部署：只发自上次部署以来改过的文件。

站上 3958 个文件里 3735 个是图标，文件名即内容哈希、改内容必然换名，所以
每次整目录重发是把不会变的那 3735 个又传一遍。改动清单由 git 现算：上次发到
哪个 commit 记在 refs/deploy 上。未完成的部署另记路径，重跑时按当前 HEAD 补发或删除。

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

import io_util

ROOT = pathlib.Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
REF = "refs/deploy"
CLOUD = "destiny2-starside"
PREFIX = "site/"
ROTATION_FILES = (
    "rotation/eververse.json",
    "rotation/xur.json",
    "rotation/activities.json",
    "rotation/stats.json",
    "rotation/likes.json",
)
SKIP = {PREFIX + p for p in ROTATION_FILES}
DELETE_WORKERS = 6
TCB_TIMEOUT = 300


def keep(path: str) -> bool:
    """git 给的仓库相对路径发不发。"""
    return path.startswith(PREFIX) and path not in SKIP


_REGEX_KEYWORDS = frozenset({
    "return", "case", "throw", "in", "instanceof", "typeof", "void", "delete",
    "new", "of", "yield", "await", "do", "else",
})
_CONTROL_PAREN_KEYWORDS = frozenset({"if", "while", "for", "with"})


def _is_ident_start(ch: str) -> bool:
    return ch.isalpha() or ch in ("_", "$")


def _is_ident_part(ch: str) -> bool:
    return ch.isalnum() or ch in ("_", "$")


def uncomment(text: str) -> str:
    """单遍状态机词法扫描器：仅把代码区的 /* ... */ 块注释替换为等量换行。

    准确区分单/双引号字符串、模板字符串（含嵌套 ${...}）、JS 正则字面量（含字符类
    [...]）与 // 单行注释，避免破坏字面量或单行注释中的 /*，并严格保持行号不变。
    """
    out: list[str] = []
    n = len(text)
    i = 0
    expr_ok = True
    brace_depth = 0
    tpl_stack: list[int] = []
    paren_stack: list[bool] = []
    last_word = ""
    after_dot = False

    def scan_template(pos: int) -> tuple[int, bool]:
        start = pos
        while pos < n:
            ch = text[pos]
            if ch == "\\":
                pos = min(pos + 2, n)
                continue
            if ch == "`":
                out.append(text[start:pos + 1])
                return pos + 1, False
            if ch == "$" and pos + 1 < n and text[pos + 1] == "{":
                out.append(text[start:pos + 2])
                return pos + 2, True
            pos += 1
        out.append(text[start:n])
        return n, False

    def continue_template(open_ch: str) -> None:
        nonlocal i, brace_depth, expr_ok, last_word, after_dot
        out.append(open_ch)
        i, entered_expr = scan_template(i + 1)
        if entered_expr:
            brace_depth += 1
            tpl_stack.append(brace_depth)
            expr_ok = True
        else:
            expr_ok = False
        last_word = ""
        after_dot = False

    while i < n:
        ch = text[i]
        if ch in " \t\r\n\f\v":
            out.append(ch)
            i += 1
            continue

        if ch == "/" and i + 1 < n and text[i + 1] == "/":
            end = text.find("\n", i + 2)
            if end < 0:
                out.append(text[i:])
                break
            out.append(text[i:end + 1])
            i = end + 1
            continue

        if ch == "/" and i + 1 < n and text[i + 1] == "*":
            end = text.find("*/", i + 2)
            if end < 0:
                out.append("\n" * text[i:].count("\n"))
                break
            out.append("\n" * text[i:end + 2].count("\n"))
            i = end + 2
            continue

        if ch == "/" and expr_ok:
            j = i + 1
            in_class = False
            closed = False
            while j < n:
                rc = text[j]
                if rc == "\\":
                    if j + 1 < n and text[j + 1] not in ("\n", "\r"):
                        j += 2
                        continue
                    break
                if rc in ("\n", "\r"):
                    break
                if in_class:
                    if rc == "]":
                        in_class = False
                elif rc == "[":
                    in_class = True
                elif rc == "/":
                    j += 1
                    while j < n and text[j].isalpha():
                        j += 1
                    closed = True
                    break
                j += 1
            if closed:
                out.append(text[i:j])
                i = j
                expr_ok = False
                last_word = ""
                after_dot = False
                continue
            out.append(ch)
            i += 1
            expr_ok = True
            last_word = ""
            after_dot = False
            continue

        if ch in ("'", '"'):
            quote = ch
            j = i + 1
            while j < n:
                sc = text[j]
                if sc == "\\":
                    j = min(j + 2, n)
                    continue
                if sc == quote:
                    j += 1
                    break
                if sc == "\n":
                    break
                j += 1
            out.append(text[i:j])
            i = j
            expr_ok = False
            last_word = ""
            after_dot = False
            continue

        if ch == "`":
            continue_template("`")
            continue

        if ch == "{":
            brace_depth += 1
            out.append(ch)
            i += 1
            expr_ok = True
            last_word = ""
            after_dot = False
            continue
        if ch == "}":
            if tpl_stack and brace_depth == tpl_stack[-1]:
                tpl_stack.pop()
                brace_depth -= 1
                continue_template("}")
                continue
            if brace_depth > 0:
                brace_depth -= 1
            out.append(ch)
            i += 1
            expr_ok = True
            last_word = ""
            after_dot = False
            continue

        if _is_ident_start(ch):
            j = i + 1
            while j < n and _is_ident_part(text[j]):
                j += 1
            word = text[i:j]
            out.append(word)
            i = j
            if after_dot:
                expr_ok = False
                last_word = ""
                after_dot = False
            else:
                expr_ok = word in _REGEX_KEYWORDS
                last_word = word
            continue

        if ch.isdigit():
            j = i + 1
            while j < n and (text[j].isalnum() or text[j] in (".", "_")):
                j += 1
            out.append(text[i:j])
            i = j
            expr_ok = False
            last_word = ""
            after_dot = False
            continue

        if ch in ("+", "-") and i + 1 < n and text[i + 1] == ch:
            out.append(text[i : i + 2])
            i += 2
            last_word = ""
            after_dot = False
            continue

        out.append(ch)
        i += 1
        if ch == "(":
            paren_stack.append(last_word in _CONTROL_PAREN_KEYWORDS)
            expr_ok = True
            after_dot = False
        elif ch == ")":
            expr_ok = paren_stack.pop() if paren_stack else False
            after_dot = False
        elif ch == ".":
            expr_ok = False
            after_dot = True
        elif ch == "]":
            expr_ok = False
            after_dot = False
        else:
            expr_ok = True
            after_dot = False
        last_word = ""

    return "".join(out)


def strippable(text: str) -> bool:
    """检查单/双引号字符串字面量内是否出现 /* 或 */（供测试校验）。"""
    n = len(text)
    i = 0
    while i < n:
        ch = text[i]
        if ch in ("'", '"'):
            quote = ch
            j = i + 1
            while j < n:
                sc = text[j]
                if sc == "\\":
                    j = min(j + 2, n)
                    continue
                if sc == quote or sc == "\n":
                    j += 1
                    break
                j += 1
            lit = text[i:j]
            if "/*" in lit or "*/" in lit:
                return False
            i = j
            continue
        i += 1
    return True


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
    与行尾反斜杠续行的字符串。前者按整个 .js 文件里有没有反引号判，
    后者按去掉行尾空白后是不是以反斜杠结尾判：行尾是「反斜杠 + 空格」的，空格剥掉后
    反斜杠就转义了换行，同样不许。判得宽：// 注释与字符串里的反引号也算，这类文件
    只剥注释、照旧发。
    """
    if rel.endswith(".js") and "`" in text:
        return False
    return not any(line.rstrip(" \t").endswith("\\") for line in text.split("\n"))


_CSS_WS = frozenset(" \t\r\n\f")
_CSS_PROP_RE = re.compile(r"^[a-zA-Z0-9_-]+$")
_CSS_SPECIAL = frozenset(" \t\r\n\f/'\"{};,:()[]\\uU")


def _is_css_word(ch: str) -> bool:
    return ch.isalnum() or ch in ("-", "_") or ord(ch) >= 0x80


def minify_css(text: str) -> str:
    """零依赖确定性状态机 CSS 压缩器。

    剥除注释与冗余 ASCII 空白，保留单/双引号字符串、url(...)、NBSP（\\u00a0）、
    calc/min/max/clamp 内空白、选择器后代空格（如 `a :hover`）与自定义属性空值空白。
    """
    out: list[str] = []
    n = len(text)
    i = 0
    pending_space = False
    brace_depth = 0
    paren_depth = 0
    bracket_depth = 0
    stmt_start = 0

    def emit_space_if_needed() -> None:
        nonlocal pending_space
        if pending_space:
            if out and out[-1] not in ("{", "}", ";"):
                out.append(" ")
            pending_space = False

    def is_prop_colon() -> bool:
        if brace_depth <= 0 or paren_depth > 0 or bracket_depth > 0 or pending_space:
            return False
        return bool(_CSS_PROP_RE.match("".join(out[stmt_start:])))

    def skip_ws_and_comments(pos: int) -> int:
        while pos < n:
            if text[pos] in _CSS_WS:
                pos += 1
            elif text[pos] == "/" and pos + 1 < n and text[pos + 1] == "*":
                end = text.find("*/", pos + 2)
                if end < 0:
                    return n
                pos = end + 2
            else:
                break
        return pos

    def scan_quoted(pos: int) -> int:
        quote = text[pos]
        pos += 1
        while pos < n:
            sc = text[pos]
            if sc == "\\":
                step = 3 if pos + 2 < n and text[pos + 1] == "\r" and text[pos + 2] == "\n" else 2
                pos = min(pos + step, n)
                continue
            if sc == quote:
                return pos + 1
            if sc == "\n":
                return pos
            pos += 1
        return pos

    while i < n:
        ch = text[i]

        if ch in _CSS_WS:
            pending_space = True
            i += 1
            continue

        if ch == "/" and i + 1 < n and text[i + 1] == "*":
            while i + 1 < n and text[i] == "/" and text[i + 1] == "*":
                end = text.find("*/", i + 2)
                if end < 0:
                    return "".join(out)
                i = end + 2
            if not pending_space and out and i < n:
                prev, nxt = out[-1][-1], text[i]
                if (_is_css_word(prev) and (_is_css_word(nxt) or nxt in ("(", "\\"))) or (
                    prev.isdigit() and nxt == "." and i + 1 < n and text[i + 1].isdigit()
                ):
                    pending_space = True
            continue

        if ch in ("'", '"'):
            emit_space_if_needed()
            j = scan_quoted(i)
            out.append(text[i:j])
            i = j
            continue

        if (
            ch in ("u", "U")
            and i + 3 < n
            and text[i : i + 4].lower() == "url("
            and (not out or pending_space or not _is_css_word(out[-1][-1]))
        ):
            emit_space_if_needed()
            j = i + 4
            while j < n and text[j] in _CSS_WS:
                j += 1
            if j < n and text[j] in ("'", '"'):
                j = scan_quoted(j)
                while j < n and text[j] != ")":
                    j += 1
                if j < n:
                    j += 1
            else:
                while j < n:
                    sc = text[j]
                    if sc == "\\":
                        j = min(j + 2, n)
                        continue
                    if sc == ")":
                        j += 1
                        break
                    j += 1
            out.append(text[i:j])
            i = j
            continue

        if ch == "{":
            pending_space = False
            out.append("{")
            brace_depth += 1
            stmt_start = len(out)
            i += 1
            continue

        if ch == "}":
            pending_space = False
            if paren_depth == 0 and bracket_depth == 0:
                while out and out[-1] == ";":
                    out.pop()
            out.append("}")
            if brace_depth > 0:
                brace_depth -= 1
            stmt_start = len(out)
            i += 1
            continue

        if ch == ";":
            pending_space = False
            out.append(";")
            if paren_depth == 0 and bracket_depth == 0:
                stmt_start = len(out)
            i += 1
            continue

        if ch == ",":
            pending_space = False
            out.append(",")
            nxt = skip_ws_and_comments(i + 1)
            if nxt < n and text[nxt] == ")" and nxt > i + 1:
                pending_space = True
            i = nxt
            continue

        if ch == ":":
            if is_prop_colon():
                out.append(":")
                nxt = skip_ws_and_comments(i + 1)
                if nxt < n and text[nxt] in (";", "}") and nxt > i + 1:
                    out.append(" ")
                i = nxt
                continue
            emit_space_if_needed()
            out.append(":")
            i += 1
            continue

        if ch == "(":
            emit_space_if_needed()
            out.append("(")
            paren_depth += 1
            i += 1
            continue

        if ch == ")":
            emit_space_if_needed()
            out.append(")")
            if paren_depth > 0:
                paren_depth -= 1
            i += 1
            continue

        if ch == "[":
            emit_space_if_needed()
            out.append("[")
            bracket_depth += 1
            i += 1
            continue

        if ch == "]":
            emit_space_if_needed()
            out.append("]")
            if bracket_depth > 0:
                bracket_depth -= 1
            i += 1
            continue

        if ch == "\\":
            emit_space_if_needed()
            if i + 1 < n:
                out.append(text[i : i + 2])
                i += 2
            else:
                out.append(ch)
                i += 1
            continue

        emit_space_if_needed()
        j = i + 1
        while j < n and text[j] not in _CSS_SPECIAL:
            j += 1
        out.append(text[i:j])
        i = j

    return "".join(out)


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
    try:
        r = subprocess.run(
            ["tcb", *args, "-e", env],
            cwd=ROOT,
            input="y\n" if confirm else None,
            text=True,
            capture_output=True,
            timeout=TCB_TIMEOUT,
        )
    except subprocess.TimeoutExpired:
        sys.exit(
            f"tcb 命令超时（>{TCB_TIMEOUT}s）：{' '.join(args)}，refs/deploy 不动，改完重跑即可"
        )
    if r.returncode:
        sys.stderr.write(getattr(r, "stdout", None) or "")
        sys.stderr.write(getattr(r, "stderr", None) or "")
        sys.exit("tcb 失败，refs/deploy 不动，改完重跑即可")


def stage_one(rel: str, dst: pathlib.Path) -> bool:
    """把一个文件放进暂存目录。CSS 走 minify_css，JS 走剥注释与去缩进回退路径，其余原样复制。
    返回该文件是否为被改写过、需要做语法校验的 .js。
    """
    if not rel.endswith((".css", ".js")):
        shutil.copy2(SITE / rel, dst)
        return False
    text = (SITE / rel).read_text(encoding="utf-8")
    if rel.endswith(".css"):
        out = minify_css(text)
    else:
        out = text
        if "/*" in text:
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


def minify_js_batch(
    js_files: Sequence[str],
    stage: pathlib.Path,
    bun: str,
) -> list[tuple[str, pathlib.Path]]:
    """使用 bun build --no-bundle --minify 一次批量压缩所有暂存 .js 文件。"""
    site_root = SITE.resolve()
    stage_root = stage.resolve()
    entries = [str((site_root / rel).resolve()) for rel in js_files]
    r = subprocess.run(
        [
            bun,
            "build",
            "--no-bundle",
            "--minify",
            "--target=browser",
            "--outdir",
            str(stage_root),
            "--root",
            str(site_root),
            *entries,
        ],
        cwd=ROOT,
        text=True,
        capture_output=True,
    )
    if r.returncode:
        detail = (r.stderr or r.stdout or "").strip()
        sys.exit(f"bun 压缩 JS 失败，未部署，refs/deploy 不变：\n{detail}")
    staged: list[tuple[str, pathlib.Path]] = []
    missing: list[str] = []
    for rel in js_files:
        dst = stage / rel
        if not dst.is_file():
            missing.append(rel)
        else:
            staged.append((rel, dst))
    if missing:
        sys.exit(f"bun 压缩后缺少输出文件，未部署，refs/deploy 不变：{', '.join(missing)}")
    return staged


def stage_files(
    files: Sequence[str],
    stage: pathlib.Path,
) -> list[tuple[str, pathlib.Path]]:
    """把待发文件放进暂存目录：.css 走状态机压缩，.js 有 bun 时批量压缩、否则回退 stage_one。"""
    bun = shutil.which("bun")
    js_files: list[str] = []
    staged_js: list[tuple[str, pathlib.Path]] = []
    for p in files:
        if bun and p.endswith(".js"):
            js_files.append(p)
            continue
        dst = stage / p
        dst.parent.mkdir(parents=True, exist_ok=True)
        if stage_one(p, dst):
            staged_js.append((p, dst))
    if bun and js_files:
        return minify_js_batch(js_files, stage, bun)
    return staged_js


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


def _tracked(target: str) -> list[str]:
    return listing(git("ls-tree", "-rz", "--name-only", target, "--", PREFIX))


def _diff(base: str, target: str, kind: str) -> list[str]:
    return listing(git("diff", "--no-renames", "--name-only", "-z",
                       "--diff-filter=" + kind, base, target))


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
        return _tracked(target), []
    return _diff(base, target, "d"), _diff(base, target, "D")


def _load_pending(path: pathlib.Path, env: str) -> tuple[set[str], bool]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return set(), False
    if data["env"] != env or data["cloud"] != CLOUD:
        sys.exit(f"未完成的部署属于另一环境或挂载，请先在原环境恢复：{path}")
    pending = set()
    for rel in data["paths"]:
        if any(part in ("", ".", "..") for part in rel.split("/")):
            sys.exit(f"未完成的部署记录含非法路径：{path}")
        if keep(PREFIX + rel):
            pending.add(rel)
    return pending, data["republish"]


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

    def run_one(
        op: tuple[tuple[str, ...], bool],
    ) -> subprocess.CompletedProcess[str] | subprocess.TimeoutExpired:
        cmd, confirm = op
        try:
            return subprocess.run(
                ["tcb", *cmd, "-e", env],
                cwd=ROOT,
                input="y\n" if confirm else None,
                text=True,
                capture_output=True,
                timeout=TCB_TIMEOUT,
            )
        except subprocess.TimeoutExpired as exc:
            return exc

    with ThreadPoolExecutor(max_workers=min(DELETE_WORKERS, len(ops))) as pool:
        results = list(pool.map(run_one, ops))
    for r in results:
        if isinstance(r, subprocess.TimeoutExpired):
            sys.exit(
                f"tcb 删除超时（>{TCB_TIMEOUT}s），refs/deploy 不动，改完重跑即可"
            )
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
    journal = ROOT / git("rev-parse", "--git-common-dir").strip() / "starside-deploy-pending.json"
    pending, republish = _load_pending(journal, env)
    if not dry and not no_sync:
        result = subprocess.run([sys.executable, "tools/sync.py"], cwd=ROOT)
        if result.returncode:
            sys.exit("同步失败，未部署，refs/deploy 不变；同步可能已有部分完成，见上方回执")
        if git("status", "--porcelain").strip():
            sys.exit("同步改动了源稿：先 npm run build 再 commit，然后部署")
    target = git("rev-parse", "HEAD").strip()
    files, gone = plan(full, base, target)
    live = set(files if full else _tracked(target)) if pending or len(gone) >= 2 else set()
    if pending:
        if not full:
            files = sorted(set(files) | (pending & live))
        if not prune:
            gone = sorted(set(gone) | (pending - live))
    del_dirs, del_files = collapse_deletes(gone, live)
    if republish:
        print("上次清理未完成，将重新发布轮换快照")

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

    if not files and not gone and not republish:
        return

    unchanged(target)
    stage = pathlib.Path(tempfile.mkdtemp(prefix="starside-deploy-")) if files else None
    try:
        if stage is not None:
            staged_js = stage_files(files, stage)
            check_staged_js(staged_js)
            if prune:
                for rel in ROTATION_FILES:
                    src = SITE / rel
                    if src.is_file():
                        dst = stage / rel
                        dst.parent.mkdir(parents=True, exist_ok=True)
                        shutil.copy2(src, dst)
            unchanged(target)

        # 远端可能只执行了部分操作。先记所有可能受影响的文件，含 prune 隐式删除的旧文件。
        pending.update(files)
        pending.update(gone)
        if prune and base:
            pending.update(_diff(base, target, "D"))
        republish = republish or prune
        io_util.atomic_write(journal, json.dumps({
            "env": env, "cloud": CLOUD, "paths": sorted(pending), "republish": republish,
        }))
        if stage is not None:
            extra = ["--prune", "--safe"] if prune else []
            tcb("hosting", "deploy", str(stage), CLOUD, *extra, env=env, confirm=prune)
    finally:
        if stage is not None:
            shutil.rmtree(stage, ignore_errors=True)
    if republish:
        import sync
        errs = []
        for action in ("sync_rotation", "sync_xur", "sync_weekly", "stats", "likes"):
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
    journal.unlink()
    print(f"已记下 refs/deploy = {target[:7]}")


if __name__ == "__main__":
    main()
