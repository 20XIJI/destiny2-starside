'use strict';

importScripts('./assets/packs/sw-ver.js');

var PACK_VER = self.SS_PACK_VER || '';
var CACHE_PACKS = 'starside-packs-v1';
var CACHE_IMMUTABLE = 'starside-ico-v1';
var CACHE_META = 'starside-meta-v1';
var CACHE_SHELL = 'starside-shell-v1';
var KEEP_CACHES = {
  'starside-packs-v1': 1,
  'starside-ico-v1': 1,
  'starside-meta-v1': 1,
  'starside-shell-v1': 1,
  'starside-wpn-v1': 1,
  'starside-builds-v1': 1,
  'starside-data-v1': 1
};
var SEMANTIC_SKIP = {
  'assets/icons/dust.webp': 1,
  'assets/icons/coin.webp': 1,
  'assets/icons/glimmer.webp': 1,
  'assets/icons/silver.webp': 1
};
var STRICT_HTML = {
  'weapons/index.html': 1,
  'builds/index.html': 1,
  'builds/sets/index.html': 1,
  'builds/view/index.html': 1
};
var HASHED_WEBP = /^(?:assets\/icons\/[A-Za-z0-9_-]{16,}\.webp|(?:[a-z0-9-]+\/)+icons\/[0-9a-f]{10}\.webp|assets\/[0-9a-f]{10}\.webp)$/;
var HASHED_MP4 = /^assets\/[0-9a-f]{10}\.mp4$/;
var FONT_WOFF2 = /^assets\/fonts\/[^/]+\.woff2$/;
var MAX_MEM_PACKS = 5;
var MAX_FRESH_CLIENTS = 32;
var UPDATE_COOLDOWN_MS = 30000;
var REMOTE_VER_TTL_MS = 60000;
var VER_OK_TTL_MS = 60000;
var HTML_SWR_TTL_MS = 300000;
var VER_RE = /SS_PACK_VER\s*=\s*["']([0-9A-Za-z_-]{6,32})["']/;

var manifestMem = null;
var manifestPromise = null;
var memPacks = Object.create(null);
var memOrder = [];
var inflightPacks = Object.create(null);
var remoteNewVer = '';
var remoteNewVerAt = 0;
var lastVerOkAt = 0;
var htmlRefreshedAt = Object.create(null);
var updatePending = false;
var lastUpdateTryAt = 0;
var freshClients = Object.create(null);
var freshClientOrder = [];
var fallbackFreshVer = '';
var verProbeSeq = 0;

function scopeUrl() {
  return new URL('./', self.registration.scope).href;
}

function scopePath() {
  return new URL('./', self.registration.scope).pathname;
}

function openCache(name) {
  return caches.open(name).catch(function () { return null; });
}

function matchCache(cache, key) {
  return cache ? cache.match(key).catch(function () { return null; }) : Promise.resolve(null);
}

function pruneCache(cacheOrName, dropFn) {
  var p = typeof cacheOrName === 'string' ? openCache(cacheOrName) : Promise.resolve(cacheOrName);
  return p.then(function (cache) {
    if (!cache) { return; }
    return cache.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) {
        return dropFn(k.url);
      }).map(function (k) { return cache.delete(k); }));
    });
  }).catch(function () {});
}

function withBg(event, fn) {
  var tasks = [];
  function bg(p) {
    tasks.push(Promise.resolve(p).catch(function () {}));
  }
  var out = Promise.resolve().then(function () { return fn(bg); });
  if (event && typeof event.waitUntil === 'function') {
    event.waitUntil(out.catch(function () {}).then(function () {
      return Promise.all(tasks);
    }));
  }
  return out;
}

function putIfBasic(cacheOrName, key, net) {
  if (!net || !net.ok || net.type !== 'basic' || net.redirected) { return null; }
  var copy = net.clone();
  return typeof cacheOrName === 'string'
    ? openCache(cacheOrName).then(function (c) { return c && c.put(key, copy); })
    : cacheOrName.put(key, copy);
}

function decodeGz(buf) {
  var head = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
  if (head.length < 2 || head[0] !== 31 || head[1] !== 139) {
    return Promise.resolve(new TextDecoder().decode(buf));
  }
  if (typeof DecompressionStream !== 'function') {
    return Promise.reject(new Error('no DecompressionStream'));
  }
  return new Response(
    new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))
  ).text();
}

