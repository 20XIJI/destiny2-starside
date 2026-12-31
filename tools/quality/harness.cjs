'use strict'
// Zero-dependency, no-network regressions against the real HTTP entry point.
// The in-memory adapter follows @cloudbase/database 1.4.3 document/transaction
// return shapes. It proves application atomic boundaries, not the cloud service.
// SDK sources: https://unpkg.com/@cloudbase/database@1.4.3/dist/commonjs/
// transaction/index.js, document.js, serializer/query.js, operator-map.js.
// neq serializes to $ne; the offline query contract includes missing fields.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const crypto = require('node:crypto')
const zlib = require('node:zlib')
const { editVersion } = require('../../functions/api/routes/edits.js')
const root = path.resolve(__dirname, '../..')
const site = path.join(root, 'site')
const source = fs.readFileSync(process.env.QUALITY_API_SOURCE || path.join(root, 'functions/api/index.js'), 'utf8')
const copy = (v) => v === undefined ? undefined : JSON.parse(JSON.stringify(v))
const digest = (md) => crypto.createHash('sha1').update(md).digest('hex')
const readGz = (rel) => JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(site, rel))).toString('utf8'))
function loadPinyin(dict = readGz('assets/pinyin-dict.json.gz')) {
  const ctx = { Promise, window: {} }
  vm.createContext(ctx)
  vm.runInContext(fs.readFileSync(path.join(site, 'assets/pinyin-match.js'), 'utf8'), ctx, { filename: 'assets/pinyin-match.js' })
  return ctx.window.starsidePyInit(dict)
}
function createBootSandbox({
  proto = 'https:',
  host = 'starside.work',
  pathname = '/index.html',
  cacheMap = new Map(),
  onOpenCache,
  fetch: fetchFn,
} = {}) {
  const bootCode = fs.readFileSync(path.join(site, 'assets/boot.js'), 'utf8')
  const fakeCache = {
    async match(u) { return cacheMap.get(u) || null },
    async put(u, res) { cacheMap.set(u, res) },
    async keys() { return Array.from(cacheMap.keys(), (url) => ({ url })) },
    async delete(k) { return cacheMap.delete(typeof k === 'string' ? k : k.url) },
  }
  const href = `${proto}//${host}${pathname}`
  const scripts = []
  const ctx = {
    URL, Blob, Response, TextDecoder, DecompressionStream, Promise, Uint8Array, Error, JSON,
    encodeURIComponent,
    location: { protocol: proto, hostname: host, href },
    document: {
      baseURI: href,
      createElement: () => ({}),
      head: { appendChild(el) { scripts.push(el) } },
    },
    caches: {
      async open(name) {
        if (onOpenCache) onOpenCache(name)
        return fakeCache
      },
    },
    async fetch(u, init) {
      if (fetchFn) return fetchFn(u, init)
      throw new Error('unexpected fetch: ' + u)
    },
    window: {},
  }
  vm.createContext(ctx)
  vm.runInContext(bootCode, ctx, { filename: 'assets/boot.js' })
  return { boot: ctx.window.starsideBoot, ctx, scripts, cacheMap }
}
const tests = []
function test(name, fn) { tests.push([name, fn]) }

