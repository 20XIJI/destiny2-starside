#!/usr/bin/env node

const crypto = require("crypto")
const fs = require("fs")
const path = require("path")

const XUR_VENDOR_HASH = 2190858386
const XUR_FEED_URL = "https://public-api.wordpress.com/wp/v2/sites/kyberscorner.com/pages/6261?_fields=modified,content"
const UA = "StarsideCloudXur/1.0"

const CLASS_ZH = { "-1": "通用", 0: "泰坦", 1: "猎人", 2: "术士", 3: "通用" }
const TIER_ZH = {
  Exotic: "异域",
  Legendary: "传说",
  Rare: "稀有",
  Uncommon: "罕见",
  Common: "基础",
  Basic: "基础"
}
const CLS_EN_ZH = { Any: "通用", Titan: "泰坦", Hunter: "猎人", Warlock: "术士" }

const ARMOR_KW = ["护甲", "头盔", "臂甲", "臂铠", "披风", "猎戏", "印记", "臂环"]
const COL_LB = {
  intrinsics: "固有",
  barrels: "枪管",
  blades: "刀片",
  tubes: "发射器枪管",
  magazines: "弹匣",
  magazines_gl: "弹匣",
  guards: "刀剑格",
  hafts: "把手",
  origins: "起源特性",
  scopes: "瞄准镜",
  stocks: "枪托",
  grips: "握把",
  batteries: "电池",
  bowstrings: "弓弦",
  arrows: "箭矢",
  rails: "导轨",
  bolts: "弩弹",
  frames: "特性"
}
const SKIP_KW = ["记录器", "计数器"]
const MW_RE = /^\s*(\d+)\s*阶\s*[:：]\s*(.+?)\s*$/

const LOCATION_ZH = {
  "Bazaar, Tower": "高塔 · 集市",
  "Hangar, Tower": "高塔 · 机库",
  "Winding Cove, EDZ": "欧洲无人区 · 蜿蜒海湾",
  "Watcher's Grave, Nessus": "涅索斯 · 守望者之墓",
  Tower: "高塔"
}

const MAX_XUR_SLOTS = 120
const MAX_XUR_HASHES = 500
const XUR_STAY_MS = 4 * 86400e3
const {
  BUNGIE_API_ROOT, HASH_RE, getApiKey, fetchWithRetry, formatName,
  absUrl, isoSec, fetchWpHtml, assertBungieResponse, fetchManifestItem
} = require("./shop-common.js")

function xurSec(tier, ty, name) {
  if (!ty.includes("任务") && (name.endsWith("催化") || ty.includes("催化"))) {
    return "异域武器催化"
  }
  if (ty.includes("记忆水晶")) {
    return "材料"
  }
  if (tier === "异域" && ["披风", "印记", "臂环", "猎戏"].some((k) => ty.includes(k))) {
    return "职业金"
  }
  const isArmor = ARMOR_KW.some((k) => ty.includes(k))
  if (tier === "异域") {
    if (isArmor) return "异域护甲"
    return ty.includes("任务") ? "任务" : "异域武器"
  }
  if (tier === "传说" && !isArmor) {
    if (ty.includes("材料") || ty.includes("可兑换") || ty.includes("消耗品")) return "材料"
    return ty.includes("任务") ? "任务" : "传说武器"
  }
  if (isArmor) return "传说护甲"
  if (ty.includes("材料") || ty.includes("可兑换") || ty.includes("消耗品") || ty.includes("货币")) return "材料"
  if (ty.includes("任务")) return "任务"
  return "其他"
}

function currentXurWindow(now = new Date()) {
  // 仄每周五 17:00 UTC（北京时间周六 01:00）抵达，周二 17:00 UTC（北京时间周三 01:00）离开
  const day = now.getUTCDay()
  const hour = now.getUTCHours()
  const arrival = new Date(now)
  arrival.setUTCHours(17, 0, 0, 0)
  let diff = (day - 5 + 7) % 7
  if (diff === 0 && hour < 17) diff = 7
  arrival.setUTCDate(arrival.getUTCDate() - diff)
  const departure = new Date(arrival.getTime() + XUR_STAY_MS)
  return {
    arrival: isoSec(arrival),
    departure: isoSec(departure)
  }
}

