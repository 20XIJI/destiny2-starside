'use strict'

const fs = require('fs')
const path = require('path')

const { HASH_RE } = require('../shop-common.js')

const HOSTING_ROOT = 'destiny2-starside'
const MAX_CUSTOM_ITEMS = 120
let mgr = null

function validateCustomSlots(list, label) {
  if (!Array.isArray(list) || !list.length || list.length > MAX_CUSTOM_ITEMS) {
    throw new Error(`bad ${label}`)
  }
  for (const s of list) {
    if (!s || typeof s !== 'object' || Array.isArray(s) || !HASH_RE.test(String(s.hash ?? ''))) {
      throw new Error(`bad ${label}`)
    }
  }
}

function validateCustomAdaSlots(list) {
  if (!Array.isArray(list) || list.length > MAX_CUSTOM_ITEMS) {
    throw new Error('bad adaSlots')
  }
  for (const s of list) {
    if (!s || typeof s !== 'object' || Array.isArray(s) || !HASH_RE.test(String(s.hash ?? ''))) {
      throw new Error('bad adaSlots')
    }
  }
}

const KYBER_GROUP_KEYS = [
  'slots', 'exoticArmor', 'hawkmoon', 'exoticWeapons',
  'catalysts', 'legendaryWeapons', 'legendaryArmor', 'strangeOffers'
]

function validateCustomKyber(raw, { normalizeInput, xurHash }) {
  const isOptHash = (v) => v == null || v === '' || HASH_RE.test(xurHash(v))
  if (!raw || typeof raw !== 'object') throw new Error('bad kyber')
  if (!Array.isArray(raw)) {
    for (const k of KYBER_GROUP_KEYS) {
      if (raw[k] != null && !Array.isArray(raw[k])) throw new Error('bad kyber')
    }
  }
  const { slots } = normalizeInput(raw)
  if (!Array.isArray(slots) || !slots.length || slots.length > MAX_CUSTOM_ITEMS) {
    throw new Error('bad kyber')
  }
  for (const s of slots) {
    if (!s || typeof s !== 'object' || Array.isArray(s) || !HASH_RE.test(xurHash(s.hash))) {
      throw new Error('bad kyber')
    }
    if (s.costs != null && (!Array.isArray(s.costs) || s.costs.length > 10)) throw new Error('bad kyber')
    if (s.sockets != null && (!Array.isArray(s.sockets) || s.sockets.length > 30)) throw new Error('bad kyber')
    for (const c of s.costs || []) {
      if (!c || typeof c !== 'object' || !isOptHash(c.hash)) {
        throw new Error('bad kyber')
      }
    }
    for (const sk of s.sockets || []) {
      if (!sk || typeof sk !== 'object') throw new Error('bad kyber')
      if (!isOptHash(sk.plugHash)) throw new Error('bad kyber')
      if (sk.reusablePlugs != null && (!Array.isArray(sk.reusablePlugs) || sk.reusablePlugs.length > 20)) {
        throw new Error('bad kyber')
      }
      for (const r of sk.reusablePlugs || []) {
        if (!r || typeof r !== 'object' || !isOptHash(r.hash)) {
          throw new Error('bad kyber')
        }
      }
    }
  }
}

async function publish(ctx, name, payload) {
  if (!mgr) {
    const Manager = require('@cloudbase/manager-node')
    mgr = new Manager({ envId: ctx.ENV })
  }
  const unique = `${process.pid || 0}-${Date.now()}-${Math.random().toString(36).slice(2)}-${name}`
  const local = path.join('/tmp', unique)
  fs.writeFileSync(local, JSON.stringify(payload))
  try {
    await mgr.hosting.uploadFiles({ files: [{ localPath: local, cloudPath: HOSTING_ROOT + '/rotation/' + name }] })
  } finally {
    try {
      fs.unlinkSync(local)
    } catch {}
  }
}

function normIsoSec(s) {
  if (!s) return ''
  const ms = s instanceof Date ? s.getTime() : Date.parse(String(s))
  return Number.isFinite(ms) ? new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z') : ''
}

function keepHistory(list, entry, key, limit, period = (value) => value) {
  const seen = new Set([period(entry[key])])
  const rest = list.filter((it) => {
    const cycle = it && period(it[key])
    if (!cycle || seen.has(cycle)) return false
    seen.add(cycle)
    return true
  })
  return [entry, ...rest].sort((a, b) => String(b[key] || '').localeCompare(String(a[key] || ''))).slice(0, limit)
}

