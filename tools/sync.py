#!/usr/bin/env python3
"""源稿与记录上的站内文字在库与仓库之间对账。

库（CloudBase 的 docs 与 recs 两个集合）是在线编辑台的工作副本，git 是发布本。
**三方比**：除了盘上与库里两份，还在 .git 里记一份「上次对完账时每篇的 hash」当基线，
所以「两边不一样」能分出是我改的还是别人改的。

    盘变了、库没变        → 推上去
    库变了、盘没变        → 拉下来
    两边都变了            → 当场报出是哪几篇，一个字不动
    盘上删了、库里没人动   → 库里跟着删
    盘上删了、库里有人改过 → 也算撞车
    盘上新加一篇          → 推上去（库里没东西可丢，不算撞车）

两种东西走这一套：

    docs  源稿，一篇一条。资料页盘上库里都是 markdown；配装盘上是结构化记录
          （references/builds/<赛季>/<slug>.json），库里、编辑台与填表页用的是
          markdown，在这里的边界上互转（migrate.write / migrate.parse）
    recs  data/ 里每条记录上站内写的文字，一条记录一条（facts.site_text()），
          主键页的就地编辑改的就是它

编辑台上通过的配装投稿也在这一步落盘：库里标了 ok=1 且带着 season 与 slug 的那些，
盘上还没有就写成 references/builds/<season>/<slug>.json。**在线只能标状态，写盘只在
本机**——那两截是路径，验在云函数（形状与查重），落在这里。

只比 hash 不记基线的话，「不同」永远推不出方向：那样一次推送就会把线上刚
通过的改动静默覆盖掉，而它从来没落过盘，git 历史上一点痕迹都没有。

    python3 tools/sync.py                 # 对账，双向都走
    python3 tools/sync.py --seed          # 盘整个覆盖库，首次灌库或对不上账时用
    python3 tools/sync.py --mine   <_id>… # 撞车了，这几篇以盘上的为准
    python3 tools/sync.py --theirs <_id>… # 撞车了，这几篇以库里的为准

一条源稿的 _id 即它在 references/ 下的相对路径去掉扩展名：docs/boss-hp、
keys/exotic-weapon、builds/s29-凯旋纪念碑/xxx-warlock。换算只有 path_of / id_of 两处。
一条记录的 _id 是「<domain>/<EntityRef>」：mechanics/item:999767358、reviews/lgpig/item:12345，
与 editmap 写进页面的出处同一个。--mine / --theirs 两种 _id 都认。
"""
import argparse
import base64
import gzip
import hashlib
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import authored
import facts
import io_util
import migrate
import resolve
import shell

ROOT = shell.ROOT
REFS = os.path.realpath(os.path.join(ROOT, 'references'))
DOC_ID_RE = re.compile(r'^(?:(?:docs|keys)/[\w-]+|builds/s\d+-[^\s/\\]+/[a-z0-9][a-z0-9-]*)$')


def _git_dir():
    try:
        out = subprocess.check_output(
            ['git', 'rev-parse', '--git-dir'],
            cwd=ROOT,
            stderr=subprocess.DEVNULL,
            text=True,
        ).strip()
        if out:
            return out if os.path.isabs(out) else os.path.normpath(os.path.join(ROOT, out))
    except (OSError, subprocess.SubprocessError):
        pass
    return os.path.join(ROOT, '.git')


BASE = os.path.join(_git_dir(), 'starside-sync.json')


def token():
    """与云函数的 ADMIN_TOKEN 同一个，放 .env.local（已 gitignore）。"""
    path = os.path.join(ROOT, '.env.local')
    if os.path.exists(path):
        with open(path, encoding='utf-8') as f:
            for line in f:
                if line.startswith('ADMIN_TOKEN='):
                    return line.split('=', 1)[1].strip()
    raise RuntimeError('.env.local 里没有 ADMIN_TOKEN，连不上库')