function resolveXurWindow(input, win) {
  const start = Date.parse(input.arrival)
  const end = Date.parse(input.departure)
  const arrival = Number.isFinite(start) ? isoSec(start) : win.arrival
  // 手动补录历史轮换时，缺失的离开时间也要跟随抵达周，而非本周。
  const departure = Number.isFinite(end) ? isoSec(end)
    : arrival === win.arrival ? win.departure : isoSec(start + XUR_STAY_MS)
  if (departure <= arrival) {
    return { error: `仄轮换源时间窗口无效（departure=${departure} 必须晚于 arrival=${arrival}）` }
  }
  return { arrival, departure }
}

function arrivalStaleReason(input, win = currentXurWindow(), now = Date.now()) {
  const { arrival, departure, error } = resolveXurWindow(input, win)
  if (error) return error
  if (arrival < win.arrival || arrival >= win.departure) {
    return `仄轮换源尚未刷新至本周周期（源 arrival=${arrival}，期望 ${win.arrival} 至 ${win.departure}）`
  }
  if (Date.parse(arrival) > now) {
    return `仄轮换源尚未抵达（arrival=${arrival}）`
  }
  if (departure < win.departure && Date.parse(departure) <= now) {
    return `仄轮换源已过期（departure=${departure}）`
  }
  return null
}

async function fetchLiveXurInput(opts = {}) {
  const html = await fetchWpHtml(XUR_FEED_URL, UA, "仄轮换源")
  const m = /window\.KYBER_XUR_DATA\s*=\s*(\{[\s\S]*?\})\s*;?\s*<\/script>/i.exec(html)
  if (!m) throw new Error("仄轮换源未找到 KYBER_XUR_DATA 脚本块")
  const parsed = JSON.parse(m[1])
  const norm = normalizeInput(parsed)
  if (!norm.slots || norm.slots.length < 10) {
    throw new Error(`仄轮换源解析条目不足：仅解析出 ${norm.slots ? norm.slots.length : 0} 件`)
  }
  if (!opts.allowStale) {
    const staleReason = arrivalStaleReason(parsed)
    if (staleReason) throw new Error(staleReason)
  }
  return parsed
}

async function fetchBungieVendorState(apiKey) {
  const url = `${BUNGIE_API_ROOT}/Destiny2/Vendors/?components=400,402`
  const res = await fetchWithRetry(url, {
    headers: {
      "X-API-Key": apiKey,
      "User-Agent": UA
    }
  })
  if (!res.ok) throw new Error(`Bungie Vendors HTTP ${res.status}`)
  const data = await res.json()
  const resp = assertBungieResponse(data, "Bungie Vendors")
  const v = resp.vendors?.data?.[String(XUR_VENDOR_HASH)] || null
  const sales = resp.sales?.data?.[String(XUR_VENDOR_HASH)]?.saleItems || {}
  const liveCostByHash = new Map()
  for (const s of Object.values(sales)) {
    if (s.itemHash && Array.isArray(s.costs) && s.costs.length) {
      const itemH = Number(s.itemHash)
      if (!liveCostByHash.has(itemH)) liveCostByHash.set(itemH, [])
      liveCostByHash.get(itemH).push({
        hash: s.costs[0].itemHash,
        quantity: s.costs[0].quantity
      })
    }
  }
  return { vendor: v, liveCostByHash }
}

async function fetchDefMap(hashes, apiKey) {
  const map = new Map()
  const BATCH = 4
  for (let i = 0; i < hashes.length; i += BATCH) {
    const slice = hashes.slice(i, i + BATCH)
    await Promise.all(
      slice.map(async (h) => {
        const r = await fetchManifestItem(h, apiKey, UA, `Bungie Manifest Hash ${h}`)
        const dp = r.displayProperties || {}
        const inv = r.inventory || {}
        const tierRaw = inv.tierTypeName || ""
        const tier = tierRaw.includes("异域")
          ? "异域"
          : tierRaw.includes("传说")
            ? "传说"
            : tierRaw.includes("稀有")
              ? "稀有"
              : tierRaw.includes("罕见")
                ? "罕见"
                : (tierRaw.includes("基础") || tierRaw.includes("普通"))
                  ? "基础"
                  : ""
        map.set(h, {
          name: formatName(dp.name || ""),
          rawName: dp.name || "",
          type: r.itemTypeDisplayName || "",
          tier,
          icon: absUrl(dp.icon || ""),
          screenshot: absUrl(r.screenshot || ""),
          classType: typeof r.classType === "number" ? r.classType : -1
        })
      })
    )
  }
  return map
}