function harness(seed = {}, hooks = {}) {
  const published = {}
  const store = Object.fromEntries(['counters', 'likes', 'subs', 'docs', 'recs', 'edits', 'editors']
    .map((name) => [name, new Map((seed[name] || []).map((r) => [r._id, copy(r)]))]))
  const calls = []
  const delays = []
  let serial = 0
  let boxSetTimeout = setTimeout
  let boxClearTimeout = clearTimeout
  if (hooks.fastTimers) {
    boxSetTimeout = (fn, ms, ...args) => {
      delays.push(ms)
      return setImmediate(() => fn(...args))
    }
    boxClearTimeout = (id) => clearImmediate(id)
  }
  function matches(row, query) {
    if (query.$or) return query.$or.some((branch) => matches(row, branch))
    return Object.entries(query).every(([key, value]) => {
      if (value && typeof value === 'object') {
        if (value.$exists !== undefined) return Object.hasOwn(row, key) === value.$exists
        if (value.$regex !== undefined) return new RegExp(value.$regex, value.$options || '').test(row[key])
        if (value.$in !== undefined) return value.$in.includes(row[key])
        assert.deepEqual(Object.keys(value), ['$ne'], 'unknown query operator')
        return row[key] !== value.$ne
      }
      return row[key] === value
    })
  }
  // shape 收住 limit 之外的几件：field 投影、skip 偏移、orderBy 排序。三件都在
  // @cloudbase/node-sdk 的 Query 上（types/db.d.ts），而 docs 那条路由用着 field，
  // 适配器没有它时那条路由一调即抛——它至今一条断言都没有，就是这么来的。
  function collection(name, state = store, tx = null, query = {},
                      shape = { limit: Infinity, skip: 0, field: null, order: null }) {
    assert.ok(store[name], 'unknown collection ' + name)
    const with_ = (patch) => collection(name, state, tx, query, { ...shape, ...patch })
    return {
      where(q) {
        assert.equal(tx, null, 'transaction queries must use doc, not where')
        return collection(name, state, tx, copy(q), shape)
      },
      limit(n) { return with_({ limit: n }) },
      skip(n) { return with_({ skip: n }) },
      orderBy(field, dir) { return with_({ order: [field, dir] }) },
      field(projection) { return with_({ field: copy(projection) }) },
      async get() {
        assert.equal(tx, null)
        calls.push({ op: 'query', name, query, limit: shape.limit, skip: shape.skip,
                     field: shape.field, order: shape.order })
        let rows = [...state[name].values()].filter((r) => matches(r, query))
        if (shape.order) {
          const [key, dir] = shape.order
          rows = rows.slice().sort((a, b) => {
            const x = a[key], y = b[key]
            return (x === y ? 0 : x < y ? -1 : 1) * (dir === 'desc' ? -1 : 1)
          })
        }
        const data = rows.slice(shape.skip, shape.skip + shape.limit).map(copy)
        // 包含式投影默认保留 _id；排除式投影要删掉字段，而不是留下 undefined。
        if (shape.field) {
          const include = Object.values(shape.field).some(Boolean)
          for (const row of data) {
            for (const key of Object.keys(row)) {
              if (shape.field[key] === false || (include && key !== '_id' && !shape.field[key])) delete row[key]
            }
          }
        }
        if (hooks.query) await hooks.query({ name, query, data, store })
        return { data }
      },
      async update(fields) {
        assert.equal(tx, null)
        calls.push({ op: 'queryUpdate', name, query, fields: copy(fields) })
        let updated = 0
        for (const row of state[name].values()) {
          if (matches(row, query)) { Object.assign(row, copy(fields)); updated++ }
        }
        return { updated }
      },
      async remove() {
        assert.equal(tx, null)
        calls.push({ op: 'queryRemove', name, query })
        let deleted = 0
        for (const [id, row] of Array.from(state[name].entries())) {
          if (matches(row, query)) { state[name].delete(id); deleted++ }
        }
        return { deleted }
      },
      async add(fields) {
        assert.equal(tx, null)
        const id = 'new-' + ++serial
        calls.push({ op: 'add', name, id })
        state[name].set(id, { ...copy(fields), _id: id })
        return { id }
      },
      doc(id) {
        assert.equal(typeof id, 'string')
        return {
          async get() {
            calls.push({ op: 'get', name, id, tx: !!tx })
            if (tx) tx.reads.add(name + '\0' + id)
            const row = copy(state[name].get(id))
            if (hooks.get) {
              const injected = await hooks.get({ name, id, tx, store })
              if (injected) return injected
            }
            return { data: tx ? row || null : row ? [row] : [] }
          },
          async update(fields) {
            assert.equal(Object.hasOwn(fields, 'data'), false, 'SDK update takes flat fields')
            calls.push({ op: 'update', name, id, tx: !!tx, fields: copy(fields) })
            if (hooks.update) {
              const injected = await hooks.update({ name, id, fields, tx, store })
              if (injected) return injected
            }
            const row = state[name].get(id)
            if (!row) return { updated: 0 }
            const applyPatch = (dst, src) => {
              for (const [k, v] of Object.entries(src)) {
                if (v && typeof v === 'object' && Object.hasOwn(v, '$inc')) {
                  dst[k] = (Number(dst[k]) || 0) + v.$inc
                } else if (v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).some((x) => x && typeof x === 'object' && Object.hasOwn(x, '$inc'))) {
                  if (!dst[k] || typeof dst[k] !== 'object') dst[k] = {}
                  applyPatch(dst[k], v)
                } else {
                  dst[k] = copy(v)
                }
              }
            }
            applyPatch(row, fields)
            if (tx) tx.writes.add(name + '\0' + id)
            return { updated: 1 }
          },
          async create(fields) {
            calls.push({ op: 'create', name, id, tx: !!tx, fields: copy(fields) })
            if (state[name].has(id)) return { code: 'DUPLICATE_KEY', message: 'duplicate key' }
            state[name].set(id, Object.assign({ _id: id }, copy(fields)))
            if (tx) tx.writes.add(name + '\0' + id)
            return { inserted: 1, ok: 1, id }
          },
          // set 整条替换，update 是合并——eds 建新编辑者走的是 set。
          async set(fields) {
            calls.push({ op: 'set', name, id, tx: !!tx, fields: copy(fields) })
            state[name].set(id, Object.assign({ _id: id }, copy(fields)))
            if (tx) tx.writes.add(name + '\0' + id)
            return { updated: 1 }
          },
          async remove() {
            calls.push({ op: 'remove', name, id, tx: !!tx })
            const had = state[name].delete(id)
            if (tx) tx.writes.add(name + '\0' + id)
            return { deleted: had ? 1 : 0 }
          }
        }
      }
    }
  }
  const db = {
    command: {
      neq: (v) => ({ $ne: v }), in: (v) => ({ $in: copy(v) }), inc: (v) => ({ $inc: v }),
      exists: (v) => ({ $exists: v }), or: (branches) => ({ $or: branches }),
    },
    RegExp: ({ regexp, options }) => ({ $regex: regexp, $options: options || '' }),
    collection,
    async runTransaction(fn, retries) {
      assert.equal(retries, 0, 'must never automatically replay an approval batch')
      const state = Object.fromEntries(Object.entries(store).map(([name, rows]) =>
        [name, new Map([...rows].map(([id, row]) => [id, copy(row)]))]))
      const baseline = Object.fromEntries(Object.entries(state).map(([name, rows]) =>
        [name, new Map([...rows].map(([id, row]) => [id, JSON.stringify(row)]))]))
      const tx = { reads: new Set(), writes: new Set() }
      calls.push({ op: 'begin' })
      try {
        const result = await fn({ collection: (name) => collection(name, state, tx) })
        for (const key of tx.reads) {
          const [name, id] = key.split('\0')
          if (JSON.stringify(store[name].get(id)) !== baseline[name].get(id)) {
            throw Object.assign(new Error('database conflict'), { code: 'DATABASE_TRANSACTION_CONFLICT' })
          }
        }
        if (hooks.commit) await hooks.commit({ store, state, tx })
        for (const key of tx.writes) {
          const [name, id] = key.split('\0')
          if (state[name].has(id)) store[name].set(id, copy(state[name].get(id)))
          else store[name].delete(id)
        }
        calls.push({ op: 'commit' })
        return result
      } catch (error) {
        calls.push({ op: 'rollback' })
        throw error
      }
    }
  }
  const sandbox = {
    exports: {}, Buffer, console, setTimeout: boxSetTimeout, clearTimeout: boxClearTimeout,
    process: { env: { ADMIN_TOKEN: 'isolated-quality-token', BUNGIE_API_KEY: 'test-bungie-key', ...hooks.env } },
    fetch(...args) {
      if (hooks.fetch) return hooks.fetch(...args)
      throw new Error('network prohibited')
    },
    require(name) {
      if (name === 'crypto') return crypto
      if (name === 'zlib') return zlib
      if (name === 'fs') return fs
      if (name === 'path') return path
      if (name === './dialect.js') return require(path.join(root, 'functions/api/dialect.js'))
      if (name === './source.js') return require(path.join(root, 'functions/api/source.js'))
      if (name === './rec-schema.json') return require(path.join(root, 'functions/api/rec-schema.json'))
      if (name === './eververse.js' || name === './xur.js' || name === './weekly.js' || name === './shop-common.js' || /^\.\/routes\/[\w-]+\.js$/.test(name)) {
        const modPath = path.join(root, 'functions/api', name.slice(2))
        const modCode = fs.readFileSync(modPath, 'utf8')
        const modBox = {
          module: { exports: {} }, exports: {}, Buffer, setTimeout: boxSetTimeout, clearTimeout: boxClearTimeout,
          Date: hooks.Date || Date,
          require: (n) => sandbox.require(n.startsWith('.') ? './' + path.posix.join(path.posix.dirname(name), n) : n),
          fetch: (...a) => sandbox.fetch(...a), process: sandbox.process, console, __dirname: path.join(root, 'functions/api')
        }
        vm.runInNewContext(modCode, modBox, { filename: 'functions/api/' + name.slice(2) })
        return modBox.module.exports
      }
      if (name === '@cloudbase/manager-node') {
        return function Manager() {
          this.hosting = {
            async uploadFiles({ files }) {
              if (hooks.upload) await hooks.upload(files)
              for (const f of files) published[f.cloudPath] = JSON.parse(fs.readFileSync(f.localPath, 'utf8'))
            }
          }
        }
      }
      assert.equal(name, '@cloudbase/node-sdk', 'unexpected module')
      return { init: () => ({ database: () => db }) }
    }
  }
  vm.runInNewContext(source + '\nexports.quality = { fingerprint, wc, LEVEL, canon };', sandbox, { filename: 'functions/api/index.js' })
  return {
    store, calls, published, delays,
    fingerprint: sandbox.exports.quality.fingerprint,
    canon: sandbox.exports.quality.canon,
    signIn: (token, lv, uid = 'u' + lv) => {
      store.editors.set(uid, { _id: uid, name: '测试' + lv, lv })
      sandbox.exports.quality.wc.set(token, { t: Date.now(), uid })
    },
    level: sandbox.exports.quality.LEVEL,
    async as(token, body) {
      const response = await sandbox.exports.main({ httpMethod: 'POST', body: JSON.stringify(body),
        headers: { authorization: 'Bearer ' + token } })
      return { status: response.statusCode, ...JSON.parse(response.body) }
    },
    snapshot: () => copy(Object.fromEntries(Object.entries(store).map(([name, rows]) => [name, [...rows.values()]]))),
    async request(body, authenticated = true) {
      const response = await sandbox.exports.main({ httpMethod: 'POST', body: JSON.stringify(body),
        headers: authenticated ? { authorization: 'Bearer isolated-quality-token' } : {} })
      return { status: response.statusCode, ...JSON.parse(response.body) }
    },
    main: (event) => sandbox.exports.main(event),
  }
}
function FULL_BUILD(name, note = '说明') {
  return [
    `# ${name}`, '',
    '推荐人：甲', '更新：2026.9.1', '场景：突袭', '分支：烈日', '强度：强力', '核心：星界夜鹰',
    '', '## 职业', '', '职业：猎人', '超能：', '星相：', '碎片：',
    '', '## 护甲', '', '异域护甲：星界夜鹰',
    '', '## 六维', '', '六维：生命 ~ ｜ 近战 ~ ｜ 手雷 ~ ｜ 超能 ~ ｜ 职业 ~ ｜ 武器 ~',
    '', '## 注解', '', note,
  ].join('\n')
}
const md = FULL_BUILD('配装', '旧文')
function submission(h, id, fields = {}) {
  return { _id: id, md, key: h.fingerprint(md), ok: 0, at: 'unchanged', season: 's29-测试', slug: 'a-hunter', ...fields }
}
function edit(id, blk, before, after, extra = {}) {
  return { _id: id, doc: 'docs/example', blk, cell: -1, before, after, ok: 0, by: id, ...extra }
}
function reviewSeed(text, rows) {
  return { docs: [{ _id: 'docs/example', md: text, hash: digest(text), by: 'original' }], edits: rows }
}
const jobs = (rows, ok = 1) => rows.map((e) => ({ id: e._id, ok, version: editVersion(e) }))
async function rejectedBatch(seed, body, error = 'conflict', hooks = {}) {
  const h = harness(seed, hooks)
  const before = h.snapshot()
  const result = await h.request({ a: 'emark', ...body })
  assert.equal(result.status, 400)
  assert.equal(result.error, error)
  assert.deepEqual(h.snapshot(), before, 'failed batch must preserve all documents and proposals')
  assert.equal(h.calls.some((c) => c.op === 'commit'), false)
  return h
}

