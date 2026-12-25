"""源稿方言：三个生成器共用的行内标记、分块规则、图标登记与自检工具。

着色写成 {token|文字}，token 即 assets/site.css :root 里的语义名。文本里从不
出现 { 与 }，所以这对括号可以当标记字符；| 在文本里常见，但只有紧跟在 token 名
后面的那个才是分隔符。支持嵌套。

富文本标记（**粗体**、*强调*、~~划掉~~、[文字](链接)）默认关闭，由调用方按页开启——
神器模组页的源稿里有孤立的 `*`（「呈 * 形释放」），开着会在有人再加一个星号时
静默变成 <em>。

一个目的只留一份实现：剥标签取文本、保真前的归一化、计数比对、图片尺寸、
图标登记与首屏优先级判定都收在这里，三个生成器一律从这里取。
"""

from contextlib import contextmanager
import hashlib
import html as htmllib
from html.parser import HTMLParser
import os
import re
import sys
from typing import NamedTuple, NoReturn

BRANCH = {'电弧': 'arc', '烈日': 'solar', '虚空': 'void', '冰影': 'stasis',
          '缚丝': 'strand', '棱镜': 'prismatic'}
CLASSES = ('猎人', '泰坦', '术士')
CLASS_BY_TYPE = {0: '泰坦', 1: '猎人', 2: '术士'}
ARMOR_PARTS = ('头盔', '臂铠', '胸甲', '腿甲', '职业物品')
ARMOR_PART_BY_BUCKET = {
    3448274439: '头盔',
    3551918588: '臂铠',
    14239492: '胸甲',
    20886954: '腿甲',
    1585787867: '职业物品',
}
WEAPON_SLOTS = {1498876634: '主手', 2465295065: '副手', 953998645: '威能'}
BREAKER_NAMES = {1: '反屏障', 2: '反过载', 3: '反势不可挡'}
ICON_BASE = '/common/destiny2_content/icons/'
SCENES = ('突袭', '地牢', '宗师/终极', '日常', '功能性', 'PVP')
CO_SCENES = frozenset({'突袭', '地牢'})
REVIEW_SCENES = frozenset({'功能性'})

TIERS = ('meta', '强力', '创意')

_RAID_TAGS = ('输出', '机制', '五壮举')
SCENE_TAGS = {'突袭': _RAID_TAGS, '地牢': _RAID_TAGS, 'PVP': ('3V3', '6V6'),
              '宗师/终极': (), '日常': (), '功能性': ()}

OPEN = re.compile(r'\{([\w-]+)\|')
LEAF = re.compile(r'\{([\w-]+)\|([^{}|]+)\}')
# Bungie 私用区字形（U+E000–F8FF），站点字体没有字形，会在输出成豆腐块。
PUA = re.compile(r'[\ue000-\uf8ff]')


def strip_pua(s: str) -> str:
    return PUA.sub('', s)
LINK = re.compile(r'\[([^\]\n]+)\]\(([^)\n]+)\)')
IMG = re.compile(r'!\[\]\(([^)]+)\)')
TAG = re.compile(r'<(?:"[^"]*"|\'[^\']*\'|[^>])*>')
_TINT_SPAN = r'<span(?! class="cond")[^>]*>'
NESTED_SPAN = re.compile(_TINT_SPAN + r'[^<]*' + _TINT_SPAN)
ASSET_ICONS = os.path.join(os.path.dirname(os.path.dirname(os.path.realpath(__file__))),
                           'site', 'assets', 'icons')


def die(msg) -> NoReturn:
    raise SystemExit('转换中止：' + msg)


def must(m: 're.Match[str] | None', msg) -> 're.Match[str]':
    """结构对不上就当场报错，不给 None 往下传的机会。"""
    if m is None:
        die(msg)
    return m


def eq(label, got, want) -> None:
    """计数闸门。参数顺序固定为「名目、实际、期望」。"""
    if got != want:
        die('%s：%d，期望 %d' % (label, got, want))


@contextmanager
def source_context(path):
    """只给预期的源稿/文件错误补上下文，编程异常保留 traceback。"""
    try:
        yield
    except SystemExit as e:
        if isinstance(e.code, str) and e.code:
            raise SystemExit('%s: %s' % (path, e.code)) from None
        raise
    except OSError as e:
        raise SystemExit('%s: %s' % (path, e)) from None


def text_of(frag, collapse=False):
    """剥掉标签取纯文本。collapse=True 保留单空格，否则连空白一并去掉。

    保真比对要的是无空格视图（空格不算内容，见 design.md 三节）；需要读回
    一句人话时才 collapse。
    """
    t = htmllib.unescape(TAG.sub('', frag)).replace('\xa0', ' ')
    return re.sub(r'\s+', ' ', t).strip() if collapse else re.sub(r'\s+', '', t)


INNERMOST = re.compile(r'\{([\w-]+)\|([^{}]*)\}')


def uncolor(md):
    """剥掉源稿里的 {token|文字}，只留文字。嵌套的从里往外一层层剥。

    配装详情页的「复制配装」用它：读者复制走的是能直接粘回配装工具的源稿，
    着色标记在那里没有用处，只会让人以为要照着写。
    """
    while True:
        out = INNERMOST.sub(r'\2', md)
        if out == md:
            return out
        md = out


