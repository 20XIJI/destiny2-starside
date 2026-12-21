#!/usr/bin/env node
'use strict'

const crypto = require('crypto')
const {
  BUNGIE_API_ROOT, HASH_RE, getApiKey, fetchWithRetry, formatName,
  absUrl, isoSec, fetchWpHtml, assertBungieResponse, fetchManifestItem
} = require('./shop-common.js')

const WEEKLY_FEED_URL = 'https://public-api.wordpress.com/wp/v2/sites/kyberscorner.com/pages/235055?_fields=modified,content'
const UA = 'StarsideCloudWeekly/1.0'
const MS_WEEK = 7 * 86400e3
const BATCH = 4
const MAX_MODIFIER_HASHES = 120

function dict(entries) {
  return Object.assign(Object.create(null), entries)
}

const ACTIVITY_ZH = dict({
  'Last Wish': '最后一愿',
  'Garden of Salvation': '救赎花园',
  'Deep Stone Crypt': '深岩墓室',
  'Vault of Glass': '玻璃拱顶',
  'Vow of the Disciple': '门徒誓约',
  "King's Fall": '国王的陨落',
  'Root of Nightmares': '梦魇根源',
  "Crota's End": '克洛塔的末日',
  "Salvation's Edge": '救赎的边缘',
  'The Desert Perpetual': '永恒沙漠',
  'Shattered Throne': '破碎王座',
  'Pit of Heresy': '异端深渊',
  'Prophecy': '预言',
  'Grasp of Avarice': '贪婪之握',
  'Duality': '二象性',
  'Spire of the Watcher': '守望者尖塔',
  'Ghosts of the Deep': '深渊机灵',
  "Warlord's Ruin": '战争领主的废墟',
  "Vesper's Host": '晚星之主',
  'Sundered Doctrine': '分离教义',
  'Equilibrium': '平衡',
  'The Sunless Cell': '无光牢笼',
  'Sunless Cell': '无光牢笼',
  'Arms Dealer': '军火交易商',
  'The Arms Dealer': '军火交易商',
  'Disgraced': '受辱者',
  'The Disgraced': '受辱者',
  'Scarlet Keep': '血色要塞',
  'The Scarlet Keep': '血色要塞',
  'Lightblade': '光刃',
  'The Lightblade': '光刃',
  "Operation: Seraph's Shield": '行动：炽天使之盾',
  'Defiant EDZ': '反抗欧洲无人区',
  'Heist Mars': '火星劫案',
  'Moon': '月球',
  'Exodus Crash': '撤离失败',
  'Fallen S.A.B.E.R.': '堕落者 S.A.B.E.R.',
  "The Devils' Lair": '魔鬼巢穴',
  'The Glassway': '玻璃之路',
  'Proving Grounds': '试炼场',
  'Warden of Nothing': '虚无狱卒',
  'Birthplace of the Vile': '邪秽诞生地',
  'Insight Terminus': '洞见终端',
  'Lake of Shadows': '暗影之湖',
  'Inverted Spire': '反转尖塔',
  'HyperNet Current': '超网电流',
  'Liminality': '阈限空间',
  'Iron Banner': '铁旗',
  'Iron Banner: Eruption': '铁旗：爆发',
  'Iron Banner: Control': '铁旗：占领',
  'Xur': '仄',
  'Xûr': '仄',
  'Trials of Osiris': '奥斯里斯试炼',
  'Fireteam & Arena Ops': '火力战队与竞技场',
  'Argos': '行星核心·阿尔戈斯',
  'Insurrection Prime': '凯尔的祸根·暴动首领',
  'Golgoroth': '戈尔格罗斯',
  'Warpriest': '战争祭司',
  'The Warpriest': '战争祭司',
  'Gahlran': '忧愁承者·加尔兰',
  'Sanctified Mind': '崇圣首脑·太阳系固有',
  'The Sanctified Mind': '崇圣首脑·太阳系固有',
  'Calus': '卡鲁斯大帝',
  'Emperor Calus': '卡鲁斯大帝',
  'Morgeth': '守塔人摩格斯',
  'Caretaker': '看守人',
  'Planets': '行星',
  'Atraks-1': '阿特拉克斯-1',
  'Oryx': '欧里克斯',
  'Rhulk': '鲁克',
  'Nezarec': '涅扎雷克',
  'Riven': '瑞文',
  'Shuro Chi': '舒罗·齐',
  'Taniks': '塔尼克斯',
})

const PANTHEON_MODE_ZH = dict({
  REPRISE: '重演',
  ENCORE: '安可',
})

