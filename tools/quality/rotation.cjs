'use strict'
const { ROTATION_SLOTS, ADA_SLOTS, XUR_SLOTS } = require('./rotation-slots.cjs')
const { assert, fs, path, vm, root, site, test, harness } = require('./harness.cjs')

const EN_TYPE = {
  武器皮肤: 'Weapon Ornament', 泰坦皮肤: 'Titan Ornament', 猎人皮肤: 'Hunter Ornament',
  术士皮肤: 'Warlock Ornament', 飞船: 'Ship', 载具: 'Vehicle',
  机灵外壳: 'Ghost Shell', 机灵投影: 'Ghost Projection', 终结技: 'Finisher',
  着色器: 'Shader', 传送效果: 'Transmat Effect',
}
const TIER_EN = { exotic: 'Exotic', rare: 'Rare' }
const TIER_ZH = { exotic: '异域', rare: '稀有' }
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

const okJson = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, async json() { return body } })
const bungieItemRes = (fields) => okJson({ Response: fields })
const xurVendorsRes = (saleItems = {}) => okJson({
  Response: {
    vendors: { data: { '2190858386': { vendorHash: 2190858386, enabled: true } } },
    sales: { data: { '2190858386': { saleItems } } }
  }
})

function makeEververseFeed(slots, opts = {}) {
  const cards = slots.map((s, idx) => {
    const base = {
      name: 'Item ' + s.hash,
      itemType: EN_TYPE[s.expectedType] || 'Emote',
      tier: TIER_EN[s.expectedTier] || 'Legendary',
      cost: opts.plainCost ? String(s.cost) : s.cost + (s.currency === 'silver' ? ' Silver' : ' Bright Dust'),
      market: s.currency,
      link: 'https://www.light.gg/db/items/' + s.hash + '/'
    }
    const item = opts.override ? { ...base, ...opts.override(s, idx) } : base
    return `<div data-ke-item="${JSON.stringify(item).replace(/"/g, '&quot;')}"></div>`
  }).join('')
  if (!opts.dateStr) return cards
  const [y, m, d] = opts.dateStr.split('-').map(Number)
  return `<div class="ke-current-inv">CURRENT INVENTORY: <strong>${MONTHS[m - 1]} ${d}, ${y}</strong></div>` + cards
}

const makeAdaHtml = (slots = ADA_SLOTS) =>
  `<section id="kwr-ada">${slots.map((s) => `<article class="kwr-shader" data-item-hash="${s.hash}"></article>`).join('')}</section>`

function mountRota(opts = {}) {
  const src = fs.readFileSync(path.join(site, 'assets/rota.js'), 'utf8')
    .replace('export default function init', 'function init')
  const stageListeners = {}
  const boxListeners = {}
  const cards = []
  const stage = {
    classes: new Set(),
    classList: {
      add(c) { stage.classes.add(c) },
      remove(c) { stage.classes.delete(c) },
    },
    appendChild(el) { cards.push(el) },
    setPointerCapture() {},
    addEventListener(type, fn) { stageListeners[type] = fn },
  }
  const box = {
    className: '',
    innerHTML: '',
    querySelector(sel) { return sel === '.rota-stage' ? stage : null },
    addEventListener(type, fn) { boxListeners[type] = fn },
  }
  const table = {
    dataset: { rota: '2026.1.7 1:00' },
    parentNode: { insertBefore() {} },
    querySelectorAll(sel) {
      if (sel === 'tbody tr') {
        return ['玻璃拱顶', '最后一愿', '深石地窖', '门徒誓约', '国王的陨落', '克洛塔的末日', '救赎的边缘', '救赎花园']
          .map((r, i) => ({ children: [{ textContent: String(i + 1) }, { textContent: r }, { textContent: '地牢' + (i + 1) }] }))
      }
      return sel === 'thead th' ? [{ textContent: '#' }, { textContent: '突袭' }, { textContent: '地牢' }] : []
    },
  }
  const ctx = {
    Date: opts.Date || Date, Math, Number, Object, Infinity,
    performance: { now: opts.now || (() => 0) },
    matchMedia: () => ({ matches: true }),
    requestAnimationFrame() {},
    document: {
      querySelectorAll: () => [],
      createElement(tag) {
        if (box.className === '') return box
        const classes = new Set()
        return {
          tag, className: '', innerHTML: '', hidden: false, style: {},
          classList: {
            toggle(c, on) { if (on) classes.add(c); else classes.delete(c) },
            has(c) { return classes.has(c) },
          },
          getBoundingClientRect: () => ({ left: 0, right: 720, top: 189, bottom: 329 }),
          remove() { const idx = cards.indexOf(this); if (idx >= 0) cards.splice(idx, 1) },
        }
      },
    },
  }
  vm.runInNewContext(src, ctx)
  ctx.init(table, { tuck() {} })
  return { src, cards, stage, stageListeners, boxListeners }
}

test('eververse: timer trigger syncs 26 validated items into counters/rotation and publishes rotation/eververse.json to static hosting', async () => {
  const { EVERVERSE_FEED_URL, ADA_FEED_URL } = require(path.join(root, 'functions/api/eververse.js'))
  const allSlots = [...ROTATION_SLOTS, ...ADA_SLOTS]
  const byHash = new Map(allSlots.map((s, i) => [String(s.hash), { s, i }]))
  const feedHtml = makeEververseFeed(ROTATION_SLOTS)
  const adaHtml = makeAdaHtml(ADA_SLOTS)
  const h = harness({}, {
    async fetch(url) {
      if (url === EVERVERSE_FEED_URL) return okJson({ content: { rendered: feedHtml } })
      if (url === ADA_FEED_URL) return okJson({ content: { rendered: adaHtml } })
      const m = /DestinyInventoryItemDefinition\/(\d+)\//.exec(url)
      assert.ok(m, 'unexpected url: ' + url)
      const entry = byHash.get(m[1])
      assert.ok(entry, 'unknown hash: ' + m[1])
      const { s, i } = entry
      return bungieItemRes({
        itemType: s.expectedType === '着色器' ? 29 : 19,
        itemTypeDisplayName: s.expectedType,
        displayProperties: {
          name: '测试商品' + (i + 1),
          icon: '/common/destiny2_content/icons/test_' + (i + 1) + '.jpg'
        },
        inventory: { tierTypeName: TIER_ZH[s.expectedTier] || '传说' },
        screenshot: !/机灵|动作|投影|着色器|传送|终结技/.test(s.expectedType) ? '/common/destiny2_content/screenshots/' + s.hash + '.jpg' : undefined
      })
    }
  })

  const timerRes = await h.main({ Type: 'Timer', TriggerName: 'eververse-daily-0103' })
  assert.equal(timerRes.ok, 1)
  assert.equal(timerRes.total, 26)
  assert.equal(timerRes.adaTotal, 6)

  h.signIn('lv2', 2)
  const adminSync = await h.as('lv2', { a: 'sync_rotation', slots: ROTATION_SLOTS })
  assert.equal(adminSync.ok, 1)
  assert.equal(adminSync.total, 26)
  assert.equal(adminSync.adaTotal, 6)
  h.signIn('lv1', 1)
  assert.equal((await h.as('lv1', { a: 'sync_rotation' })).error, 'no permission')

  assert.equal((await h.main({ httpMethod: 'GET', queryStringParameters: { a: 'rotation' } })).statusCode, 400)
  const body = h.published['destiny2-starside/rotation/eververse.json']
  assert.ok(body, '同步后发布到静态托管 rotation/eververse.json')
  assert.equal(body.total, 26)
  assert.equal(body.items.length, 26)
  assert.equal(typeof body.items[0].hash, 'string')
  assert.equal(body.items[0].vendorHash, undefined)
  assert.equal(body.items[0].isWide, undefined)
  assert.equal(body.items[0].name, '测试商品 1')
  assert.equal(body.items[0].icon, 'https://www.bungie.net/common/destiny2_content/icons/test_1.jpg')
  assert.equal(body.ada.total, 6)
  assert.equal(body.ada.items.length, 6)
  assert.equal(typeof body.ada.items[0].hash, 'string')
  assert.equal(body.ada.items[0].vendorHash, undefined)
  assert.equal(body.ada.items[0].isWide, undefined)
  assert.equal(body.ada.items[0].currency, 'glimmer')
  assert.equal(body.ada.items[0].cost, 10000)
  assert.equal(body._id, undefined)
})

test('eververse: Bungie 503 maintenance or subclass mismatch aborts sync without overwriting existing rotation doc', async () => {
  const { EVERVERSE_FEED_URL } = require(path.join(root, 'functions/api/eververse.js'))
  const feedHtml = makeEververseFeed(ROTATION_SLOTS, { plainCost: true })
  const existing = { _id: 'rotation', updatedAt: '2026-10-19T01:30:00Z', total: 26, items: [{ name: '旧有效数据' }] }
  const h503 = harness({ counters: [existing] }, {
    fastTimers: true,
    async fetch() { return okJson({}, 503) }
  })
  const res503 = await h503.main({ Type: 'Timer', TriggerName: 'eververse-daily-0130' })
  assert.equal(res503.ok, 0)
  assert.match(res503.error, /HTTP 503/)
  assert.deepEqual(h503.delays, [400, 800], '503 应按 400ms/800ms 退避重试 3 次')
  assert.deepEqual(h503.store.counters.get('rotation'), existing, '503 维护时不得覆盖已有有效数据')

  const hSub = harness({ counters: [existing] }, {
    async fetch(url) {
      if (url === EVERVERSE_FEED_URL) return okJson({ content: { rendered: feedHtml } })
      return bungieItemRes({
        itemType: 20,
        itemTypeDisplayName: '术士分支职业',
        displayProperties: { name: '破晓', icon: '/common/destiny2_content/icons/sub.jpg' },
        inventory: { tierTypeName: '传说' }
      })
    }
  })
  const resSub = await hSub.main({ Type: 'Timer', TriggerName: 'eververse-daily-0130' })
  assert.equal(resSub.ok, 0)
  assert.match(resSub.error, /分支职业/)
  assert.deepEqual(hSub.store.counters.get('rotation'), existing, '命中子职业时必须熔断，不得覆盖数据')

  const { ADA_FEED_URL } = require(path.join(root, 'functions/api/eververse.js'))
  const byHash = new Map(ROTATION_SLOTS.map((s, i) => [String(s.hash), { s, i }]))
  async function hAdaFailFetch(url) {
    if (url === EVERVERSE_FEED_URL) return okJson({ content: { rendered: feedHtml } })
    if (url === ADA_FEED_URL) return okJson({}, 503)
    const m = /DestinyInventoryItemDefinition\/(\d+)\//.exec(url)
    const { s, i } = byHash.get(m[1])
    return bungieItemRes({
      itemType: 19,
      itemTypeDisplayName: s.expectedType,
      displayProperties: { name: '商品' + (i + 1), icon: '/icons/t.jpg' },
      inventory: { tierTypeName: TIER_ZH[s.expectedTier] || '传说' }
    })
  }
  const hAdaFail = harness({}, { fastTimers: true, fetch: hAdaFailFetch })
  const resAdaFail = await hAdaFail.main({ Type: 'Timer', TriggerName: 'eververse-daily-0103' })
  assert.equal(resAdaFail.ok, 1, 'Ada feed 故障不阻断每日光尘商店更新')
  assert.equal(resAdaFail.total, 26)
  assert.equal(resAdaFail.adaTotal, 0)
  assert.match(resAdaFail.adaError, /HTTP 503/)
  assert.deepEqual(hAdaFail.delays, [400, 800], 'Ada feed 503 应按 400ms/800ms 退避重试')

  const hDeny = harness({}, {
    fastTimers: true,
    fetch: hAdaFailFetch,
    async upload() { throw new Error('AccessDenied') }
  })
  const resDeny = await hDeny.main({ Type: 'Timer', TriggerName: 'eververse-daily-0103' })
  assert.equal(resDeny.ok, 0)
  assert.match(resDeny.error, /AccessDenied/)
  assert.deepEqual(hDeny.delays, [400, 800])
})

