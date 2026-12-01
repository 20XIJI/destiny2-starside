'use strict'
/**
 * 永恒之诗与仄（Xûr）轮换同步脚本共享基础设施。
 * 由 tools/build-terms.py 复制到 functions/api/shop-common.js，不手改副本。
 */

const fs = require('fs')
const path = require('path')

function getApiKey() {
  if (process.env.BUNGIE_API_KEY) return process.env.BUNGIE_API_KEY
  const envPath = path.resolve(__dirname, '../.env.local')
  if (fs.existsSync(envPath)) {
    const text = fs.readFileSync(envPath, 'utf8')
    const match = text.match(/^\s*BUNGIE_API_KEY\s*=\s*(.+)$/m)
    if (match) return match[1].trim()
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

module.exports = { getApiKey, sleep, fetchWithRetry, formatName }
