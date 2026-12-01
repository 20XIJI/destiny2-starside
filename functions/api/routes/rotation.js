'use strict'

const fs = require('fs')
const path = require('path')

const HOSTING_ROOT = 'destiny2-starside'
let mgr = null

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

const normIsoSec = (s) => (s ? new Date(s).toISOString().replace(/\.\d{3}Z$/, 'Z') : '')

function keepHistory(list, entry, key, limit) {
  const k = entry[key]
  const rest = (Array.isArray(list) ? list : []).filter((it) => it && it[key] !== k)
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

async function saveDoc(ref, data) {
  await ref.set(data)
}

async function shopStale(ctx) {
  const snap = await ctx.db.collection('counters')
    .where({ _id: ctx._.in(['rotation', 'xur']) })
    .field({ stale: true, ada: true })
    .limit(2)
    .get()
  const byId = {}
  for (const d of snap.data) byId[d._id] = d
  const rDoc = byId.rotation
  const xDoc = byId.xur
  let evStale = null
  let adaErr = null
  let xurStale = null
  if (rDoc && (rDoc.stale || (rDoc.ada && rDoc.ada.error))) {
    const { eververseWindow, weeklyCycleRange } = ctx.eververseMod()
    if (rDoc.stale && rDoc.stale.cycleStart === eververseWindow().cycleStart) evStale = rDoc.stale
    if (rDoc.ada && rDoc.ada.error && rDoc.ada.cycleStart === weeklyCycleRange().cycleStart) adaErr = rDoc.ada.error
  }
  if (xDoc && xDoc.stale) {
    const { currentXurWindow } = ctx.xurMod()
    if (normIsoSec(xDoc.stale.arrival) === currentXurWindow().arrival) xurStale = xDoc.stale
  }
  if (!evStale && !xurStale && !adaErr) return null
  return {
    ...(evStale ? { eververse: evStale } : {}),
    ...(xurStale ? { xur: xurStale } : {}),
    ...(adaErr ? { ada: { reason: adaErr } } : {})
  }
}

async function syncRotation(ctx, customSlots, customAdaSlots, opts = {}) {
  const { syncEververse, fetchLiveFeed, fetchAdaSlots, eververseWindow, weeklyCycleRange, slotsSignature, adaSignature } = ctx.eververseMod()
  const force = Boolean(opts && opts.force)
  const hasCustom = Array.isArray(customSlots) && customSlots.length > 0
  const hasCustomAda = Array.isArray(customAdaSlots)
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
      if (prev && Array.isArray(prev.items) && prev.items.length && prev.cycleStart) {
        const stale = {
          cycleStart: win.cycleStart,
          reason,
          at: now.toISOString().replace(/\.\d{3}Z$/, 'Z'),
          attempts: ((prev.stale && prev.stale.cycleStart === win.cycleStart ? prev.stale.attempts : 0) || 0) + 1
        }
        await ctx.rot.update({ stale })
        await publish(ctx, 'eververse.json', publicEververse({ ...prev, stale }))
      }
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
  await saveDoc(ctx.rot, {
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
  const { syncXur, arrivalStaleReason, fetchLiveXurInput, currentXurWindow, xurSignature } = ctx.xurMod()
  const force = Boolean(opts && opts.force)
  const hasCustom = Boolean(rawKyberData && typeof rawKyberData === 'object')
  const now = new Date()
  const win = currentXurWindow()
  const prev = (await ctx.xurDoc.get()).data[0] || null
  if (opts && opts.republish && prev && Array.isArray(prev.items) && prev.items.length) {
    await publish(ctx, 'xur.json', publicXur(prev))
    return { ok: 1, republished: 1, total: prev.total }
  }
  const history = Array.isArray(prev && prev.history) ? prev.history : []

  if (!force && !hasCustom && prev && prev.fresh === true && !prev.stale && normIsoSec(prev.arrival) === win.arrival) {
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
  const inArrival = normIsoSec(input.arrival || win.arrival)

  if (!force && !hasCustom) {
    const arrReason = arrivalStaleReason(input)
    const curEntry = history.find((h) => normIsoSec(h.arrival) === inArrival)
    if (!arrReason && curEntry && curEntry.sig === sig && prev && prev.fresh === true && !prev.stale) {
      return {
        ok: 1,
        skipped: 1,
        total: prev.total,
        updatedAt: prev.updatedAt,
        arrival: prev.arrival,
        departure: prev.departure
      }
    }
    const dupSig = !curEntry && history.some((h) => h.sig === sig)
    if (arrReason || dupSig) {
      const reason = arrReason || '仄轮换源与前几周重复，疑似尚未刷新'
      if (prev && Array.isArray(prev.items) && prev.items.length && prev.arrival) {
        const stale = {
          arrival: win.arrival,
          reason,
          at: now.toISOString().replace(/\.\d{3}Z$/, 'Z'),
          attempts: ((prev.stale && prev.stale.arrival === win.arrival ? prev.stale.attempts : 0) || 0) + 1
        }
        await ctx.xurDoc.update({ stale })
        await publish(ctx, 'xur.json', publicXur({ ...prev, stale }))
      }
      throw new Error(reason)
    }
  }

  const payload = await syncXur(ctx.BUNGIE_KEY, input)
  const nextHistory = keepHistory(history, {
    arrival: normIsoSec(payload.arrival),
    departure: normIsoSec(payload.departure),
    sig,
    total: payload.total,
    updatedAt: payload.updatedAt
  }, 'arrival', 4)

  await publish(ctx, 'xur.json', publicXur(payload))
  await saveDoc(ctx.xurDoc, {
    ...payload,
    fresh: true,
    stale: null,
    sig,
    history: nextHistory
  })
  return { ok: 1, total: payload.total, updatedAt: payload.updatedAt, arrival: payload.arrival, departure: payload.departure }
}

module.exports = { publish, shopStale, syncRotation, syncXurInventory }