const ALERT_KIND_ZH = dict({
  GRANDMASTER: '宗师',
  'PORTAL ACTIVITIES': '火力战队',
  'CRUCIBLE CHALLENGE': '熔炉挑战',
})

const REWARD_POOL_ZH = dict({
  'Grandmaster Bonus Focus': '专注奖励',
  'Weekly Challenge Reward': '周常挑战',
  "Zavala's Weekly Weapon": '萨瓦拉周常',
})

const DAMAGE_ZH = dict({
  Arc: '电弧',
  Solar: '烈日',
  Void: '虚空',
  Stasis: '冰影',
  Strand: '缚丝',
  Kinetic: '动能',
})

const AMMO_ZH = dict({
  'Primary Ammo': '主武器弹药',
  'Special Ammo': '特殊弹药',
  'Heavy Ammo': '重武器弹药',
})

function safeCodePoint(cp) {
  return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ''
}

function decodeEntities(s) {
  return String(s || '')
    .replace(/&#x([0-9a-f]+);/gi, (all, hex) => safeCodePoint(parseInt(hex, 16)) || all)
    .replace(/&#(\d+);/g, (all, dec) => safeCodePoint(Number(dec)) || all)
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
}

function stripTags(s) {
  return decodeEntities(
    String(s || '')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim()
}

function lookup(table, key) {
  const k = String(key || '').trim()
  return k && Object.hasOwn(table, k) ? table[k] : k
}

function sectionSlice(html, id) {
  const src = String(html || '')
  const openRe = new RegExp(`id\\s*=\\s*(?:"${id}"|'${id}')`, 'i')
  const m = openRe.exec(src)
  if (!m) return ''
  const start = m.index
  const tagRe = /<\/?section\b[^>]*>/gi
  tagRe.lastIndex = start + m[0].length
  let depth = 1
  let t
  while ((t = tagRe.exec(src)) !== null) {
    if (t[0].startsWith('</')) {
      depth -= 1
      if (depth === 0) return src.slice(start, t.index + t[0].length)
    } else if (!t[0].endsWith('/>')) {
      depth += 1
    }
  }
  return src.slice(start)
}

function extractPreviews(chunk) {
  const out = []
  const seen = new Set()
  const re = /data-kdh-preview=(?:"([^"]+)"|'([^']+)')/gi
  let m
  while ((m = re.exec(chunk || '')) !== null) {
    let o
    try {
      o = JSON.parse(decodeEntities(m[1] || m[2]))
    } catch {
      continue
    }
    const hash = String(o && o.hash != null ? o.hash : '').trim()
    if (!HASH_RE.test(hash) || seen.has(hash)) continue
    seen.add(hash)
    out.push({
      hash,
      enName: String(o.name || '').trim(),
      type: String(o.type || '').trim(),
      tier: String(o.tier || '').trim(),
      gearTier: Number(o.gearTier) || 0,
      damage: lookup(DAMAGE_ZH, o.damageName),
      ammo: lookup(AMMO_ZH, o.ammoName),
      pool: lookup(REWARD_POOL_ZH, o.rewardPool),
      icon: absUrl(String(o.icon || '').replace(/\\\//g, '/'), { strictCommon: true }),
    })
  }
  return out
}

function parseWeeklyHtml(html) {
  const resetMatch = /data-reset-end=(?:"([^"]+)"|'([^']+)')/i.exec(html || '')
  const resetRaw = resetMatch ? (resetMatch[1] || resetMatch[2]) : ''
  const resetMs = Date.parse(resetRaw)
  const resetAt = Number.isFinite(resetMs) ? isoSec(resetMs) : ''
  const cycleStart = Number.isFinite(resetMs) ? isoSec(resetMs - MS_WEEK) : ''

  const pantheon = []
  const panChunk = sectionSlice(html, 'kwr-pantheon')
  for (const m of panChunk.matchAll(/<article[^>]*class="[^"]*\bkwr-pantheon-card\b[^"]*"[^>]*>([\s\S]*?)<\/article>/gi)) {
    const modeEn = stripTags((m[1].match(/<span[^>]*>([\s\S]*?)<\/span>/i) || [])[1] || '').toUpperCase()
    const bossEn = stripTags((m[1].match(/<h4[^>]*>([\s\S]*?)<\/h4>/i) || [])[1] || '')
    if (!bossEn) continue
    pantheon.push({
      mode: lookup(PANTHEON_MODE_ZH, modeEn),
      modeEn,
      name: lookup(ACTIVITY_ZH, bossEn),
      enName: bossEn,
    })
  }

  const featured = { raids: [], dungeons: [] }
  const featChunk = sectionSlice(html, 'kwr-featured')
  for (const m of featChunk.matchAll(/<article[^>]*data-activity-type=(?:"([^"]+)"|'([^']+)')[^>]*>([\s\S]*?)<\/article>/gi)) {
    const kind = String(m[1] || m[2] || '').toLowerCase()
    const enName = stripTags((m[3].match(/class="[^"]*\bkwr-master-rad-title\b[^"]*"[^>]*>([\s\S]*?)<\/h4>/i) || [])[1] || '')
    if (!enName) continue
    const entry = { name: lookup(ACTIVITY_ZH, enName), enName }
    if (kind === 'raid') featured.raids.push(entry)
    else if (kind === 'dungeon') featured.dungeons.push(entry)
  }

  const alerts = []
  const alertChunk = sectionSlice(html, 'kwr-alerts')
  for (const m of alertChunk.matchAll(/<details[^>]*>([\s\S]*?)<\/details>/gi)) {
    const sum = (m[1].match(/<summary[^>]*>([\s\S]*?)<\/summary>/i) || [])[1] || ''
    const kindEn = stripTags((sum.match(/<small[^>]*>([\s\S]*?)<\/small>/i) || [])[1] || '').toUpperCase()
    const actEn = stripTags((sum.match(/<strong[^>]*>([\s\S]*?)<\/strong>/i) || [])[1] || '')
    const weapons = extractPreviews(m[1])
    if (!actEn && !weapons.length) continue
    alerts.push({
      kind: lookup(ALERT_KIND_ZH, kindEn),
      kindEn,
      name: lookup(ACTIVITY_ZH, actEn),
      enName: actEn,
      weapons,
    })
  }

  const zavalaWeapons = extractPreviews(sectionSlice(html, 'kwr-rewards'))
  const zavala = zavalaWeapons[0] || null

  return {
    resetAt,
    cycleStart,
    pantheon,
    featured,
    alerts,
    zavala,
  }
}

function weeklySignature(parsed) {
  const parts = [
    (parsed.pantheon || []).map((x) => `${x.modeEn}:${x.enName}`).join(','),
    (parsed.featured?.raids || []).map((x) => x.enName).join(','),
    (parsed.featured?.dungeons || []).map((x) => x.enName).join(','),
    (parsed.alerts || []).map((a) => `${a.kindEn}:${a.enName}:${(a.weapons || []).map((w) => w.hash).join('/')}`).join(','),
    parsed.zavala ? parsed.zavala.hash : '',
  ]
  return crypto.createHash('sha1').update(parts.join('|')).digest('hex')
}

async function fetchWeeklyFeed() {
  const html = await fetchWpHtml(WEEKLY_FEED_URL, UA, '周常轮换源')
  const parsed = parseWeeklyHtml(html)
  if (!parsed.resetAt || (!parsed.alerts.length && !parsed.featured.raids.length && !parsed.pantheon.length)) {
    throw new Error('周常轮换源解析结果为空，页面结构可能已变更')
  }
  return parsed
}

async function runBatched(items, fn) {
  const out = []
  for (let i = 0; i < items.length; i += BATCH) {
    const part = await Promise.all(items.slice(i, i + BATCH).map(fn))
    out.push(...part)
  }
  return out
}

async function fetchManifestEntity(type, hash, apiKey) {
  const h = String(hash ?? '').trim()
  if (!HASH_RE.test(h)) throw new Error(`${type} 非法 hash: ${h}`)
  const url = `${BUNGIE_API_ROOT}/Destiny2/Manifest/${type}/${h}/?lc=zh-chs`
  const res = await fetchWithRetry(url, {
    headers: { 'X-API-Key': apiKey, 'User-Agent': UA }
  })
  if (!res.ok) throw new Error(`${type} ${h} HTTP ${res.status}`)
  const data = await res.json()
  return assertBungieResponse(data, `${type} ${h}`)
}

async function fetchWeeklyModifiers(apiKey) {
  if (!apiKey) throw new Error('missing BUNGIE_API_KEY')
  try {
    const res = await fetchWithRetry(`${BUNGIE_API_ROOT}/Destiny2/Milestones/`, {
      headers: { 'X-API-Key': apiKey, 'User-Agent': UA }
    })
    if (!res.ok) throw new Error(`Milestones HTTP ${res.status}`)
    const data = await res.json()
    const milestones = assertBungieResponse(data, 'Milestones')
    const modHashes = new Set()
    for (const m of Object.values(milestones)) {
      for (const act of (m && m.activities) || []) {
        for (const mh of (act && act.modifierHashes) || []) {
          const hs = String(mh)
          if (HASH_RE.test(hs)) modHashes.add(hs)
        }
      }
    }
    const hashes = [...modHashes].slice(0, MAX_MODIFIER_HASHES)
    const defs = await runBatched(hashes, async (mh) => ({
      hash: mh,
      def: await fetchManifestEntity('DestinyActivityModifierDefinition', mh, apiKey),
    }))
    const surges = []
    const overcharges = []
    const seen = new Set()
    for (const { hash: mh, def } of defs) {
      const name = String(def?.displayProperties?.name || '').trim()
      if (!name || seen.has(name)) continue
      seen.add(name)
      const icon = absUrl(def?.displayProperties?.icon || '', { strictCommon: true })
      if (name.includes('激涌')) {
        surges.push({ hash: mh, name, icon })
      } else if (name.includes('过充')) {
        overcharges.push({ hash: mh, name, icon })
      }
    }
    return { surges, overcharges }
  } catch (err) {
    return { surges: [], overcharges: [], error: String(err && err.message ? err.message : err) }
  }
}

async function resolveWeapon(w, apiKey, cache) {
  if (!w || !HASH_RE.test(String(w.hash))) throw new Error(`非法武器 hash: ${w && w.hash}`)
  const h = String(w.hash)
  if (!cache.has(h)) {
    const def = await fetchManifestItem(h, apiKey, UA, `武器 ${h}`)
    const dp = def.displayProperties || {}
    cache.set(h, {
      name: formatName(dp.name || w.enName),
      type: String(def.itemTypeDisplayName || w.type || '').trim(),
      icon: absUrl(dp.icon || '', { strictCommon: true }) || w.icon,
    })
  }
  const info = cache.get(h)
  return {
    hash: h,
    name: info.name,
    enName: w.enName,
    type: info.type,
    gearTier: w.gearTier || 0,
    damage: w.damage || '',
    ammo: w.ammo || '',
    pool: w.pool || '',
    icon: info.icon,
  }
}

async function syncWeekly(apiKey, opts = {}) {
  if (!apiKey) throw new Error('missing BUNGIE_API_KEY')
  const key = apiKey
  const now = opts.now instanceof Date ? opts.now : new Date()
  const parsed = opts.prefetchedFeed || await fetchWeeklyFeed()
  const cache = new Map()

  const weaponHashes = new Set()
  for (const a of parsed.alerts || []) {
    for (const w of a.weapons || []) {
      if (w && HASH_RE.test(String(w.hash))) weaponHashes.add(String(w.hash))
    }
  }
  if (parsed.zavala && HASH_RE.test(String(parsed.zavala.hash))) {
    weaponHashes.add(String(parsed.zavala.hash))
  }
  const byHash = new Map()
  for (const a of parsed.alerts || []) {
    for (const w of a.weapons || []) byHash.set(String(w.hash), w)
  }
  if (parsed.zavala) byHash.set(String(parsed.zavala.hash), parsed.zavala)
  await runBatched([...weaponHashes], (h) => resolveWeapon(byHash.get(h), key, cache))

  const alerts = []
  for (const a of parsed.alerts || []) {
    const weapons = await Promise.all((a.weapons || []).map((w) => resolveWeapon(w, key, cache)))
    alerts.push({ ...a, weapons })
  }
  const zavala = parsed.zavala ? await resolveWeapon(parsed.zavala, key, cache) : null
  const modifiers = opts.prefetchedModifiers || await fetchWeeklyModifiers(key)

  const missingZh = []
  const check = (x) => { if (x && x.enName && x.name === x.enName) missingZh.push(x.enName) }
  for (const p of parsed.pantheon || []) check(p)
  for (const r of parsed.featured?.raids || []) check(r)
  for (const d of parsed.featured?.dungeons || []) check(d)
  for (const a of alerts) check(a)
  if (missingZh.length) {
    console.warn('[weekly] 未命中中文映射:', [...new Set(missingZh)].join(', '))
  }

  return {
    updatedAt: isoSec(now),
    cycleStart: parsed.cycleStart,
    resetAt: parsed.resetAt,
    pantheon: parsed.pantheon || [],
    featured: parsed.featured || { raids: [], dungeons: [] },
    alerts,
    zavala,
    modifiers,
  }
}

if (require.main === module) {
  syncWeekly(getApiKey())
    .then((data) => {
      process.stdout.write(JSON.stringify(data, null, 2) + '\n')
    })
    .catch((err) => {
      console.error(err && err.message ? err.message : err)
      process.exit(1)
    })
}

module.exports = {
  WEEKLY_FEED_URL,
  parseWeeklyHtml,
  weeklySignature,
  fetchWeeklyFeed,
  fetchWeeklyModifiers,
  syncWeekly,
}