function publicEververse(doc) {
  return {
    updatedAt: doc.updatedAt,
    cycleStart: doc.cycleStart,
    resetAt: doc.resetAt,
    cycleNote: doc.cycleNote,
    total: doc.total,
    items: doc.items,
    ada: doc.ada,
    ...(doc.stale ? { stale: doc.stale } : {})
  }
}

function publicXur(doc) {
  return {
    updatedAt: doc.updatedAt,
    arrival: doc.arrival,
    departure: doc.departure,
    location: doc.location,
    cycleNote: doc.cycleNote,
    armorSetName: doc.armorSetName,
    total: doc.total,
    items: doc.items,
    ...(doc.stale ? { stale: doc.stale } : {})
  }
}

function publicWeekly(doc) {
  const rawMods = doc.modifiers || {}
  return {
    updatedAt: doc.updatedAt,
    cycleStart: doc.cycleStart,
    resetAt: doc.resetAt,
    pantheon: doc.pantheon || [],
    featured: doc.featured || { raids: [], dungeons: [] },
    alerts: doc.alerts || [],
    zavala: doc.zavala || null,
    modifiers: {
      surges: Array.isArray(rawMods.surges) ? rawMods.surges : [],
      overcharges: Array.isArray(rawMods.overcharges) ? rawMods.overcharges : [],
    },
    ...(doc.stale ? { stale: doc.stale } : {})
  }
}

function hasItems(prev) {
  return Boolean(prev && Array.isArray(prev.items) && prev.items.length)
}

async function recordStale(ctx, ref, filename, toPublic, prev, key, val, reason, now, ready = hasItems) {
  if (!ready(prev) || !prev[key]) return
  const stale = {
    [key]: val,
    reason,
    at: normIsoSec(now),
    attempts: ((prev.stale && prev.stale[key] === val ? prev.stale.attempts : 0) || 0) + 1
  }
  await ref.update({ stale })
  await publish(ctx, filename, toPublic({ ...prev, stale }))
}

async function shopStale(ctx) {
  const snap = await ctx.db.collection('counters')
    .where({ _id: ctx._.in(['rotation', 'xur', 'weekly']) })
    .field({ stale: true, ada: true, modifiersError: true, cycleStart: true })
    .limit(3)
    .get()
  const byId = {}
  for (const d of snap.data) byId[d._id] = d
  const rDoc = byId.rotation
  const xDoc = byId.xur
  const wDoc = byId.weekly
  let evStale = null
  let adaErr = null
  let xurStale = null
  let weeklyStale = null
  let weeklyModErr = null
  const { eververseWindow, weeklyCycleRange } = ctx.eververseMod()
  const wkStart = weeklyCycleRange().cycleStart
  if (rDoc && (rDoc.stale || (rDoc.ada && rDoc.ada.error))) {
    if (rDoc.stale && rDoc.stale.cycleStart === eververseWindow().cycleStart) evStale = rDoc.stale
    if (rDoc.ada && rDoc.ada.error && rDoc.ada.cycleStart === wkStart) adaErr = rDoc.ada.error
  }
  if (xDoc && xDoc.stale) {
    const { currentXurWindow } = ctx.xurMod()
    if (normIsoSec(xDoc.stale.arrival) === currentXurWindow().arrival) xurStale = xDoc.stale
  }
  if (wDoc) {
    if (wDoc.stale && wDoc.stale.cycleStart === wkStart) weeklyStale = wDoc.stale
    if (wDoc.modifiersError && wDoc.cycleStart === wkStart) weeklyModErr = wDoc.modifiersError
  }
  if (!evStale && !xurStale && !adaErr && !weeklyStale && !weeklyModErr) return null
  return {
    ...(evStale ? { eververse: evStale } : {}),
    ...(xurStale ? { xur: xurStale } : {}),
    ...(adaErr ? { ada: { reason: adaErr } } : {}),
    ...(weeklyStale ? { weekly: weeklyStale } : {}),
    ...(weeklyModErr ? { weeklyMod: { reason: weeklyModErr } } : {}),
  }
}