function parsePack(buf) {
  var u8 = new Uint8Array(buf);
  if (u8.byteLength < 8 || u8[0] !== 83 || u8[1] !== 83 || u8[2] !== 73 || u8[3] !== 80) {
    throw new Error('invalid pack magic');
  }
  var hlen = new DataView(buf).getUint32(4, true);
  if (8 + hlen > u8.byteLength) { throw new Error('truncated pack header'); }
  var entries = JSON.parse(new TextDecoder().decode(u8.subarray(8, 8 + hlen)));
  var off = 8 + hlen;
  var map = Object.create(null);
  for (var i = 0; i < entries.length; i++) {
    var len = entries[i][1];
    if (off + len > u8.byteLength) { throw new Error('truncated pack body'); }
    map[entries[i][0]] = [off, len];
    off += len;
  }
  return { u8: u8, map: map };
}

function expandManifest(raw) {
  var files = Object.create(null);
  var assets = raw.a || {};
  var pid, list, i;
  for (pid in assets) {
    list = assets[pid];
    for (i = 0; i < list.length; i++) {
      files['assets/icons/' + list[i] + '.webp'] = pid;
    }
  }
  var misc = raw.m || {};
  for (pid in misc) {
    list = misc[pid];
    for (i = 0; i < list.length; i++) {
      files[list[i]] = pid;
    }
  }
  var dirs = [];
  var rawDirs = raw.dirs || {};
  for (var pref in rawDirs) {
    dirs.push([pref, rawDirs[pref]]);
  }
  var pagePacks = Object.create(null);
  var rawPages = raw.p || {};
  for (var pk in rawPages) {
    var set = Object.create(null);
    list = rawPages[pk];
    for (i = 0; i < list.length; i++) {
      set[list[i]] = 1;
    }
    pagePacks[pk] = set;
  }
  var shell = Object.create(null);
  var rawShell = raw.s || {};
  for (var sr in rawShell) {
    shell[sr] = rawShell[sr];
  }
  return { ver: raw.ver, packs: raw.packs || {}, dirs: dirs, files: files, pagePacks: pagePacks, shell: shell };
}

function loadManifest() {
  if (manifestMem) { return Promise.resolve(manifestMem); }
  if (manifestPromise) { return manifestPromise; }
  if (!PACK_VER) { return Promise.resolve(null); }
  var url = scopeUrl() + 'assets/packs/index.json.gz?v=' + PACK_VER;
  var hit = false;
  var cacheRef = null;
  manifestPromise = openCache(CACHE_META).then(function (cache) {
    cacheRef = cache;
    return matchCache(cache, url).then(function (res) {
      if (res) { hit = true; return res.arrayBuffer(); }
      return fetch(url).then(function (net) {
        if (!net.ok) { throw new Error('manifest ' + net.status); }
        return net.arrayBuffer();
      });
    }).then(function (buf) {
      return decodeGz(buf).then(function (txt) {
        var raw = JSON.parse(txt);
        if (!raw || raw.ver !== PACK_VER || !raw.packs) {
          throw new Error('manifest version mismatch');
        }
        if (cache && !hit) {
          cache.put(url, new Response(buf)).catch(function () {});
        }
        manifestMem = expandManifest(raw);
        return manifestMem;
      });
    });
  }).catch(function () {
    if (cacheRef && hit) { cacheRef.delete(url).catch(function () {}); }
    manifestPromise = null;
    return null;
  });
  return manifestPromise;
}

function lookupPack(manifest, rel) {
  if (!manifest) { return ''; }
  if (manifest.files[rel]) { return manifest.files[rel]; }
  var dirs = manifest.dirs;
  for (var i = 0; i < dirs.length; i++) {
    if (rel.indexOf(dirs[i][0]) === 0) { return dirs[i][1]; }
  }
  return '';
}

function rememberPack(id, parsed) {
  memPacks[id] = parsed;
  var idx = memOrder.indexOf(id);
  if (idx !== -1) { memOrder.splice(idx, 1); }
  memOrder.push(id);
  while (memOrder.length > MAX_MEM_PACKS) {
    var evict = memOrder.shift();
    delete memPacks[evict];
  }
}