function normalizeInput(input) {
  if (Array.isArray(input)) {
    return { slots: input, arrival: null, departure: null, location: null }
  }
  if (input && typeof input === "object") {
    if (Array.isArray(input.slots)) {
      return {
        slots: input.slots,
        arrival: input.arrival || null,
        departure: input.departure || null,
        location: input.location || null
      }
    }
    const groups = [
      ...(input.exoticArmor || []),
      ...(input.hawkmoon || []),
      ...(input.exoticWeapons || []),
      ...(input.catalysts || []),
      ...(input.legendaryWeapons || []),
      ...(input.legendaryArmor || []),
      ...(input.strangeOffers || []).map((x) => ({ ...x, forceSec: "材料" }))
    ]
    return {
      slots: groups,
      arrival: input.arrival || null,
      departure: input.departure || null,
      location: (input.location && input.location.name) || input.location || null
    }
  }
  return { slots: [], arrival: null, departure: null, location: null }
}

function xurHash(raw) {
  return String(raw ?? "").trim()
}

function addValidHash(set, raw, label) {
  if (raw == null || raw === "") return
  const s = xurHash(raw)
  if (s === "0") return
  if (!HASH_RE.test(s)) throw new Error(`${label} 非法 hash: ${s}`)
  set.add(s)
}

function collectHashes(input) {
  const { slots } = normalizeInput(input)
  if (slots.length > MAX_XUR_SLOTS) throw new Error("仄周货槽位过多")
  const hashes = new Set(["800069450"])
  for (const src of slots) {
    if (!src || typeof src !== "object") throw new Error("仄周货槽位格式错误")
    addValidHash(hashes, src.hash, "仄商品")
    for (const c of Array.isArray(src.costs) ? src.costs : []) {
      if (c && typeof c === "object") addValidHash(hashes, c.hash, "仄货币")
    }
    for (const s of Array.isArray(src.sockets) ? src.sockets : []) {
      if (!s || typeof s !== "object") continue
      const cat = String(s.plugCategoryIdentifier || "")
      const tail = cat.split(".").pop()
      if (!cat.includes("masterworks.stat") && !COL_LB[tail]) continue
      addValidHash(hashes, s.plugHash, "仄特性")
      for (const r of Array.isArray(s.reusablePlugs) ? s.reusablePlugs : []) {
        if (r && typeof r === "object") addValidHash(hashes, r.hash, "仄特性")
      }
    }
  }
  if (hashes.size > MAX_XUR_HASHES) throw new Error("仄周货 hash 数量过多")
  return [...hashes]
}