def api(action, **kw):
    """打后端那支云函数。不走 tcb CLI：那条路每次起一个 Node 进程，实测 5.9 秒。

    **撞 429 就退避重试**：网关的 qpsPolicy 是单 IP 5 QPS，而灌库是一趟 75 次的
    连发。固定睡一个常数也压得住，但那个常数会在限流改了之后静默失效；按回应退避
    不必猜，也顺带兜住别处同时在打这支函数的情况。
    """
    target = '%s%s' % (action, ' ' + str(kw['id']) if kw.get('id') is not None else '')
    body = json.dumps(dict(kw, a=action, k=token()), ensure_ascii=False).encode()
    for wait in (0.3, 1, 3, 8, 0):
        req = urllib.request.Request(
            shell.API, data=body, headers={'content-type': 'application/json'})
        try:
            out = json.loads(urllib.request.urlopen(req, timeout=60).read().decode())
        except urllib.error.HTTPError as e:
            if e.code != 429 or not wait:
                raw = ''
                try:
                    raw = e.read(4096).decode('utf-8', 'replace')
                    err = json.loads(raw)
                except (OSError, ValueError):
                    err = None
                if isinstance(err, dict) and err.get('error'):
                    raise RuntimeError('后端拒了 %s（HTTP %d）：%s' % (target, e.code, err['error'])) from None
                detail = ('：' + raw[:200]) if raw else ''
                raise RuntimeError('%s：HTTP %d；写请求结果可能未知%s' % (target, e.code, detail)) from None
            time.sleep(wait)
            continue
        except (OSError, json.JSONDecodeError, UnicodeDecodeError) as e:
            raise RuntimeError('%s：%s；写请求结果可能未知' % (target, type(e).__name__)) from None
        if isinstance(out, dict) and out.get('error'):
            raise RuntimeError('后端拒了 %s：%s' % (target, out['error']))
        if action == 'pull' and out.get('landedSnapshot') != 2:
            raise RuntimeError('云函数不支持带版本的配装落盘快照，请先更新 api 云函数再对账')
        return out
    raise RuntimeError('%s 一直被限流挡着' % action)


def sha1(text):
    return hashlib.sha1(text.encode()).hexdigest()


def is_build(doc_id):
    """配装那一档：盘上是结构化记录，库里是 markdown。投稿这条入口也只开给它。"""
    return doc_id.startswith('builds/')


def is_rec(doc_id):
    """记录上的站内文字那一档：`<domain>/<EntityRef>`。"""
    return authored.is_rec_id(doc_id)


def db_form(doc_id, text):
    """盘上那一份 → 库里存的那一份。配装盘上是记录，库里、编辑台与填表页用 markdown：
    编辑台读头部那几行、云函数按头部算指纹、填表页灌入与导出，认的都是 markdown。
    三方比的 hash 一律按这一份算。"""
    if not is_build(doc_id):
        return text
    rec = json.loads(text)
    migrate.parse_by(rec)
    for member in rec.get('成员', ()):
        if migrate.PEOPLE in member:
            migrate.parse_by(member)
    return migrate.write(rec)


def as_source(doc_id, text):
    """库里那一份 → 落盘的那一份。db_form() 反过来，投稿落盘与拉下来都走它。"""
    return migrate.dump(migrate.parse(text)) if is_build(doc_id) else text


def id_of(path):
    """绝对路径 → 库里的 _id。扩展名不进 _id：配装与人写层是 .json，别处是 .md。"""
    rel = os.path.relpath(path, REFS).replace(os.sep, '/')
    return rel.rsplit('.', 1)[0]


def path_of(doc_id):
    """库里的 _id → 绝对路径。**必须落在 references/ 之内**，realpath 挡穿越——
    _id 从库里来，而库是联网的那一侧。"""
    if not isinstance(doc_id, str) or not DOC_ID_RE.match(doc_id) or '..' in doc_id:
        raise RuntimeError('这个 _id 不合法或指到 references/ 外面去了：%s' % doc_id)
    ext = '.json' if is_build(doc_id) else '.md'
    refs = os.path.realpath(REFS)
    p = os.path.realpath(os.path.join(refs, doc_id + ext))
    if not p.startswith(refs + os.sep):
        raise RuntimeError('这个 _id 指到 references/ 外面去了：%s' % doc_id)
    return p


def on_disk():
    """盘上的全部源稿：{_id: 库里那种写法的正文}。清单即 .gitignore 白名单放行的那几处。

    资料页分两处：`docs/` 散文与表、`keys/` 主键骨架。两处同构，`_id` 就是它在
    `references/` 下的相对路径去掉扩展名，编辑台因此不必知道一篇落在哪一边。
    """
    out = {}
    heads = [os.path.join(REFS, 'docs'), os.path.join(REFS, 'keys')]
    builds = os.path.join(REFS, 'builds')
    if os.path.isdir(builds):
        heads += [os.path.join(builds, d) for d in sorted(os.listdir(builds))]
    for d in heads:
        if not os.path.isdir(d):
            continue
        for name in sorted(os.listdir(d)):
            if name.endswith(('.md', '.json')):
                p = os.path.join(d, name)
                with open(p, encoding='utf-8') as f:
                    out[id_of(p)] = db_form(id_of(p), f.read())
    return out


def docs_in_db(raw=None, *, heads=False):
    """库里每篇的 (hashes, docs)。正文与落盘版本始终取自同一次拉取。"""
    if raw is None:
        got = api('pull', **({'heads': 1} if heads else {}))
        if got.get('more'):
            raise RuntimeError('云端 docs 数量超过单次拉取上限，已中止对账以防截断')
        raw = got['docs']
    hashes, docs = {}, {}
    for d in raw:
        doc_id = d['_id']
        docs[doc_id] = d
        hashes[doc_id] = sha1(d.get('md') or '') if 'md' in d else d.get('hash') or ''
    return hashes, docs