function loadPack(manifest, id, allowNet) {
  if (memPacks[id]) {
    rememberPack(id, memPacks[id]);
    return Promise.resolve(memPacks[id]);
  }
  if (inflightPacks[id]) { return inflightPacks[id]; }
  var netOk = allowNet !== false;
  var ver = manifest.packs[id];
  if (!ver) {
    return netOk ? Promise.reject(new Error('unknown pack ' + id)) : Promise.resolve(null);
  }
  var url = scopeUrl() + 'assets/packs/' + id + '.bin?v=' + ver;
  var hit = false;
  var cacheRef = null;
  var p = openCache(CACHE_PACKS).then(function (cache) {
    cacheRef = cache;
    return matchCache(cache, url).then(function (res) {
      if (res) { hit = true; return res.arrayBuffer(); }
      if (!netOk) { return null; }
      return fetch(url).then(function (net) {
        if (!net.ok) { throw new Error('pack ' + id + ' ' + net.status); }
        return net.arrayBuffer();
      });
    }).then(function (buf) {
      if (!buf) { return null; }
      var parsed = parsePack(buf);
      rememberPack(id, parsed);
      if (cache && !hit) {
        var needle = '/' + id + '.bin?v=';
        cache.put(url, new Response(buf)).then(function () {
          return pruneCache(cache, function (u) { return u.indexOf(needle) !== -1 && u !== url; });
        }).catch(function () {});
      }
      if (netOk) { delete inflightPacks[id]; }
      return parsed;
    });
  }).catch(function (err) {
    if (cacheRef && hit) { cacheRef.delete(url).catch(function () {}); }
    if (netOk) {
      delete inflightPacks[id];
      throw err;
    }
    return null;
  });
  if (netOk) { inflightPacks[id] = p; }
  return p;
}

function isBypassShell(rel) {
  return rel === 'api' || rel.indexOf('api/') === 0 ||
    rel === 'admin' || rel.indexOf('admin/') === 0 ||
    rel === 'rotation' || rel.indexOf('rotation/') === 0;
}

function canonicalHtmlRel(rel) {
  if (!rel) { return 'index.html'; }
  if (rel.slice(-1) === '/') { return rel + 'index.html'; }
  if (rel.slice(-5) !== '.html' && rel.lastIndexOf('.') <= rel.lastIndexOf('/')) {
    return rel + '/index.html';
  }
  return rel;
}

function markFreshClient(event, ver) {
  var cid = event && event.resultingClientId;
  if (cid) {
    if (!freshClients[cid]) {
      freshClientOrder.push(cid);
      while (freshClientOrder.length > MAX_FRESH_CLIENTS) {
        delete freshClients[freshClientOrder.shift()];
      }
    }
    freshClients[cid] = ver;
  } else {
    fallbackFreshVer = ver;
  }
}

function hasFreshRemoteVer() {
  return !!(remoteNewVer && Date.now() - remoteNewVerAt < REMOTE_VER_TTL_MS);
}

function rememberRemoteVer(ver) {
  remoteNewVer = ver;
  remoteNewVerAt = ver ? Date.now() : 0;
}

function triggerUpdate() {
  if (updatePending || !self.registration || typeof self.registration.update !== 'function') {
    return Promise.resolve();
  }
  var now = Date.now();
  if (lastUpdateTryAt && now - lastUpdateTryAt < UPDATE_COOLDOWN_MS) {
    return Promise.resolve();
  }
  updatePending = true;
  lastUpdateTryAt = now;
  return Promise.resolve().then(function () {
    return self.registration.update();
  }).catch(function () {}).finally(function () {
    updatePending = false;
  });
}

function isLocalHost() {
  var h = self.location && self.location.hostname;
  return h === 'localhost' || h === '127.0.0.1';
}