test('eververse: universal armor ornaments, class finishers, and data-kdh-preview Ada-1 HTML sync cleanly', async () => {
  const { EVERVERSE_FEED_URL, ADA_FEED_URL } = require(path.join(root, 'functions/api/eververse.js'))
  const UNIV_TYPE = {
    泰坦皮肤: 'Titan Universal Ornament',
    猎人皮肤: 'Hunter Universal Ornament',
    术士皮肤: 'Warlock Universal Ornament',
    终结技: 'Titan Finisher',
  }
  const customFeed = makeEververseFeed(ROTATION_SLOTS, {
    override: (s, idx) => ({
      itemType: UNIV_TYPE[s.expectedType] || EN_TYPE[s.expectedType] || 'Emote',
      tier: idx >= 1 && idx <= 3 ? 'Legendary' : (TIER_EN[s.expectedTier] || 'Legendary'),
      category: idx >= 1 && idx <= 3 ? 'armor ornaments' : '',
    })
  })
  const adaHtml = `<section class="kwr-section" id="kwr-ada"><div class="kwr-shader-grid">${ADA_SLOTS.map((s) => {
    const preview = JSON.stringify({ hash: s.hash, name: 'Shader ' + s.hash, type: 'Shader', tier: 'Legendary' }).replace(/"/g, '&quot;')
    return `<article class="kwr-shader"><a class="kdh-preview-target" data-kdh-preview="${preview}" href="#kwr-ada"></a><a class="kdh-preview-target" data-kdh-preview="${preview}" href="#kwr-ada"></a></article>`
  }).join('')}</div></section>`
  const allSlots = [...ROTATION_SLOTS, ...ADA_SLOTS]
  const byHash = new Map(allSlots.map((s, i) => [String(s.hash), { s, i }]))
  const h = harness({}, {
    async fetch(url) {
      if (url === EVERVERSE_FEED_URL) return okJson({ content: { rendered: customFeed } })
      if (url === ADA_FEED_URL) return okJson({ content: { rendered: adaHtml } })
      const m = /DestinyInventoryItemDefinition\/(\d+)\//.exec(url)
      const { s, i } = byHash.get(m[1])
      const isUniv = i >= 1 && i <= 3
      const actualType = isUniv ? s.expectedType.replace('皮肤', '通用皮肤')
        : (s.expectedType === '终结技' ? '泰坦终结技' : s.expectedType)
      const tierTypeName = isUniv ? '传说' : (TIER_ZH[s.expectedTier] || '传说')
      return bungieItemRes({
        itemType: s.expectedType === '着色器' ? 29 : 19,
        itemTypeDisplayName: actualType,
        displayProperties: { name: '测试商品' + (i + 1), icon: '/common/destiny2_content/icons/test_' + (i + 1) + '.jpg' },
        inventory: { tierTypeName }
      })
    }
  })
  const res = await h.main({ Type: 'Timer', TriggerName: 'eververse-daily-0103' })
  assert.equal(res.ok, 1)
  assert.equal(res.total, 26)
  assert.equal(res.adaTotal, 6)
  const published = h.published['destiny2-starside/rotation/eververse.json']
  const mainItems = published.items.filter((it) => it.group === '主要光尘优惠')
  assert.equal(mainItems.length, 8)
  assert.deepEqual(mainItems.slice(0, 4).map((it) => it.type), ['武器皮肤', '泰坦通用皮肤', '猎人通用皮肤', '术士通用皮肤'])
  assert.equal(published.items.filter((it) => it.group === '其他光尘优惠').length, 10)
  assert.equal(published.ada.items.length, 6)
})

test('eververse: 7-day history, 4-week ada history, stale upstream detection, and idempotent retry', async () => {
  const { EVERVERSE_FEED_URL, ADA_FEED_URL,
    eververseWindow, weeklyCycleRange, slotsSignature, adaSignature } = require(path.join(root, 'functions/api/eververse.js'))
  const allSlots = [...ROTATION_SLOTS, ...ADA_SLOTS]
  const byHash = new Map(allSlots.map((s, i) => [String(s.hash), { s, i }]))

  const win = eververseWindow()
  const wk = weeklyCycleRange()
  const prevCycleStart = new Date(Date.parse(win.cycleStart) - 86400e3).toISOString().replace(/\.\d{3}Z$/, 'Z')
  const prevCycleDate = new Date(Date.parse(win.cycleStart) - 86400e3).toISOString().slice(0, 10)
  const altSlots = ROTATION_SLOTS.map((s, i) => (i === 0 ? { ...s, cost: s.cost + 100 } : s))
  const curSig = slotsSignature(ROTATION_SLOTS)
  const altSig = slotsSignature(altSlots)
  const curAdaSig = adaSignature(ADA_SLOTS)

  let feedMode = 'current'
  let bungieCalls = 0
  let adaCalls = 0
  const preHistory = Array.from({ length: 7 }, (_, i) => ({
    cycleStart: new Date(Date.parse(win.cycleStart) - (7 - i) * 86400e3).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    cycleDate: '2026-01-0' + (i + 1),
    sig: i === 6 ? altSig : ('old-sig-' + i),
    total: 26,
    updatedAt: '2026-01-01T17:03:00Z',
  }))
  const preAdaHistory = [
    ...Array.from({ length: 3 }, (_, i) => ({
      cycleStart: `2026-01-0${i + 1}T17:00:00Z`,
      sig: 'old-ada-' + i,
      total: 6,
      updatedAt: '2026-01-01T17:03:00Z',
    })),
    {
      cycleStart: wk.cycleStart,
      resetAt: wk.resetAt,
      sig: curAdaSig,
      items: ADA_SLOTS.map((s) => ({ hash: s.hash, name: '本周艾达着色器' })),
      updatedAt: '2026-11-12T17:03:00Z',
    },
  ]
  const h = harness({
    counters: [{
      _id: 'rotation',
      cycleStart: prevCycleStart,
      cycleDate: prevCycleDate,
      resetAt: win.cycleStart,
      updatedAt: '2026-11-13T17:03:00Z',
      total: 26,
      items: [{ name: '昨日有效商品', hash: 1 }],
      ada: { cycleStart: wk.cycleStart, resetAt: wk.resetAt, total: 6, error: '旧周期艾达抓取超时', items: ADA_SLOTS.map((s) => ({ hash: s.hash, name: '本周艾达着色器' })) },
      history: preHistory,
      adaHistory: preAdaHistory,
    }]
  }, {
    async fetch(url) {
      if (url === EVERVERSE_FEED_URL) {
        const html = feedMode === 'oldDate'
          ? makeEververseFeed(ROTATION_SLOTS, { dateStr: prevCycleDate })
          : feedMode === 'dupSig'
            ? makeEververseFeed(altSlots, { dateStr: win.cycleDate })
            : makeEververseFeed(ROTATION_SLOTS, { dateStr: win.cycleDate })
        return okJson({ content: { rendered: html } })
      }
      if (url === ADA_FEED_URL) {
        adaCalls++
        return okJson({ content: { rendered: makeAdaHtml(ADA_SLOTS) } })
      }
      bungieCalls++
      const m = /DestinyInventoryItemDefinition\/(\d+)\//.exec(url)
      const { s, i } = byHash.get(m[1])
      return bungieItemRes({
        itemType: s.expectedType === '着色器' ? 29 : 19,
        itemTypeDisplayName: s.expectedType,
        displayProperties: { name: '测试商品' + (i + 1), icon: '/common/destiny2_content/icons/test_' + (i + 1) + '.jpg' },
        inventory: { tierTypeName: TIER_ZH[s.expectedTier] || '传说' },
      })
    }
  })

  feedMode = 'oldDate'
  const oldDateRes = await h.main({ Type: 'Timer', TriggerName: 'eververse-daily-0103' })
  assert.equal(oldDateRes.ok, 0)
  assert.match(oldDateRes.error, /尚未刷新/)
  assert.equal(bungieCalls, 0)
  assert.equal(adaCalls, 0)
  const docAfterOld = h.store.counters.get('rotation')
  assert.equal(docAfterOld.items[0].name, '昨日有效商品')
  assert.equal(docAfterOld.stale.cycleStart, win.cycleStart)
  const pubAfterOld = h.published['destiny2-starside/rotation/eververse.json']
  assert.equal(pubAfterOld.items[0].name, '昨日有效商品')
  assert.equal(pubAfterOld.stale.cycleStart, win.cycleStart)
  assert.equal(pubAfterOld.history, undefined)
  assert.equal(pubAfterOld.adaHistory, undefined)
  h.signIn('lv2', 2)
  const meLite = await h.as('lv2', { a: 'me' })
  assert.equal(meLite.stale, undefined, '未带 stale 时不查商店陈旧态')
  const meStale = await h.as('lv2', { a: 'me', stale: 1 })
  assert.equal(meStale.stale.eververse.cycleStart, win.cycleStart)

  feedMode = 'dupSig'
  const dupRes = await h.main({ Type: 'Timer', TriggerName: 'eververse-daily-0110' })
  assert.equal(dupRes.ok, 0)
  assert.match(dupRes.error, /重复/)
  assert.equal(bungieCalls, 0)

  feedMode = 'current'
  const okRes = await h.main({ Type: 'Timer', TriggerName: 'eververse-daily-0103' })
  assert.equal(okRes.ok, 1)
  assert.equal(okRes.skipped, undefined)
  assert.equal(adaCalls, 1)
  assert.equal(bungieCalls, ROTATION_SLOTS.length, '本周艾达复用缓存，仅拉取光尘/银币槽位的 Bungie API')
  const docAfterOk = h.store.counters.get('rotation')
  assert.equal(docAfterOk.fresh, true)
  assert.equal(docAfterOk.stale, null)
  assert.equal(docAfterOk.ada.error, undefined)
  assert.equal(docAfterOk.sig, curSig)
  assert.equal(docAfterOk.history.length, 7)
  assert.equal(docAfterOk.history[0].sig, curSig)
  assert.equal(docAfterOk.adaHistory.length, 4)
  assert.equal(h.published['destiny2-starside/rotation/eververse.json'].history, undefined)
  assert.equal(h.published['destiny2-starside/rotation/eververse.json'].adaHistory, undefined)
  assert.equal(h.published['destiny2-starside/rotation/eververse.json'].stale, undefined)
  const meClean = await h.as('lv2', { a: 'me' })
  assert.equal(meClean.stale, undefined)

  const callsBeforeSkip = bungieCalls
  const skipRes = await h.main({ Type: 'Timer', TriggerName: 'eververse-daily-0110' })
  assert.equal(skipRes.ok, 1)
  assert.equal(skipRes.skipped, 1)
  assert.equal(bungieCalls, callsBeforeSkip)

  const forceRes = await h.as('lv2', { a: 'sync_rotation', force: true })
  assert.equal(forceRes.ok, 1)
  assert.equal(forceRes.skipped, undefined)
  assert.ok(bungieCalls > callsBeforeSkip)
})