def _drop_remote(doc_id):
    leftover = path_of(doc_id) + '.remote'
    if os.path.exists(leftover):
        os.remove(leftover)


def baseline(save=None):
    if save is not None:
        io_util.atomic_write(
            BASE, json.dumps(save, ensure_ascii=False, indent=0, sort_keys=True)
        )
        return save
    if os.path.exists(BASE):
        with open(BASE, encoding='utf-8') as f:
            return json.load(f)
    return {}


def _norm_lf(text):
    return text.replace('\r\n', '\n').rstrip('\n') + '\n'


def _require_parent_dir(path):
    parent = os.path.dirname(os.path.abspath(path))
    if not os.path.isdir(parent):
        raise RuntimeError(
            '落盘失败 %s：父目录不存在：%s；先创建该目录，再重跑原命令'
            % (os.path.abspath(path), parent)
        )


def put(path, md):
    """CRLF→LF，补上末尾换行。"""
    _require_parent_dir(path)
    try:
        io_util.atomic_write(path, _norm_lf(md))
    except OSError as e:
        raise RuntimeError('落盘失败 %s：%s' % (os.path.abspath(path), e)) from None


def _compress_md(md):
    # 网关的请求体上限 100 KB，最长那篇源稿 159 KB，所以一律压过再发。
    return base64.b64encode(gzip.compress(md.encode(), 9)).decode()


def send(doc_id, md, base_hash=None):
    kw = {'id': doc_id, 'gz': _compress_md(md)}
    if base_hash is not None:
        kw['baseHash'] = base_hash
    api('push', **kw)


def _confirm_landed(doc_id, md, digest, doc, gz=None):
    # 正文可以再改，回退点不能被另一轮对账更新后再由旧回执覆盖。
    snapshot = {}
    if is_build(doc_id):
        snapshot = {'gz': gz or _compress_md(md), 'baseLandedVersion': doc.get('landedVersion', '')}
    api('landed', id=doc_id, hash=digest, **snapshot)


def fetch(doc_id, doc, base, *, approved=False):
    """投稿建档和配装规范化都只预写正文；原子落盘后才确认回退点。"""
    if doc.get('buildErrors'):
        sys.exit('%s 配装缺项：%s' % (doc_id, '、'.join(doc['buildErrors'])))
    p = path_of(doc_id)
    _require_parent_dir(p)
    text = doc['md']
    src = _norm_lf(as_source(doc_id, text))
    now = db_form(doc_id, src)
    build = is_build(doc_id)
    gz = None
    if build and (approved or now != text):
        if approved:
            precondition = {'baseHash': '', 'approval': {'id': doc['_id'], 'hash': sha1(text)}}
        else:
            precondition = {'baseHash': sha1(text), 'baseLandedVersion': doc.get('landedVersion', '')}
        gz = _compress_md(now)
        doc = api('push', id=doc_id, gz=gz, **precondition)
        if not doc.get('landedVersion'):
            raise RuntimeError('%s 未收到配装预写版本，请更新 api 云函数再对账' % doc_id)
    elif now != text:
        send(doc_id, now, base_hash=sha1(text))
    put(p, src)
    digest = sha1(now)
    if base is not None and base.get(doc_id) != digest:
        base[doc_id] = digest
        baseline(base)
    # 作者放弃 B 回到 A 后，落盘 hash 仍是 A；重新接受 A 必须挡住迟到的 B 回执。
    if build or (now == text and doc.get('landed') != digest):
        _confirm_landed(doc_id, now, digest, doc, gz)
    return now


def plan(d, r, b):
    """三方比：盘上、库里、基线三个 hash（缺了是 None）→ 这一篇做什么。

        same   两边一样
        push   盘上变了库里没变，或者盘上新加、库里没有
        pull   库里变了盘上没变
        drop   盘上删了、库里没人动：库里跟着删
        stuck  两边都变了；库里有而盘上与基线都没有；库里没了而盘上没动——
               最后这一种缺删除意图，不以库里缺稿为由删本地
    """
    if d == r:
        return 'same'
    if b is None:
        return 'push' if r is None else 'stuck'
    if d != b and r != b:
        return 'stuck'
    if d != b:
        return 'drop' if d is None else 'push'
    return 'stuck' if r is None else 'pull'


# ── 记录上的站内文字 ──────────────────────────────────────────────────
# 一批推多少由请求体定：网关上限 100 KB，压过之后一批两百条约二十几 KB，
# 云函数那一侧另有 500 条的防跑飞闸。
REC_BATCH = 200
REC_BYTES = 300_000


def _data_root():
    return os.path.join(ROOT, 'data')


def recs_on_disk():
    """盘上每条记录那一份站内文字：{_id: 规范文本}。一个字都没有的记录不进库。"""
    f = resolve.Facts(_data_root())
    return {rid: facts.canon(flat) for rid, flat in authored.all_recs(f).items()}


