window.starsidePyVer = "2bd2c9c7";
(function () {
  'use strict';

  function create(D, ITEMS, EN, ALIASES) {
    if (!D) return null;

    var SET = null;
    function itemSet() {
      if (SET) return SET;
      SET = Object.create(null);
      if (ITEMS) {
        for (var i = 0; i < ITEMS.length; i++) SET[ITEMS[i]] = 1;
      }
      return SET;
    }

    function foldName(s) {
      s = String(s || '').replace(/^\s+|\s+$/g, '');
      s = s.replace(/([\u4e00-\u9fff])[ \u00a0](?=[0-9A-Za-z])/g, '$1');
      s = s.replace(/([0-9A-Za-z%])[ \u00a0](?=[\u4e00-\u9fff])/g, '$1');
      s = s.replace(/（[^（）]*）$/, '');
      return s.replace(/^\s+|\s+$/g, '');
    }

    function isItem(name) {
      var bag = itemSet();
      if (bag[name]) return true;
      var n = foldName(name);
      return n !== name && !!bag[n];
    }

    var DPY = Object.create(null);
    var dKeys = Object.keys(D);
    for (var dk = 0; dk < dKeys.length; dk++) {
      var dch = dKeys[dk];
      DPY[dch] = D[dch].split(',');
    }

    var ENI = null;
    function enMap() {
      if (ENI) return ENI;
      ENI = Object.create(null);
      if (ITEMS && EN) {
        for (var i = 0; i < ITEMS.length; i++) {
          if (EN[i]) {
            var parts = String(EN[i]).split('\t').filter(Boolean);
            if (!parts.length) continue;
            ENI[ITEMS[i]] = {
              raw: parts[0],
              raws: parts,
              lows: parts.map(function (p) { return p.toLowerCase(); }),
              foldeds: parts.map(foldEn),
            };
          }
        }
      }
      return ENI;
    }

    function enInfoOf(name) {
      var bag = enMap();
      if (bag[name]) return bag[name];
      var n = foldName(name);
      return n !== name && bag[n] ? bag[n] : null;
    }

    function enOf(name) {
      var info = enInfoOf(name);
      return info ? info.raw : '';
    }

    function ensOf(name) {
      var info = enInfoOf(name);
      return info ? info.raws.slice() : [];
    }

    function foldEn(s) {
      return String(s || '').toLowerCase().replace(/[\s.'’/-]/g, '');
    }

    function match(text, q) {
      q = String(q).toLowerCase();
      text = String(text).toLowerCase();
      var qLen = q.length;
      if (!qLen) return true;
      var tLen = text.length;
      if (!tLen) return false;
      var memo = new Uint8Array(tLen * qLen);
      function walk(ti, qi) {
        if (qi >= qLen) return true;
        if (ti >= tLen) return false;
        var idx = ti * qLen + qi;
        var seen = memo[idx];
        if (seen) return seen === 2;
        var ch = text.charAt(ti);
        var code = ch.charCodeAt(0);
        if (code < 48 || (code > 57 && code < 97) || (code > 122 && (code < 0x4e00 || code > 0x9fff))) {
          var skipOk = walk(ti + 1, qi) || (ch === q.charAt(qi) && walk(ti + 1, qi + 1));
          memo[idx] = skipOk ? 2 : 1;
          return skipOk;
        }
        if (ch === q.charAt(qi) && walk(ti + 1, qi + 1)) {
          memo[idx] = 2;
          return true;
        }
        var pys = DPY[ch];
        if (pys) {
          for (var i = 0; i < pys.length; i++) {
            var py = pys[i], max = 0;
            while (max < py.length && qi + max < qLen && py.charAt(max) === q.charAt(qi + max)) max++;
            for (var n = max; n >= 1; n--) {
              var rest = qi + n === qLen;
              var full = n === py.length;
              var ini = n === 1 || (n === 2 && py.charAt(1) === 'h' && 'zcs'.indexOf(py.charAt(0)) >= 0);
              if ((full || rest || ini) && walk(ti + 1, qi + n)) {
                memo[idx] = 2;
                return true;
              }
            }
          }
        }
        memo[idx] = 1;
        return false;
      }
      for (var s = 0; s < tLen; s++) {
        if (walk(s, 0)) return true;
      }
      return false;
    }

    var ALIAS_ROWS = [];
    if (ALIASES && typeof ALIASES === 'object') {
      var aKeys = Object.keys(ALIASES);
      for (var ak = 0; ak < aKeys.length; ak++) {
        var target = aKeys[ak];
        var list = ALIASES[target];
        if (!Array.isArray(list)) continue;
        for (var ai = 0; ai < list.length; ai++) {
          var alias = String(list[ai] || '').trim().toLowerCase();
          if (!alias) continue;
          ALIAS_ROWS.push({
            target: target,
            alias: alias,
            ascii: /^[a-z0-9]+$/.test(alias),
          });
        }
      }
    }

    var EXPAND_CACHE = Object.create(null);
    var EXPAND_COUNT = 0;
    function expandRaw(q) {
      var cached = EXPAND_CACHE[q];
      if (cached) return cached;
      var out = [], seen = Object.create(null);
      for (var i = 0; i < ALIAS_ROWS.length; i++) {
        var row = ALIAS_ROWS[i];
        var ok = row.ascii
          ? (row.alias.length <= 4 ? row.alias === q : (q.length >= 3 && row.alias.indexOf(q) === 0))
          : (q.length >= 2 && row.alias.indexOf(q) === 0);
        if (ok && !seen[row.target]) {
          seen[row.target] = 1;
          out.push(row.target);
        }
      }
      if (EXPAND_COUNT >= 256) {
        EXPAND_CACHE = Object.create(null);
        EXPAND_COUNT = 0;
      }
      EXPAND_CACHE[q] = out;
      EXPAND_COUNT++;
      return out;
    }

    function expand(term) {
      var q = String(term || '').trim().toLowerCase();
      if (!q || !ALIAS_ROWS.length) return [];
      return expandRaw(q).slice();
    }

    var NAME_META = Object.create(null);
    function nameMeta(name) {
      var key = String(name || '');
      var m = NAME_META[key];
      if (m) return m;
      var bag = itemSet();
      var py = !!bag[key];
      var folded = null;
      if (!py) {
        folded = foldName(key);
        if (folded !== key && bag[folded]) py = true;
      }
      var enInfo = null;
      if (py) {
        var em = enMap();
        enInfo = em[key] || null;
        if (!enInfo) {
          if (folded === null) folded = foldName(key);
          if (folded !== key && em[folded]) enInfo = em[folded];
        }
      }
      m = {
        low: key.toLowerCase(),
        py: py,
        enLows: enInfo ? enInfo.lows : null,
        enFoldeds: enInfo ? enInfo.foldeds : null,
      };
      NAME_META[key] = m;
      return m;
    }

    var TERM_META = Object.create(null);
    var TERM_COUNT = 0;
    function termMeta(t) {
      var m = TERM_META[t];
      if (m) return m;
      var q = String(t).trim().toLowerCase();
      var alts = (q && ALIAS_ROWS.length) ? expandRaw(q) : [];
      var altsLow = alts.length ? alts.map(function (a) { return a.toLowerCase(); }) : null;
      m = {
        tf: foldEn(t),
        hasAscii: /[a-z]/.test(t),
        altsLow: altsLow,
      };
      if (TERM_COUNT >= 256) {
        TERM_META = Object.create(null);
        TERM_COUNT = 0;
      }
      TERM_META[t] = m;
      TERM_COUNT++;
      return m;
    }

    function hit(name, terms) {
      var m = nameMeta(name);
      var low = m.low;
      var py = m.py;
      var enLows = m.enLows;
      var enFoldeds = m.enFoldeds;
      for (var i = 0; i < terms.length; i++) {
        var t = terms[i];
        if (!t) continue;
        if (low.indexOf(t) !== -1) continue;
        if (enLows) {
          var enHit = false;
          for (var e = 0; e < enLows.length; e++) {
            if (enLows[e].indexOf(t) !== -1) { enHit = true; break; }
          }
          if (enHit) continue;
        }
        var tm = termMeta(t);
        if (tm.tf && enFoldeds) {
          var efHit = false;
          for (var f = 0; f < enFoldeds.length; f++) {
            if (enFoldeds[f].indexOf(tm.tf) !== -1) { efHit = true; break; }
          }
          if (efHit) continue;
        }
        if (tm.altsLow) {
          var aliasOk = false;
          for (var j = 0; j < tm.altsLow.length; j++) {
            if (low.indexOf(tm.altsLow[j]) !== -1) { aliasOk = true; break; }
          }
          if (aliasOk) continue;
        }
        if (py && tm.hasAscii && match(name, t)) continue;
        return false;
      }
      return true;
    }

    window.starsidePy = { match: match, hit: hit, isItem: isItem, enOf: enOf, ensOf: ensOf, expand: expand };
    return window.starsidePy;
  }

  window.starsidePyInit = function (pack) {
    if (!pack || !pack.d) return null;
    window.starsidePinyin = pack.d;
    window.starsidePyItems = pack.w;
    window.starsidePyEn = pack.e;
    window.starsidePyAliases = pack.a || null;
    return create(pack.d, pack.w, pack.e, pack.a);
  };

  if (window.starsidePinyin) {
    create(window.starsidePinyin, window.starsidePyItems, window.starsidePyEn, window.starsidePyAliases);
    window.starsidePyReady = Promise.resolve(window.starsidePy);
    return;
  }

  if (typeof document !== 'undefined' && window.starsideBoot && typeof window.starsideBoot.load === 'function') {
    var here = (document.currentScript && document.currentScript.src) || location.href;
    var dictUrl = new URL('pinyin-dict.json.gz', here).href;
    window.starsidePyReady = window.starsideBoot.load(
      dictUrl,
      window.starsidePyVer || ''
    ).then(function (pack) {
      if (window.starsidePy) return window.starsidePy;
      var py = window.starsidePyInit(pack);
      if (!py) throw new Error('拼音词典格式错误');
      return py;
    });
  }
})();