def strip_marks(text):
    """剥掉着色标记与图标，只留文字。行标题当名字用时走它。"""
    return IMG.sub('', uncolor(text)).strip()


def top_split(text, sep):
    """按 sep 切，但只切在着色标记之外。标记里面的换行属于那一段文字。

    一次 finditer 只停在开标记、`}` 与 sep 上：逐字符试开标记是一页几十万次正则调用。"""
    if '{' not in text:
        return text.split(sep)
    scan = _SPLIT.get(sep)
    if scan is None:
        scan = _SPLIT[sep] = re.compile(r'(%s)|(\})|%s' % (OPEN.pattern, re.escape(sep)))
    out, depth, start = [], 0, 0
    for m in scan.finditer(text):
        if m.group(1):
            depth += 1
        elif m.group(3):
            if depth:
                depth -= 1
        elif depth == 0:
            out.append(text[start:m.start()])
            start = m.end()
    out.append(text[start:])
    return out


_SPLIT = {}


def plain(s, marks='*`}\\'):
    """保真比对前的归一化：去空白，去只承担排版的标记字符。

    这些字符在页面上由字重、颜色与表格线承担，不落成字符，所以两侧都要去掉。
    marks 按源稿方言给：显式标记那条路要去 { } 与格内换行的 \\，词表那条路要
    去 buff 名的中文引号。
    """
    return re.sub(r'[%s\s]' % re.escape(marks), '', s)


def no_nested_span(out, where) -> None:
    m = NESTED_SPAN.search(out)
    if m:
        die('%s 出现嵌套着色 span：%r' % (where, m.group(0)[:80]))


def loading_attr(index, eager):
    """第 index 张图（从 0 数）的加载优先级。

    首屏图片不加 loading="lazy"——那会让它们等布局算完才开始下载，是反模式；
    排在 eager 之前的改成高优先级预取，其余交给 lazy。
    """
    return 'fetchpriority="high"' if index < eager else 'loading="lazy"'


def bmark(a, b=None):
    r"""块在源稿里的行号（0 起），落成 data-b。在线编辑台据此反查源稿。

    段内换行的段落跨几行，写成 `12-14` 的区间。**属性不进逐字保真比对**——
    check() 比的是剥掉标签之后的文本，与列组 chip 取 `data-g` 是同一条。
    """
    return ' data-b="%d"' % a if b is None or b == a else ' data-b="%d-%d"' % (a, b)


def src_hash(md):
    """源稿正文的 sha1。落成 <main data-src-hash>，与库里 docs 那一条的 hash 同一个算法。

    就地编辑据此一步判断「这一页是不是比库里旧」：两者相等就没有待上站的改动，
    一处都不必逐格比。**要在改写链接之前算**——库里存的是源稿原文。
    """
    return hashlib.sha1(md.encode()).hexdigest()


BMARK = re.compile(r' data-b="(\d+)(?:-(\d+))?"')


def delta_bmarks(html):
    """把 data-b 的绝对行号改写成与上一处的差，落盘前走一遍。

    文档顺序里行号单调递增，绝对值是一串互不相同的四位数，gzip 压不动；差值多在
    个位数、大量重复。神器模组页因此从 +13% 降到 +2%（省 2.0 KB gzip），护甲套装
    页从 +10.7% 降到 +2.1%。区间写成「差+跨度」。

    解码在 admin/edit.js，按文档顺序逐个累加。**倒退即中止**：那说明产出的顺序
    与源稿行号的顺序对不上了，解码会静默指错块，而页面上看不出来。
    """
    prev = [0]

    def one(m):
        a = int(m.group(1))
        e = int(m.group(2) or a)
        if a < prev[0]:
            die('data-b 在产出里倒退了（%d 之后出现 %d）：'
                '文档顺序必须与源稿行号同序，否则 edit.js 解不回来' % (prev[0], a))
        out = ' data-b="%d%s"' % (a - prev[0], '' if e == a else '+%d' % (e - a))
        prev[0] = e
        return out

    return BMARK.sub(one, html)


class PageHeader(NamedTuple):
    title: str
    desc: str
    stamp: str
    foot: str
    thanks: str
    mark: str
    source: str


def parse_page_header(md: str) -> PageHeader:
    """解析资料页标题与公共元信息，校验更新时间格式。"""
    m = re.match(r'^#\s+(.+)$', md.split('\n')[0])
    if not m:
        die('源稿第一行必须是「# 页面标题」')
    title = m.group(1).strip()
    desc = meta_of(md, '描述')
    stamp = meta_of(md, '更新')
    foot = meta_of(md, '页脚', required=False)
    thanks = meta_of(md, '鸣谢', required=False)
    mark = meta_of(md, '待测标记', required=False)
    source = meta_of(md, '数据源', required=False)
    if not re.fullmatch(r'\d{4}\.\d{1,2}\.\d{1,2}', stamp):
        die('「更新：」要写成 YYYY.M.D，源稿写的是 %r' % stamp)
    return PageHeader(title, desc, stamp, foot, thanks, mark, source)


def meta_of(md, key, required=True):
    """头部「键：值」行的值。认键只有这一处，各生成器不另写裸正则。"""
    hit = re.search(r'^%s：(.*)$' % key, md, re.M)
    if hit is None:
        if required:
            die('源稿缺「%s：」一行' % key)
        return ''
    return hit.group(1).strip()