def recs_in_db(heads=False):
    """库里的全部记录：(hashes, bodies, landed)。按 _id 翻页取到底。

    heads=True 时请云函数不带 json；若服务端仍返回 json，则顺带填满 bodies。"""
    hashes, bodies, landed, skip = {}, {}, {}, 0
    while True:
        got = api('rpull', skip=skip, **({'heads': 1} if heads else {}))
        rows = got['recs']
        for row in rows:
            rid = row['_id']
            landed[rid] = row.get('landed') or ''
            if 'json' in row:
                text = row.get('json') or ''
                if facts.canon(json.loads(text)) != text:
                    raise RuntimeError('库里 %s 那一份不是规范写法，两边的 canon() 分岔了' % rid)
                bodies[rid] = text
                hashes[rid] = sha1(text)
            else:
                hashes[rid] = row.get('hash') or ''
        if not got.get('more'):
            return hashes, bodies, landed
        skip += len(rows)


def rsend(items, on_batch=None):
    """[(_id, 规范文本)] 或 [(_id, 规范文本, base_hash)] → 按批推上去。云函数写 landed 与 hash。"""
    batch, size = [], 0
    for row in items + [(None, '')]:
        rid, text = row[0], row[1]
        n = len(text.encode())
        if batch and (rid is None or len(batch) >= REC_BATCH or size + n > REC_BYTES):
            body = json.dumps(batch, ensure_ascii=False).encode()
            api('rpush', gz=base64.b64encode(gzip.compress(body, 9)).decode())
            if on_batch is not None:
                on_batch(batch)
            batch, size = [], 0
        if rid is not None:
            batch.append(list(row))
            size += n


def rfetch(items, on_table=None):
    """[(_id, 规范文本)] → 写回 data/authored/。"""
    data_root = _data_root()
    auth_root = os.path.join(data_root, 'authored')
    f = resolve.Facts(data_root)
    stores = {}
    file_rids = {}
    for rid, text in items:
        domain, ref = authored.parse_rec_id(rid)
        if f.at(ref) is None and ref not in f.entities:
            raise RuntimeError('%s 在盘上的表里没有这条记录，写不回去' % rid)
        rel = authored.rec_rel_path(f, domain, ref)
        if rel not in stores:
            stores[rel] = authored.load_json(rel, auth_root)
            file_rids[rel] = []
        authored.apply_rec_to_store(f, rid, json.loads(text), stores[rel])
        file_rids[rel].append(rid)
    for rel, store in stores.items():
        authored.save_json(rel, store, auth_root)
        if on_table is not None:
            on_table(file_rids[rel])


def rlanded(items):
    for i in range(0, len(items), 500):
        api('rlanded', items=items[i:i + 500])


def rdiff(rid, d, r):
    """撞车的那一条两边差在哪几格，逐格打出来。记录没有 .remote 旁置文件：一格
    通常一两句话，比开文件对照快。"""
    a = json.loads(d) if d is not None else {}
    b = json.loads(r) if r is not None else {}
    for path in sorted(set(a) | set(b)):
        if a.get(path) != b.get(path):
            print('  %s  %s\n    盘上：%r\n    库里：%r' % (rid, path, a.get(path), b.get(path)))


EMPTY_REC_HASH = sha1('{}')


def _has_empty_local_rec(rid, table_cache):
    if not authored.is_rec_id(rid):
        return False
    domain, ref = authored.parse_rec_id(rid)
    if '_facts' not in table_cache:
        table_cache['_facts'] = resolve.Facts(_data_root())
    f = table_cache['_facts']
    if f.at(ref) is None and ref not in f.entities:
        return False
    return not authored.domain_flat(f, domain, ref)


def _rec_plan(rid, d, r_hash, b, table_cache):
    dh = sha1(d) if d is not None else None
    bh = b
    if dh is None and bh in (None, EMPTY_REC_HASH) and r_hash is not None and _has_empty_local_rec(rid, table_cache):
        dh = EMPTY_REC_HASH
        if bh is None:
            bh = EMPTY_REC_HASH
    return plan(dh, r_hash, bh), dh


def sync_recs(base):
    """记录那一路的三方比。回撞车的那几条 _id。"""
    disk = recs_on_disk()
    hashes, bodies, landed = recs_in_db(heads=True)
    table_cache = {}
    need_bodies = False
    for rid in set(disk) | set(hashes):
        act, _ = _rec_plan(rid, disk.get(rid), hashes.get(rid), base.get(rid), table_cache)
        if act in ('pull', 'stuck') and rid in hashes and rid not in bodies:
            need_bodies = True
            break
    if need_bodies:
        hashes, bodies, landed = recs_in_db(heads=False)

    push, pull, drop, stuck, done = [], [], [], [], {}
    for rid in sorted(set(disk) | set(hashes)):
        d = disk.get(rid)
        act, dh = _rec_plan(rid, d, hashes.get(rid), base.get(rid), table_cache)
        if act == 'stuck':
            stuck.append(rid)
            continue
        if act == 'push':
            push.append((rid, d))
        elif act == 'pull':
            r = bodies[rid]
            pull.append((rid, r))
            dh = sha1(r)
        elif act == 'drop':
            drop.append(rid)
        elif act == 'same' and d is None:
            continue
        done[rid] = dh
    return _recs_commit(disk, hashes, bodies, landed, base, push, pull, drop, stuck, done)