async function syncRotation(ctx, customSlots, customAdaSlots, opts = {}) {
  const { syncEververse, fetchLiveFeed, fetchAdaSlots, eververseWindow, weeklyCycleRange, slotsSignature, adaSignature } = ctx.eververseMod()
  const force = Boolean(opts && opts.force)
  const hasCustom = customSlots !== undefined && customSlots !== null
  const hasCustomAda = customAdaSlots !== undefined && customAdaSlots !== null
  if (hasCustom) validateCustomSlots(customSlots, 'slots')
  if (hasCustomAda) validateCustomAdaSlots(customAdaSlots)
  const now = new Date()
  const win = eververseWindow(now)
  const wk = weeklyCycleRange(now)
  const prev = (await ctx.rot.get()).data[0] || null
  if (opts && opts.republish && prev && Array.isArray(prev.items) && prev.items.length) {
    await publish(ctx, 'eververse.json', publicEververse(prev))
    return { ok: 1, republished: 1, total: prev.total }
  }

  const history = Array.isArray(prev && prev.history)
    ? prev.history
    : (prev && Array.isArray(prev.items) && prev.items.length && prev.cycleStart
        ? [{ cycleStart: prev.cycleStart, inventoryDate: prev.inventoryDate || null, sig: slotsSignature(prev.items), total: prev.total || prev.items.length, updatedAt: prev.updatedAt || '' }]
        : [])
  const adaHistory = Array.isArray(prev && prev.adaHistory)
    ? prev.adaHistory
    : (prev && prev.ada && Array.isArray(prev.ada.items) && prev.ada.items.length && prev.ada.cycleStart
        ? [{ cycleStart: prev.ada.cycleStart, resetAt: prev.ada.resetAt, sig: adaSignature(prev.ada.items), items: prev.ada.items, updatedAt: prev.updatedAt || '' }]
        : [])

  if (!force && !hasCustom && !hasCustomAda && prev && prev.fresh === true && !prev.stale
      && prev.cycleStart === win.cycleStart && prev.ada && prev.ada.cycleStart === wk.cycleStart
      && !prev.ada.error && Array.isArray(prev.ada.items) && prev.ada.items.length) {
    return {
      ok: 1,
      skipped: 1,
      total: prev.total,
      adaTotal: prev.ada.total,
      updatedAt: prev.updatedAt,
      resetAt: prev.resetAt
    }
  }

  let slots = null
  let inventoryDate = null
  if (hasCustom) {
    slots = customSlots
  } else {
    const feed = await fetchLiveFeed()
    slots = feed.slots
    inventoryDate = feed.inventoryDate
  }
  const sig = slotsSignature(slots)

  if (!force && !hasCustom) {
    const curEntry = history.find((h) => h.cycleStart === win.cycleStart)
    const dateStale = Boolean(inventoryDate && inventoryDate < win.cycleDate)
    const dupPrevDay = !curEntry && history.some((h) => h.sig === sig)
    if (dateStale || dupPrevDay) {
      const reason = dateStale
        ? `光尘轮换源尚未刷新至今日周期（页面日期=${inventoryDate}，期望=${win.cycleDate}）`
        : '光尘轮换源与近 7 日历史重复，疑似尚未刷新'
      await recordStale(ctx, ctx.rot, 'eververse.json', publicEververse, prev, 'cycleStart', win.cycleStart, reason, now)
      throw new Error(reason)
    }
  }

  let prefetchedAdaSlots = null
  let cachedAda = null
  let adaError = null
  if (!hasCustomAda) {
    try {
      const liveAda = await fetchAdaSlots()
      const aSig = adaSignature(liveAda)
      const curAda = adaHistory.find((h) => h.cycleStart === wk.cycleStart)
        || (prev && prev.ada && prev.ada.cycleStart === wk.cycleStart && !prev.ada.error
            && Array.isArray(prev.ada.items) && prev.ada.items.length
            ? { ...prev.ada, sig: adaSignature(prev.ada.items) }
            : null)
      if (!force && curAda && curAda.sig === aSig && Array.isArray(curAda.items) && curAda.items.length) {
        cachedAda = curAda
      } else if (!force && !curAda && adaHistory.some((h) => h.sig === aSig)) {
        adaError = '艾达-1 轮换源与前几周重复，疑似尚未刷新'
      } else {
        prefetchedAdaSlots = liveAda
      }
    } catch (err) {
      adaError = String(err && err.message ? err.message : err)
    }
  }

  const payload = await syncEververse(
    ctx.BUNGIE_KEY,
    hasCustom ? customSlots : null,
    hasCustomAda ? customAdaSlots : null,
    {
      now,
      prefetchedSlots: hasCustom ? null : slots,
      prefetchedAdaSlots,
      cachedAda,
      adaError
    }
  )

  if (!payload.ada.items.length && payload.ada.error && prev && prev.ada
      && prev.ada.resetAt === payload.ada.resetAt && Array.isArray(prev.ada.items) && prev.ada.items.length) {
    payload.ada = { ...prev.ada, error: payload.ada.error }
  }

  const nextHistory = keepHistory(history, {
    cycleStart: payload.cycleStart,
    inventoryDate,
    sig,
    total: payload.total,
    updatedAt: payload.updatedAt
  }, 'cycleStart', 7)

  const nextAdaHistory = (!payload.ada.error && Array.isArray(payload.ada.items) && payload.ada.items.length)
    ? keepHistory(adaHistory, {
        cycleStart: payload.ada.cycleStart,
        resetAt: payload.ada.resetAt,
        sig: adaSignature(payload.ada.items),
        items: payload.ada.items,
        updatedAt: payload.updatedAt
      }, 'cycleStart', 4)
    : adaHistory

  await publish(ctx, 'eververse.json', publicEververse(payload))
  await ctx.rot.set({
    ...payload,
    fresh: true,
    stale: null,
    inventoryDate,
    sig,
    history: nextHistory,
    adaHistory: nextAdaHistory
  })
  const res = {
    ok: 1,
    total: payload.total,
    adaTotal: payload.ada.total,
    updatedAt: payload.updatedAt,
    resetAt: payload.resetAt
  }
  if (payload.ada.error) res.adaError = payload.ada.error
  return res
}