def meta_line(keys):
    """「键：值」行的匹配式。键名固定，正文行不会被误认。

    正文里「伤害：2.8% | …」「单人游玩时：」这类行长得和键值行一模一样，
    所以不能按「短前缀 + 冒号」猜，只认给定的键名。
    """
    return re.compile(r'^(?:%s)：.*$' % '|'.join(keys), re.M)


def img_size(data):
    """PNG / JPEG / WebP 的宽高，从文件头现读，不在源稿里重复记一遍尺寸。"""
    if data[:4] == b'RIFF' and data[8:12] == b'WEBP':
        # WebP 三种码流各自把尺寸放在不同位置。VP8L 与 VP8X 存的是「减一」的值，
        # VP8 存的是原值——按同一条规则读会让有损那一支整批少一像素。
        tag = data[12:16]
        if tag == b'VP8 ':                             # 有损：帧头 keyframe 起第 6 字节
            if len(data) < 30:
                die('WebP 文件头不完整（只有 %d 字节），取不到尺寸' % len(data))
            return (int.from_bytes(data[26:28], 'little') & 0x3FFF,
                    int.from_bytes(data[28:30], 'little') & 0x3FFF)
        if tag == b'VP8L':                             # 无损：14 位宽 + 14 位高，紧挨着打包
            if len(data) < 25:
                die('WebP 文件头不完整（只有 %d 字节），取不到尺寸' % len(data))
            n = int.from_bytes(data[21:25], 'little')
            return (n & 0x3FFF) + 1, ((n >> 14) & 0x3FFF) + 1
        if tag == b'VP8X':                             # 扩展（带 alpha 或动画）：各 24 位
            if len(data) < 30:
                die('WebP 文件头不完整（只有 %d 字节），取不到尺寸' % len(data))
            return (int.from_bytes(data[24:27], 'little') + 1,
                    int.from_bytes(data[27:30], 'little') + 1)
        die('WebP 的第一个块是 %r，认不出尺寸' % tag)
    if data[:8] == b'\x89PNG\r\n\x1a\n':
        if len(data) < 24 or data[12:16] != b'IHDR':
            die('PNG 的第一个块不是 IHDR，取不到尺寸')
        return int.from_bytes(data[16:20], 'big'), int.from_bytes(data[20:24], 'big')
    if data[:2] == b'\xff\xd8':
        i = 2
        n = len(data)
        while i < n:
            if data[i] != 0xFF:
                i += 1
                continue
            while i < n and data[i] == 0xFF:
                i += 1
            if i >= n:
                break
            marker = data[i]
            i += 1
            if marker == 0x00 or marker == 0x01 or 0xD0 <= marker <= 0xD9:
                if marker == 0xD9:
                    break
                continue
            if i + 2 > n:
                break
            seg_len = int.from_bytes(data[i:i + 2], 'big')
            if seg_len < 2 or i + seg_len > n:
                break
            if marker in (0xC0, 0xC1, 0xC2):           # SOF0/1/2 里才有尺寸
                if seg_len < 7:
                    die('JPEG SOF 段不完整，取不到尺寸')
                return (int.from_bytes(data[i + 5:i + 7], 'big'),
                        int.from_bytes(data[i + 3:i + 5], 'big'))
            if marker == 0xDA:
                break
            i += seg_len
        die('JPEG 里没找到 SOF 段，取不到尺寸')
    die('只认得 PNG、JPEG 与 WebP，这个文件都不是')


KEY = r'(?:(?:item|perk|trait|stat|set):\d+|site:[a-z0-9][a-z0-9-]+)'
REC_ROW = re.compile(r'^(%s)  (.+)$' % KEY)


CELL_BREAK = '\\\\'
PARA = CELL_BREAK + ' ' + CELL_BREAK


def cells(line):
    """表格行 → 每一格「去掉首尾半角空格之后」的 (起, 止)；不是表格行返回 None。

    与 admin/dialect.js 的 cellSpans() 逐条同一判据，五处分歧各选一种：

    - 只有 ``{token|`` 才开一层，不是见 ``{`` 就开：裸花括号是普通字符。
    - 深度钳在 0：孤立的 ``}`` 不许把深度压成负数，否则后面的竖线全被并掉。
    - 行首不许有空白，直接返回 None：区间要能写回原始行，trim 过的偏移对不上。
    - 只剥半角空格：全角空格贴着格边是源稿的毛病，交给闸门报，不在这里吃掉。
    - 首尾各去一个 ``|``。
    """
    if not line[:1] == '|':
        return None
    out, depth, frm, i = [], 0, 1, 1
    while i <= len(line):
        m = OPEN.match(line, i)
        if m:
            depth += 1
            i = m.end()
            continue
        ch = line[i] if i < len(line) else None
        if ch == '}' and depth:
            depth -= 1
        if i == len(line) or (ch == '|' and depth == 0):
            a, b = frm, i
            while a < b and line[a] == ' ':
                a += 1
            while b > a and line[b - 1] == ' ':
                b -= 1
            out.append((a, b))
            frm = i + 1
            if ch != '|':
                break
        i += 1
    return out[:-1] if len(out) > 1 else out


SKELETON_ROW = re.compile(r'^(%s)  (\S.*)$' % KEY)


CJK_LATIN = re.compile(r'(?<=[\u4e00-\u9fff])(?=[0-9A-Za-z])'
                       r'|(?<=[0-9A-Za-z])(?=[\u4e00-\u9fff])')