def _recs_commit(disk, hashes, bodies, landed, base, push, pull, drop, stuck, done):
    def commit_ids(rids):
        for rid in rids:
            dh = done.get(rid)
            if dh is None:
                base.pop(rid, None)
            else:
                base[rid] = dh
        baseline(base)

    if pull:
        rfetch(pull, on_table=commit_ids)
    if push:
        rsend(
            [(rid, text, hashes.get(rid, '')) for rid, text in push],
            on_batch=lambda batch: commit_ids([row[0] for row in batch]),
        )
    for i in range(0, len(drop), 500):
        chunk = drop[i:i + 500]
        api('rdrop', items=[[rid, hashes[rid]] for rid in chunk])
        commit_ids(chunk)
    pushed = {rid for rid, _ in push}
    rlanded([[rid, dh] for rid, dh in sorted(done.items())
             if dh is not None and rid not in pushed and landed.get(rid) != dh])
    for rid, dh in done.items():
        if dh is None:
            base.pop(rid, None)
        else:
            base[rid] = dh
    for rid in list(base):
        if is_rec(rid) and rid not in disk and rid not in hashes:
            base.pop(rid, None)
    baseline(base)
    for name, n in (('记录推上去', len(push)), ('记录拉下来', len(pull)), ('记录库里删掉', len(drop))):
        if n:
            print('%s %d 条' % (name, n))
    if stuck:
        print('\n记录冲突 %d 条：这些记录未改动' % len(stuck))
        for rid in stuck:
            rdiff(rid, disk.get(rid), bodies.get(rid))
    return stuck


def _submission_rank(sub):
    return str(sub.get('at') or ''), str(sub.get('_id') or '')


def land(subs, dropped=(), failed=None, base=None, db_hashes=None, from_db=None):
    """编辑台上通过的投稿 → references/builds/<season>/<slug>.json。

    只写盘上还没有、且基线未记录的那些：既不把已改过的源稿按投稿原文盖回去，
    也不复活本机已主动删除的旧配装。同一目标多条通过稿时取 (at, _id) 最新一条；
    若目标尚未落盘但云端 docs 已因线上修订建档，交由调用方从权威 docs 拉取。

    **通过了删除申请的那几套要跳过。**一套配装是先投稿上站、后来才申请删除的，
    两条记录都标着 ok=1 且指着同一个 season/slug：sweep() 刚删掉，land() 转头
    又按那条投稿写回来，每跑一次 sync 都重演一遍，那一篇永远删不掉。
    """

    latest = {}
    for sub in subs:
        if int(sub.get('ok') or 0) != 1 or sub.get('drop'):
            continue
        season, slug = sub.get('season'), sub.get('slug')
        if not season or not slug:
            print('  ? 投稿 %s 标了通过却没有 season/slug，跳过' % sub['_id'])
            continue
        doc_id = 'builds/%s/%s' % (season, slug)
        rank = _submission_rank(sub)
        prev = latest.get(doc_id)
        if prev is None or rank >= prev[0]:
            latest[doc_id] = (rank, sub)

    wrote = {}
    for doc_id, (_, sub) in sorted(latest.items()):
        season = sub['season']
        if doc_id in dropped:
            continue
        if base is not None and doc_id in base:
            continue
        p = path_of(doc_id)
        if os.path.exists(p):
            continue
        if not os.path.isdir(os.path.dirname(p)):
            print('  ? 赛季目录不在：%s，跳过' % season)
            continue
        if db_hashes is not None and doc_id in db_hashes:
            if from_db is not None:
                from_db.append((sub['_id'], doc_id))
            continue
        md = sub.get('md') or ''
        if not md.startswith('# '):
            print('  ? 投稿 %s 首行不是配装名，跳过' % sub['_id'])
            continue
        try:
            wrote[doc_id] = fetch(doc_id, sub, base, approved=True)
        except SystemExit as why:
            print('  ? 投稿 %s（%s）解析不了，跳过：%s' % (sub['_id'], doc_id, why))
            if failed is not None:
                failed.append((sub['_id'], doc_id, str(why)))
            continue
        print('已落盘配装 %s' % doc_id, flush=True)
    if wrote:
        print('落盘 %d 套配装' % len(wrote))
    return wrote