test('xur: timer trigger xur-sat-0103 syncs weekly inventory via Bungie official API with recommended perks and publishes rotation/xur.json to static hosting', async () => {
  const { XUR_FEED_URL } = require(path.join(root, 'functions/api/xur.js'))
  const xurHtml = `<script id="kyber-xur-inline-data">\nwindow.KYBER_XUR_DATA = ${JSON.stringify({ slots: XUR_SLOTS, location: 'Bazaar, Tower' })};\n</script>`
  const h = harness({}, {
    async fetch(url) {
      if (url === XUR_FEED_URL) return okJson({ content: { rendered: xurHtml } })
      if (url.includes('/Destiny2/Vendors/')) {
        return xurVendorsRes({ '8': { vendorItemIndex: 8, itemHash: 2405271937, costs: [{ itemHash: 800069450, quantity: 41 }] } })
      }
      const m = /DestinyInventoryItemDefinition\/(\d+)\//.exec(url)
      assert.ok(m, 'unexpected url: ' + url)
      const hash = Number(m[1])
      const fixed = {
        800069450: { itemTypeDisplayName: '货币', displayProperties: { name: '奇异硬币', icon: '/icons/coin.jpg' }, inventory: { tierTypeName: '奇异' }, classType: 3 },
        2779821308: { itemTypeDisplayName: '斥候步枪', displayProperties: { name: '布瑞亚之爱', icon: '/icons/wpn.jpg' }, inventory: { tierTypeName: '传说' }, classType: 3 },
        2272927194: { itemTypeDisplayName: '特性', displayProperties: { name: '顺畅换弹', icon: '/icons/perk.jpg' }, inventory: { tierTypeName: '普通' }, classType: 3 },
      }
      return bungieItemRes(fixed[hash] || {
        itemTypeDisplayName: '头盔',
        displayProperties: { name: '测试物品' + hash, icon: '/icons/armor.jpg' },
        inventory: { tierTypeName: '异域' },
        classType: 0
      })
    }
  })

  const timerRes = await h.main({ Type: 'Timer', TriggerName: 'xur-sat-0103' })
  assert.equal(timerRes.ok, 1)
  assert.equal(timerRes.total, 47)

  h.signIn('lv2', 2)
  const adminSync = await h.as('lv2', { a: 'sync_xur' })
  assert.equal(adminSync.ok, 1)
  assert.equal(adminSync.total, 47)

  assert.equal((await h.main({ httpMethod: 'GET', queryStringParameters: { a: 'xur' } })).statusCode, 400)
  const body = h.published['destiny2-starside/rotation/xur.json']
  assert.ok(body, '同步后发布到静态托管 rotation/xur.json')
  assert.equal(body.total, 47)
  assert.equal(body.location, '高塔 · 集市')
  assert.equal(body.arrival, undefined)
  assert.equal(body.departure, undefined)
  assert.ok(body.cycleStart && body.resetAt)
  const wpn = body.items.find((x) => x.hash === '2779821308')
  assert.ok(wpn, 'legendary weapon present')
  assert.equal(wpn.vendorHash, undefined)
  assert.equal(wpn.n, undefined)
  assert.equal(wpn.ty, undefined)
  assert.equal(wpn.shot, undefined)
  assert.equal(wpn.sec, undefined)
  assert.equal(wpn.name, '布瑞亚之爱')
  assert.equal(wpn.type, '斥候步枪')
  assert.equal(wpn.group, '传说武器')
  const perkCol = wpn.cols.find((c) => c.lb === '特性1')
  assert.ok(perkCol, '特性1 column present')
  const recPerk = perkCol.ops.find((o) => o.h === 2272927194)
  assert.equal(recPerk.name, '顺畅换弹')
  assert.equal(recPerk.rec, 1, 'recommended perk carries rec=1 from xur-recs.json')

  const staleHtml = `<script id="kyber-xur-inline-data">\nwindow.KYBER_XUR_DATA = ${JSON.stringify({ slots: XUR_SLOTS, location: 'Bazaar, Tower', arrival: '2020-01-03T17:00:00Z' })};\n</script>`
  const hStale = harness({}, {
    async fetch(url) {
      if (url === XUR_FEED_URL) return okJson({ content: { rendered: staleHtml } })
      throw new Error('unexpected url: ' + url)
    }
  })
  const staleRes = await hStale.main({ Type: 'Timer', TriggerName: 'xur-sat-0103' })
  assert.equal(staleRes.ok, 0)
  assert.match(staleRes.error, /尚未刷新至本周周期/)

  const prevXur = JSON.parse(JSON.stringify(h.store.counters.get('xur')))
  prevXur.cycleStart = '2026-01-03T17:00:00Z'
  const hStalePrev = harness({ counters: [prevXur] }, {
    async fetch(url) {
      if (url === XUR_FEED_URL) return okJson({ content: { rendered: staleHtml } })
      if (url.includes('/Destiny2/Vendors/')) {
        return xurVendorsRes({ '8': { vendorItemIndex: 8, itemHash: 2405271937, costs: [{ itemHash: 800069450, quantity: 41 }] } })
      }
      const m = /DestinyInventoryItemDefinition\/(\d+)\//.exec(url)
      assert.ok(m, 'unexpected url: ' + url)
      return bungieItemRes({
        itemTypeDisplayName: '物品',
        displayProperties: { name: '测试' + m[1], icon: '/icons/x.jpg' },
        inventory: { tierTypeName: '传说' },
        classType: 3
      })
    }
  })
  const stalePrevRes = await hStalePrev.main({ Type: 'Timer', TriggerName: 'xur-sat-0103' })
  assert.equal(stalePrevRes.ok, 0)
  assert.match(stalePrevRes.error, /尚未刷新至本周周期/)
  assert.equal(hStalePrev.store.counters.get('xur').stale.attempts, 1)
  assert.match(hStalePrev.store.counters.get('xur').stale.reason, /尚未刷新至本周周期/)
  assert.ok(hStalePrev.published['destiny2-starside/rotation/xur.json'].stale.cycleStart)
  assert.equal(hStalePrev.published['destiny2-starside/rotation/xur.json'].stale.arrival, undefined)
  assert.match(hStalePrev.published['destiny2-starside/rotation/xur.json'].stale.reason, /尚未刷新至本周周期/)

  hStalePrev.signIn('lv2', 2)
  const forcedStaleRes = await hStalePrev.as('lv2', { a: 'sync_xur', force: true })
  assert.equal(forcedStaleRes.ok, 1)
  assert.equal(forcedStaleRes.cycleStart, '2020-01-03T17:00:00Z')
  assert.equal(forcedStaleRes.resetAt, '2020-01-07T17:00:00Z')
  assert.equal(hStalePrev.store.counters.get('xur').stale, null)
  assert.equal(hStalePrev.published['destiny2-starside/rotation/xur.json'].stale, undefined)
})

const xurWeek = { arrival: '2026-11-13T17:00:00Z', departure: '2026-11-17T17:00:00Z' }
const xurTimer = { Type: 'Timer', TriggerName: 'xur-sat-0103' }
const xurFile = 'destiny2-starside/rotation/xur.json'

function xurHooks(feed) {
  const { XUR_FEED_URL } = require(path.join(root, 'functions/api/xur.js'))
  return {
    Date: class Clock extends Date {
      static time = Date.parse('2026-11-13T17:03:00Z')
      static now() { return Clock.time }
      constructor(...args) { super(...(args.length ? args : [Clock.time])) }
    },
    async fetch(url) {
      if (url === XUR_FEED_URL) {
        return okJson({ content: { rendered: `<script>window.KYBER_XUR_DATA = ${JSON.stringify(feed)};</script>` } })
      }
      if (url.includes('/Destiny2/Vendors/')) return xurVendorsRes()
      const m = /DestinyInventoryItemDefinition\/(\d+)\//.exec(url)
      assert.ok(m, 'unexpected url: ' + url)
      return bungieItemRes({ displayProperties: { name: '物品' + m[1] }, itemTypeDisplayName: '手炮' })
    },
  }
}

test('xur: future arrivals are not published and a future fresh record cannot suppress a corrected retry', async () => {
  const { xurSignature } = require(path.join(root, 'functions/api/xur.js'))
  const feed = { ...xurWeek, slots: XUR_SLOTS.slice(0, 12), arrival: '2026-11-14T17:00:00Z' }
  const hooks = xurHooks(feed)
  const h = harness({}, hooks)
  const future = await h.main(xurTimer)
  assert.equal(future.ok, 0)
  assert.match(future.error, /cycleStart/)
  assert.equal(h.published[xurFile], undefined)
  assert.equal(h.store.counters.has('xur'), false)

  const entry = { cycleStart: feed.arrival, resetAt: feed.departure, sig: xurSignature(feed) }
  const poisoned = harness({ counters: [{ _id: 'xur', ...entry, fresh: true, history: [entry], items: [{ hash: '1' }] }] }, hooks)
  feed.arrival = xurWeek.arrival
  const retry = await poisoned.main(xurTimer)
  assert.equal(retry.ok, 1)
  assert.equal(retry.skipped, undefined)
  assert.equal(poisoned.published[xurFile].cycleStart, xurWeek.arrival)
  assert.deepEqual(poisoned.store.counters.get('xur').history.map((h) => h.cycleStart), [xurWeek.arrival])
})

test('xur: same-week correction replaces the short window but the next week still rejects a repeated inventory', async () => {
  const feed = { slots: XUR_SLOTS.slice(0, 12), arrival: xurWeek.arrival, departure: '2026-11-13T17:10:00Z' }
  const hooks = xurHooks(feed)
  const h = harness({}, hooks)
  assert.equal((await h.main(xurTimer)).ok, 1)
  hooks.Date.time = Date.parse('2026-11-13T18:03:00Z')
  feed.arrival = '2026-11-13T17:01:00Z'
  feed.departure = xurWeek.departure
  const corrected = await h.main(xurTimer)
  assert.equal(corrected.ok, 1, corrected.error)
  assert.equal(h.published[xurFile].cycleStart, feed.arrival)
  assert.equal(h.published[xurFile].resetAt, feed.departure)
  assert.deepEqual(h.store.counters.get('xur').history.map((x) => x.cycleStart), [feed.arrival])
  assert.equal((await h.main(xurTimer)).skipped, 1)

  hooks.Date.time = Date.parse('2026-11-20T17:03:00Z')
  feed.arrival = '2026-11-20T17:00:00Z'
  feed.departure = '2026-11-24T17:00:00Z'
  const duplicate = await h.main(xurTimer)
  assert.equal(duplicate.ok, 0)
  assert.match(duplicate.error, /重复/)
  assert.equal(h.published[xurFile].resetAt, xurWeek.departure)
})