function cleanXur(input, defMap, recs, liveCostByHash = null) {
  const norm = normalizeInput(input)
  const win = resolveXurWindow(norm, currentXurWindow())
  if (win.error) throw new Error(win.error)
  function resolvePlug(ph, fallbackName, fallbackIcon, wRecBits) {
    if (!ph) return null
    const hash = xurHash(ph)
    const d = defMap.get(hash)
    const name = (d && d.name) || formatName(fallbackName || "")
    if (!name || SKIP_KW.some((k) => name.includes(k))) return null
    const icon = (d && d.icon) || absUrl(fallbackIcon || "", { strictCommon: true })
    const key = name.replace(/\s+/g, "")
    const rec = wRecBits ? (wRecBits[key] || 0) : 0
    const out = { h: Number(hash), name, icon }
    if (rec) out.rec = rec
    return out
  }

  function extractPlugs(src, cats, wRecBits) {
    const out = []
    for (const s of src.sockets || []) {
      const cat = String(s.plugCategoryIdentifier || "").split(".").pop()
      if (!cats.includes(cat)) continue
      const p = resolvePlug(s.plugHash, s.name, s.icon, wRecBits)
      if (p) out.push(p)
    }
    return out
  }

  function extractRoll(src, wRec) {
    const wRecBits = (wRec && wRec[0]) || null
    const wRecMw = (wRec && wRec[1]) || []
    const cols = []
    let mw = null
    let nf = 0
    for (const s of src.sockets || []) {
      const raw = String(s.plugCategoryIdentifier || "")
      if (!raw || !s.plugHash) continue
      if (raw.includes("masterworks")) {
        if (raw.includes("masterworks.stat")) {
          const p = resolvePlug(s.plugHash, s.name, s.icon, null)
          if (p) {
            const m = MW_RE.exec(p.name)
            const statName = m ? m[2] : p.name
            const isRecMw = wRecMw.some((w) => statName.startsWith(w) || w.startsWith(statName))
            mw = {
              stat: statName,
              tier: m ? Number(m[1]) : 0,
              icon: p.icon,
              rec: isRecMw ? 1 : 0
            }
          }
        }
        continue
      }
      const cat = raw.split(".").pop()
      let lb = COL_LB[cat]
      if (!lb) continue
      let act = Number(s.plugHash)
      const ops = []
      for (const r of s.reusablePlugs || []) {
        if (!r.hash) continue
        const o = resolvePlug(r.hash, r.name, r.icon, wRecBits)
        if (!o) continue
        ops.push(o)
      }
      const p = resolvePlug(s.plugHash, s.name, s.icon, wRecBits)
      if (p) {
        if (!ops.some((o) => o.h === p.h)) ops.unshift(p)
        act = p.h
      }
      if (!ops.length) continue
      if (cat === "frames") {
        nf += 1
        lb = `特性${nf}`
      }
      cols.push({ lb, act, ops })
    }
    return { cols, mw }
  }

  const items = []
  let idx = 0
  for (const src of norm.slots) {
    const h = xurHash(src.hash)
    if (h === "3581456570") continue
    const d = defMap.get(h)
    const name = (d && d.name) || formatName(src.name || "")
    if (!name) continue
    const ty = (d && d.type) || src.subtype || src.type || ""
    const tier = (d && d.tier) || TIER_ZH[src.tier] || "传说"
    const clsNum = d && typeof d.classType === "number" ? d.classType : -1
    const cls = CLASS_ZH[clsNum] !== undefined && clsNum !== -1
      ? CLASS_ZH[clsNum]
      : (CLS_EN_ZH[src.classType] || "通用")
    const icon = (d && d.icon) || absUrl(src.icon || "", { strictCommon: true })
    const shot = (d && d.screenshot) || absUrl(src.screenshot || "", { strictCommon: true })

    let cost = null
    const rawQueue = liveCostByHash && liveCostByHash.get(Number(h))
    let liveCost = null
    if (Array.isArray(rawQueue) && rawQueue.length) {
      const hintQty = src.costs && src.costs[0] ? Number(src.costs[0].quantity) : null
      const hitIdx = hintQty != null ? rawQueue.findIndex((c) => Number(c.quantity) === hintQty) : 0
      liveCost = rawQueue.splice(hitIdx >= 0 ? hitIdx : 0, 1)[0]
    } else if (rawQueue && !Array.isArray(rawQueue)) {
      liveCost = rawQueue
    }
    const rawCosts = liveCost ? [liveCost] : (src.costs || [])
    const cc = rawCosts[0]
    if (cc) {
      const cd = defMap.get(xurHash(cc.hash) || "800069450")
      cost = {
        n: Number(cc.quantity || 0),
        cur: (cd && cd.name) || cc.name || "奇异硬币",
        icon: (cd && cd.icon) || absUrl(cc.icon || "", { strictCommon: true })
      }
    }

    const sec = src.forceSec || xurSec(tier, ty, name)
    if (sec === "任务") continue

    const wRec = recs[h] || null
    const it = {
      hash: Number(h),
       vendorHash: src.vendorHash || XUR_VENDOR_HASH,
      idx: idx++,
      n: name,
      ty,
      tier,
      cls,
      icon,
      shot: shot || null,
      cost,
      sec
    }

    if (wRec && Array.isArray(wRec[2]) && (wRec[2][0] || wRec[2][1])) {
      it.grades = wRec[2]
    }

    if (sec === "异域武器" || sec === "传说武器") {
      const wRecBits = (wRec && wRec[0]) || null
      it.intr = extractPlugs(src, ["intrinsics"], null)[0] || null
      it.plugs = extractPlugs(src, ["barrels", "tubes", "blades", "scopes", "magazines", "magazines_gl", "guards", "frames", "grips", "stocks"], wRecBits)
      it.rolled = (src.sockets || []).some((s) => {
        const id = String(s.plugCategoryIdentifier || "")
        const tail = id.split(".").pop()
        return (tail === "frames" || tail === "grips") && (id.endsWith("grips") || (s.reusablePlugs || []).length > 1)
      })
      if (sec === "传说武器") {
        const { cols, mw } = extractRoll(src, wRec)
        it.cols = cols
        it.mw = mw
      }
    }

    items.push(it)
  }

  let armorSetName = "传说护甲套装"
  const firstLegArmor = items.find((x) => x.sec === "传说护甲")
  if (firstLegArmor && firstLegArmor.n) {
    const stem = firstLegArmor.n
      .replace(/(?:头盔|面具|面罩|头罩|头饰|护额|兜帽|臂铠|护手|手套|护臂|胸甲|长袍|罩袍|胸铠|背心|外衣|腿甲|护腿|长靴|战靴|绑腿|披风|斗篷|印记|腰带|战痕|臂环|羁绊)$/, "")
      .replace(/[·\s]+$/, "")
    armorSetName = (stem.length >= 2 ? stem : firstLegArmor.n.slice(0, 2)) + "套装"
  }

  const rawLoc = norm.location || "Bazaar, Tower"
  const locZh = LOCATION_ZH[rawLoc] || rawLoc || "高塔 · 集市"

  return {
    updatedAt: isoSec(),
    ...win,
    location: locZh,
    cycleNote: "每周六 01:00 抵达 · 周三 01:00 离开",
    armorSetName,
    total: items.length,
    items
  }
}