function checkRemoteVer() {
  if (hasFreshRemoteVer()) { return Promise.resolve(remoteNewVer); }
  if (!isLocalHost() && lastVerOkAt && Date.now() - lastVerOkAt < VER_OK_TTL_MS) {
    return Promise.resolve(PACK_VER);
  }
  var probeUrl = scopeUrl() + 'assets/packs/sw-ver.js?_=' + Date.now() + '_' + (++verProbeSeq);
  return fetch(probeUrl, { cache: 'no-store' }).then(function (res) {
    if (!res || !res.ok || res.type !== 'basic' || res.redirected) { return null; }
    return res.text();
  }).then(function (txt) {
    if (!txt) { return null; }
    var m = VER_RE.exec(txt);
    var ver = m ? m[1] : null;
    if (ver === PACK_VER) {
      rememberRemoteVer('');
      lastVerOkAt = Date.now();
    } else if (ver) {
      lastVerOkAt = 0;
      rememberRemoteVer(ver);
    }
    return ver;
  }).catch(function () {
    return null;
  });
}

function withNoCache(res) {
  if (!res || !res.ok || res.type !== 'basic' || res.redirected || typeof Headers !== 'function') {
    return res;
  }
  var h = new Headers(res.headers);
  h.set('Cache-Control', 'no-cache');
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText || '',
    headers: h
  });
}

function serveShellAsset(event, request, rel) {
  var cid = event && event.clientId;
  var skewVer = (cid && freshClients[cid]) || fallbackFreshVer;
  if (skewVer) {
    var bypassUrl = skewVer === '__bypass__'
      ? request.url
      : scopeUrl() + rel + '?v=' + skewVer;
    return fetch(bypassUrl, { cache: 'no-cache' }).then(withNoCache);
  }
  return withBg(event, function (bg) {
    return loadManifest().then(function (manifest) {
      var ver = manifest && manifest.shell && manifest.shell[rel];
      if (!ver) { return fetch(request).then(withNoCache); }
      var prefix = scopeUrl() + rel + '?__ssv=';
      var key = prefix + ver;
      var fetchUrl = scopeUrl() + rel + '?v=' + ver;
      return openCache(CACHE_SHELL).then(function (cache) {
        if (!cache) { return fetch(fetchUrl, { cache: 'no-cache' }).then(withNoCache); }
        return matchCache(cache, key).then(function (hit) {
          if (hit) { return withNoCache(hit); }
          return fetch(fetchUrl, { cache: 'no-cache' }).then(function (net) {
            var put = putIfBasic(cache, key, net);
            if (put) {
              bg(put.then(function () {
                return pruneCache(cache, function (u) { return u.indexOf(prefix) === 0 && u !== key; });
              }));
            }
            return withNoCache(net);
          });
        });
      });
    });
  });
}

function fetchHtmlCoherent(event, request, key, bg, onOffline, canon) {
  var verP = checkRemoteVer();
  return fetch(request.url, { cache: 'no-cache' }).then(function (net) {
    return verP.then(function (remoteVer) {
      if (remoteVer === PACK_VER) {
        if (fallbackFreshVer === '__bypass__') { fallbackFreshVer = ''; }
        var put = putIfBasic(CACHE_SHELL, key, net);
        if (put) {
          if (canon) { htmlRefreshedAt[canon] = Date.now(); }
          bg(put);
        }
      } else if (remoteVer) {
        markFreshClient(event, remoteVer);
        bg(triggerUpdate());
      } else {
        markFreshClient(event, '__bypass__');
      }
      return net;
    });
  }, function (err) {
    if (onOffline) { return onOffline(err); }
    throw err;
  });
}

function serveHtml(event, request, rel) {
  if (!PACK_VER) { return fetch(request.url, { cache: 'no-cache' }); }
  var canon = canonicalHtmlRel(rel);
  var key = scopeUrl() + canon + '?__ssv=' + PACK_VER;
  return withBg(event, function (bg) {
    if (STRICT_HTML[canon]) {
      return fetchHtmlCoherent(event, request, key, bg, function (err) {
        return openCache(CACHE_SHELL).then(function (c) { return matchCache(c, key); }).then(function (hit) {
          if (hit) { return hit; }
          throw err;
        });
      }, canon);
    }
    return openCache(CACHE_SHELL).then(function (cache) {
      if (!cache) { return fetchHtmlCoherent(event, request, key, bg, null, canon); }
      return matchCache(cache, key).then(function (hit) {
        if (hit && !remoteNewVer) {
          bg(checkRemoteVer().then(function (remoteVer) {
            if (remoteVer === PACK_VER) {
              var last = htmlRefreshedAt[canon] || 0;
              if (last && Date.now() - last < HTML_SWR_TTL_MS) { return; }
              return fetch(request.url, { cache: 'no-cache' }).then(function (net) {
                var put = putIfBasic(cache, key, net);
                if (put) { htmlRefreshedAt[canon] = Date.now(); }
                return put;
              });
            }
            if (remoteVer) {
              return triggerUpdate();
            }
          }));
          return hit;
        }
        return fetchHtmlCoherent(event, request, key, bg, hit ? function () { return hit; } : null, canon);
      });
    });
  });
}