def spaced(text):
    return CJK_LATIN.sub(' ', text) if text else text


def row_title_end(line):
    """表格行首格里「行的身份」那一段的结束位置；不是表格行就是 0。

    行标题已经有结构身份（``<th scope="row">``），不必再着色。两条例外：首格
    留空即向上合并，身份在第二格；只算到格内换行 ``\\`` 为止——切枪 DPS 页的
    首格写成「**隐秘追猎**\\凯德的复仇、星界夜鹰」，``\\`` 之后列的是配装件，
    那是内容不是身份，照常参与着色。

    主键骨架那种源稿整行都是身份：主键加行标题，正文在记录上。整行排除，
    否则行标题会被当成正文，闸门要求给它着色，而着了色主键那一行就解析不了。
    """
    if SKELETON_ROW.match(line.strip()):
        return len(line)
    span = cells(line)
    if not span:
        return 0
    at = 0
    if not line[span[0][0]:span[0][1]].strip():
        if len(span) < 2:
            return 0
        at = 1
    end = line.find('|', span[at][1]) + 1
    brk = line.find(CELL_BREAK, span[at][0])
    return brk if 0 <= brk < end else end


def blocks_at(chunk, base=0):
    """空行分段，段内换行还原成 <br>，另带每段首行在源稿里的行号。

    base 是 chunk 第一行的行号。行号供就地编辑反查源稿，与 bmark() 配套。
    """
    out, lines, i = [], chunk.split('\n'), 0
    while i < len(lines):
        if not lines[i].strip():
            i += 1
            continue
        j = i
        while j < len(lines) and lines[j].strip():
            j += 1
        out.append((base + i, base + j - 1,
                    '<br>'.join('\n'.join(lines[i:j]).strip().split('\n'))))
        i = j
    return out


STRIKE = re.compile(r'~~(.+?)~~')
BOLD = re.compile(r'\*\*(.+?)\*\*')
EM = re.compile(r'(?<!\*)\*([^*]+)\*(?!\*)')
COLOR_TOKEN = re.compile(OPEN.pattern + r'|\}')
_BAD_URL_CHARS = re.compile(r'["\'<>\\]')
_URL_HEAD_SPLIT = re.compile(r'[/?#]')


def safe_url(u: str) -> str:
    """校验链接地址，与 admin/dialect.js 的 safeUrl() 对齐；不安全返回空串。"""
    s = (u or '').strip()
    if not s or _BAD_URL_CHARS.search(s) or s.startswith('//'):
        return ''
    if any(ord(c) <= 0x20 or ord(c) == 0x7F for c in s):
        return ''
    head = _URL_HEAD_SPLIT.split(s, 1)[0]
    if '&' in head:
        return ''
    if ':' in head:
        low = s.lower()
        if not (
            low.startswith('https://')
            or low.startswith('http://')
            or low.startswith('mailto:')
        ):
            return ''
    return s


def inline(md, rich=False):
    """行内标记 → HTML。着色是栈式扫描，正则做不干净嵌套。

    rich 开启 **粗体**、*强调*、~~划掉~~ 与 [文字](链接)。
    """
    stash: list[str] = []
    sentinel = '\x00'
    if rich:
        if '](' in md:
            while sentinel in md:
                sentinel += '\x00'

            def link(m):
                url = safe_url(m.group(2))
                if not url:
                    return m.group(1)
                ext = (
                    ' target="_blank" rel="noopener"'
                    if url.lower().startswith(('http://', 'https://'))
                    else ''
                )
                tag = '<a href="%s"%s>' % (htmllib.escape(url, quote=True), ext)
                idx = len(stash)
                stash.append(tag)
                return '%sL%d%s%s</a>' % (sentinel, idx, sentinel, m.group(1))

            md = LINK.sub(link, md)
        if '~~' in md:
            md = STRIKE.sub(r'<s>\1</s>', md)
        if '*' in md:
            md = BOLD.sub(r'<strong>\1</strong>', md)
            md = EM.sub(r'<em>\1</em>', md)

    if '{' in md:
        out, pos, depth = [], 0, 0
        for m in COLOR_TOKEN.finditer(md):
            if m.group(1):
                out.append(md[pos:m.start()])
                out.append('<span class="%s">' % m.group(1))
                depth += 1
            elif depth:
                out.append(md[pos:m.start()])
                out.append('</span>')
                depth -= 1
            else:
                continue
            pos = m.end()
        out.append(md[pos:])
        if depth:
            die('着色标记未闭合：%r' % md[:120])
        md = ''.join(out)

    for idx, tag in enumerate(stash):
        md = md.replace('%sL%d%s' % (sentinel, idx, sentinel), tag, 1)
    return md


