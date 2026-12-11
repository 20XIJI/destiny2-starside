"""原子落盘、独立临时目录 WebP 转换与统一文本归一化。"""

from __future__ import annotations

import gzip
import json
import os
import re
import subprocess
import tempfile
from typing import Any

_SUFFIX_ALL = re.compile(r"[（(][^）)]*[）)]$")
_SUFFIX_ZH = re.compile(r"（[^（）]*）$")
_SPACE_CJK = re.compile(
    r"(?<=[\u4e00-\u9fff])\s+(?=[A-Za-z0-9])"
    r"|(?<=[A-Za-z0-9])\s+(?=[\u4e00-\u9fff])"
)
_SPACE_PCT = re.compile(
    r"(?<=[\u4e00-\u9fff])[ \u00a0](?=[0-9A-Za-z])"
    r"|(?<=[0-9A-Za-z%])[ \u00a0](?=[\u4e00-\u9fff])"
)


def atomic_write(
    path: str | os.PathLike[str],
    data: str | bytes,
    encoding: str = "utf-8",
) -> None:
    """同目录临时文件写入 + fsync + os.replace 原子替换，失败清理临时文件。"""
    dst = os.fspath(path)
    parent = os.path.dirname(os.path.abspath(dst))
    os.makedirs(parent, exist_ok=True)
    raw = data if isinstance(data, bytes) else data.encode(encoding)
    mode = os.stat(dst).st_mode & 0o777 if os.path.exists(dst) else 0o644
    fd, tmp = tempfile.mkstemp(prefix=".tmp.", dir=parent)
    try:
        with os.fdopen(fd, "wb") as f:
            fd = -1
            f.write(raw)
            f.flush()
            os.fsync(f.fileno())
        os.chmod(tmp, mode)
        os.replace(tmp, dst)
    except BaseException:
        if fd >= 0:
            os.close(fd)
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def read_json_gz(path: str | os.PathLike[str]) -> Any:
    """读取 UTF-8 编码的 .json.gz 载荷。"""
    with open(os.fspath(path), "rb") as f:
        return json.loads(gzip.decompress(f.read()).decode("utf-8"))


def dump_json_gz(obj: Any, *, sort_keys: bool = False) -> bytes:
    """把对象序列化为紧凑 UTF-8 JSON 并做确定性 gzip 压缩（mtime=0）。"""
    raw = json.dumps(
        obj, ensure_ascii=False, separators=(",", ":"), sort_keys=sort_keys
    ).encode("utf-8")
    return gzip.compress(raw, compresslevel=9, mtime=0)


def to_webp(
    src_bytes: bytes,
    dst_path: str | os.PathLike[str] | None = None,
    ext: str = ".png",
    quality: int = 85,
    *,
    alpha_quality: int | None = None,
    resize: tuple[int, int] | None = None,
) -> bytes:
    """在独立 TemporaryDirectory 内用 cwebp 转换图像，按需原子落盘并返回 WebP 字节。"""
    suffix = ext if ext.startswith(".") else ("." + ext if ext else ".png")
    with tempfile.TemporaryDirectory() as tmpdir:
        src_file = os.path.join(tmpdir, "src" + suffix)
        webp_file = os.path.join(tmpdir, "out.webp")
        with open(src_file, "wb") as f:
            f.write(src_bytes)
        cmd = ["cwebp", "-quiet", "-q", str(quality)]
        if alpha_quality is not None:
            cmd += ["-alpha_q", str(alpha_quality)]
        if resize is not None:
            cmd += ["-resize", str(resize[0]), str(resize[1])]
        cmd += [src_file, "-o", webp_file]
        subprocess.run(cmd, check=True)
        with open(webp_file, "rb") as f:
            webp_bytes = f.read()
    if dst_path is not None:
        atomic_write(dst_path, webp_bytes)
    return webp_bytes


def norm_text(
    text: str | None,
    *,
    fold_ascii_parens: bool = True,
    strip_pct_space: bool = False,
    strip_all_spaces: bool = False,
    strip_suffix: bool = True,
) -> str:
    """统一条目名归一化：兼容 resolve.py、items.py 与 vocab.py 的三套规则。"""
    s = text or ""
    if strip_all_spaces:
        return s.replace(" ", "").replace("\u00a0", "")
    s = s.strip()
    if strip_suffix:
        s = (_SUFFIX_ALL if fold_ascii_parens else _SUFFIX_ZH).sub("", s)
    s = (_SPACE_PCT if strip_pct_space else _SPACE_CJK).sub("", s)
    return s.strip()