def deletions(subs):
    """同一目标的全部已通过删除申请；所有路径先经 path_of 验证。"""
    targets = {}
    for sub in subs:
        if int(sub.get('ok') or 0) != 1 or not sub.get('drop'):
            continue
        season, slug = sub.get('season'), sub.get('slug')
        if not season or not slug:
            print('  ? 删除申请 %s 没有 season/slug，跳过' % sub['_id'])
            continue
        doc_id = 'builds/%s/%s' % (season, slug)
        path_of(doc_id)
        targets.setdefault(doc_id, []).append(sub)
    return targets


def _approved_for(subs, doc_id):
    if not is_build(doc_id):
        return []
    return [s for s in subs if int(s.get('ok') or 0) == 1
            and 'builds/%s/%s' % (s.get('season'), s.get('slug')) == doc_id]


def _drop_doc(doc_id, expected, approved):
    kw = {'id': doc_id}
    if expected is not None:
        kw['baseHash'] = expected
    if is_build(doc_id):
        # 与 builds.js::drop 共用快照格式。列投稿后才通过或改过的稿子不在本次删除范围内。
        versions = (sha1(json.dumps([s['_id'], s.get('drop') or 0, s.get('at') or '', s.get('md') or ''],
                                    ensure_ascii=False, separators=(',', ':'))) for s in approved)
        kw['subsHash'] = sha1(''.join(sorted(versions)))
    api('drop', **kw)


def sweep(subs, disk, base, force=(), db_hashes=None, db=None):
    """审核删除先与本机基线及远端快照对比，再条件删库、删盘；不猜未同步修改的去向。"""
    if db_hashes is None and db is not None:
        db_hashes = {k: sha1(v) for k, v in db.items()}
    gone, conflicts = [], []
    for doc_id in deletions(subs):
        p = path_of(doc_id)
        local_dirty = doc_id in disk and (doc_id not in base or sha1(disk[doc_id]) != base[doc_id])
        remote_dirty = (db_hashes is not None and doc_id in db_hashes
                        and (doc_id not in base or db_hashes[doc_id] != base[doc_id]))
        if doc_id not in force and (local_dirty or remote_dirty):
            conflicts.append(doc_id)
            print('  %s：删除与%s冲突' % (doc_id, '本地修改' if local_dirty else '远端修改'))
            continue
        expected = db_hashes.get(doc_id, '') if db_hashes is not None else None
        _drop_doc(doc_id, expected, _approved_for(subs, doc_id))
        try:
            if os.path.exists(p):
                os.remove(p)
        except OSError as e:
            raise RuntimeError('远端已删除，本地删除失败：%s：%s' % (p, e)) from e
        base.pop(doc_id, None)
        baseline(base)
        gone.append(doc_id)
        print('已删除配装 %s' % doc_id, flush=True)
    if gone:
        print('删掉 %d 套配装' % len(gone))
    return gone, conflicts