BLANK_LINE = re.compile(r'\s*<br>\s*<br>\s*')
LINE_BREAK = re.compile(r'<br>')
COND_END = re.compile(r'[：:]$')
NUMBER = re.compile(r'(?<![A-Za-z0-9_.])[+\-−×x]?\d+(?:\.\d+)?(?:[×x%])?(?![A-Za-z0-9_.])')
HTML_TOKEN = re.compile(r'(<[^>]+>|&#?\w+;)')
KV_MIN_ROWS = 5
KV_MAX_CHARS = 28
FN_MIN_CHARS = 20
COL_HDR_PAREN = re.compile(r'^[^；。，]+｜[^；。，]+$')
STANDALONE_STOW = re.compile(r'([；。])\s*(收枪后(?:保留|移除))(。?)$')
SWITCH_PHRASE = re.compile(
    r'(?:后台可触发(?:，(?:收枪后)?(?:仍|依然)?保留)?'
    r'|(?:计数|计时)?收枪(?:后)?(?:仍|依然)?保留(?:计数)?'
    r'|收枪(?:后)?(?:移除|失效|消失|重置|清除)'
    r'|仅阵亡时移除'
    r'|不限同一目标'
    r'|(?:再次|重新|叠层时|到期前)?(?:击杀|命中|造成伤害|触发)?(?:可|无法|不可|不再)?刷新(?:持续时间|时间|计时)?'
    r'|不提高爆炸(?:伤害类|类)(?:\s*Perk\s*的)?伤害'
    r'|(?:内置|全局)冷却(?:\s*[\d.]+\s*秒)?)'
)
FN_TRAIL_CLS = {'：': 'fn-colon', ':': 'fn-colon', '。': 'fn-dot', '；': 'fn-semi'}


def paragraphs(html):
    """格内以空行（`<br> <br>`）分开的几截 → 段落列表。空行在格子里是唯一的分段手段。"""
    return [p for p in BLANK_LINE.split(html.strip()) if p]


def bold_numbers(html):
    """素字数值包进 <b>，跳过着色 span、链接及已有 <b> 内的文本（幂等）。"""
    out, stack = [], []
    for tok in HTML_TOKEN.split(html):
        if not tok:
            continue
        if tok.startswith('<'):
            if tok.startswith('</'):
                if stack:
                    stack.pop()
            elif not tok.startswith('<br') and not tok.endswith('/>'):
                stack.append('cond' if tok == '<span class="cond">' else tok)
            out.append(tok)
        elif tok.startswith('&') or any(s != 'cond' for s in stack):
            out.append(tok)
        else:
            out.append(NUMBER.sub(r'<b>\g<0></b>', tok))
    return ''.join(out)


_SPAN_TAG = re.compile(r'<span\b[^>]*>|</span>')


def _is_cond_span(s: str) -> bool:
    if not (s.startswith('<span class="cond">') and s.endswith('</span>')):
        return False
    depth = 0
    for m in _SPAN_TAG.finditer(s):
        depth += -1 if m.group(0) == '</span>' else 1
        if depth == 0:
            return m.end() == len(s)
    return False


def typeset(html):
    """一段说明 → 首行是触发条件就包进 .cond，素字数值包进 <b>。

    触发条件的判据是首行（第一个 <br> 之前）以冒号收尾：「击破战斗人员护盾：」。
    首行里的标签开闭配不上时不包——包了就把着色 span 从中间切开。"""
    first = LINE_BREAK.split(html, 1)[0]
    rest = html[len(first):]
    if (COND_END.search(text_of(first)) and not _is_cond_span(first)
            and first.count('<span') == first.count('</span>')
            and first.count('<a ') == first.count('</a>')):
        html = '<span class="cond">%s</span>%s' % (first, rest)
    return bold_numbers(html)


def _split_kv(bullet):
    """一条「・键：值」拆成 (键, 值)；冒号落在着色标记里或缺失时返回 None。"""
    parts = top_split(bullet[1:], '：')
    if len(parts) < 2:
        return None
    return parts[0], '：'.join(parts[1:])


def _kv_pairs(run):
    """连续的「・」短分点满足双列网格条件时返回 [(键, 值), ...]，否则 None。"""
    if len(run) < KV_MIN_ROWS:
        return None
    pairs = []
    for ln in run:
        if len(uncolor(ln)) > KV_MAX_CHARS:
            return None
        pair = _split_kv(ln)
        if pair is None:
            return None
        pairs.append(pair)
    return pairs


def highlight_switches(html):
    """附注内高频开关机制词包进 <strong class="sw">，跳过已有标签与实体。"""
    out, depth = [], 0
    for tok in HTML_TOKEN.split(html):
        if not tok:
            continue
        if tok.startswith('<'):
            if tok.startswith('</'):
                depth = max(0, depth - 1)
            elif not tok.startswith('<br') and not tok.endswith('/>'):
                depth += 1
            out.append(tok)
        elif tok.startswith('&') or depth > 0:
            out.append(tok)
        else:
            out.append(SWITCH_PHRASE.sub(r'<strong class="sw">\g<0></strong>', tok))
    return ''.join(out)