function funcSource(file, name) {
  const text = fs.readFileSync(path.join(site, file), 'utf8')
  const head = new RegExp('^([ \\t]*)function ' + name + ' ?\\(', 'm').exec(text)
  assert.notEqual(head, null, `${file} 里找不到 ${name}()`)
  const line = text.slice(head.index).split('\n', 1)[0]
  if (line.trimEnd().endsWith('}')) return line
  const close = new RegExp('^' + (head[1] || '') + '\\}$', 'm')
  const rest = text.slice(head.index + head[0].length)
  const at = close.exec(rest)
  assert.notEqual(at, null, `${file} 的 ${name}() 没找到收尾`)
  return text.slice(head.index, head.index + head[0].length + at.index + at[0].length)
}
function tableRows() {
  const out = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.name.endsWith('.md')) {
        fs.readFileSync(full, 'utf8').split('\n').forEach((line, i) => {
          if (line.trimStart().startsWith('|')) out.push([path.relative(root, full), i + 1, line])
        })
      }
    }
  }
  walk(path.join(root, 'references'))
  return out
}
function runPythonJson(code) {
  const raw = execFileSync('python3', ['-c', code], {
    cwd: root,
    encoding: 'utf-8',
    maxBuffer: 64 * 1024 * 1024,
  })
  return JSON.parse(raw)
}
function finishEquiv(isMain, failures, failHeader, passMsg) {
  if (failures.length) {
    const msg = `${failHeader}:\n` + failures.slice(0, 10).map((f) => '  ' + f).join('\n')
    if (isMain) {
      console.error(msg)
      process.exit(1)
    }
    throw new Error(msg)
  }
  if (isMain) console.log(passMsg)
}
async function main() {
  let failures = 0
  for (const [name, fn] of tests) {
    try { await fn() }
    catch (error) { failures++; console.error('FAIL - ' + name); console.error(error.stack || error) }
  }
  console.log(`${tests.length - failures}/${tests.length} quality regressions passed (offline adapter; cloud integration not exercised)`)
  if (failures) process.exitCode = 1
}

module.exports = {
  assert, fs, path, vm, crypto, zlib, root, site, copy, digest,
  test, harness, md, FULL_BUILD, submission, edit, reviewSeed, jobs, rejectedBatch,
  funcSource, tableRows, readGz, loadPinyin, createBootSandbox, runPythonJson, finishEquiv, main,
}