test('xur: padded Kyber hashes preserve the catalog item, currency, active and reusable perks, and signature', async () => {
  const { xurSignature } = require(path.join(root, 'functions/api/xur.js'))
  const slots = (key) => [{
    hash: key(2779821308),
    costs: [{ hash: key(800069450), quantity: 17 }],
    sockets: [{ plugCategoryIdentifier: 'frames', plugHash: key(2272927194), reusablePlugs: [{ hash: key(3661387068) }] }],
  }, ...XUR_SLOTS.slice(0, 10)]
  const feed = { slots: slots((n) => ` ${n} `), arrival: '2026-11-06T17:00:00Z' }
  const h = harness({}, xurHooks(feed))
  h.signIn('lv2', 2)
  const result = await h.as('lv2', { a: 'sync_xur', kyber: feed })
  assert.equal(result.ok, 1, result.error)
  assert.equal(result.resetAt, '2026-11-10T17:00:00Z')
  const item = h.published[xurFile].items.find((it) => it.hash === '2779821308')
  assert.equal(item?.name, '物品 2779821308')
  assert.equal(item.cost.cur, '物品 800069450')
  assert.equal(item.cols[0].act, 2272927194)
  assert.deepEqual(item.cols[0].ops.map((p) => p.name), ['物品 2272927194', '物品 3661387068'])
  assert.equal(h.store.counters.get('xur').sig, xurSignature(slots(Number)))
})

test('xur: an expired departure cannot become fresh through an arrival fallback or block a valid retry', async () => {
  const { xurSignature } = require(path.join(root, 'functions/api/xur.js'))
  const wk = xurWeek
  const slots = XUR_SLOTS.slice(0, 12)
  const expired = '2020-01-07T17:00:00Z'
  const feed = { slots, arrival: 'bad-date', departure: expired }
  const hooks = xurHooks(feed)
  const h = harness({}, hooks)
  const timer = xurTimer
  const file = xurFile
  const result = await h.main(timer)
  assert.equal(result.ok, 0)
  assert.match(result.error, /resetAt/)
  assert.equal(h.published[file], undefined)
  assert.equal(h.store.counters.has('xur'), false)

  h.signIn('lv2', 2)
  const manual = await h.as('lv2', { a: 'sync_xur', kyber: feed })
  assert.match(manual.error, /resetAt/)
  assert.equal(h.published[file], undefined)

  // 旧版曾把倒置窗口写入 fresh 和 history，连相同签名的修正也不能跳过。
  const invalid = { cycleStart: wk.arrival, resetAt: expired, sig: xurSignature(feed) }
  const poisoned = harness({ counters: [{ _id: 'xur', ...invalid, fresh: true, history: [invalid], items: [{ hash: '1' }] }] }, hooks)
  feed.departure = wk.arrival
  const equal = await poisoned.main(timer)
  assert.equal(equal.ok, 0)
  assert.equal(poisoned.published[file].items[0].hash, '1')
  assert.equal(poisoned.published[file].stale.cycleStart, wk.arrival)

  feed.departure = wk.departure
  for (const run of [h, poisoned]) {
    const retry = await run.main({ Type: 'Timer', TriggerName: 'xur-sat-retry' })
    assert.equal(retry.ok, 1)
    assert.equal(retry.skipped, undefined)
    assert.equal(run.published[file].cycleStart, wk.arrival)
    assert.equal(run.published[file].resetAt, wk.departure)
    assert.equal(run.published[file].items.length, slots.length)
    assert.equal(run.store.counters.get('xur').stale, null)
    assert.equal((await run.main(timer)).skipped, 1)
  }
})

test('xur: 4-week history in counters/xur, idempotent retry, and duplicate signature rejection', async () => {
  const { XUR_FEED_URL, currentXurWindow, xurSignature } = require(path.join(root, 'functions/api/xur.js'))
  const wk = currentXurWindow()
  const altSlots = XUR_SLOTS.map((s, i) => (i === 0 ? { ...s, costs: [{ hash: 800069450, quantity: 999 }] } : s))
  assert.notEqual(
    xurSignature({ slots: altSlots, location: 'Bazaar, Tower' }),
    xurSignature({ slots: XUR_SLOTS, location: 'Bazaar, Tower' }),
    'xurSignature 必须感知 costs 变化'
  )
  const altPerkSlots = XUR_SLOTS.map((s) => (
    s.hash === 2779821308
      ? { ...s, sockets: [{ plugHash: 999999, reusablePlugs: [{ hash: 999999 }] }] }
      : s
  ))
  assert.notEqual(
    xurSignature({ slots: altPerkSlots, location: 'Bazaar, Tower' }),
    xurSignature({ slots: XUR_SLOTS, location: 'Bazaar, Tower' }),
    'xurSignature 必须感知 sockets Perk 变化'
  )
  const preHistory = Array.from({ length: 4 }, (_, i) => ({
    cycleStart: new Date(Date.parse(wk.cycleStart) - (4 - i) * 7 * 86400e3).toISOString(),
    sig: i === 3 ? xurSignature({ slots: altSlots, location: 'Bazaar, Tower' }) : ('old-xur-' + i),
    total: 47,
    updatedAt: '2026-01-01T17:03:00Z',
  }))

  let mode = 'dupSig'
  let bungieCalls = 0
  const h = harness({
    counters: [{
      _id: 'xur',
      cycleStart: '2026-01-04T17:00:00Z',
      resetAt: '2026-01-07T17:00:00Z',
      location: '高塔 · 集市',
      updatedAt: '2026-01-04T17:03:00Z',
      total: 47,
      items: [{ name: '上周有效物品', hash: '1' }],
      history: preHistory,
    }]
  }, {
    async fetch(url) {
      if (url === XUR_FEED_URL) {
        const payload = mode === 'dupSig'
          ? { slots: altSlots, location: 'Bazaar, Tower', arrival: wk.cycleStart }
          : { slots: XUR_SLOTS, location: 'Bazaar, Tower', arrival: wk.cycleStart }
        const html = `<script id="kyber-xur-inline-data">\nwindow.KYBER_XUR_DATA = ${JSON.stringify(payload)};\n</script>`
        return okJson({ content: { rendered: html } })
      }
      bungieCalls++
      if (url.includes('/Destiny2/Vendors/')) return xurVendorsRes()
      const m = /DestinyInventoryItemDefinition\/(\d+)\//.exec(url)
      assert.ok(m, 'unexpected url: ' + url)
      const hsh = Number(m[1])
      if (hsh === 2779821308) {
        return bungieItemRes({
          itemTypeDisplayName: '斥候步枪',
          displayProperties: { name: '测验步枪', icon: '/icons/ar.jpg' },
          inventory: { tierTypeName: '传说' },
          classType: 3
        })
      }
      return bungieItemRes({
        itemTypeDisplayName: '物品',
        displayProperties: { name: 'Xur物品_' + hsh, icon: '/icons/xur_' + hsh + '.jpg' },
        inventory: { tierTypeName: '异域' },
        classType: 3
      })
    }
  })

  const dupRes = await h.main({ Type: 'Timer', TriggerName: 'xur-sat-0103' })
  assert.equal(dupRes.ok, 0)
  assert.match(dupRes.error, /重复/)
  assert.equal(bungieCalls, 0)
  const docAfterDup = h.store.counters.get('xur')
  assert.equal(docAfterDup.items[0].name, '上周有效物品')
  assert.equal(docAfterDup.stale.cycleStart, wk.cycleStart)

  mode = 'fresh'
  const okRes = await h.main({ Type: 'Timer', TriggerName: 'xur-sat-retry' })
  assert.equal(okRes.ok, 1)
  assert.equal(okRes.skipped, undefined)
  assert.ok(bungieCalls > 0)
  const docAfterOk = h.store.counters.get('xur')
  assert.equal(docAfterOk.fresh, true)
  assert.equal(docAfterOk.stale, null)
  assert.equal(docAfterOk.history.length, 4)
  assert.equal(h.published['destiny2-starside/rotation/xur.json'].history, undefined)
  assert.equal(h.published['destiny2-starside/rotation/xur.json'].stale, undefined)

  const callsBeforeSkip = bungieCalls
  const skipRes = await h.main({ Type: 'Timer', TriggerName: 'xur-sat-retry' })
  assert.equal(skipRes.ok, 1)
  assert.equal(skipRes.skipped, 1)
  assert.equal(bungieCalls, callsBeforeSkip)
})