def sync():
    with ThreadPoolExecutor(max_workers=2) as pool:
        pulled = pool.submit(api, 'pull', heads=1)
        listed = pool.submit(api, 'list')
        pulled_res = pulled.result()
        if pulled_res.get('more'):
            raise RuntimeError('云端 docs 数量超过单次拉取上限，已中止对账以防截断')
        raw = pulled_res['docs']
        subs = listed.result()['subs']
    disk, base = on_disk(), baseline()
    hashes, docs = docs_in_db(raw)
    gone, conflicts = sweep(subs, disk, base, db_hashes=hashes)
    land_failed = []
    land_from_db = []
    wrote = land(
        subs,
        dropped=set(gone) | set(conflicts),
        failed=land_failed,
        base=base,
        db_hashes=hashes,
        from_db=land_from_db,
    )
    for doc_id in gone:
        disk.pop(doc_id, None)
        hashes.pop(doc_id, None)
        docs.pop(doc_id, None)
    disk.update(wrote)

    def planned():
        actions = {}
        for doc_id in sorted(disk.keys() | hashes.keys()):
            if doc_id in conflicts or doc_id in wrote:
                continue
            d = disk.get(doc_id)
            dh = sha1(d) if d is not None else None
            act = plan(dh, hashes.get(doc_id), base.get(doc_id))
            # 预写后可能丢回执或写盘失败；旧基线恰好同文不代表要删新稿。
            if act == 'drop' and docs[doc_id].get('landingPending'):
                act = 'stuck'
            actions[doc_id] = (act, dh)
        return actions

    actions = planned()
    need_bodies = any(
        'md' not in doc and (doc_id in conflicts or actions[doc_id][0] in ('pull', 'stuck'))
        for doc_id, doc in docs.items()
    )
    if need_bodies:
        hashes, docs = docs_in_db(heads=False)
        for doc_id in gone:
            hashes.pop(doc_id, None)
            docs.pop(doc_id, None)

    landed_from_db = []
    for sid, doc_id in land_from_db:
        if doc_id not in docs:
            continue
        doc = docs[doc_id]
        try:
            now = fetch(doc_id, doc, base)
        except SystemExit as why:
            print('  ? 投稿 %s（%s）解析不了，跳过：%s' % (sid, doc_id, why))
            land_failed.append((sid, doc_id, str(why)))
            continue
        disk[doc_id] = wrote[doc_id] = now
        landed_from_db.append(doc_id)
        print('已落盘配装 %s' % doc_id, flush=True)
    if landed_from_db:
        print('落盘 %d 套配装' % len(landed_from_db))

    if need_bodies or landed_from_db:
        actions = planned()

    pushed, pulled, dropped, stuck = [], [], [], list(conflicts)

    for doc_id, (act, dh) in actions.items():
        d = disk.get(doc_id)
        b = base.get(doc_id)
        doc = docs.get(doc_id)
        if doc and doc.get('buildErrors'):
            print('  ? %s 配装缺项：%s' % (doc_id, '、'.join(doc['buildErrors'])))
            stuck.append(doc_id)
            continue
        completed = ''
        if act == 'stuck':
            stuck.append(doc_id)
            continue
        if act == 'push':
            send(doc_id, d, base_hash=hashes.get(doc_id, ''))
            pushed.append(doc_id)
            completed = '已推送'
        elif act == 'drop':
            _drop_doc(doc_id, hashes[doc_id], _approved_for(subs, doc_id))
            dropped.append(doc_id)
            completed = '已删除库稿'
        elif act == 'pull':
            try:
                fetch(doc_id, doc, base)
            except SystemExit as why:
                print('  ? %s 拉取后解析失败，留在冲突列表：%s' % (doc_id, why))
                stuck.append(doc_id)
                continue
            pulled.append(doc_id)
            print('已拉取 %s' % doc_id, flush=True)
            continue
        elif act == 'same':
            doc = docs[doc_id]
            if doc.get('landed') != dh or doc.get('landingPending') or (is_build(doc_id) and dh != b):
                _confirm_landed(doc_id, d, dh, doc)

        if dh != b:
            if dh is None:
                base.pop(doc_id, None)
            else:
                base[doc_id] = dh
            baseline(base)
        if completed:
            print('%s %s' % (completed, doc_id), flush=True)

    for doc_id in list(base):
        if not is_rec(doc_id) and doc_id not in disk and doc_id not in hashes:
            # 旧版可能已删正文却未清投稿；也可能刚有新稿通过。移除基线会让 land 自动复活。
            if is_build(doc_id) and _approved_for(subs, doc_id):
                stuck.append(doc_id)
                print('  %s：盘上和库里都没有正文，仍有通过稿；--mine 清除通过稿，--theirs 接受最新通过稿' % doc_id)
                continue
            base.pop(doc_id, None)
    baseline(base)

    for name, ids in (('推上去', pushed), ('拉下来', pulled), ('库里删掉', dropped)):
        if ids:
            print('%s %d 篇' % (name, len(ids)))
    if not (pushed or pulled or dropped or stuck):
        print('两边一致，%d 篇' % len(disk))
    rec_stuck = sync_recs(base)

    if stuck:
        sidecars = set()
        for doc_id in stuck:
            doc = docs.get(doc_id)
            if doc and 'md' in doc and not doc.get('buildErrors'):
                put(path_of(doc_id) + '.remote', doc['md'])
                sidecars.add(doc_id)
        print('\n冲突 %d 篇：这些源稿未改动；其他已完成项见上方回执' % len(stuck))
        for doc_id in stuck:
            print('  %s' % doc_id + ('  库里那份写在 %s' % os.path.relpath(path_of(doc_id) + '.remote', ROOT)
                                     if doc_id in sidecars else ''))
        print('比过之后择一：')
        print('  python3 tools/sync.py --mine   ' + ' '.join(stuck))
        print('  python3 tools/sync.py --theirs ' + ' '.join(stuck))

    if rec_stuck:
        print('比过之后择一：')
        print('  python3 tools/sync.py --mine   ' + ' '.join(rec_stuck))
        print('  python3 tools/sync.py --theirs ' + ' '.join(rec_stuck))

    if land_failed:
        print('\n投稿落盘失败 %d 套：' % len(land_failed))
        for sid, doc_id, reason in land_failed:
            print('  %s（%s）：%s' % (sid, doc_id, reason))

    baseline(base)
    return 1 if stuck or rec_stuck or land_failed else 0


def take(ids, mine):
    """撞车的那几篇（几条）择一边。源稿与记录两种 _id 混着给也行，各走各的。"""
    recs = [i for i in ids if is_rec(i)]
    docs = [i for i in ids if not is_rec(i)]
    if docs:
        take_docs(docs, mine)
    if recs:
        take_recs(recs, mine)


