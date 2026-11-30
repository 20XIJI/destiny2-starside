/* 全站图标加速 Service Worker（严格白名单）：
   只拦截已打包图标、内容哈希 .webp 与 .woff2 字体；HTML、JS、CSS、JSON、API 与动态轮换全部透传。
   与装备库共用 starside-packs-v1 Cache API 桶，避免重复下载。 */
'use strict';

importScripts('./assets/packs/sw-ver.js');

var PACK_VER = self.SS_PACK_VER || '';
var CACHE_PACKS = 'starside-packs-v1';
var CACHE_IMMUTABLE = 'starside-ico-v1';
var CACHE_META = 'starside-meta-v1';
var KEEP_CACHES = {
  'starside-packs-v1': 1,
  'starside-ico-v1': 1,
  'starside-meta-v1': 1,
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
var HASHED_WEBP = /^(?:assets\/icons\/[A-Za-z0-9_-]{16,}\.webp|(?:[a-z0-9-]+\/)+icons\/[0-9a-f]{10}\.webp|assets\/[0-9a-f]{10}\.webp)$/;
var FONT_WOFF2 = /^assets\/fonts\/[^/]+\.woff2$/;
var MAX_MEM_PACKS = 5;

var manifestMem = null;
var manifestPromise = null;
var memPacks = Object.create(null);
var memOrder = [];
var inflightPacks = Object.create(null);

function scopeUrl() {
  return new URL('./', self.registration.scope).href;
}

function scopePath() {
  return new URL('./', self.registration.scope).pathname;
}

function decodeGz(buf) {
  var head = new Uint8Array(buf, 0, 2);
  if (head[0] !== 31 || head[1] !== 139) {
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
  return { ver: raw.ver, packs: raw.packs || {}, dirs: dirs, files: files, pagePacks: pagePacks };
}

function loadManifest() {
  if (manifestMem) { return Promise.resolve(manifestMem); }
  if (manifestPromise) { return manifestPromise; }
  if (!PACK_VER) { return Promise.resolve(null); }
  var url = scopeUrl() + 'assets/packs/index.json.gz?v=' + PACK_VER;
  var hit = false;
  var cacheRef = null;
  manifestPromise = caches.open(CACHE_META).catch(function () { return null; }).then(function (cache) {
    cacheRef = cache;
    return (cache ? cache.match(url).catch(function () { return null; }) : Promise.resolve(null)).then(function (res) {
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

function loadPack(manifest, id) {
  if (memPacks[id]) {
    rememberPack(id, memPacks[id]);
    return Promise.resolve(memPacks[id]);
  }
  if (inflightPacks[id]) { return inflightPacks[id]; }
  var ver = manifest.packs[id];
  if (!ver) { return Promise.reject(new Error('unknown pack ' + id)); }
  var url = scopeUrl() + 'assets/packs/' + id + '.bin?v=' + ver;
  var hit = false;
  var cacheRef = null;
  var p = caches.open(CACHE_PACKS).catch(function () { return null; }).then(function (cache) {
    cacheRef = cache;
    return (cache ? cache.match(url).catch(function () { return null; }) : Promise.resolve(null)).then(function (res) {
      if (res) { hit = true; return res.arrayBuffer(); }
      return fetch(url).then(function (net) {
        if (!net.ok) { throw new Error('pack ' + id + ' ' + net.status); }
        return net.arrayBuffer();
      });
    }).then(function (buf) {
      var parsed = parsePack(buf);
      rememberPack(id, parsed);
      if (cache && !hit) {
        cache.put(url, new Response(buf)).then(function () {
          return cache.keys();
        }).then(function (keys) {
          var needle = '/' + id + '.bin?v=';
          return Promise.all(keys.filter(function (k) {
            return k.url.indexOf(needle) !== -1 && k.url !== url;
          }).map(function (k) { return cache.delete(k); }));
        }).catch(function () {});
      }
      delete inflightPacks[id];
      return parsed;
    });
  }).catch(function (err) {
    if (cacheRef && hit) { cacheRef.delete(url).catch(function () {}); }
    delete inflightPacks[id];
    throw err;
  });
  inflightPacks[id] = p;
  return p;
}

function cacheFirst(cacheName, request) {
  return caches.open(cacheName).then(function (cache) {
    return cache.match(request).then(function (hit) {
      if (hit) { return hit; }
      return fetch(request).then(function (net) {
        if (net && net.ok && net.type === 'basic') {
          cache.put(request, net.clone()).catch(function () {});
        }
        return net;
      });
    });
  }).catch(function () {
    return fetch(request);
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

function loadCachedPack(manifest, id) {
  if (memPacks[id]) {
    rememberPack(id, memPacks[id]);
    return Promise.resolve(memPacks[id]);
  }
  if (inflightPacks[id]) { return inflightPacks[id]; }
  var ver = manifest.packs[id];
  if (!ver) { return Promise.resolve(null); }
  var url = scopeUrl() + 'assets/packs/' + id + '.bin?v=' + ver;
  return caches.open(CACHE_PACKS).then(function (cache) {
    return cache.match(url).then(function (res) {
      if (!res) { return null; }
      return res.arrayBuffer().then(function (buf) {
        var parsed = parsePack(buf);
        rememberPack(id, parsed);
        return parsed;
      }).catch(function () {
        cache.delete(url).catch(function () {});
        return null;
      });
    });
  }).catch(function () { return null; });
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
    return loadCachedPack(manifest, pid).then(function (cached) {
      if (cached) { return packResponse(cached, request, rel); }
      if (!allowColdPack(manifest, pid, request.referrer)) {
        return fallbackIcon(request, rel);
      }
      return loadPack(manifest, pid).then(function (pack) {
        return packResponse(pack, request, rel);
      });
    }).catch(function () {
      return fallbackIcon(request, rel);
    });
  });
}

self.addEventListener('install', function (event) {
  event.waitUntil(
    loadManifest().then(function () { return self.skipWaiting(); })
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
        var base = scopeUrl() + 'assets/packs/';
        var validMeta = base + 'index.json.gz?v=' + manifest.ver;
        var validPacks = Object.create(null);
        for (var pid in manifest.packs) {
          validPacks[base + pid + '.bin?v=' + manifest.packs[pid]] = 1;
        }
        return Promise.all([
          caches.open(CACHE_META).then(function (c) {
            return c.keys().then(function (ks) {
              return Promise.all(ks.filter(function (k) { return k.url !== validMeta; })
                .map(function (k) { return c.delete(k); }));
            });
          }),
          caches.open(CACHE_PACKS).then(function (c) {
            return c.keys().then(function (ks) {
              return Promise.all(ks.filter(function (k) { return !validPacks[k.url]; })
                .map(function (k) { return c.delete(k); }));
            });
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
  if (!rel || SEMANTIC_SKIP[rel]) { return; }

  if (FONT_WOFF2.test(rel)) {
    event.respondWith(cacheFirst(CACHE_IMMUTABLE, req));
    return;
  }
  var isWebp = rel.slice(-5) === '.webp';
  var isSetPng = rel.indexOf('armor-sets/icons/') === 0 && rel.slice(-4) === '.png';
  if (!isWebp && !isSetPng) { return; }

  event.respondWith(serveIcon(req, rel));
});
