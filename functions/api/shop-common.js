'use strict'

const fs = require('fs')
const path = require('path')

const BUNGIE_API_ROOT = 'https://www.bungie.net/Platform'
const BUNGIE_CDN_ROOT = 'https://www.bungie.net'

const HASH_RE = /^\d+$/

function absUrl(p, { strictCommon = false } = {}) {
  if (!p || typeof p !== 'string') return ''
  const s = p.trim()
  if (!s || /[\s"'<>\\]/.test(s) || s.includes('..')) return ''
  if (strictCommon) {
    if (s.startsWith(BUNGIE_CDN_ROOT + '/common/')) return s
    return s.startsWith('/common/') ? BUNGIE_CDN_ROOT + s : ''
  }
  if (s.startsWith(BUNGIE_CDN_ROOT + '/')) return s
  if (/^\/(?!\/)/.test(s)) return BUNGIE_CDN_ROOT + s
  return ''
}

function isoSec(d = new Date()) {
  return (d instanceof Date ? d : new Date(d)).toISOString().replace(/\.\d{3}Z$/, 'Z')
}

function getApiKey() {
  if (process.env.BUNGIE_API_KEY) return process.env.BUNGIE_API_KEY
  for (const rel of ['../../.env.local', '../.env.local']) {
    const envPath = path.resolve(__dirname, rel)
    if (fs.existsSync(envPath)) {
      const text = fs.readFileSync(envPath, 'utf8')
      const match = text.match(/^\s*BUNGIE_API_KEY\s*=\s*(.+)$/m)
      if (match) return match[1].trim()
    }
  }
  return null
}

async function sleep(ms) {
  if (typeof setTimeout === 'function') {
    await new Promise((r) => setTimeout(r, ms))
  }
}

async function fetchWithRetry(url, options, retries = 3) {
  let lastErr = null
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const sig = (!options || !options.signal) && typeof AbortSignal !== 'undefined' && AbortSignal.timeout
        ? AbortSignal.timeout(15000) : undefined
      const res = await fetch(url, sig ? { ...options, signal: sig } : options)
      if (res.status >= 500 && attempt < retries) {
        lastErr = new Error(`HTTP ${res.status} (${url})`)
        await sleep(400 * attempt)
        continue
      }
      return res
    } catch (err) {
      const detail = err?.cause ? `${err.message} (${err.cause.code || err.cause.message || err.cause})` : (err?.message || String(err))
      lastErr = new Error(`网络请求失败 [${attempt}/${retries}] ${url}: ${detail}`)
      if (attempt < retries) {
        await sleep(500 * attempt)
      }
    }
  }
  throw lastErr
}

function formatName(s) {
  if (!s) return ''
  return String(s)
    .replace(/([\u4e00-\u9fa5])([A-Za-z0-9])/g, '$1 $2')
    .replace(/([A-Za-z0-9])([\u4e00-\u9fa5])/g, '$1 $2')
}

async function fetchWpHtml(url, ua, label) {
  const res = await fetchWithRetry(url, { headers: { 'User-Agent': ua } })
  if (!res.ok) throw new Error(`${label} HTTP ${res.status}`)
  const data = await res.json()
  const html = data?.content?.rendered || ''
  if (!html) throw new Error(`${label} content.rendered 为空`)
  return html
}

function assertBungieResponse(data, errLabel) {
  if (data && data.ErrorCode != null && data.ErrorCode !== 1) {
    const msg = data.Message || data.ErrorStatus || 'unknown'
    throw new Error(`${errLabel} Bungie Error ${data.ErrorCode}: ${msg}`)
  }
  if (!data || !data.Response || typeof data.Response !== 'object' || Array.isArray(data.Response)) {
    throw new Error(`${errLabel} 响应缺少 Response`)
  }
  return data.Response
}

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

async function runBatched(items, fn, batch = 4) {
  const out = []
  for (let i = 0; i < items.length; i += batch) {
    const part = await Promise.all(items.slice(i, i + batch).map((item, j) => fn(item, i + j)))
    out.push(...part)
  }
  return out
}

async function fetchBungieJson(endpointPath, apiKey, ua, errLabel) {
  const res = await fetchWithRetry(`${BUNGIE_API_ROOT}${endpointPath}`, {
    headers: {
      'X-API-Key': apiKey,
      'User-Agent': ua
    }
  })
  if (!res.ok) throw new Error(`${errLabel} HTTP ${res.status}`)
  const data = await res.json()
  return assertBungieResponse(data, errLabel)
}

async function fetchManifestEntity(type, hash, apiKey, ua, errLabel) {
  const h = String(hash ?? '').trim()
  if (!HASH_RE.test(h)) throw new Error(`${errLabel || type} 非法 hash: ${h}`)
  return fetchBungieJson(`/Destiny2/Manifest/${type}/${h}/?lc=zh-chs`, apiKey, ua, errLabel || `${type} ${h}`)
}

function fetchManifestItem(hash, apiKey, ua, errLabel) {
  return fetchManifestEntity('DestinyInventoryItemDefinition', hash, apiKey, ua, errLabel)
}

module.exports = {
  BUNGIE_API_ROOT, BUNGIE_CDN_ROOT, HASH_RE,
  getApiKey, sleep, fetchWithRetry, formatName, decodeEntities, runBatched,
  absUrl, isoSec, fetchWpHtml, assertBungieResponse,
  fetchBungieJson, fetchManifestEntity, fetchManifestItem,
}