test('armor-rng: manifest plugSet alignment, 23-column bijection, and Cuirass empirical case', async () => {
  const ArmorRng = require(path.join(site, 'assets/armor-rng.js'))
  const plugSets = JSON.parse(fs.readFileSync(path.join(root, 'data/catalog/lookup/plug-sets.json'), 'utf8'))
  const invItems = JSON.parse(fs.readFileSync(path.join(root, 'data/catalog/items.json'), 'utf8'))

  const archPlugs = plugSets['1315181101']
  assert.equal(ArmorRng.ARCHETYPES.length, 12)
  assert.deepEqual(ArmorRng.ARCHETYPES.map((a) => a.hash), archPlugs)
  for (const a of ArmorRng.ARCHETYPES) {
    const item = invItems[String(a.hash)]
    assert.ok(item, 'missing archetype in data/catalog/items.json: ' + a.hash)
    assert.equal(a.name, item.i18n['zh-CN'].name)
    assert.equal(a.en, item.i18n.en.name)
    assert.equal(a.tert.length, 4)
    assert.ok(!a.tert.includes(a.pri) && !a.tert.includes(a.sec))
  }

  const tertPlugs = plugSets['445741600'].slice(-6)
  assert.deepEqual(ArmorRng.STATS.map((s) => s.hash), tertPlugs)

  for (let x = 1; x <= 23; x++) {
    const p = ArmorRng.xOfGhost(1, x)
    const c = ArmorRng.xOfGhost(12, x)
    assert.equal(ArmorRng.pcToX(p, c), x, `pcToX bijection failed at X=${x}`)
    const ys = ArmorRng.xToYList(x)
    assert.ok(ys.length >= 1 && ys.length <= 2)
    for (const y of ys) {
      assert.ok(ArmorRng.yToXList(y).includes(x), `yToXList(${y}) must include X=${x}`)
    }
  }

  assert.equal(ArmorRng.pcToX(4, 12), 15)
  assert.deepEqual(ArmorRng.xToYList(15), [8])
  assert.equal(ArmorRng.tMapOf(4, 3), 2)
  const expectedCuirass = [
    [1, 'Brawler', 'Grenade'],
    [2, 'Brawler', 'Grenade'],
    [3, 'Brawler', 'Grenade'],
    [4, 'Brawler', 'Grenade'],
    [5, 'Gunner', 'Super'],
    [6, 'Specialist', 'Grenade'],
    [7, 'Reaver', 'Health'],
    [8, 'Siegebreaker', 'Super'],
    [9, 'Demolitionist', 'Health'],
    [10, 'Skirmisher', 'Grenade'],
    [11, 'Powerhouse', 'Grenade'],
    [12, 'Colossus', 'Grenade']
  ]
  for (const [g, archEn, tertEn] of expectedCuirass) {
    const outArchId = ArmorRng.xOfGhost(g, 15)
    const roll = ArmorRng.rollOf(outArchId, 2)
    assert.equal(roll.arch.en, archEn, `Cuirass ghost=${g} archetype mismatch`)
    assert.equal(roll.tert.en, tertEn, `Cuirass ghost=${g} tertiary mismatch`)
  }

  const exactPrio = ArmorRng.filterCombosByPriority([1, 3, 4])
  assert.equal(exactPrio.filter((c) => c.exactOrder).length, 1)
  assert.equal(exactPrio[0].exactOrder, true)
  assert.equal(exactPrio[0].roll.arch.en, 'Gunner')
  assert.equal(exactPrio[0].roll.tert.en, 'Super')

  const swapPrio = ArmorRng.filterCombosByPriority([4, 1, 3])
  assert.equal(swapPrio.filter((c) => c.exactOrder).length, 0)
  assert.equal(swapPrio.length, 3)
  assert.deepEqual(swapPrio.map((c) => c.roll.arch.en), ['Powerhouse', 'Grenadier', 'Gunner'])

  const cuirassRes = ArmorRng.solveFromObservations([{ modId: 0, archId: 8, tertStat: 4 }, { modId: 1, archId: 4 }])
  const groups = ArmorRng.groupOutcomes(cuirassRes.candidates)
  assert.deepEqual(groups.map((g) => g.archId), [4, 5, 6, 7, 8, 9, 10, 11, 12])
  assert.ok(groups.every((g) => g.certain === true))

  const modMissEven = ArmorRng.solveFromObservations([{ modId: 11, archId: 2, tertStat: 1 }])
  assert.deepEqual(modMissEven.uniqueXs, [2])
  assert.equal(modMissEven.ambiguous, false)
  assert.deepEqual(modMissEven.candidates.map((c) => c.Y), [1, 2])
  const contraUnmod = ArmorRng.solveFromObservations([{ modId: 0, archId: 1 }, { modId: 0, archId: 2 }])
  assert.deepEqual(contraUnmod.candidates, [])
  assert.deepEqual(contraUnmod.uniqueXs, [])
  const multiTRes = ArmorRng.solveFromObservations([{ modId: 1, archId: 4 }])
  const multiTGroups = ArmorRng.groupOutcomes(multiTRes.candidates)
  assert.ok(multiTGroups.length > 0 && multiTGroups.every((g) => g.certain === false && g.tMap === 0 && g.tert === null))

  const vmSorted = ArmorRng.computeViewModel({ mod1: 0, pri1: 2, arch1: 8, tert1: 4, prio: [2, 3, 4] })
  assert.equal(vmSorted.verdict.hit, true)
  assert.equal(vmSorted.verdict.best.archId, 8)
  assert.equal(vmSorted.verdict.directHit, true)
  assert.equal(vmSorted.verdict.actText, '不插模组直接买')

  const vmSame = ArmorRng.computeViewModel({ mod1: 11, pri1: 1, arch1: 11, tert1: 3, prio: [1] })
  assert.equal(vmSame.isSameMod, true)
  assert.deepEqual(vmSame.displayGroups.map((g) => g.archId), [11])
  assert.equal(vmSame.verdict.best.archId, 11)

  const vmArch2 = ArmorRng.computeViewModel({ mod1: 11, pri1: 1, arch1: 11, tert1: 3, mod2: 1, arch2: 4, prio: [6, 2] })
  assert.equal(vmArch2.activeArch, 4)
  assert.equal(vmArch2.verdict.best.archId, 4)
  assert.equal(vmArch2.verdict.directHit, true)

  const vmAmbigBefore = ArmorRng.computeViewModel({ mod1: 0, pri1: 5, arch1: 6, tert1: 2, prio: [] })
  assert.equal(vmAmbigBefore.rec2.maxB, 2)
  assert.doesNotMatch(vmAmbigBefore.verifyLead, /100% 锁定/)
  const vmAmbigAfter = ArmorRng.computeViewModel({ mod1: 0, pri1: 5, arch1: 6, tert1: 2, mod2: 1, arch2: 1, prio: [] })
  assert.equal(vmAmbigAfter.res.uniqueXs.length, 2)
  assert.match(vmAmbigAfter.verifyLead, /收窄至 2 种可能/)

  const unreachableByX = ArmorRng.explainUnreachable([1, 4, 3], 2)
  assert.match(unreachableByX, /高能者/)
  assert.doesNotMatch(unreachableByX, /固定为 \+20 手雷/)
  const unreachableByT = ArmorRng.explainUnreachable([1, 4, 3], 1)
  assert.match(unreachableByT, /固定为 \+20 生命/)
  const rec2 = ArmorRng.recommendSecondMod([11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22], 11)
  assert.equal(rec2.modId, 1)
  assert.equal(rec2.maxB, 2)
})