async function syncXurInventory(ctx, rawKyberData, opts = {}) {
  const xur = ctx.xurMod()
  const { syncXur, arrivalStaleReason, fetchLiveXurInput, currentXurWindow, xurSignature } = xur
  const force = Boolean(opts && opts.force)
  const hasCustom = rawKyberData !== undefined && rawKyberData !== null
  if (hasCustom) validateCustomKyber(rawKyberData, xur)
  const now = new Date()
  const win = currentXurWindow(now)
  const prev = (await ctx.xurDoc.get()).data[0] || null
  if (opts && opts.republish && prev && Array.isArray(prev.items) && prev.items.length) {
    await publish(ctx, 'xur.json', publicXur(prev))
    return { ok: 1, republished: 1, total: prev.total }
  }
  const history = Array.isArray(prev && prev.history) ? prev.history : []
  const automatic = !force && !hasCustom
  if (automatic && prev && prev.fresh === true && !prev.stale &&
      normIsoSec(prev.arrival) && normIsoSec(prev.departure) && !arrivalStaleReason(prev, win, now)) {
    return {
      ok: 1,
      skipped: 1,
      total: prev.total,
      updatedAt: prev.updatedAt,
      arrival: prev.arrival,
      departure: prev.departure
    }
  }

  const input = hasCustom ? rawKyberData : await fetchLiveXurInput({ allowStale: true })
  const sig = xurSignature(input)
  // 源可更正实际抵达时刻；历史与防重按周五重置点归档。
  function cycleStart(arrival) {
    const ms = Date.parse(arrival)
    return Number.isFinite(ms) ? currentXurWindow(new Date(ms)).arrival : ''
  }

  if (automatic) {
    const arrReason = arrivalStaleReason(input, win, now)
    const dupSig = history.some((h) => h && h.sig === sig && cycleStart(h.arrival) !== win.arrival)
    if (arrReason || dupSig) {
      const reason = arrReason || '仄轮换源与前几周重复，疑似尚未刷新'
      await recordStale(ctx, ctx.xurDoc, 'xur.json', publicXur, prev, 'arrival', win.arrival, reason, now)
      throw new Error(reason)
    }
  }

  const payload = await syncXur(ctx.BUNGIE_KEY, input)
  const nextHistory = keepHistory(history, {
    arrival: payload.arrival,
    departure: payload.departure,
    sig,
    total: payload.total,
    updatedAt: payload.updatedAt
  }, 'arrival', 4, cycleStart)

  await publish(ctx, 'xur.json', publicXur(payload))
  await ctx.xurDoc.set({
    ...payload,
    fresh: true,
    stale: null,
    sig,
    history: nextHistory
  })
  return { ok: 1, total: payload.total, updatedAt: payload.updatedAt, arrival: payload.arrival, departure: payload.departure }
}

