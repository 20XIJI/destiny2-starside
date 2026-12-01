'use strict'
const { execFileSync } = require('child_process')
const { assert, fs, path, zlib, root, site, test } = require('./harness.cjs')

const dimImport = require(path.join(site, 'builds/new/form.js'))
const source = require(path.join(site, 'builds/source.js'))

function loadVocab() {
  const gz = fs.readFileSync(path.join(site, 'builds/vocab.json.gz'))
  return JSON.parse(zlib.gunzipSync(gz).toString('utf8'))
}

function realDimLoadoutFromPython() {
  const py = `
import glob, json, os, sys
sys.path.insert(0, os.path.join(${JSON.stringify(root)}, 'tools'))
import dim, resolve

resolve.shared()
picked = None
for p in sorted(glob.glob(os.path.join(${JSON.stringify(root)}, 'references/builds/*/*.json'))):
    with open(p, encoding='utf-8') as f:
        doc = json.load(f)
    secs = doc.get('节') or {}
    if not isinstance(secs, dict):
        continue
    cls_raw = (secs.get('职业') or {}).get('职业')
    cls = cls_raw.get('名字') if isinstance(cls_raw, dict) else cls_raw
    branch = doc.get('分支')
    art = secs.get('神器') or {}
    if not cls or not branch or not art.get('神器'):
        continue
    try:
        lo = dim.loadout(doc, 'https://starside.work/builds/')
    except SystemExit:
        continue
    if lo and lo.get('equipped') and (lo.get('parameters') or {}).get('mods'):
        picked = {
            'path': os.path.relpath(p, ${JSON.stringify(root)}),
            'title': doc.get('标题') or '',
            'cls': cls,
            'branch': branch,
            'loadout': lo,
        }
        break
assert picked is not None, 'no build with artifact and mods found'
sys.stdout.write(json.dumps(picked, ensure_ascii=False))
`
  const out = execFileSync('python3', ['-c', py], { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
  return JSON.parse(out)
}

function fieldOf(md, key) {
  const m = md.match(new RegExp('^' + key + '：(.*)$', 'm'))
  return m ? m[1].trim() : ''
}

test('builds-dim: dim.py::loadout -> dimToMd -> source.js round-trip', () => {
  const V = loadVocab()
  const { title, cls, branch, loadout } = realDimLoadoutFromPython()

  // parseDimInput handles DIM URL, dim.gg share URL, raw JSON, and malformed JSON
  const url = 'https://app.destinyitemmanager.com/loadouts?loadout=' + encodeURIComponent(JSON.stringify(loadout))
  const parsedUrl = dimImport.parseDimInput(url)
  assert.equal(parsedUrl.kind, 'json')
  assert.equal(parsedUrl.loadout.name, loadout.name)
  assert.deepEqual(dimImport.parseDimInput('https://dim.gg/abc1234/Equipped'), { kind: 'share', id: 'abc1234' })
  assert.equal(dimImport.parseDimInput('{bad json').kind, 'error')
  assert.equal(dimImport.parseDimInput('https://app.destinyitemmanager.com/loadouts').kind, 'error')

  // dimToMd -> source.js round-trip
  const { md, skip } = dimImport.dimToMd(loadout, V)
  assert.deepEqual(skip, [], `real build round-trip should have no skipped items, got: ${skip.join(', ')}`)
  const sum = source.summary(md)
  const hd = source.head(md)
  assert.equal(sum.name, title.trim())
  assert.equal(sum.cls, cls)
  assert.equal(sum.branch, branch)
  assert.equal(hd['分支'], branch)
  assert.ok(fieldOf(md, '超能'), '超能 should survive round-trip')
  assert.ok(fieldOf(md, '星相'), '星相 should survive round-trip')
  assert.ok(fieldOf(md, '碎片'), '碎片 should survive round-trip')
  assert.ok(fieldOf(md, '神器'), '神器 should survive round-trip')
})

test('builds-dim: 4-piece armor set expansion and params.mods overflow/unknown skip', () => {
  const V = loadVocab()
  const setRow = (V.lists[V.slots['套装']] || []).find((r) => typeof r[7] === 'string' && r[7].startsWith('set:'))
  assert.ok(setRow, 'vocab must contain at least one set: armor set entry')
  const setHash = setRow[7].slice(4)

  const sep = V.sep
  const helmetMods = (V.lists[V.slots['护甲模组']] || []).filter(
    (r) => String(r[1] || '').split(sep)[0].trim() === '头盔' && r[7]
  )
  assert.ok(helmetMods.length >= 4, 'vocab must contain at least 4 helmet mods')

  const loadout = {
    name: '套装与模组边界测试',
    classType: 1,
    equipped: [],
    parameters: {
      setBonuses: { [setHash]: 4 },
      mods: [
        Number(helmetMods[0][7]),
        Number(helmetMods[1][7]),
        Number(helmetMods[2][7]),
        Number(helmetMods[3][7]),
        9999999999,
      ],
    },
  }
  const { md, skip } = dimImport.dimToMd(loadout, V)
  assert.equal(source.summary(md).name, '套装与模组边界测试')
  const setField = fieldOf(md, '套装')
  assert.ok(setField.includes('4 件') && setField.includes('2 件'), `4-piece set must expand to 4 件 and 2 件, got: ${setField}`)
  const headMods = fieldOf(md, '头盔').split('、').filter(Boolean)
  assert.equal(headMods.length, 3, 'helmet mods must cap at 3')
  assert.ok(skip.some((s) => s.includes('超出 3 格上限')), `4th helmet mod must be recorded in skip, got: ${JSON.stringify(skip)}`)
  assert.ok(skip.includes('护甲模组 #9999999999'), `unknown mod hash must be recorded in skip, got: ${JSON.stringify(skip)}`)

  // D.piece fallback when setBonuses is absent
  const pieceMap = (V.dim && V.dim.piece) || {}
  const pieceHashes = Object.entries(pieceMap).filter(([, sh]) => sh === setHash).map(([ph]) => Number(ph))
  if (pieceHashes.length >= 4) {
    const byPiece = dimImport.dimToMd({
      name: '按件计数测试',
      classType: 1,
      equipped: pieceHashes.slice(0, 4).map((hash) => ({ hash })),
      parameters: {},
    }, V)
    const byPieceSet = fieldOf(byPiece.md, '套装')
    assert.ok(byPieceSet.includes('4 件') && byPieceSet.includes('2 件'), 'piece fallback must expand 4 pieces to 4 件 and 2 件')
  }
})

test('builds-dim: malformed stat paste input is safely rejected via allowlist map without throwing', () => {
  const formSrc = fs.readFileSync(path.join(site, 'builds/new/form.js'), 'utf8')
  assert.ok(
    formSrc.includes('Object.prototype.hasOwnProperty.call(statCells, m[1])'),
    'form.js must look up stat cells via allowlist map instead of CSS attribute selector interpolation'
  )
  assert.doesNotMatch(
    formSrc,
    /querySelector\([^)]*data-stat="\s*\+\s*m\[1\]/,
    'form.js must never interpolate untrusted pasted stat names into querySelector'
  )

  const statCells = Object.create(null)
  const STATS = ['生命', '近战', '手雷', '超能', '职业', '武器']
  for (const name of STATS) {
    statCells[name] = { dataset: { stat: name, mode: '~', a: '', b: '' } }
  }
  const clampStat = (raw) => {
    const n = parseInt(String(raw || '').trim(), 10)
    return Number.isNaN(n) ? '' : String(Math.max(0, Math.min(200, n)))
  }
  const skip = []
  const pasted = '手雷"] 100+ ｜ __proto__ 200 ｜ 手雷 abc ｜ 手雷 100+ ｜ 武器 150～200'
  for (const seg of pasted.split('｜').map((x) => x.trim()).filter(Boolean)) {
    const m = /^(\S+)\s*(.*)$/.exec(seg)
    const cell = m && Object.prototype.hasOwnProperty.call(statCells, m[1]) ? statCells[m[1]] : null
    if (!cell) { skip.push('六维：' + seg); continue }
    const v = (m[2] || '~').trim()
    let hit
    if (v === '~' || v === '') cell.dataset.mode = '~'
    else if ((hit = /^(\d+)\+$/.exec(v))) { cell.dataset.mode = '+'; cell.dataset.a = clampStat(hit[1]) }
    else if ((hit = /^(\d+)\s*[～~-]\s*(\d+)$/.exec(v))) {
      cell.dataset.mode = '-'
      cell.dataset.a = clampStat(hit[1])
      cell.dataset.b = clampStat(hit[2])
    } else if ((hit = /^(\d+)$/.exec(v))) { cell.dataset.mode = '='; cell.dataset.a = clampStat(hit[1]) }
    else { skip.push('六维：' + seg) }
  }
  assert.equal(statCells['手雷'].dataset.mode, '+')
  assert.equal(statCells['手雷'].dataset.a, '100')
  assert.equal(statCells['武器'].dataset.mode, '-')
  assert.equal(statCells['武器'].dataset.a, '150')
  assert.equal(statCells['武器'].dataset.b, '200')
  assert.deepEqual(skip, ['六维：手雷"] 100+', '六维：__proto__ 200', '六维：手雷 abc'])
})
