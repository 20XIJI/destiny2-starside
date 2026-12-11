window.starsidePyVer = "6e11c3e7";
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
            var raw = EN[i];
            ENI[ITEMS[i]] = { raw: raw, low: raw.toLowerCase(), folded: foldEn(raw) };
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

    function foldEn(s) {
      return String(s || '').toLowerCase().replace(/[\s.'’-]/g, '');
    }

    function match(text, q) {
      q = String(q).toLowerCase();
      text = String(text).toLowerCase();
      if (!q) return true;
      var memo = {};
      function walk(ti, qi) {
        if (qi >= q.length) return true;
        if (ti >= text.length) return false;
        var key = ti + '/' + qi;
        if (memo[key] !== undefined) return memo[key];
        var ch = text.charAt(ti);
        var code = ch.charCodeAt(0);
        if (code < 48 || (code > 57 && code < 97) || (code > 122 && (code < 0x4e00 || code > 0x9fff))) {
          return (memo[key] = walk(ti + 1, qi) || (ch === q.charAt(qi) && walk(ti + 1, qi + 1)));
        }
        if (ch === q.charAt(qi) && walk(ti + 1, qi + 1)) return (memo[key] = true);
        var pys = DPY[ch];
        if (pys) {
          for (var i = 0; i < pys.length; i++) {
            var py = pys[i], max = 0;
            while (max < py.length && qi + max < q.length && py.charAt(max) === q.charAt(qi + max)) max++;
            for (var n = max; n >= 1; n--) {
              var rest = qi + n === q.length;
              var full = n === py.length;
              var ini = n === 1 || (n === 2 && py.charAt(1) === 'h' && 'zcs'.indexOf(py.charAt(0)) >= 0);
              if ((full || rest || ini) && walk(ti + 1, qi + n)) return (memo[key] = true);
            }
          }
        }
        return (memo[key] = false);
      }
      for (var s = 0; s < text.length; s++) {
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

    function expand(term) {
      var q = String(term || '').trim().toLowerCase();
      if (!q || !ALIAS_ROWS.length) return [];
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
      return out;
    }

    function hit(name, terms) {
      var low = String(name || '').toLowerCase();
      var py = isItem(name);
      var enInfo = py ? enInfoOf(name) : null;
      var enLow = enInfo ? enInfo.low : '';
      var enFolded = enInfo ? enInfo.folded : '';
      for (var i = 0; i < terms.length; i++) {
        var t = terms[i];
        if (!t) continue;
        if (low.indexOf(t) !== -1) continue;
        if (enLow && enLow.indexOf(t) !== -1) continue;
        var tf = foldEn(t);
        if (tf && enFolded && enFolded.indexOf(tf) !== -1) continue;
        var alts = expand(t);
        var aliasOk = false;
        for (var j = 0; j < alts.length; j++) {
          if (low.indexOf(alts[j].toLowerCase()) !== -1) { aliasOk = true; break; }
        }
        if (aliasOk) continue;
        if (py && /[a-z]/.test(t) && match(name, t)) continue;
        return false;
      }
      return true;
    }

    window.starsidePy = { match: match, hit: hit, isItem: isItem, enOf: enOf, expand: expand };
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