function sliceRangeResponse(buf, rangeHdr, contentType) {
  var total = buf.byteLength;
  var m = /^bytes=(\d*)-(\d*)$/.exec((rangeHdr || '').trim());
  if (!m) {
    return new Response(buf, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(total),
        'Accept-Ranges': 'bytes'
      }
    });
  }
  var start = m[1] === '' ? Math.max(0, total - Number(m[2])) : Number(m[1]);
  var end = m[2] === '' ? total - 1 : Math.min(total - 1, Number(m[2]));
  if (isNaN(start) || isNaN(end) || start > end || start >= total) {
    return new Response(null, {
      status: 416,
      headers: { 'Content-Range': 'bytes *' + '/' + total }
    });
  }
  var chunk = buf.slice(start, end + 1);
  return new Response(chunk, {
    status: 206,
    headers: {
      'Content-Type': contentType,
      'Content-Range': 'bytes ' + start + '-' + end + '/' + total,
      'Content-Length': String(chunk.byteLength),
      'Accept-Ranges': 'bytes'
    }
  });
}

function serveHashedMp4(request) {
  var rangeHdr = request.headers && typeof request.headers.get === 'function'
    ? request.headers.get('range')
    : null;
  var key = request.url;
  return openCache(CACHE_IMMUTABLE).then(function (cache) {
    return matchCache(cache, key).then(function (hit) {
      if (hit) {
        return rangeHdr
          ? hit.arrayBuffer().then(function (b) { return sliceRangeResponse(b, rangeHdr, 'video/mp4'); })
          : hit;
      }
      return fetch(key).then(function (net) {
        if (!net || !net.ok || net.status !== 200 || net.type !== 'basic' || net.redirected) {
          return net;
        }
        var put = putIfBasic(cache, key, net);
        if (put) { put.catch(function () {}); }
        return rangeHdr
          ? net.arrayBuffer().then(function (b) { return sliceRangeResponse(b, rangeHdr, 'video/mp4'); })
          : net;
      });
    });
  });
}

function cacheFirst(cacheName, request) {
  return openCache(cacheName).then(function (cache) {
    if (!cache) { return fetch(request); }
    return matchCache(cache, request).then(function (hit) {
      if (hit) { return hit; }
      return fetch(request).then(function (net) {
        var put = putIfBasic(cache, request, net);
        if (put) { put.catch(function () {}); }
        return net;
      });
    });
  });
}

function fallbackIcon(request, rel) {
  if (HASHED_WEBP.test(rel)) {
    return cacheFirst(CACHE_IMMUTABLE, request);
  }
  return fetch(request);
}

function pageKeyFromReferrer(referrer) {
  if (!referrer) { return null; }
  var u;
  try { u = new URL(referrer); } catch { return null; }
  if (u.origin !== self.location.origin) { return null; }
  var base = scopePath();
  if (u.pathname.indexOf(base) !== 0) { return null; }
  var rel;
  try { rel = decodeURIComponent(u.pathname.slice(base.length)); } catch { return null; }
  if (rel === 'index.html') { return ''; }
  if (rel.slice(-11) === '/index.html') { return rel.slice(0, -10); }
  return rel;
}

function allowColdPack(manifest, pid, referrer) {
  var key = pageKeyFromReferrer(referrer);
  if (key === null) {
    return pid === 'sets' || pid.indexOf('local-') === 0;
  }
  var allow = manifest.pagePacks && manifest.pagePacks[key];
  return !!(allow && allow[pid]);
}