def _split_trailing_fn(ln):
    """行尾长括号（≥20 字或含高频机制开关词）或句尾独立收枪机制句 → (主干, 左括, 附注, 右括, 尾标点)。"""
    if ln.startswith(('{enh|↑', '<span class="enh"')):
        return None
    n = len(ln)

    def _step_markup(pos, bd, td):
        ch = ln[pos]
        if ch == '{':
            return pos + 1, bd + 1, td
        if ch == '}':
            return pos + 1, max(0, bd - 1), td
        if ch == '<':
            gt = ln.find('>', pos + 1)
            if gt == -1:
                return pos + 1, bd, td
            tag = ln[pos:gt + 1]
            if tag.startswith('</'):
                td = max(0, td - 1)
            elif not tag.startswith('<br') and not tag.endswith('/>'):
                td += 1
            return gt + 1, bd, td
        return None

    bdepth = 0
    tdepth = 0
    last_paren = None
    i = 0
    while i < n:
        step = _step_markup(i, bdepth, tdepth)
        if step is not None:
            i, bdepth, tdepth = step
        elif ln[i] == '（' and bdepth == 0 and tdepth == 0:
            pdepth, j, bd2, td2 = 1, i + 1, 0, 0
            while j < n and pdepth > 0:
                step2 = _step_markup(j, bd2, td2)
                if step2 is not None:
                    j, bd2, td2 = step2
                else:
                    if bd2 == 0 and td2 == 0:
                        if ln[j] == '（':
                            pdepth += 1
                        elif ln[j] == '）':
                            pdepth -= 1
                    j += 1
            if pdepth == 0 and bd2 == 0 and td2 == 0:
                last_paren = (i, j)
                i = j
            else:
                i += 1
        else:
            i += 1

    if last_paren is not None:
        ps, pe = last_paren
        tail = ln[pe:]
        if tail in ('', '。', '：', ':', '；'):
            main_part = ln[:ps]
            inner = ln[ps + 1:pe - 1]
            inner_plain = text_of(uncolor(inner), collapse=True).strip()
            is_col_hdr = bool(COL_HDR_PAREN.match(inner_plain) and len(inner_plain) < 16)
            if (main_part.strip() and not is_col_hdr
                    and (len(inner_plain) >= FN_MIN_CHARS or SWITCH_PHRASE.search(inner_plain))):
                return main_part, '（', inner, '）', tail

    m = STANDALONE_STOW.search(ln)
    if m and ln[:m.start()].strip():
        prefix = ln[:m.start()] + m.group(1)
        if prefix.count('{') == prefix.count('}') and prefix.count('<span') == prefix.count('</span>'):
            return prefix, '', m.group(2), '', m.group(3)
    return None


def format_prose_para(lines, line_fn, attr='', block=True):
    """一段说明的多行源稿 → HTML：支持 .cond、.bul、.fn、独立强化行、短键值双列网格与素字数值加粗。"""
    pieces, inlines = [], []
    has_block = False

    def flush_inlines():
        if inlines:
            pieces.append('<br>'.join(inlines))
            inlines.clear()

    idx, n = 0, len(lines)
    while idx < n:
        ln = lines[idx]
        if ln.startswith('・'):
            j = idx + 1
            while j < n and lines[j].startswith('・'):
                j += 1
            run = lines[idx:j]
            flush_inlines()
            has_block = True
            pairs = _kv_pairs(run)
            if pairs is not None:
                items_html = []
                for k, v in pairs:
                    items_html.append(
                        '<div class="kv-item">'
                        '<div class="kv-k"><i class="off-screen">・</i>%s<i class="off-screen">：</i></div>'
                        '<div class="kv-v">%s</div></div>'
                        % (bold_numbers(line_fn(k)), bold_numbers(line_fn(v)))
                    )
                pieces.append('<div class="kv-grid">%s</div>' % ''.join(items_html))
            else:
                for b in run:
                    pieces.append('<div class="bul">%s</div>' % bold_numbers(line_fn(b)))
            idx = j
            continue
        if ln.startswith(('- ', '— ')):
            flush_inlines()
            has_block = True
            pieces.append('<div class="bul">%s</div>' % bold_numbers(line_fn(ln)))
            idx += 1
            continue
        fn_split = _split_trailing_fn(ln)
        if fn_split is not None:
            main_md, fn_open, fn_inner, fn_close, trail = fn_split
            r_main = bold_numbers(line_fn(main_md))
            is_cond = (idx == 0 and n > 1
                       and (trail in ('：', ':') or bool(COND_END.search(text_of(r_main))))
                       and r_main.count('<span') == r_main.count('</span>')
                       and r_main.count('<a ') == r_main.count('</a>'))
            if is_cond and _is_cond_span(r_main):
                r_main = r_main[len('<span class="cond">'):-len('</span>')]
            pcls = FN_TRAIL_CLS.get(trail, '') if fn_open else ''
            flush_inlines()
            has_block = True
            lead_cls = ('cond ' + pcls).strip() if is_cond else ('fn-lead ' + pcls).strip()
            pieces.append('<div class="%s">%s</div>' % (lead_cls, r_main))
            fn_body = bold_numbers(highlight_switches(line_fn(fn_inner)))
            pre_off = '<i class="off-screen">%s</i>' % fn_open if fn_open else ''
            post_off = '<i class="off-screen">%s%s</i>' % (fn_close, trail) if (fn_close or trail) else ''
            pieces.append('<div class="fn">%s%s%s</div>' % (pre_off, fn_body, post_off))
            idx += 1
            continue
        r = bold_numbers(line_fn(ln))
        is_cond = (idx == 0 and n > 1 and COND_END.search(text_of(r))
                   and not _is_cond_span(r)
                   and r.count('<span') == r.count('</span>')
                   and r.count('<a ') == r.count('</a>'))
        if is_cond:
            inlines.append('<span class="cond">%s</span>' % r)
        elif ln.startswith('{enh|↑'):
            if n == 1 and block:
                return '<p class="enh"%s>%s</p>' % (attr, r)
            flush_inlines()
            has_block = True
            pieces.append('<div class="enh-line">%s</div>' % r)
        else:
            inlines.append(r)
        idx += 1
    flush_inlines()
    inner = ''.join(pieces)
    if not block:
        return inner, has_block
    return ('<div class="p"%s>%s</div>' if has_block else '<p%s>%s</p>') % (attr, inner)