async function syncXur(apiKey, customData = null) {
  if (!apiKey) throw new Error("missing BUNGIE_API_KEY")
  const input = customData || await fetchLiveXurInput()
  const { liveCostByHash } = await fetchBungieVendorState(apiKey)
  const hashes = collectHashes(input)
  if (!hashes.length) throw new Error("仄周货槽位为空")
  const defMap = await fetchDefMap(hashes, apiKey)
  const recs = JSON.parse(fs.readFileSync(path.resolve(__dirname, "./xur-recs.json"), "utf8"))
  const payload = cleanXur(input, defMap, recs, liveCostByHash)
  if (!payload.items || payload.items.length < 10) {
    throw new Error(`清洗后的仄商品数量异常 (${payload.items ? payload.items.length : 0})`)
  }
  return payload
}

async function run() {
  const apiKey = getApiKey()
  if (!apiKey) {
    console.error("【错误】未配置 BUNGIE_API_KEY。")
    process.exit(1)
  }
  const argFile = process.argv[2] && fs.existsSync(process.argv[2]) ? process.argv[2] : null
  const customData = argFile ? JSON.parse(fs.readFileSync(argFile, "utf8")) : null

  console.log("1. 正在通过官方 Bungie API (Destiny2/Vendors & DestinyInventoryItemDefinition) 拉取仄（Xûr）全部中文定义与图标...")
  const payload = await syncXur(apiKey, customData)

  const dest = path.resolve(__dirname, "../site/rotation/xur.json")
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  fs.writeFileSync(dest, JSON.stringify(payload, null, 2), "utf8")

  const stat = {}
  for (const it of payload.items) stat[it.sec] = (stat[it.sec] || 0) + 1
  console.log(`2. ✓ 仄周货官方 API 更新完成！共 ${payload.total} 件 (${Object.entries(stat).map(([k, v]) => `${k} ${v}`).join("、")})`)
  console.log(`3. 已落盘: ${dest}`)
}

function xurSignature(input) {
  const norm = normalizeInput(input)
  const parts = (norm.slots || []).map((s) => {
    const sec = s.forceSec || s.section || s.sec || ""
    const costs = Array.isArray(s.costs)
      ? s.costs.map((c) => `${xurHash(c.hash)}:${c.quantity ?? ""}`).join(",")
      : (s.cost ?? "")
    const socks = (s.sockets || []).map((sk) => {
      const plugs = (sk.reusablePlugs || []).map((r) => xurHash(r.hash)).filter(Boolean).join(",")
      return `${xurHash(sk.plugHash)}[${plugs}]`
    }).join(";")
    return `${xurHash(s.hash)}:${sec}:${costs}:${socks}`
  }).sort()
  const raw = `${norm.location || ""}|${parts.join("|")}`
  return crypto.createHash("sha1").update(raw).digest("hex")
}

module.exports = { XUR_FEED_URL, currentXurWindow, xurHash, xurSignature, arrivalStaleReason, fetchLiveXurInput, syncXur, cleanXur, collectHashes, normalizeInput }

if (require.main === module) {
  run().catch((err) => {
    console.error(err)
    process.exit(1)
  })
}