function packResponse(pack, request, rel) {
  var entry = pack.map[rel];
  if (!entry) { return fallbackIcon(request, rel); }
  var mime = rel.slice(-4) === '.png' ? 'image/png' : 'image/webp';
  return new Response(pack.u8.subarray(entry[0], entry[0] + entry[1]), {
    status: 200,
    headers: {
      'Content-Type': mime,
      'Cache-Control': 'public, max-age=31536000, immutable'
    }
  });
}

function serveIcon(request, rel) {
  return loadManifest().then(function (manifest) {
    var pid = lookupPack(manifest, rel);
    if (!pid) { return fallbackIcon(request, rel); }
    return loadPack(manifest, pid, false).then(function (cached) {
      if (cached) { return packResponse(cached, request, rel); }
      if (!allowColdPack(manifest, pid, request.referrer)) {
        return fallbackIcon(request, rel);
      }
      return loadPack(manifest, pid, true).then(function (pack) {
        return packResponse(pack, request, rel);
      });
    }).catch(function () {
      return fallbackIcon(request, rel);
    });
  });
}

self.addEventListener('install', function (event) {
  event.waitUntil(
    loadManifest().then(function (m) {
      if (!m) { throw new Error('manifest unavailable'); }
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    loadManifest().then(function (manifest) {
      return caches.keys().then(function (names) {
        return Promise.all(names.filter(function (n) {
          return !KEEP_CACHES[n];
        }).map(function (n) { return caches.delete(n); }));
      }).then(function () {
        if (!manifest) { return; }
        var root = scopeUrl();
        var base = root + 'assets/packs/';
        var validMeta = base + 'index.json.gz?v=' + manifest.ver;
        var validPacks = Object.create(null);
        for (var pid in manifest.packs) {
          validPacks[base + pid + '.bin?v=' + manifest.packs[pid]] = 1;
        }
        var validShell = Object.create(null);
        var shellMap = manifest.shell || {};
        for (var srel in shellMap) {
          validShell[root + srel + '?__ssv=' + shellMap[srel]] = 1;
        }
        var htmlSuffix = '?__ssv=' + manifest.ver;
        return Promise.all([
          pruneCache(CACHE_META, function (u) { return u !== validMeta; }),
          pruneCache(CACHE_PACKS, function (u) { return !validPacks[u]; }),
          pruneCache(CACHE_SHELL, function (u) {
            if (validShell[u]) { return false; }
            if (u.indexOf(root) === 0 && u.slice(-htmlSuffix.length) === htmlSuffix) {
              var pathPart = u.slice(root.length, u.length - htmlSuffix.length);
              if (pathPart.slice(-5) === '.html' || pathPart.lastIndexOf('.') <= pathPart.lastIndexOf('/')) {
                return false;
              }
            }
            return true;
          })
        ]);
      }).then(function () { return self.clients.claim(); });
    })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') { return; }
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) { return; }
  var base = scopePath();
  if (url.pathname.indexOf(base) !== 0) { return; }
  var rel;
  try { rel = decodeURIComponent(url.pathname.slice(base.length)); } catch { return; }
  if (rel && SEMANTIC_SKIP[rel]) { return; }
  if (rel === 'sw.js' || rel === 'assets/packs/sw-ver.js') { return; }

  var bypassShell = isBypassShell(rel);
  if (!bypassShell) {
    var isShell = rel.slice(-3) === '.js' || rel.slice(-4) === '.css' || rel.slice(-4) === '.svg';
    if (isShell) {
      event.respondWith(serveShellAsset(event, req, rel));
      return;
    }
    var isHtml = rel === '' || rel.slice(-5) === '.html' ||
      (req.mode === 'navigate' && (rel.slice(-1) === '/' || rel.lastIndexOf('.') <= rel.lastIndexOf('/')));
    if (isHtml) {
      event.respondWith(serveHtml(event, req, rel));
      return;
    }
  }

  if (FONT_WOFF2.test(rel)) {
    event.respondWith(cacheFirst(CACHE_IMMUTABLE, req));
    return;
  }
  if (HASHED_MP4.test(rel)) {
    event.respondWith(serveHashedMp4(req));
    return;
  }
  var isWebp = rel.slice(-5) === '.webp';
  var isSetPng = rel.indexOf('armor-sets/icons/') === 0 && rel.slice(-4) === '.png';
  if (!isWebp && !isSetPng) { return; }

  event.respondWith(serveIcon(req, rel));
});