def _default_prose_line(s):
    return inline(s, rich=True)


def iter_prose_blocks(text):
    """把正文按双换行（含 PARA）与单换行（含 CELL_BREAK）切分为 (is_list, lines) 块。"""
    if not text:
        return
    for para in top_split(text.replace(PARA, '\n\n'), '\n\n'):
        lines = [
            x.strip()
            for x in top_split(para.replace(CELL_BREAK, '\n'), '\n')
            if x.strip()
        ]
        if not lines:
            continue
        yield all(x.startswith('- ') for x in lines), lines


def render_prose(text, line_fn=_default_prose_line, attr=''):
    """正文 → 段落与列表 HTML，只在着色标记之外切分段落与列表。"""
    if not text:
        return ''
    out = []
    for is_list, lines in iter_prose_blocks(text):
        if is_list:
            out.append(
                '<ul%s>%s</ul>'
                % (attr, ''.join('<li>%s</li>' % bold_numbers(line_fn(x[2:])) for x in lines))
            )
        else:
            out.append(format_prose_para(lines, line_fn, attr))
    return ''.join(out)


def split_sections(body: str) -> list[tuple[str, str, int]]:
    """把去掉元信息头部的资料页正文按 `## ` 切分为 [(分节标题, 正文块, 0 基行号)]。"""
    parts = re.split(r'^## ', body, flags=re.M)
    if len(parts) == 1:
        if not parts[0].strip():
            die('源稿没有正文内容')
        return [('', parts[0], -1)]
    if parts[0].strip():
        die(
            '第一个 ## 之前有正文，资料页的正文一律归在分节里：%r'
            % parts[0].strip()[:60]
        )
    off = 0
    offs: list[int] = []
    for p in parts:
        offs.append(off)
        off += p.count('\n')
    out: list[tuple[str, str, int]] = []
    for si, part in enumerate(parts[1:], 1):
        head, _, chunk = part.partition('\n')
        out.append((head.strip(), chunk, offs[si]))
    return out



class Icons:
    """页面目录下的图标：尺寸从文件头现读，文件名即内容的 md5 前 10 位。

    每次转换都复核这个名字——它不只是命名习惯，而是缓存策略的依据：README
    「部署与缓存」给图标目录设了一年的浏览器缓存，前提是「改了内容必然换名字」。
    原地覆盖一张图会让读者看一年的旧图，而控制台刷新只清得掉节点缓存，清不掉
    已经发出去的浏览器缓存。所以在这里拦住。

    assets/icons/ 下那一批不复核：文件名是 Bungie 官方图的名字，那个名字本身
    就是内容哈希，「改内容必然换名」由 Bungie 保证。

    rel 既是相对 outdir 的路径，也是产出里的 src，两者同一个字符串。

    文件读一次记在 `_FILES`：一轮构建四十页共用两三千张图，每页各读一遍是五千次
    打开与五万次 lstat（realpath 逐级解析）。
    """

    _FILES = {}

    def __init__(self, outdir, eager):
        self.dir = outdir
        self.eager = eager
        self.size = {}
        self.refs = 0

    def html(self, rel, cls='', sized=True):
        """一张图标的 <img>。sized 为假时不写 width/height：只给样式表已经钉死宽高的
        场景用（购物清单那几种格子），那里尺寸由 CSS 在图到之前就定了，属性是重复的
        字节；别处留着，靠它们在图到之前占位、不跳版。"""
        if rel not in self.size:
            path = os.path.normpath(os.path.join(self.dir, rel))
            if path not in Icons._FILES:
                if not os.path.exists(path):
                    die('源稿引用的图标不存在：%s' % rel)
                with open(path, 'rb') as f:
                    data = f.read()
                official = os.path.dirname(os.path.realpath(path)) == ASSET_ICONS
                Icons._FILES[path] = (
                    None if official else hashlib.md5(data).hexdigest()[:10] + os.path.splitext(rel)[1],
                    img_size(data))
            want, size = Icons._FILES[path]
            if want is not None and os.path.basename(rel) != want:
                die('%s 的内容与文件名对不上，应叫 %s。\n'
                    '  图标按内容哈希命名，改内容就要换名字——这是给图标目录设长缓存\n'
                    '  的前提，原地覆盖会让读者看到过期的图。换图按 README「换图」\n'
                    '  那三步走：新图按新哈希存进 icons/，改源稿的引用，再删旧文件。'
                    % (rel, want))
            self.size[rel] = size
        w, h = self.size[rel]
        attr = loading_attr(self.refs, self.eager)
        self.refs += 1
        return ('<img %ssrc="%s" alt=""%s %s>'
                % ('class="%s" ' % cls if cls else '', rel,
                   ' width="%d" height="%d"' % (w, h) if sized else '', attr))