function hasWeeklyData(prev) {
  return Boolean(prev && prev.resetAt)
}

function hasModifiers(mods) {
  return Boolean(mods && ((Array.isArray(mods.surges) && mods.surges.length) || (Array.isArray(mods.overcharges) && mods.overcharges.length)))
}

async function syncWeeklyRotation(ctx, opts = {}) {
  const { syncWeekly, fetchWeeklyFeed, weeklySignature } = ctx.weeklyMod()
  const force = Boolean(opts && opts.force)
  const now = new Date()
  const prev = (await ctx.weeklyDoc.get()).data[0] || null
  if (opts && opts.republish && hasWeeklyData(prev)) {
    await publish(ctx, 'activities.json', publicWeekly(prev))
    return { ok: 1, republished: 1, resetAt: prev.resetAt }
  }
  const history = Array.isArray(prev && prev.history) ? prev.history : []
  const { weeklyCycleRange } = ctx.eververseMod()
  const wk = weeklyCycleRange(now)

  if (!force && prev && prev.fresh === true && !prev.stale && !prev.modifiersError
      && prev.cycleStart === wk.cycleStart && prev.resetAt) {
    return {
      ok: 1,
      skipped: 1,
      updatedAt: prev.updatedAt,
      resetAt: prev.resetAt
    }
  }

  const parsed = await fetchWeeklyFeed()
  const sig = weeklySignature(parsed)
  if (!force) {
    const curEntry = history.find((h) => h && h.cycleStart === wk.cycleStart)
    const cycleOutOfWindow = Boolean(parsed.resetAt && wk.resetAt && parsed.resetAt !== wk.resetAt)
    const dupPrev = !curEntry && history.some((h) => h && h.sig === sig && h.cycleStart !== wk.cycleStart)
    if (cycleOutOfWindow || dupPrev) {
      const reason = cycleOutOfWindow
        ? `周常轮换源周期不符（源 resetAt=${parsed.resetAt}，期望 ${wk.resetAt}）`
        : '周常轮换源与前几周重复，疑似尚未刷新'
      await recordStale(ctx, ctx.weeklyDoc, 'activities.json', publicWeekly, prev, 'cycleStart', wk.cycleStart, reason, now, hasWeeklyData)
      throw new Error(reason)
    }
  }

  const payload = await syncWeekly(ctx.BUNGIE_KEY, { now, prefetchedFeed: parsed })
  const modError = (payload.modifiers && payload.modifiers.error) ? String(payload.modifiers.error) : null
  const cleanModifiers = {
    surges: Array.isArray(payload.modifiers && payload.modifiers.surges) ? payload.modifiers.surges : [],
    overcharges: Array.isArray(payload.modifiers && payload.modifiers.overcharges) ? payload.modifiers.overcharges : [],
  }
  const finalModifiers = (modError && prev && prev.resetAt === payload.resetAt && hasModifiers(prev.modifiers))
    ? {
        surges: Array.isArray(prev.modifiers.surges) ? prev.modifiers.surges : [],
        overcharges: Array.isArray(prev.modifiers.overcharges) ? prev.modifiers.overcharges : [],
      }
    : cleanModifiers
  const nextPayload = { ...payload, modifiers: finalModifiers }

  const nextHistory = keepHistory(history, {
    cycleStart: nextPayload.cycleStart,
    resetAt: nextPayload.resetAt,
    sig,
    updatedAt: nextPayload.updatedAt
  }, 'cycleStart', 4)

  await publish(ctx, 'activities.json', publicWeekly(nextPayload))
  await ctx.weeklyDoc.set({
    ...nextPayload,
    fresh: !modError,
    stale: null,
    modifiersError: modError,
    sig,
    history: nextHistory
  })
  const res = {
    ok: 1,
    updatedAt: nextPayload.updatedAt,
    resetAt: nextPayload.resetAt,
    alerts: nextPayload.alerts.length,
    surges: finalModifiers.surges.length,
  }
  if (modError) res.modError = modError
  return res
}

module.exports = { publish, shopStale, syncRotation, syncXurInventory, syncWeeklyRotation }