test('rota: pointer drag tracks continuously and snaps with momentum on release', () => {
  let now = 1000
  const { src, cards, stage, stageListeners } = mountRota({ now: () => now })

  const midCard = () => cards.find((c) => c.classList.has('is-mid'))
  const initialMid = midCard()
  assert.ok(initialMid, '初始应有一张居中卡片')
  assert.match(initialMid.innerHTML, /class="rota-ico"/)
  assert.match(initialMid.innerHTML, /--bg:url\(/)

  const artMatch = src.match(/var ROTA_ART = (\{[\s\S]*?\});/)
  assert.ok(artMatch, 'rota.js 应定义 ROTA_ART')
  const artMap = vm.runInNewContext('(' + artMatch[1] + ')')
  for (const [name, [ico, bg]] of Object.entries(artMap)) {
    const icoPath = path.resolve(site, 'rotation', 'icons', ico + '.webp')
    const bgPath = path.resolve(site, 'rotation', bg)
    assert.ok(fs.existsSync(icoPath), `${name} 小图标不存在: ${icoPath}`)
    assert.ok(fs.existsSync(bgPath), `${name} 场景底图不存在: ${bgPath}`)
  }

  stageListeners.pointerdown({ button: 0, pointerId: 1, clientX: 360, clientY: 250 })
  now += 16
  stageListeners.pointermove({ pointerId: 1, clientX: 360, clientY: 240 })
  assert.equal(stage.classes.has('is-dragging'), true, '超过 5px 应进入拖拽态')
  now += 80
  stageListeners.pointermove({ pointerId: 1, clientX: 360, clientY: 100 })
  stageListeners.pointerup({ pointerId: 1, clientX: 360, clientY: 100 })
  assert.equal(stage.classes.has('is-dragging'), false, '松手后应退出拖拽态')
  const afterDragMid = midCard()
  assert.notEqual(afterDragMid.innerHTML, initialMid.innerHTML, '向上拖过一周距离后居中卡片应切换到下一周')
})

test('rota: week boundary and card dates stay UTC+8 regardless of local timezone', () => {
  const FIXED_NOW = Date.UTC(2026, 0, 13, 17, 5)
  function TzDate(ms) {
    const inner = new Date(ms)
    return {
      getUTCMonth: () => inner.getUTCMonth(),
      getUTCDate: () => inner.getUTCDate(),
      getMonth: () => new Date(ms - 5 * 3600e3).getUTCMonth(),
      getDate: () => new Date(ms - 5 * 3600e3).getUTCDate(),
    }
  }
  TzDate.UTC = Date.UTC
  TzDate.now = () => FIXED_NOW
  const { cards } = mountRota({ Date: TzDate })
  const nowCard = cards.find((c) => c.className.includes('is-now'))
  assert.ok(nowCard)
  assert.match(nowCard.innerHTML, /1 月 14 日 — 1 月 20 日/)
})

test('eververse & xur: adaError short-circuits Ada fetch, entities decode, and who surfaces auth errors', async () => {
  const { syncEververse, parseEververseHtml } = require(path.join(root, 'functions/api/eververse.js'))
  const html = `<div data-ke-item='{"link":"/items/1","market":"dust","cost":"1,500","tier":"Exotic","itemType":"Emote","name":"Test&#x27;s"}'></div>`.repeat(18)
  assert.equal(parseEververseHtml(html).slots.length, 18)

  let adaFetched = 0
  const prevFetch = global.fetch
  global.fetch = async (url) => {
    if (String(url).includes('235055')) { adaFetched++; throw new Error('must not fetch Ada') }
    return bungieItemRes({
      itemType: 19, itemTypeDisplayName: '动作',
      displayProperties: { name: '测验动作', icon: '/icons/a.jpg' },
      inventory: { tierTypeName: '异域' }
    })
  }
  try {
    const res = await syncEververse('k', [{ hash: 10, group: 'g', currency: 'dust', cost: 100, expectedTier: 'exotic', expectedType: '动作' }], null, {
      adaError: 'upstream blocked',
      now: '2026-04-10T18:00:00Z'
    })
    assert.equal(adaFetched, 0)
    assert.equal(res.ada.error, 'upstream blocked')
    assert.equal(res.ada.items.length, 0)
  } finally {
    global.fetch = prevFetch
  }

  const h = harness({}, { async fetch() { return okJson({}, 503) } })
  const authErr = await h.main({ body: JSON.stringify({ a: 'me' }), headers: { authorization: 'Bearer tok-503' } })
  assert.equal(JSON.parse(authErr.body).error, 'auth unavailable')
})

test('rotation hardening: Bungie HTTP-200 errors fail fast, empty tier falls back, hash/size/URL/arrival validated', async () => {
  const { fetchManifestItem, absUrl, getApiKey } = require(path.join(root, 'functions/api/shop-common.js'))
  const { cleanXur, collectHashes, currentXurWindow } = require(path.join(root, 'functions/api/xur.js'))

  // 1. fetchManifestItem rejects non-digit hash and Bungie ErrorCode != 1 / missing Response
  await assert.rejects(() => fetchManifestItem('../evil', 'k', 'ua', 'test'), /非法 hash/)
  const prevFetch = global.fetch
  try {
    global.fetch = async () => okJson({ ErrorCode: 5, Message: 'SystemDisabled' })
    await assert.rejects(() => fetchManifestItem('12345', 'k', 'ua', 'item'), /Error 5/)
    global.fetch = async () => okJson({ ErrorCode: 1 })
    await assert.rejects(() => fetchManifestItem('12345', 'k', 'ua', 'item'), /缺少 Response/)
  } finally {
    global.fetch = prevFetch
  }

  // 2. Xur Bungie Vendors HTTP-200 ErrorCode != 1 fails fast
  const hErr = harness({}, {
    async fetch(url) {
      if (url.includes('/Destiny2/Vendors/')) return okJson({ ErrorCode: 5, Message: 'Maintenance' })
      return okJson({ content: { rendered: `<script>window.KYBER_XUR_DATA = ${JSON.stringify({ slots: XUR_SLOTS, arrival: currentXurWindow().cycleStart })};</script>` } })
    },
  })
  const vendorErr = await hErr.main({ Type: 'Timer', TriggerName: 'xur-sat-0103' })
  assert.equal(vendorErr.ok, 0)
  assert.match(vendorErr.error, /Error 5/)

  // 3. absUrl drops non-Bungie URLs and strictCommon enforces /common/
  assert.equal(absUrl('https://evil.example/a.png'), '')
  assert.equal(absUrl('//evil.example/a.png'), '')
  assert.equal(absUrl('javascript:alert(1)'), '')
  assert.equal(absUrl('/common/../secret.png'), '')
  assert.equal(absUrl('/icons/a.png', { strictCommon: true }), '')
  assert.equal(absUrl('/common/destiny2_content/icons/a.jpg', { strictCommon: true }), 'https://www.bungie.net/common/destiny2_content/icons/a.jpg')
  assert.equal(absUrl('https://www.bungie.net/common/a.jpg', { strictCommon: true }), 'https://www.bungie.net/common/a.jpg')

  // 4. cleanXur: empty defMap tier falls back to TIER_ZH[src.tier] || '传说' and drops non-Bungie src URLs
  assert.throws(() => collectHashes([{ hash: '123/../456' }]), /非法 hash/)
  const cleaned = cleanXur(
    {
      arrival: 'not-a-valid-date',
      slots: [{
        hash: 1001,
        name: '测试金枪',
        subtype: '手炮',
        tier: 'Exotic',
        icon: 'https://evil.example/x.png',
        screenshot: '//evil.example/s.png',
        costs: [{ hash: 800069450, quantity: 23, icon: 'https://evil.example/c.png' }],
      }],
    },
    new Map([['1001', { name: '测试金枪', type: '手炮', tier: '', icon: '', screenshot: '', classType: -1 }]]),
    {}
  )
  assert.equal(cleaned.items[0].tier, '异域', 'Manifest tier 为空时应回退到 TIER_ZH[src.tier]')
  assert.equal(cleaned.items[0].icon, '', '非 Bungie CDN 的 src.icon 必须被丢弃')
  assert.equal(cleaned.items[0].screenshot, null, '非 Bungie CDN 的 src.screenshot 必须被丢弃')
  assert.equal(cleaned.items[0].cost.icon, '', '非 Bungie CDN 的 cost.icon 必须被丢弃')
  assert.equal(cleaned.cycleStart, currentXurWindow().cycleStart, '非法 arrival 必须回退到当前周期')
  assert.equal(cleaned.items[0].hash, '1001')

  // 5. sync_rotation & sync_xur reject injected hashes, oversized payloads, and tolerate malformed arrival
  const h = harness({}, {
    async fetch(url) {
      if (url.includes('/Destiny2/Vendors/')) return xurVendorsRes()
      const m = /DestinyInventoryItemDefinition\/(\d+)\//.exec(url)
      assert.ok(m, 'unexpected url: ' + url)
      return bungieItemRes({
        itemType: 19,
        itemTypeDisplayName: '物品',
        displayProperties: { name: '物品' + m[1], icon: '/common/destiny2_content/icons/a.jpg' },
        inventory: { tierTypeName: '' },
        classType: 3,
      })
    },
  })
  h.signIn('lv2', 2)
  assert.equal((await h.as('lv2', { a: 'sync_rotation', slots: [{ hash: '../bad' }] })).error, 'bad slots')
  assert.equal((await h.as('lv2', { a: 'sync_rotation', slots: Array.from({ length: 121 }, (_, i) => ({ hash: i + 1 })) })).error, 'bad slots')
  assert.equal((await h.as('lv2', { a: 'sync_rotation', adaSlots: [{ hash: 'abc' }] })).error, 'bad adaSlots')
  assert.equal((await h.as('lv2', { a: 'sync_xur', kyber: { slots: [{ hash: '1/2' }] } })).error, 'bad kyber')
  assert.equal((await h.as('lv2', { a: 'sync_xur', kyber: { slots: Array.from({ length: 121 }, (_, i) => ({ hash: i + 1 })) } })).error, 'bad kyber')
  for (const badKyber of [{ exoticArmor: 123 }, { strangeOffers: {} }, { slots: 'not-array' }]) {
    const r = await h.as('lv2', { a: 'sync_xur', kyber: badKyber })
    assert.equal(r.status, 400, `non-array group must return 400, got ${r.status}`)
    assert.equal(r.error, 'bad kyber')
  }

  const nullableSlots = XUR_SLOTS.slice(0, 12).map((s, i) => (
    i === 0
      ? { ...s, costs: null, sockets: null }
      : i === 1
        ? { ...s, costs: [{ hash: '', quantity: 1 }], sockets: [{ plugHash: '', plugCategoryIdentifier: 'barrels', reusablePlugs: null }] }
        : i === 2
          ? { ...s, sockets: [{ plugHash: 3661387068, plugCategoryIdentifier: 'barrels', reusablePlugs: [{ hash: '' }] }] }
          : s
  ))
  const nullableRes = await h.as('lv2', { a: 'sync_xur', kyber: { slots: nullableSlots } })
  assert.equal(nullableRes.ok, 1, '合法 Kyber 载荷中的 null costs/sockets/reusablePlugs 与空串 hash 不应被误拒')

  const badArrivalSync = await h.as('lv2', {
    a: 'sync_xur',
    kyber: { arrival: 'invalid-date', slots: XUR_SLOTS.slice(0, 12) },
  })
  assert.equal(badArrivalSync.ok, 1, '非法 arrival 不得触发 RangeError')
  assert.equal(badArrivalSync.cycleStart, currentXurWindow().cycleStart)
  assert.equal(h.published['destiny2-starside/rotation/xur.json'].items[0].tier, '传说', '缺失 tierTypeName 且无 src.tier 时应回退为传说而非基础')

  // 6. getApiKey checks repo root .env.local path cleanly when env var absent
  assert.equal(typeof getApiKey, 'function')
})

test('weekly: parser edge cases, stale/retry handling, modifier isolation, and shopStale', async () => {
  const { parseWeeklyHtml, weeklySignature, syncWeekly } = require(path.join(root, 'functions/api/weekly.js'))

  const trickyHtml = `
    <div data-reset-end="2026-12-22T17:00:00Z"></div>
    <section id='kwr-pantheon'><section>nested</section><article class="kwr-pantheon-card"><span>REPRISE</span><h4>Argos</h4></article><article class="kwr-pantheon-card"><span>ENCORE</span><h4>constructor</h4></article></SECTION>
    <section id="kwr-featured"><article data-activity-type="raid"><h4 class="extra kwr-master-rad-title">Vow of the Disciple</h4></article></section>
    <section id="kwr-alerts"><details><summary><small>GRANDMASTER</small><strong>The Sunless Cell &#99999999;</strong></summary><a data-kdh-preview='{"hash":189854537,"name":"The Slammer","type":"Sword","gearTier":5,"damageName":"Stasis","ammoName":"Heavy Ammo","rewardPool":"Grandmaster Bonus Focus","icon":"https://www.bungie.net/not-common/bad.png"}'></a></details></section>
    <section id="kwr-rewards"><a data-kdh-preview='{"hash":4049127142,"name":"Returned Memory","type":"Sidearm","gearTier":5,"damageName":"Solar","ammoName":"Special Ammo","rewardPool":"Zavala&#039;s Weekly Weapon","icon":"https://www.bungie.net/common/destiny2_content/icons/z.jpg"}'></a></section>
  `
  const parsed = parseWeeklyHtml(trickyHtml)
  assert.equal(parsed.pantheon.length, 2, 'nested <section>, single-quoted id, and uppercase </SECTION> must parse cleanly')
  assert.equal(parsed.pantheon[0].name, '行星核心·阿尔戈斯')
  assert.equal(parsed.pantheon[1].name, 'constructor', 'Object.prototype keys must not resolve to functions')
  assert.equal(parsed.featured.raids[0].name, '门徒誓约', 'multi-class raid title must match')
  assert.equal(parsed.alerts[0].weapons[0].icon, '', 'non-/common/ icon URL must be rejected')
  assert.equal(parsed.zavala.icon, 'https://www.bungie.net/common/destiny2_content/icons/z.jpg')
  assert.equal(weeklySignature(parsed).length, 40)

  await assert.rejects(() => syncWeekly('', { prefetchedFeed: parsed }), /missing BUNGIE_API_KEY/)

  const wkHtml = (resetEnd, boss) => `
    <div data-reset-end="${resetEnd}"></div>
    <section id="kwr-pantheon"><article class="kwr-pantheon-card"><span>REPRISE</span><h4>${boss}</h4></article></section>
    <section id="kwr-alerts"><details><summary><small>GRANDMASTER</small><strong>The Sunless Cell</strong></summary><a data-kdh-preview='{"hash":189854537,"name":"The Slammer","type":"Sword","gearTier":5,"damageName":"Stasis","ammoName":"Heavy Ammo","rewardPool":"Grandmaster Bonus Focus","icon":"https://www.bungie.net/common/destiny2_content/icons/s.jpg"}'></a></details></section>
  `
  const prevCycleStart = '2026-12-08T17:00:00Z'
  const prevResetAt = '2026-12-15T17:00:00Z'
  const curResetAt = '2026-12-22T17:00:00Z'
  const prevParsed = parseWeeklyHtml(wkHtml(prevResetAt, 'Argos'))
  const prevSig = weeklySignature(prevParsed)

  const fixedNow = Date.parse('2026-12-15T17:03:00Z')
  class FixedDate extends Date {
    constructor(...args) { super(...(args.length ? args : [fixedNow])) }
    static now() { return fixedNow }
  }

  let milStatus = 503
  let htmlNow = wkHtml(curResetAt, 'Argos')
  let itemCalls = 0
  const h = harness({
    counters: [{
      _id: 'weekly',
      cycleStart: prevCycleStart,
      resetAt: prevResetAt,
      fresh: true,
      sig: prevSig,
      pantheon: prevParsed.pantheon,
      alerts: prevParsed.alerts,
      modifiers: { surges: [{ hash: '1', name: '电弧激涌', icon: '' }], overcharges: [] },
      history: [{ cycleStart: prevCycleStart, resetAt: prevResetAt, sig: prevSig, updatedAt: '2026-12-09T00:00:00Z' }],
    }],
  }, {
    fastTimers: true,
    Date: FixedDate,
    async fetch(url) {
      if (url.includes('kyberscorner.com')) {
        return { ok: true, status: 200, async json() { return { content: { rendered: htmlNow } } } }
      }
      if (url.includes('/Destiny2/Milestones/')) {
        if (milStatus !== 200) return { ok: false, status: milStatus, async json() { return {} } }
        return { ok: true, status: 200, async json() { return { ErrorCode: 1, Response: { m1: { activities: [{ modifierHashes: [3196075844] }] } } } } }
      }
      if (url.includes('DestinyActivityModifierDefinition/3196075844')) {
        return { ok: true, status: 200, async json() { return { ErrorCode: 1, Response: { displayProperties: { name: '虚空激涌', icon: '/common/destiny2_content/icons/v.png' } } } } }
      }
      if (url.includes('DestinyInventoryItemDefinition/189854537')) {
        itemCalls += 1
        return bungieItemRes({
          itemTypeDisplayName: '刀剑',
          displayProperties: { name: '急锋', icon: '/common/destiny2_content/icons/s.jpg' },
        })
      }
      throw new Error('unexpected url: ' + url)
    },
  })

  const dupRes = await h.main({ Type: 'Timer', TriggerName: 'weekly-wed-0103' })
  assert.equal(dupRes.ok, 0, 'bumped resetAt with identical previous-week body must fail dupPrev')
  assert.equal(h.published['destiny2-starside/rotation/activities.json'].stale.attempts, 1)
  h.signIn('lv2', 2)
  const bootDup = await h.as('lv2', { a: 'boot' })
  assert.ok(bootDup.me.stale && bootDup.me.stale.weekly, 'shopStale must surface weekly stale state')

  htmlNow = wkHtml('2026-12-29T17:00:00Z', 'Calus')
  const futureRes = await h.main({ Type: 'Timer', TriggerName: 'weekly-wed-0103' })
  assert.equal(futureRes.ok, 0, 'future resetAt must be rejected')

  htmlNow = wkHtml(curResetAt, 'Calus')
  const modFail = await h.main({ Type: 'Timer', TriggerName: 'weekly-wed-0103' })
  assert.equal(modFail.ok, 1)
  assert.ok(modFail.modError, 'modifier error must be reported in response')
  assert.equal(h.store.counters.get('weekly').fresh, false, 'modifier failure must not mark weekly fresh')
  assert.equal(h.published['destiny2-starside/rotation/activities.json'].modifiers.error, undefined, 'error must not leak publicly')
  const bootMod = await h.as('lv2', { a: 'boot' })
  assert.ok(bootMod.me.stale && bootMod.me.stale.weeklyMod, 'shopStale must surface weeklyMod error')

  milStatus = 200
  itemCalls = 0
  const retryOk = await h.main({ Type: 'Timer', TriggerName: 'weekly-wed-retry' })
  assert.equal(retryOk.ok, 1)
  assert.equal(retryOk.skipped, undefined, 'retry must run after modifier failure')
  assert.equal(retryOk.surges, 1)
  assert.equal(itemCalls, 1)
  assert.equal(h.store.counters.get('weekly').fresh, true)
  assert.equal(h.published['destiny2-starside/rotation/activities.json'].featured, undefined, 'publicWeekly must omit featured')
  assert.equal(h.published['destiny2-starside/rotation/activities.json'].modifiers.surges[0].name, '虚空激涌')

  const skipOk = await h.main({ Type: 'Timer', TriggerName: 'weekly-wed-retry' })
  assert.equal(skipOk.skipped, 1)
})

test('S5 rotation: outages persist stale, shopStale checks overdue resetAt, armor Scheme A, and Xur stocks/grips merge', async () => {
  const { eververseWindow, weeklyCycleRange } = require(path.join(root, 'functions/api/eververse.js'))
  const { arrivalStaleReason, cleanXur, currentXurWindow } = require(path.join(root, 'functions/api/xur.js'))

  // 1. Scheme A armor normalization in xur.js
  const cleanedArmor = cleanXur(
    {
      arrival: '2026-11-13T17:00:00Z',
      slots: [
        { hash: 101, tier: 'Legendary', classType: 'Titan', subtype: '胸部护甲' },
        { hash: 102, tier: 'Legendary', classType: 'Hunter', subtype: '腿部护甲' },
        { hash: 103, tier: 'Legendary', classType: 'Warlock', subtype: '护臂' },
      ],
    },
    new Map([
      ['101', { name: '测试胸', type: '胸部护甲', tier: '传说', icon: '/common/a.jpg', screenshot: '', classType: 0 }],
      ['102', { name: '测试腿', type: '腿部护甲', tier: '传说', icon: '/common/b.jpg', screenshot: '', classType: 1 }],
      ['103', { name: '测试臂', type: '护臂', tier: '传说', icon: '/common/c.jpg', screenshot: '', classType: 2 }],
    ]),
    {}
  )
  assert.deepEqual(cleanedArmor.items.map((x) => x.type), ['胸甲', '腿甲', '臂铠'])
  assert.deepEqual(cleanedArmor.items.map((x) => x.group), ['传说护甲', '传说护甲', '传说护甲'])

  // 2. Outage (WP 503 & COS upload failure) persists stale in counters
  const evWin = eververseWindow()
  const wkWin = weeklyCycleRange()
  const hOutage = harness({
    counters: [
      { _id: 'rotation', cycleStart: evWin.cycleStart, resetAt: evWin.resetAt, items: [{ hash: '1', name: 'old' }] },
      { _id: 'weekly', cycleStart: wkWin.cycleStart, resetAt: wkWin.resetAt, items: [] },
    ],
  }, {
    fastTimers: true,
    async fetch() { return okJson({}, 503) },
  })
  const evFail = await hOutage.main({ Type: 'Timer', TriggerName: 'eververse-daily-0103' })
  assert.equal(evFail.ok, 0)
  assert.ok(hOutage.store.counters.get('rotation').stale, 'WP 503 must persist rotation stale')
  assert.match(hOutage.store.counters.get('rotation').stale.reason, /503/)
  const wkFail = await hOutage.main({ Type: 'Timer', TriggerName: 'weekly-wed-0103' })
  assert.equal(wkFail.ok, 0)
  assert.ok(hOutage.store.counters.get('weekly').stale, 'WP 503 must persist weekly stale')

  // COS upload error still writes counters/rotation.stale
  const { EVERVERSE_FEED_URL, ADA_FEED_URL } = require(path.join(root, 'functions/api/eververse.js'))
  const hCos = harness({
    counters: [{ _id: 'rotation', cycleStart: evWin.cycleStart, resetAt: evWin.resetAt, items: [{ hash: '1', name: 'old' }] }],
  }, {
    fastTimers: true,
    async upload() { throw new Error('COS down') },
    async fetch(url) {
      if (url === EVERVERSE_FEED_URL) return okJson({ content: { rendered: makeEververseFeed(ROTATION_SLOTS, { dateStr: evWin.cycleDate }) } })
      if (url === ADA_FEED_URL) return okJson({ content: { rendered: makeAdaHtml(ADA_SLOTS) } })
      const m = /DestinyInventoryItemDefinition\/(\d+)\//.exec(url)
      const s = [...ROTATION_SLOTS, ...ADA_SLOTS].find((x) => String(x.hash) === m[1])
      return bungieItemRes({
        itemType: s.expectedType === '着色器' ? 29 : 19,
        itemTypeDisplayName: s.expectedType,
        displayProperties: { name: 'T', icon: '/icons/t.jpg' },
        inventory: { tierTypeName: TIER_ZH[s.expectedTier] || '传说' },
      })
    },
  })
  const cosRes = await hCos.main({ Type: 'Timer', TriggerName: 'eververse-daily-0103' })
  assert.equal(cosRes.ok, 0)
  assert.match(cosRes.error, /COS down/)
  assert.ok(hCos.store.counters.get('rotation').stale, 'COS error must persist rotation stale')

  // 3. shopStale detects overdue resetAt inside active windows, without Wed-Fri Xur false alarm
  const friActive = Date.parse('2026-11-13T17:10:00Z')
  class FriClock extends Date {
    constructor(...args) { super(...(args.length ? args : [friActive])) }
    static now() { return friActive }
  }
  const hOverdue = harness({
    counters: [
      { _id: 'rotation', cycleStart: '2026-11-12T17:00:00Z', resetAt: '2026-11-13T17:00:00Z' },
      { _id: 'xur', cycleStart: '2026-11-06T17:00:00Z', resetAt: '2026-11-10T17:00:00Z' },
      { _id: 'weekly', cycleStart: '2026-11-03T17:00:00Z', resetAt: '2026-11-10T17:00:00Z' },
    ],
  }, { Date: FriClock })
  hOverdue.signIn('lv2', 2)
  const meOverdue = await hOverdue.as('lv2', { a: 'me', stale: 1 })
  const isoSecRe = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/
  assert.ok(meOverdue.stale.eververse, 'overdue eververse must alert')
  assert.match(meOverdue.stale.eververse.at, isoSecRe)
  assert.ok(meOverdue.stale.xur, 'missing current-window xur must alert')
  assert.match(meOverdue.stale.xur.at, isoSecRe)
  assert.ok(meOverdue.stale.weekly, 'overdue weekly must alert')
  assert.match(meOverdue.stale.weekly.at, isoSecRe)

  const friGrace = Date.parse('2026-11-13T17:02:00Z')
  class FriGraceClock extends Date {
    constructor(...args) { super(...(args.length ? args : [friGrace])) }
    static now() { return friGrace }
  }
  const hGrace = harness({
    counters: [
      { _id: 'rotation', cycleStart: '2026-11-12T17:00:00Z', resetAt: '2026-11-13T17:00:00Z' },
      { _id: 'xur', cycleStart: '2026-11-06T17:00:00Z', resetAt: '2026-11-10T17:00:00Z' },
      { _id: 'weekly', cycleStart: '2026-11-10T17:00:00Z', resetAt: '2026-11-17T17:00:00Z' },
    ],
  }, { Date: FriGraceClock })
  hGrace.signIn('lv2', 2)
  const meGrace = await hGrace.as('lv2', { a: 'me', stale: 1 })
  assert.ok(!meGrace.stale?.xur, 'Friday +2m grace window must not alert on last week xur')

  const hMissingReset = harness({
    counters: [
      { _id: 'xur', arrival: '2026-11-06T17:00:00Z', departure: '2026-11-10T17:00:00Z' },
    ],
  }, { Date: FriClock })
  hMissingReset.signIn('lv2', 2)
  const meMissingReset = await hMissingReset.as('lv2', { a: 'me', stale: 1 })
  assert.ok(meMissingReset.stale.xur, 'missing xur resetAt in active window must alert')
  assert.match(meMissingReset.stale.xur.at, isoSecRe)
  assert.ok(!meMissingReset.stale.xur.reason.includes('undefined'))

  assert.match(
    arrivalStaleReason(
      { cycleStart: '2026-11-06T17:00:00Z', resetAt: '2026-11-10T17:00:00Z' },
      { cycleStart: '2026-11-13T17:00:00Z', resetAt: '2026-11-17T17:00:00Z' },
      friActive
    ),
    /尚未刷新至本周周期/
  )

  const wedGone = Date.parse('2026-11-18T12:00:00Z')
  class WedClock extends Date {
    constructor(...args) { super(...(args.length ? args : [wedGone])) }
    static now() { return wedGone }
  }
  const hWed = harness({
    counters: [
      { _id: 'rotation', cycleStart: '2026-11-17T17:00:00Z', resetAt: '2026-11-18T17:00:00Z' },
      { _id: 'xur', cycleStart: '2026-11-13T17:00:00Z', resetAt: '2026-11-17T17:00:00Z' },
      { _id: 'weekly', cycleStart: '2026-11-17T17:00:00Z', resetAt: '2026-11-24T17:00:00Z' },
    ],
  }, { Date: WedClock })
  hWed.signIn('lv2', 2)
  const meWed = await hWed.as('lv2', { a: 'me', stale: 1 })
  assert.equal(meWed.stale, undefined, 'Wednesday after Xur departs must not false-alarm')

  // 4. eververse/app.js real consumer execution: unified xur.json, slotOrder, and 枪托/握把 merged into 起源特性
  const evApp = fs.readFileSync(path.join(site, 'eververse/app.js'), 'utf8')
  const evEls = new Map()
  const evEl = (id) => {
    if (!evEls.has(id)) {
      evEls.set(id, {
        id, innerHTML: '', textContent: '', title: '', hidden: false, dataset: {},
        attrs: {}, style: { width: '' },
        classList: { toggle() {}, add() {}, remove() {}, contains() { return false } },
        setAttribute(k, v) { this.attrs[k] = String(v) },
        getAttribute(k) { return this.attrs[k] ?? null },
        querySelector() { return null },
        querySelectorAll() { return [] },
        addEventListener() {},
      })
    }
    return evEls.get(id)
  }
  const evDoc = {
    readyState: 'complete',
    body: evEl('body'),
    head: { appendChild(el) { if (el && typeof el.onload === 'function') el.onload() } },
    createElement: (tag) => evEl(tag),
    getElementById: (id) => evEl(id),
    querySelector: (sel) => (sel === '.banner' ? evEl('banner') : null),
    querySelectorAll: () => [],
    addEventListener() {},
  }
  const evLs = new Map()
  const fixedNowMs = Date.parse('2026-11-14T12:00:00Z')
  class FixedDate extends Date {
    constructor(...args) { super(...(args.length ? args : [fixedNowMs])) }
    static now() { return fixedNowMs }
  }
  const evCtx = {
    console, Date: FixedDate, Math, Object, Array, String, Number, Boolean, RegExp, JSON, Promise, URL, Error,
    setInterval() { return 1 },
    localStorage: {
      getItem: (k) => (evLs.has(k) ? evLs.get(k) : null),
      setItem: (k, v) => evLs.set(k, String(v)),
      removeItem: (k) => evLs.delete(k),
    },
    location: { hash: '#xur', search: '', pathname: '/eververse/index.html' },
    history: { replaceState() {} },
    document: evDoc,
    fetch: async () => okJson({
      cycleStart: '2026-11-13T17:00:00Z',
      resetAt: '2026-11-17T17:00:00Z',
      updatedAt: '2026-11-13T17:05:00Z',
      location: '高塔集市',
      armorSetName: '测试护甲套',
      items: [
        {
          group: '传说武器', hash: '1001', name: '测试步枪', type: '自动步枪', tier: '传说', icon: 'https://www.bungie.net/i.jpg',
          cost: { n: 17 },
          cols: [
            { lb: '起源特性', ops: [{ name: '起源A', rec: 1 }] },
            { lb: '枪托', ops: [{ name: '枪托B', rec: 0 }] },
            { lb: '握把', ops: [{ name: '握把C', rec: 2 }] },
          ],
        },
        { group: '传说护甲', name: '胸甲件', type: '胸甲', cls: '泰坦', icon: 'https://www.bungie.net/a.jpg', cost: { n: 29 } },
        { group: '传说护甲', name: '腿甲件', type: '腿甲', cls: '泰坦', icon: 'https://www.bungie.net/b.jpg', cost: { n: 29 } },
        { group: '传说护甲', name: '臂铠件', type: '臂铠', cls: '泰坦', icon: 'https://www.bungie.net/c.jpg', cost: { n: 29 } },
        { group: '传说护甲', name: '头盔件', type: '头盔', cls: '泰坦', icon: 'https://www.bungie.net/d.jpg', cost: { n: 29 } },
      ],
    }),
  }
  evCtx.window = { ArmorRng: { mount: () => ({ setItemName() {} }) }, addEventListener() {} }
  vm.runInNewContext(evApp, evCtx)
  await new Promise((r) => setImmediate(r))
  await new Promise((r) => setImmediate(r))
  const xurHtml = evEl('xur-content').innerHTML
  assert.ok(xurHtml.includes('起源A') && xurHtml.includes('枪托B') && xurHtml.includes('握把C'), 'legendary weapon must render 起源特性/枪托/握把 merged')
  assert.ok(xurHtml.includes('测试护甲套') && evEl('xur-summary-vendor').textContent.includes('高塔集市'), 'unified xur.json metadata must render')
  const orderIdx = ['头盔件', '臂铠件', '胸甲件', '腿甲件'].map((n) => xurHtml.indexOf(n))
  assert.ok(orderIdx.every((i) => i >= 0) && orderIdx[0] < orderIdx[1] && orderIdx[1] < orderIdx[2] && orderIdx[2] < orderIdx[3], 'armor slots must render in 头盔/臂铠/胸甲/腿甲 order')
  assert.ok(evEl('ev-cycle-rule').textContent.includes('高塔集市'), 'status bar must render unified location')
  assert.ok(evEl('ev-cur-cycle').textContent.includes('11 月 14 日 01:00'), 'status bar must render unified cycleStart')
  assert.ok(evEl('ev-next-reset').textContent.includes('11 月 18 日 01:00'), 'status bar must render unified resetAt')
  assert.equal(typeof currentXurWindow().cycleStart, 'string')
})

test('rotation outer catch non-pollution, legacy counters/xur compat, and cleanXur unified window', async () => {
  const { cleanXur, currentXurWindow, xurSignature, XUR_FEED_URL } = require(path.join(root, 'functions/api/xur.js'))
  const { eververseWindow, weeklyCycleRange, EVERVERSE_FEED_URL, ADA_FEED_URL, slotsSignature, adaSignature } = require(path.join(root, 'functions/api/eververse.js'))
  const { WEEKLY_FEED_URL, weeklySignature } = require(path.join(root, 'functions/api/weekly.js'))

  // (e) cleanXur preserves unified cycleStart/resetAt instead of falling back to system clock
  const supplied = { cycleStart: '2026-01-02T17:00:00Z', resetAt: '2026-01-06T17:00:00Z', slots: [] }
  const cleaned = cleanXur(supplied, new Map(), {})
  assert.equal(cleaned.cycleStart, '2026-01-02T17:00:00Z')
  assert.equal(cleaned.resetAt, '2026-01-06T17:00:00Z')

  // (a) Xur outage during active Friday window persists stale to counters/xur and COS xur.json
  const friActive = Date.parse('2026-11-13T17:10:00Z')
  class FriClock extends Date {
    constructor(...args) { super(...(args.length ? args : [friActive])) }
    static now() { return friActive }
  }
  const hXurOutage = harness({
    counters: [{
      _id: 'xur', cycleStart: '2026-11-06T17:00:00Z', resetAt: '2026-11-10T17:00:00Z',
      items: [{ hash: '1', name: '旧货' }], total: 1, updatedAt: '2026-11-06T17:05:00Z',
    }],
  }, { Date: FriClock, fastTimers: true, async fetch() { return okJson({}, 503) } })
  const xurFail = await hXurOutage.main({ Type: 'Timer', TriggerName: 'xur-sat-0103' })
  assert.equal(xurFail.ok, 0)
  assert.ok(hXurOutage.store.counters.get('xur').stale, 'Friday Xur 503 must persist counters/xur.stale')
  assert.equal(hXurOutage.published['destiny2-starside/rotation/xur.json'].stale.cycleStart, '2026-11-13T17:00:00Z')

  // (b) Wed-Fri Xur manual force:true sync outage must NOT write false stale
  const wedGone = Date.parse('2026-11-18T12:00:00Z')
  class WedClock extends Date {
    constructor(...args) { super(...(args.length ? args : [wedGone])) }
    static now() { return wedGone }
  }
  const hWedForce = harness({
    counters: [{
      _id: 'xur', cycleStart: '2026-11-13T17:00:00Z', resetAt: '2026-11-17T17:00:00Z',
      fresh: false, items: [{ hash: '1', name: '上周末货' }], total: 1, updatedAt: '2026-11-13T17:05:00Z',
    }],
  }, { Date: WedClock, fastTimers: true, async fetch() { return okJson({}, 503) } })
  hWedForce.signIn('lv2', 2)
  const wedRes = await hWedForce.as('lv2', { a: 'sync_xur', force: true })
  assert.ok(wedRes.error, 'force sync 503 must still return error')
  assert.equal(hWedForce.store.counters.get('xur').stale, undefined, 'Wed-Fri manual sync must NOT write false stale')
  assert.equal(hWedForce.published['destiny2-starside/rotation/xur.json'], undefined)

  // (c) Already-fresh current-cycle 503 must NOT overwrite live fresh snapshot with stale
  const evWin = eververseWindow(new Date(friActive))
  const wkWin = weeklyCycleRange(new Date(friActive))
  const xurWin = currentXurWindow(new Date(friActive))
  const hFresh = harness({
    counters: [
      { _id: 'rotation', cycleStart: evWin.cycleStart, resetAt: evWin.resetAt, fresh: true, items: [{ hash: '1' }], total: 1, updatedAt: '2026-11-13T17:05:00Z' },
      { _id: 'xur', cycleStart: xurWin.cycleStart, resetAt: xurWin.resetAt, fresh: true, items: [{ hash: '2' }], total: 1, updatedAt: '2026-11-13T17:05:00Z' },
      { _id: 'weekly', cycleStart: wkWin.cycleStart, resetAt: wkWin.resetAt, fresh: true, modifiersError: null, items: [], updatedAt: '2026-11-10T17:05:00Z' },
    ],
  }, { Date: FriClock, fastTimers: true, async fetch() { return okJson({}, 503) } })
  hFresh.signIn('lv2', 2)
  assert.ok((await hFresh.as('lv2', { a: 'sync_rotation', force: true })).error)
  assert.ok((await hFresh.as('lv2', { a: 'sync_xur', force: true })).error)
  assert.ok((await hFresh.as('lv2', { a: 'sync_weekly', force: true })).error)
  assert.equal(hFresh.store.counters.get('rotation').stale, undefined, 'fresh rotation must not be polluted by 503')
  assert.equal(hFresh.store.counters.get('xur').stale, undefined, 'fresh xur must not be polluted by 503')
  assert.equal(hFresh.store.counters.get('weekly').stale, undefined, 'fresh weekly must not be polluted by 503')
  assert.equal(hFresh.published['destiny2-starside/rotation/eververse.json'], undefined)
  assert.equal(hFresh.published['destiny2-starside/rotation/xur.json'], undefined)
  assert.equal(hFresh.published['destiny2-starside/rotation/activities.json'], undefined)

  // (d) Legacy counters/xur (arrival/departure without cycleStart):
  //   (d1) Friday outage still persists stale instead of returning early
  const hLegacyOutage = harness({
    counters: [{
      _id: 'xur', arrival: '2026-11-06T17:00:00Z', departure: '2026-11-10T17:00:00Z',
      items: [{ hash: '1', name: '旧格式' }], total: 1,
    }],
  }, { Date: FriClock, fastTimers: true, async fetch() { return okJson({}, 503) } })
  const legFail = await hLegacyOutage.main({ Type: 'Timer', TriggerName: 'xur-sat-0103' })
  assert.equal(legFail.ok, 0)
  assert.ok(hLegacyOutage.store.counters.get('xur').stale, 'legacy counters/xur must still persist stale on Friday outage')

  //   (d2) Legacy history entry with arrival only (no cycleStart) does not trigger false dupSig
  const legFeed = { slots: XUR_SLOTS, location: 'Bazaar, Tower', arrival: '2026-11-13T17:00:00Z', departure: '2026-11-17T17:00:00Z' }
  const legSig = xurSignature(legFeed)
  const hLegacyHist = harness({
    counters: [{
      _id: 'xur', arrival: '2026-11-13T17:00:00Z', departure: '2026-11-17T17:00:00Z',
      items: [{ hash: '1', name: '同周旧格式' }], total: 1,
      history: [{ arrival: '2026-11-13T17:00:00Z', sig: legSig }],
    }],
  }, {
    Date: FriClock,
    fastTimers: true,
    async fetch(url) {
      if (url === XUR_FEED_URL) {
        return okJson({ content: { rendered: `<script>window.KYBER_XUR_DATA = ${JSON.stringify(legFeed)};</script>` } })
      }
      if (url.includes('DestinyInventoryItemDefinition')) {
        return bungieItemRes({
          itemType: 2, itemTypeDisplayName: '腿甲', classType: 1,
          displayProperties: { name: '测试护甲', icon: '/icons/a.jpg' },
          inventory: { tierTypeName: '异域' },
        })
      }
      return xurVendorsRes()
    },
  })
  const legRes = await hLegacyHist.main({ Type: 'Timer', TriggerName: 'xur-sat-0103' })
  assert.equal(legRes.ok, 1, 'legacy history arrival must not trigger false dupSig')
  assert.ok(!hLegacyHist.store.counters.get('xur').stale)
  assert.ok(EVERVERSE_FEED_URL && ADA_FEED_URL && WEEKLY_FEED_URL && slotsSignature && adaSignature && weeklySignature)
})