class Markers:
    """一份文本里的花括号嵌套，建一次、查多次。

    `at(pos)` 答的是「这个位置落在哪个 `{token|内容}` 里」，与逐次回扫那一版
    逐字等价：取最内层那一个；最内层那个 `{` 不是 `{token|` 形式时给 None，
    不继续往外找。

    **为什么要建索引。**从前每查一次就从命中处向前扫到文件开头，而闸门是逐匹配
    调用它的——同一份文本扫上千遍。代价是文档长度的平方：合成语料上每翻一倍长度
    慢 3–5 倍，112 KB 的单篇要 39 秒。真实源稿快得多，因为 `{` 密集、回扫很快
    就停；但同一篇资料页剥掉着色标记之后小了 40%、反而慢 16 倍——那正是「一篇又长
    又还没跑过 items.py --apply 的新稿」的样子，也就是这条路最该快的时候。

    `owner[i]` 是位置 i 最内层那个括号的序号，没有就是 -1。包含判据写在扫描里：
    `{` 那一格记的是**外面**那一层（`{` 自己的位置不算在它里面），`}` 那一格记的是
    **正在闭合**的这一层——与回扫版的 `{ 位置 < at <= } 位置` 逐字对上。
    """

    __slots__ = ('text', 'owner', 'frames')

    def __init__(self, text):
        self.text = text
        if '{' not in text:
            self.owner, self.frames = [], []
            return
        n = len(text)
        owner = [-1] * (n + 1)
        frames = []
        stack = []
        for i, ch in enumerate(text):
            if ch == '{':
                owner[i] = stack[-1] if stack else -1
                m = OPEN.match(text, i)
                frames.append([m.group(1), m.end(), n - 1] if m else [None, i, i])
                stack.append(len(frames) - 1)
            elif ch == '}':
                owner[i] = stack[-1] if stack else -1
                if stack:
                    frames[stack.pop()][2] = i
            else:
                owner[i] = stack[-1] if stack else -1
        owner[n] = stack[-1] if stack else -1
        self.owner, self.frames = owner, frames

    def at(self, pos):
        if not self.owner:
            return None
        i = self.owner[pos]
        if i < 0:
            return None
        token, start, end = self.frames[i]
        return None if token is None else (token, self.text[start:end])


def whole_marker(md):
    """整块恰好被一个 {token|…} 包住时返回 (token, 内容)，否则 None。

    判据是首个标记的闭括号落在末尾。中途闭合说明块里还有别的内容
    （`{a|白弹} → {b|绿弹}` 是两个标记，不是一个），那就不算整块。
    """
    m = OPEN.match(md)
    if not m:
        return None
    depth, i = 1, m.end()
    while i < len(md):
        opener = OPEN.match(md, i)
        if opener:
            depth += 1
            i = opener.end()
            continue
        if md[i] == '}':
            depth -= 1
            if depth == 0:
                return (m.group(1), md[m.end():i]) if i == len(md) - 1 else None
        i += 1
    return None


PAIRED = (
    "a",
    "li",
    "ul",
    "ol",
    "dl",
    "table",
    "thead",
    "tbody",
    "tr",
    "section",
    "main",
    "header",
    "footer",
    "nav",
    "figure",
)


class Page(HTMLParser):
    """T3：PAIRED 标签开闭配对，以及开标签被复制一份时冒出来的坏属性。"""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.stack: list[str] = []
        self.open: list[tuple[str, tuple[int, int]]] = []
        self.bad: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        for name, _ in attrs:
            # `<a href="x"<a href="x">` 会被解析成一个名叫 `<a` 的属性
            if "<" in name or ">" in name:
                self.bad.append(
                    "第 %d 行 <%s> 上有个名叫 %r 的属性，"
                    "多半是开标签被复制了一份" % (self.getpos()[0], tag, name)
                )
        if tag in PAIRED:
            self.open.append((tag, self.getpos()))
        if tag in ("br", "img", "meta", "link", "input", "hr"):
            return
        self.stack.append(tag)

    def handle_endtag(self, tag: str) -> None:
        for i in range(len(self.stack) - 1, -1, -1):
            if self.stack[i] == tag:
                del self.stack[i:]
                break
        if tag not in PAIRED:
            return
        if self.open and self.open[-1][0] == tag:
            self.open.pop()
        else:
            near = self.open[-1] if self.open else None
            self.bad.append(
                "第 %d 行 </%s> 配不上，最近的未闭合是 %s"
                % (self.getpos()[0], tag, near)
            )


def check_html(html: str, rel: str) -> list[str]:
    """一份 HTML 的 T3 报错行，不含文件名前缀。"""
    p = Page()
    p.feed(html)
    p.close()
    return p.bad + ["第 %d 行 <%s> 没有闭合" % (pos[0], tag) for tag, pos in p.open]


def check_main(out: str, slug: str, where: str) -> tuple[str, str]:
    """抽取 <main> 并校验 HTML 结构、着色闭合、无嵌套 span 及无未展开 markdown。"""
    main = out[out.index('<main '):out.index('</main>')]
    bad = check_html(main + '</main>', slug)
    if bad:
        die('%s HTML 结构损坏：%s' % (slug, bad[0]))
    if '{' in main or '}' in main:
        die('%s 有没转换的着色标记' % slug)
    no_nested_span(main, '%s（检查 %s）' % (slug, where))
    raw_txt = text_of(main)
    if '](' in raw_txt or '**' in raw_txt:
        die('%s 正文有未展开的 markdown 标记' % slug)
    return main, raw_txt


def assert_shape(html: str, rel: str) -> None:
    """emit() 落盘前调用。坏了当场中止，不写出半成品。"""
    bad = check_html(html, rel)
    if bad:
        sys.exit("T3 %s：%s" % (rel, bad[0]))