def take_recs(ids, mine):
    base = baseline()
    disk = recs_on_disk()
    hashes, bodies, landed = recs_in_db(heads=mine)
    for rid in ids:
        if mine:
            if rid in disk:
                rsend([(rid, disk[rid], hashes.get(rid, ''))])
                base[rid] = sha1(disk[rid])
            else:
                if rid in hashes:
                    api('rdrop', items=[[rid, hashes[rid]]])
                base.pop(rid, None)
        else:
            if rid not in bodies:
                if rid not in disk and rid not in base:
                    sys.exit('%s 库里没有，谈不上以库里的为准' % rid)
                if rid in disk:
                    rfetch([(rid, '{}')])
                base.pop(rid, None)
                baseline(base)
                print('%s ← 库里那份（已清空）' % rid, flush=True)
                continue
            rfetch([(rid, bodies[rid])])
            base[rid] = sha1(bodies[rid])
            if landed.get(rid) != base[rid]:
                rlanded([[rid, base[rid]]])
        baseline(base)
        print('%s ← %s' % (rid, '盘上那份' if mine else '库里那份'), flush=True)


def take_docs(ids, mine):
    hashes, docs = docs_in_db(heads=mine)
    disk, base = on_disk(), baseline()
    subs = api('list')['subs']
    targets = deletions(subs)
    for doc_id in ids:
        path_of(doc_id)
        approved = _approved_for(subs, doc_id)
        if doc_id in targets and not mine:
            sweep(approved, disk, base, force={doc_id}, db_hashes=hashes)
            _drop_remote(doc_id)
            print('%s ← 接受删除' % doc_id, flush=True)
            continue
        if mine:
            if doc_id not in disk:
                if doc_id in hashes or (doc_id in base and approved) or doc_id in targets:
                    _drop_doc(doc_id, hashes.get(doc_id, ''), approved)
                base.pop(doc_id, None)
            else:
                if doc_id in targets:
                    for sub in targets[doc_id]:
                        api('mark', id=sub['_id'], ok=-1)
                send(doc_id, disk[doc_id], base_hash=hashes.get(doc_id, ''))
                base[doc_id] = sha1(disk[doc_id])
        else:
            if doc_id not in docs:
                if doc_id not in disk and approved:
                    sub = max(approved, key=_submission_rank)
                    if not (sub.get('md') or '').startswith('# '):
                        raise RuntimeError('%s 最新通过稿首行不是配装名' % doc_id)
                    fetch(doc_id, sub, base, approved=True)
                    _drop_remote(doc_id)
                    print('%s ← 最新通过稿' % doc_id, flush=True)
                    continue
                if doc_id not in disk and doc_id not in base:
                    sys.exit('%s 库里没有，谈不上以库里的为准' % doc_id)
                p = path_of(doc_id)
                if os.path.exists(p):
                    os.remove(p)
                base.pop(doc_id, None)
                _drop_remote(doc_id)
                baseline(base)
                print('%s ← 库里那份（接受删除）' % doc_id, flush=True)
                continue
            fetch(doc_id, docs[doc_id], base)
        if mine:
            baseline(base)
        _drop_remote(doc_id)
        print('%s ← %s' % (doc_id, '盘上那份' if mine else '库里那份'), flush=True)
    baseline(base)


def seed():
    disk = on_disk()
    for doc_id, md in sorted(disk.items()):
        send(doc_id, md)
        print('已灌库 %s（基线将在全部成功后重记）' % doc_id, flush=True)
    recs = recs_on_disk()
    rsend(sorted(recs.items()))
    print('已灌库记录 %d 条' % len(recs), flush=True)
    base = {k: sha1(v) for k, v in disk.items()}
    base.update({k: sha1(v) for k, v in recs.items()})
    baseline(base)
    print('灌了 %d 篇、%d 条记录，基线重记' % (len(disk), len(recs)))


def main():
    ap = argparse.ArgumentParser(description=__doc__, allow_abbrev=False,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--seed', action='store_true', help='盘整个覆盖库，并重记基线')
    ap.add_argument('--mine', nargs='+', metavar='_id', help='撞车了，这几篇（条）以盘上的为准')
    ap.add_argument('--theirs', nargs='+', metavar='_id', help='撞车了，这几篇（条）以库里的为准')
    a = ap.parse_args()
    if a.seed and (a.mine or a.theirs):
        ap.error('--seed 与 --mine/--theirs 不能同时使用')
    overlap = set(a.mine or ()) & set(a.theirs or ())
    if overlap:
        ap.error('同一 _id 不能同时以盘上和库里为准：' + '、'.join(sorted(overlap)))
    try:
        if a.seed:
            seed()
        elif a.mine or a.theirs:
            if a.mine:
                take(a.mine, True)
            if a.theirs:
                take(a.theirs, False)
        else:
            sys.exit(sync())
    except (OSError, RuntimeError) as e:
        print('%s\n已完成项保留；结果不明的写入请核对后重跑，未执行全轮回滚' % e,
              file=sys.stderr)
        sys.exit(1)


if __name__ == '__main__':
    main()
