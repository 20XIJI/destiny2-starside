'use strict';

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.starsideCalcEngine = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const SHIELD_KNOTS = [
    [100, 130],
    [110, 134],
    [120, 137.3],
    [130, 140.1],
    [140, 142.4],
    [150, 144.2],
    [160, 145.8],
    [170, 147],
    [180, 148.1],
    [190, 149.1],
    [200, 150],
  ];

  const PRIMARY_HONING_KNOTS = [
    [0, 0],
    [100, 0.03],
    [120, 0.0475],
    [140, 0.066],
    [160, 0.0835],
    [180, 0.102],
    [200, 0.12],
  ];

  const ELEMENTAL_CHEST_SET = {
    arc: true,
    solar: true,
    void: true,
    stasis: true,
    strand: true,
  };

  const SURGE_TABLE = [0.10, 0.17, 0.22, 0.25];
  const MAX_ONLY_GROUPS = {
    global: true,
    empowering: true,
    surge: true,
    activity: true,
  };

  const CLASS_NAMES = ['泰坦', '猎人', '术士'];

  function clamp(v, lo, hi) {
    if (v < lo) return lo;
    if (v > hi) return hi;
    return v;
  }

  function interpKnots(knots, x) {
    if (x <= knots[0][0]) return knots[0][1];
    const last = knots[knots.length - 1];
    if (x >= last[0]) return last[1];
    for (let i = 0; i < knots.length - 1; i++) {
      const [x0, y0] = knots[i];
      const [x1, y1] = knots[i + 1];
      if (x >= x0 && x <= x1) {
        const t = (x - x0) / (x1 - x0);
        return y0 + t * (y1 - y0);
      }
    }
    return last[1];
  }

  function stateKey(source) {
    return source.id;
  }

  function modeKey(source) {
    return source.id + ':m';
  }

  function getModeIdx(source, state) {
    if (!source || !source.mode) return 0;
    const raw = state ? state[modeKey(source)] : undefined;
    const n = typeof raw === 'number' && Number.isFinite(raw) ? Math.round(raw) : (source.mode.initial || 0);
    const maxIdx = Math.max(0, (source.mode.options ? source.mode.options.length : 1) - 1);
    return clamp(n, 0, maxIdx);
  }

  function isActive(source, state) {
    if (!source || !state) return false;
    const v = state[source.id];
    if (source.kind === 'toggle') return Boolean(v);
    if (source.kind === 'stat') return typeof v === 'number' && Number.isFinite(v) && v > 0;
    if (source.kind === 'stacks') {
      if (source.stacks && source.stacks.zeroActive) {
        return typeof v === 'number' && Number.isFinite(v) && v >= 0;
      }
      return typeof v === 'number' && Number.isFinite(v) && v > 0;
    }
    return Boolean(v);
  }

  const SOURCE_MAP_CACHE = typeof WeakMap === 'function' ? new WeakMap() : null;

  function sourceMap(data) {
    const list = (data && data.sources) || [];
    if (SOURCE_MAP_CACHE && Array.isArray(list)) {
      const hit = SOURCE_MAP_CACHE.get(list);
      if (hit) return hit;
    }
    const map = Object.create(null);
    for (let i = 0; i < list.length; i++) {
      map[list[i].id] = list[i];
    }
    if (SOURCE_MAP_CACHE && Array.isArray(list)) SOURCE_MAP_CACHE.set(list, map);
    return map;
  }

  function defaults(data) {
    if (data && data.mode === 'dr') {
      return {
        __pressure: 'std',
        __threat: 'none',
        __twisted: false,
      };
    }
    return {
      __enhanced: true,
      __target: 'boss',
      __shield: 'kinetic',
    };
  }

  function isExclusiveSuper(source) {
    return Boolean(source && source.cat === 'supers' && source.super !== false && !source.requires);
  }

  function activeArtifact(data, state) {
    const list = (data && data.sources) || [];
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (s.artifact && isActive(s, state)) {
        return s.artifact;
      }
    }
    return null;
  }

  function artifactLocked(data, state, source) {
    if (!source || !source.artifact) return false;
    const active = activeArtifact(data, state);
    return Boolean(active && active !== source.artifact);
  }

  function activeSuper(data, state) {
    const list = (data && data.sources) || [];
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (isExclusiveSuper(s) && isActive(s, state)) {
        return s;
      }
    }
    return null;
  }

  function superActive(data, state) {
    return Boolean(activeSuper(data, state));
  }

  function chestModUsed(data, state, excludeId) {
    const list = (data && data.sources) || [];
    let used = 0;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (!s.chestMod || s.id === excludeId) continue;
      if (!isActive(s, state)) continue;
      if (s.kind === 'stacks') {
        used += Math.max(0, Math.round(Number(state[s.id]) || 0));
      } else {
        used += 1;
      }
    }
    return used;
  }

  function modRoom(data, state, excludeId) {
    const cap = (data && data.constants && data.constants.chestModCap) || 3;
    return Math.max(0, cap - chestModUsed(data, state, excludeId));
  }

  function chestModLocked(data, state, source) {
    if (!source || !source.chestMod) return false;
    if (isActive(source, state)) return false;
    return modRoom(data, state) <= 0;
  }

  function setPiecesMap(data, state) {
    const byHash = Object.create(null);
    const list = (data && data.sources) || [];
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (!s.setHash || !s.setPieces) continue;
      if (!isActive(s, state)) continue;
      const prev = byHash[s.setHash] || 0;
      if (s.setPieces > prev) byHash[s.setHash] = s.setPieces;
    }
    return byHash;
  }

  function setPiecesUsed(data, state) {
    const byHash = setPiecesMap(data, state);
    let total = 0;
    const keys = Object.keys(byHash);
    for (let i = 0; i < keys.length; i++) total += byHash[keys[i]];
    return total;
  }

  function setRoom(data, state) {
    const cap = (data && data.constants && data.constants.setPieceCap) || 5;
    return Math.max(0, cap - setPiecesUsed(data, state));
  }

  function setLocked(data, state, source) {
    if (!source || !source.setHash || !source.setPieces) return false;
    if (isActive(source, state)) return false;
    const cap = (data && data.constants && data.constants.setPieceCap) || 5;
    const byHash = setPiecesMap(data, state);
    const cur = byHash[source.setHash] || 0;
    const need = Math.max(0, source.setPieces - cur);
    let total = 0;
    const keys = Object.keys(byHash);
    for (let i = 0; i < keys.length; i++) total += byHash[keys[i]];
    return total + need > cap;
  }

  function stackBounds(source) {
    const st = source.stacks || {};
    let min = st.zeroActive ? 0 : 1;
    let max = Infinity;
    if (st.input) {
      if (typeof st.input.min === 'number') min = st.input.min;
      if (typeof st.input.max === 'number') max = st.input.max;
    } else if (Array.isArray(st.options) && st.options.length > 0) {
      min = Math.min.apply(null, st.options);
      max = Math.max.apply(null, st.options);
    }
    return { min, max, options: Array.isArray(st.options) ? st.options : null, hasInput: Boolean(st.input) };
  }

  function sanitizeStackValue(source, raw) {
    if (raw === undefined || raw === null || raw === false || raw === '') return undefined;
    const n = Number(raw);
    if (!Number.isFinite(n)) return undefined;
    const b = stackBounds(source);
    if (!source.stacks || !source.stacks.zeroActive) {
      if (n <= 0) return undefined;
    } else if (n < 0) {
      return undefined;
    }
    if (b.options && !b.hasInput) {
      let best = b.options[0];
      let bestDist = Math.abs(n - best);
      for (let i = 1; i < b.options.length; i++) {
        const d = Math.abs(n - b.options[i]);
        if (d < bestDist) {
          best = b.options[i];
          bestDist = d;
        }
      }
      return best;
    }
    const clamped = clamp(Math.round(n), b.min, b.max);
    return clamped;
  }

  function sanitizeState(data, raw) {
    const out = defaults(data);
    if (!raw || typeof raw !== 'object') return out;
    const isDR = data && data.mode === 'dr';

    if (isDR) {
      const pressures = (data.constants && data.constants.pressures) || [];
      const threats = (data.constants && data.constants.threats) || [];
      if (typeof raw.__pressure === 'string' && pressures.some(function (p) { return p.id === raw.__pressure; })) {
        out.__pressure = raw.__pressure;
      }
      if (typeof raw.__threat === 'string' && threats.some(function (t) { return t.id === raw.__threat; })) {
        out.__threat = raw.__threat;
      }
      out.__twisted = Boolean(raw.__twisted);
    } else {
      out.__enhanced = raw.__enhanced === undefined ? true : Boolean(raw.__enhanced);
      const targets = (data && data.targets) || [];
      const shields = (data && data.shieldTypes) || [];
      if (typeof raw.__target === 'string' && targets.some(function (t) { return t.id === raw.__target; })) {
        out.__target = raw.__target;
      }
      if (typeof raw.__shield === 'string' && shields.some(function (s) { return s.id === raw.__shield; })) {
        out.__shield = raw.__shield;
      }
    }

    const list = (data && data.sources) || [];
    const chestCap = (data && data.constants && data.constants.chestModCap) || 3;
    const setCap = (data && data.constants && data.constants.setPieceCap) || 5;
    let lockedArt = null;
    let chestUsed = 0;
    let hasSuper = false;
    const setByHash = Object.create(null);
    let setTotal = 0;

    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (s.mode) {
        const mk = modeKey(s);
        if (raw[mk] !== undefined) {
          const mi = Number(raw[mk]);
          if (Number.isFinite(mi)) {
            const clampedMi = clamp(Math.round(mi), 0, Math.max(0, s.mode.options.length - 1));
            if (clampedMi !== (s.mode.initial || 0)) {
              out[mk] = clampedMi;
            }
          }
        }
      }

      const rv = raw[s.id];
      if (rv === undefined || rv === null || rv === false || rv === '') continue;

      let val;
      if (s.kind === 'toggle') {
        if (!rv) continue;
        val = true;
      } else if (s.kind === 'stat') {
        const num = Number(rv);
        if (!Number.isFinite(num) || num <= 0) continue;
        val = clamp(Math.round(num), 0, 200);
        if (val <= 0) continue;
      } else if (s.kind === 'stacks') {
        val = sanitizeStackValue(s, rv);
        if (val === undefined) continue;
      } else {
        continue;
      }

      if (s.artifact) {
        if (lockedArt && lockedArt !== s.artifact) continue;
      }

      if (isDR && isExclusiveSuper(s)) {
        if (hasSuper) continue;
      }

      if (isDR && s.chestMod) {
        const needSlots = s.kind === 'stacks' ? val : 1;
        const avail = chestCap - chestUsed;
        if (avail <= 0) continue;
        if (s.kind === 'stacks') {
          if (needSlots > avail) {
            val = sanitizeStackValue(s, avail);
            if (val === undefined || val > avail) continue;
          }
          chestUsed += val;
        } else {
          chestUsed += 1;
        }
      }

      if (s.setHash && s.setPieces > 0) {
        const curHashPieces = setByHash[s.setHash] || 0;
        const delta = Math.max(0, s.setPieces - curHashPieces);
        if (setTotal + delta > setCap) continue;
        if (delta > 0) {
          setByHash[s.setHash] = s.setPieces;
          setTotal += delta;
        }
      }

      if (s.artifact && !lockedArt) lockedArt = s.artifact;
      if (isDR && isExclusiveSuper(s)) hasSuper = true;
      out[s.id] = val;
    }

    return out;
  }

  function isBlocked(source, state, byId) {
    if (!source || !Array.isArray(source.blockedBy)) return false;
    for (let i = 0; i < source.blockedBy.length; i++) {
      const blocker = byId[source.blockedBy[i]];
      if (blocker && isActive(blocker, state)) return true;
    }
    return false;
  }

  function isMissingRequired(source, state, byId) {
    if (!source || !source.requires) return false;
    const req = byId[source.requires];
    return !req || !isActive(req, state);
  }

  function effectiveResist(data, state) {
    const list = (data && data.sources) || [];
    const byId = sourceMap(data);
    const inSuper = superActive(data, state);
    const art = activeArtifact(data, state);
    let best = 0;
    const resSrc = byId.resist;
    if (resSrc && isActive(resSrc, state)) {
      best = clamp(Math.round(Number(state.resist) || 0), 0, 4);
    }
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (!s.resistGrant) continue;
      if (!isActive(s, state)) continue;
      if (s.artifact && art && art !== s.artifact) continue;
      if (s.disabledInSuper && inSuper) continue;
      if (isBlocked(s, state, byId)) continue;
      if (isMissingRequired(s, state, byId)) continue;
      let grant = 0;
      if (typeof s.resistGrant === 'number') {
        grant = s.resistGrant;
      } else if (s.resistGrant === 'stacks') {
        grant = Math.round(Number(state[s.id]) || 0);
      }
      if (grant > best) best = grant;
    }
    return clamp(best, 0, 4);
  }

  function shieldHP(healthStat) {
    const n = clamp(Number(healthStat) || 0, 0, 200);
    return interpKnots(SHIELD_KNOTS, n);
  }

  function overshieldHP(source, state) {
    if (!source || !source.overshield) return 0;
    if (typeof source.overshield === 'number') return source.overshield;
    if (source.overshield.type === 'classStat') {
      const n = clamp(Number(state && state[source.id]) || 0, 0, 200);
      const th = source.overshield.threshold || 100;
      const rate = source.overshield.rate || 0.4;
      return Math.max(0, n - th) * rate;
    }
    return 0;
  }

  function resistAttenuatedDR(use25, r) {
    const base = use25 ? 0.25 : 0.15;
    if (r <= 0) return base;
    if (r === 1) return base - (use25 ? 0.10 : 0.075);
    return 0;
  }

  function evalTable(arr, n, offset) {
    const off = offset === undefined ? 1 : offset;
    const idx = clamp(Math.round(n) - off, 0, arr.length - 1);
    return arr[idx] || 0;
  }

  function evalLinear(f, n, slope) {
    let x = n;
    if (f.min !== undefined) x = Math.max(f.min, x);
    if (f.max !== undefined) x = Math.min(f.max, x);
    let y = (f.base || 0) + slope * (x - (f.sub || 0));
    if (y < 0) y = 0;
    if (f.cap !== undefined && y > f.cap) y = f.cap;
    return y;
  }

  function evalDRFormula(data, state, source, byId, inSuper, effResist) {
    const f = source.formula;
    if (!f || f.type === 'none') return 0;
    const n = Number(state && state[source.id]) || 0;
    switch (f.type) {
      case 'const':
        return f.val;
      case 'table':
        return evalTable(f.vals, n, f.offset);
      case 'linear':
        return evalLinear(f, n, f.slope);
      case 'modPoly': {
        const k = clamp(n, 0, 3);
        return (-2.5 * k * k + 17.5 * k) / 100;
      }
      case 'resistPoly': {
        const r = effResist;
        if (r <= 0) return 0;
        return clamp((-0.833333 * r * r * r + 5 * r * r + 5.83333 * r) / 100, 0, 1);
      }
      case 'superSwitch':
        return inSuper ? f.inSuper : f.normal;
      case 'requiresFlag': {
        const flagSrc = byId[f.flag];
        return flagSrc && isActive(flagSrc, state) ? f.val : 0;
      }
      case 'spark': {
        if (inSuper) return 0;
        const w = (Number(state['frost-armor']) > 0) || Boolean(state['woven-mail']);
        return resistAttenuatedDR(!w, effResist);
      }
      case 'frostArmor': {
        const r = effResist;
        const maxPct = inSuper
          ? 30 - 2.5 * r
          : (state['woven-mail'] ? 30 - 2 * r : 50 - 8 * r);
        return Math.max(0, (n * maxPct) / 7) / 100;
      }
      case 'facetProtection':
        return inSuper ? 0 : resistAttenuatedDR(Boolean(state.transcendence), effResist);
      case 'techeun': {
        const x = n / 999;
        return Math.max(0, (((40.2009555250782 * x - 70.3418050827) * x + 50.1710787) * x - 5.03017) / 100);
      }
      case 'yearningEcho':
        return Math.max(0, (((-n + 70) * n - 1775) * n + 25250) * n / 1500000);
      case 'expDecay':
        return clamp(1 - Math.pow(f.base, Math.max(0, n)), 0, 1);
      default:
        return 0;
    }
  }

  function makeDRContext(data, state) {
    return {
      byId: sourceMap(data),
      inSuper: superActive(data, state),
      effResist: effectiveResist(data, state),
    };
  }

  function drOf(data, state, source, preCtx) {
    if (!source) return 0;
    const ctx = preCtx || makeDRContext(data, state);
    return clamp(evalDRFormula(data, state, source, ctx.byId, ctx.inSuper, ctx.effResist), 0, 1);
  }

  function computeDR(data, rawState) {
    const state = sanitizeState(data, rawState);
    const constants = (data && data.constants) || {};
    const healthRaw = constants.healthRaw !== undefined ? constants.healthRaw : 70;
    const healthIntrinsicDR = constants.healthIntrinsicDR !== undefined ? constants.healthIntrinsicDR : 0.341;
    const twistedMult = constants.twistedMult !== undefined ? constants.twistedMult : 1.3;

    const pressures = constants.pressures || [];
    const threats = constants.threats || [];
    const pressureObj = pressures.find(function (p) { return p.id === state.__pressure; }) || { id: 'std', mult: 1 };
    const threatObj = threats.find(function (t) { return t.id === state.__threat; }) || { id: 'none', mult: 1 };

    const list = (data && data.sources) || [];
    const byId = sourceMap(data);
    const sup = activeSuper(data, state);
    const inSuper = Boolean(sup);
    const art = activeArtifact(data, state);
    const effResist = effectiveResist(data, state);

    let bestElemChestId = null;
    let bestElemChestDR = -1;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (!s.chestMod || !s.element || !ELEMENTAL_CHEST_SET[s.element]) continue;
      if (!isActive(s, state)) continue;
      const d = clamp(evalDRFormula(data, state, s, byId, inSuper, effResist), 0, 1);
      if (d > bestElemChestDR) {
        bestElemChestDR = d;
        bestElemChestId = s.id;
      }
    }

    const appliesToDR = Object.create(null);
    const rows = [];
    let multiplier = 1;
    let activeCount = 0;

    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      const explicitlyActive = isActive(s, state);
      const isAutoResist = s.id === 'resist' && !explicitlyActive && effResist > 0;
      if (!explicitlyActive && !isAutoResist) continue;

      if (explicitlyActive) activeCount += 1;

      const blocked = isBlocked(s, state, byId);
      const missing = isMissingRequired(s, state, byId);
      const disSuper = Boolean(s.disabledInSuper && inSuper);
      const isElemChest = Boolean(s.chestMod && s.element && ELEMENTAL_CHEST_SET[s.element]);
      const superseded = Boolean(isElemChest && bestElemChestId && s.id !== bestElemChestId);

      const rawDR = clamp(evalDRFormula(data, state, s, byId, inSuper, effResist), 0, 1);
      const activeEffective = !blocked && !missing && !disSuper && !superseded;
      const effDR = activeEffective && !s.shieldOnly ? rawDR : 0;

      if (activeEffective && s.shieldOnly && s.appliesTo) {
        const prevMult = appliesToDR[s.appliesTo] === undefined ? 1 : appliesToDR[s.appliesTo];
        appliesToDR[s.appliesTo] = prevMult * (1 - rawDR);
      }

      if (effDR > 0) {
        multiplier *= (1 - effDR);
      }

      const osHP = activeEffective ? overshieldHP(s, state) : 0;
      let rGrant = 0;
      if (activeEffective && s.resistGrant) {
        rGrant = s.resistGrant === 'stacks' ? Math.round(Number(state[s.id]) || 0) : Number(s.resistGrant) || 0;
      }

      rows.push({
        id: s.id,
        name: s.name,
        cat: s.cat,
        dr: rawDR,
        effectiveDR: effDR,
        active: explicitlyActive,
        autoGranted: isAutoResist,
        superseded,
        blocked,
        missing,
        disabledInSuper: disSuper,
        shieldOnly: Boolean(s.shieldOnly),
        overshieldHP: osHP,
        resistGrant: rGrant,
      });
    }

    if (multiplier < 1e-12) multiplier = 0;
    const totalDR = clamp(1 - multiplier, 0, 1);
    const incomingMult = multiplier * pressureObj.mult * threatObj.mult * (state.__twisted ? twistedMult : 1);
    const effectiveDR = 1 - incomingMult;

    const baseShield = shieldHP(state['health-stat'] || 0);
    let healthEHP;
    let shieldsEHP;
    let overshieldEHP = 0;

    if (incomingMult === 0) {
      healthEHP = Infinity;
      shieldsEHP = Infinity;
      let anyOS = false;
      for (let i = 0; i < rows.length; i++) {
        if (rows[i].overshieldHP > 0) {
          anyOS = true;
          break;
        }
      }
      overshieldEHP = anyOS ? Infinity : 0;
    } else {
      healthEHP = healthRaw / ((1 - healthIntrinsicDR) * incomingMult);
      shieldsEHP = baseShield / incomingMult;
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        if (r.overshieldHP <= 0) continue;
        let shieldMult = r.shieldOnly ? (1 - r.dr) : 1;
        if (appliesToDR[r.id] !== undefined) {
          shieldMult *= appliesToDR[r.id];
        }
        const denom = shieldMult * incomingMult;
        if (denom <= 0) {
          overshieldEHP = Infinity;
        } else if (Number.isFinite(overshieldEHP)) {
          overshieldEHP += r.overshieldHP / denom;
        }
      }
    }

    const totalEHP = (incomingMult === 0 || !Number.isFinite(overshieldEHP))
      ? Infinity
      : healthEHP + shieldsEHP + overshieldEHP;

    return {
      totalDR,
      multiplier,
      incomingMult,
      effectiveDR,
      ehp: {
        health: healthEHP,
        shields: shieldsEHP,
        overshield: overshieldEHP,
        total: totalEHP,
      },
      activeCount,
      activeArtifact: art,
      activeSuper: sup ? sup.id : null,
      chestUsed: chestModUsed(data, state),
      setPieces: setPiecesUsed(data, state),
      effectiveResist: effResist,
      rows,
    };
  }

  function baseWeaken(data, state) {
    const list = (data && data.sources) || [];
    const art = activeArtifact(data, state);
    let best = 0;
    const wkVal = Number(state && state.weaken) || 0;
    if (wkVal > 0) best = wkVal;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (!s.weakenGrant) continue;
      if (!isActive(s, state)) continue;
      if (s.artifact && art && art !== s.artifact) continue;
      if (s.weakenGrant > best) best = s.weakenGrant;
    }
    return best;
  }

  function expandedWeaken(data, state) {
    const w = baseWeaken(data, state);
    if (w <= 0) return 0;
    const byId = sourceMap(data);
    const ea = byId['expanding-abyss'];
    if (!ea || !isActive(ea, state) || artifactLocked(data, state, ea)) return w;
    if (w === 7.5) return 10;
    if (w === 15) return 25;
    if (w === 30) return 35;
    if (w === 35) return 40;
    return w;
  }

  function hasActiveFlag(data, state, prop) {
    const list = (data && data.sources) || [];
    const art = activeArtifact(data, state);
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (!s[prop]) continue;
      if (!isActive(s, state)) continue;
      if (s.artifact && art && art !== s.artifact) continue;
      return true;
    }
    return false;
  }

  function surgeTier(data, state) {
    const list = (data && data.sources) || [];
    const art = activeArtifact(data, state);
    let best = 0;
    const ws = Number(state && state['weapon-surge']) || 0;
    if (ws > 0) best = Math.round(ws);
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (!s.surgeGrant) continue;
      if (!isActive(s, state)) continue;
      if (s.artifact && art && art !== s.artifact) continue;
      let grant = 0;
      if (typeof s.surgeGrant === 'number') {
        grant = s.surgeGrant;
      } else if (s.surgeGrant === 'stacks') {
        grant = Math.round(Number(state[s.id]) || 0);
      } else if (s.surgeGrant && Array.isArray(s.surgeGrant.byMode)) {
        const mi = getModeIdx(s, state);
        grant = s.surgeGrant.byMode[mi] || 0;
      }
      if (grant > best) best = grant;
    }
    return clamp(best, 0, 4);
  }

  function evalWDFormula(data, state, source, target, ctx) {
    const f = source.formula;
    if (!f) return 0;
    if (target === 'construct' && source.cat === 'debuffs') return 0;
    if (Array.isArray(source.targets) && source.targets.indexOf(target) === -1) return 0;

    const enhanced = ctx.enhanced;
    const shieldTypeId = ctx.shieldTypeId;
    const modeIdx = getModeIdx(source, state);
    const n = Number(state && state[source.id]) || 0;

    let val = 0;
    switch (f.type) {
      case 'const':
        val = (enhanced && f.enhanced !== undefined) ? f.enhanced : f.val;
        break;
      case 'table':
        val = evalTable((enhanced && f.enhanced) ? f.enhanced : f.vals, n, f.offset);
        break;
      case 'linear':
        val = evalLinear(f, n, (enhanced && f.enhancedSlope !== undefined) ? f.enhancedSlope : f.slope);
        break;
      case 'modeTable': {
        const arr = (enhanced && f.enhanced) ? f.enhanced : f.vals;
        val = arr[modeIdx] !== undefined ? arr[modeIdx] : (arr[0] || 0);
        break;
      }
      case 'weaken':
        val = ctx.expWeaken / 100;
        break;
      case 'radiant':
        val = target === 'champion' ? 0.30 : 0.20;
        break;
      case 'surge':
        val = ctx.surgeTier > 0 ? (SURGE_TABLE[ctx.surgeTier - 1] || 0) : 0;
        break;
      case 'weaponsStat': {
        const stat = clamp(Number(state && state['weapons-stat']) || 0, 0, 200);
        const rate = modeIdx === 1 ? 0.001 : 0.0015;
        if (target === 'minor' || target === 'major' || target === 'vehicle') {
          val = rate * Math.min(stat, 100);
        } else if (target === 'boss' || target === 'champion' || target === 'miniboss') {
          val = rate * Math.max(0, stat - 100);
        } else {
          val = 0;
        }
        break;
      }
      case 'primaryHoning': {
        const stat = clamp(Number(state && state['weapons-stat']) || 0, 0, 200);
        val = interpKnots(PRIMARY_HONING_KNOTS, stat);
        break;
      }
      case 'expandingAbyss': {
        val = ctx.expWeaken > ctx.baseWeaken
          ? (1 + ctx.expWeaken / 100) / (1 + ctx.baseWeaken / 100) - 1
          : 0;
        break;
      }
      case 'targetMap': {
        const map = (enhanced && f.enhancedMap) ? f.enhancedMap : f.map;
        const def = (enhanced && f.enhancedDefault !== undefined) ? f.enhancedDefault : f.default;
        val = Object.prototype.hasOwnProperty.call(map, target) ? map[target] : def;
        break;
      }
      case 'modeTargetMap': {
        const entry = f.modes[modeIdx] || f.modes[0];
        val = Object.prototype.hasOwnProperty.call(entry.map, target) ? entry.map[target] : entry.default;
        break;
      }
      case 'modeStackTable':
        val = evalTable(f.modes[modeIdx] || f.modes[0], n, f.offset);
        break;
      case 'modeStackLinear': {
        const modes = (enhanced && f.enhancedModes) ? f.enhancedModes : f.modes;
        const entry = modes[modeIdx] || modes[0];
        let y = Math.max(0, entry.slope * n);
        if (entry.cap !== undefined && y > entry.cap) y = entry.cap;
        val = y;
        break;
      }
      case 'dmt': {
        const k = clamp(Math.round(n), 0, 5);
        val = (k === 5 && modeIdx === 1) ? 0.45 : 0.034 * k;
        break;
      }
      case 'torch': {
        if (!ctx.radiant) return 0;
        val = modeIdx === 1
          ? (target === 'construct' ? 0.20 : 0)
          : (target === 'construct' ? 0 : 0.05);
        break;
      }
      case 'wrecker':
        val = target === 'shield' ? (shieldTypeId === 'kinetic' ? 2.0 : 0) : 0.15;
        break;
      case 'inverseLinear':
        val = f.slope * Math.max(0, f.maxVal - Math.min(f.maxVal, n));
        break;
      case 'lerp': {
        let x = n;
        if (Array.isArray(f.clampInput)) x = clamp(x, f.clampInput[0], f.clampInput[1]);
        if (f.invertFrom !== undefined) x = f.invertFrom - x;
        const t = f.maxX === f.minX ? 0 : clamp((x - f.minX) / (f.maxX - f.minX), 0, 1);
        let minY = f.minY || 0;
        let maxY = f.maxY || 0;
        if (Array.isArray(f.modes)) {
          const m = f.modes[modeIdx] || f.modes[0];
          minY = m.minY;
          maxY = m.maxY;
        }
        val = minY + t * (maxY - minY);
        break;
      }
      case 'stepThreshold': {
        val = f.default;
        for (let i = 0; i < f.steps.length; i++) {
          if (n >= f.steps[i][0]) {
            val = f.steps[i][1];
            break;
          }
        }
        break;
      }
      case 'nlb': {
        const k = Math.max(0, n);
        val = k <= 20 ? 0.70 * Math.sqrt(k / 20) : 0.70 + 0.03 * ((k - 20) / 80);
        break;
      }
      case 'outbreak': {
        const k = Math.max(0, n);
        val = Math.min(3, 0.30 * Math.min(5, k) + 0.021 * Math.max(0, k - 5));
        break;
      }
      default:
        val = 0;
    }

    if (target === 'boss' && source.bossScale !== null && source.bossScale !== undefined) {
      val *= source.bossScale;
    }
    return val;
  }

  function makeWDContext(data, state) {
    const bw = baseWeaken(data, state);
    return {
      enhanced: state && state.__enhanced !== undefined ? Boolean(state.__enhanced) : true,
      shieldTypeId: (state && state.__shield) || 'kinetic',
      baseWeaken: bw,
      expWeaken: expandedWeaken(data, state),
      radiant: hasActiveFlag(data, state, 'radiant'),
      blessing: hasActiveFlag(data, state, 'blessing'),
      surgeTier: surgeTier(data, state),
    };
  }

  function valueAt(data, state, source, target, preCtx) {
    if (!source) return 0;
    const tgt = target || (state && state.__target) || 'boss';
    const ctx = preCtx || makeWDContext(data, state);
    return evalWDFormula(data, state, source, tgt, ctx);
  }

  function computeWD(data, rawState) {
    const state = sanitizeState(data, rawState);
    const targets = (data && data.targets) || [];
    const shieldTypes = (data && data.shieldTypes) || [];
    const shieldType = shieldTypes.find(function (s) { return s.id === state.__shield; }) || { id: 'kinetic', name: '动能', bonus: 0 };
    const selectedTarget = state.__target || 'boss';
    const ctx = makeWDContext(data, state);
    const list = (data && data.sources) || [];
    const art = activeArtifact(data, state);

    const activeEntries = [];
    let activeCount = 0;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      const explicitlyActive = isActive(s, state);
      const isAutoWeaken = s.id === 'weaken' && !explicitlyActive && ctx.baseWeaken > 0;
      const isAutoRadiant = s.id === 'radiant' && !explicitlyActive && ctx.radiant;
      const isAutoBlessing = s.id === 'blessing-of-the-sky' && !explicitlyActive && ctx.blessing;
      const isAutoSurge = s.id === 'weapon-surge' && !explicitlyActive && ctx.surgeTier > 0;
      const autoGranted = isAutoWeaken || isAutoRadiant || isAutoBlessing || isAutoSurge;
      if (!explicitlyActive && !autoGranted) continue;
      if (explicitlyActive) activeCount += 1;

      const pt = Object.create(null);
      for (let t = 0; t < targets.length; t++) {
        const tid = targets[t].id;
        pt[tid] = evalWDFormula(data, state, s, tid, ctx);
      }

      activeEntries.push({
        source: s,
        explicitlyActive,
        autoGranted,
        perTarget: pt,
      });
    }

    const perTarget = Object.create(null);
    const winnerByGroupSelected = Object.create(null);

    for (let t = 0; t < targets.length; t++) {
      const tid = targets[t].id;
      const bucketBest = Object.create(null);
      const bucketWinner = Object.create(null);
      let meleeSum = 0;
      let mult = 1;

      for (let i = 0; i < activeEntries.length; i++) {
        const entry = activeEntries[i];
        const s = entry.source;
        if (s.modifierOnly) continue;
        const val = entry.perTarget[tid];
        if (!val) continue;

        if (s.group && MAX_ONLY_GROUPS[s.group]) {
          if (bucketBest[s.group] === undefined || val > bucketBest[s.group]) {
            bucketBest[s.group] = val;
            bucketWinner[s.group] = s.id;
          }
        } else if (s.group === 'melee') {
          meleeSum += val;
        } else {
          mult *= (1 + val);
        }
      }

      const bKeys = Object.keys(bucketBest);
      for (let k = 0; k < bKeys.length; k++) {
        mult *= (1 + bucketBest[bKeys[k]]);
      }
      if (meleeSum !== 0) {
        mult *= (1 + meleeSum);
      }
      if (tid === 'shield') {
        mult *= (1 + (shieldType.bonus || 0));
      }

      perTarget[tid] = {
        multiplier: mult,
        increase: mult - 1,
      };

      if (tid === selectedTarget) {
        const wKeys = Object.keys(bucketWinner);
        for (let k = 0; k < wKeys.length; k++) {
          winnerByGroupSelected[wKeys[k]] = bucketWinner[wKeys[k]];
        }
      }
    }

    const rows = [];
    for (let i = 0; i < activeEntries.length; i++) {
      const entry = activeEntries[i];
      const s = entry.source;
      const val = entry.perTarget[selectedTarget] || 0;
      const superseded = Boolean(
        s.group && MAX_ONLY_GROUPS[s.group] && val > 0 && winnerByGroupSelected[s.group] && winnerByGroupSelected[s.group] !== s.id
      );
      const effectiveVal = (superseded || s.modifierOnly) ? 0 : val;
      rows.push({
        id: s.id,
        name: s.name,
        cat: s.cat,
        group: s.group || null,
        val,
        effectiveVal,
        perTarget: entry.perTarget,
        active: entry.explicitlyActive,
        autoGranted: entry.autoGranted,
        superseded,
        modifierOnly: Boolean(s.modifierOnly),
        penalty: Boolean(s.penalty),
      });
    }

    return {
      perTarget,
      activeCount,
      activeArtifact: art,
      setPieces: setPiecesUsed(data, state),
      enhanced: ctx.enhanced,
      shieldType,
      rows,
    };
  }

  function toBase64Url(str) {
    let b64;
    if (typeof Buffer === 'function') {
      b64 = Buffer.from(str, 'utf8').toString('base64');
    } else {
      const bytes = new TextEncoder().encode(str);
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      b64 = btoa(bin);
    }
    return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function fromBase64Url(encoded) {
    let b64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64.length % 4;
    if (pad === 1) return null;
    if (pad > 0) b64 += '==='.slice(0, 4 - pad);
    if (typeof Buffer === 'function') {
      return Buffer.from(b64, 'base64').toString('utf8');
    }
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  function encodeShare(data, rawState) {
    const state = sanitizeState(data, rawState);
    const isDR = data && data.mode === 'dr';
    const payload = { v: 1, m: isDR ? 'dr' : 'wd', s: {} };
    if (isDR) {
      if (state.__pressure !== 'std') payload.p = state.__pressure;
      if (state.__threat !== 'none') payload.t = state.__threat;
      if (state.__twisted) payload.w = 1;
    } else {
      if (!state.__enhanced) payload.e = 0;
      if (state.__target !== 'boss') payload.tg = state.__target;
      if (state.__shield !== 'kinetic') payload.sh = state.__shield;
    }
    const list = (data && data.sources) || [];
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (isActive(s, state)) {
        payload.s[s.code] = s.kind === 'toggle' ? 1 : state[s.id];
      }
      if (s.mode) {
        const mk = modeKey(s);
        if (state[mk] !== undefined && state[mk] !== (s.mode.initial || 0)) {
          payload.s[s.code + ':m'] = state[mk];
        }
      }
    }
    return toBase64Url(JSON.stringify(payload));
  }

  const SHARE_CODE_RE = /^[a-z0-9]{1,3}$/;

  function parseSharePayload(encoded) {
    if (typeof encoded !== 'string' || !encoded || !/^[A-Za-z0-9_-]+$/.test(encoded)) {
      return null;
    }
    let parsed;
    try {
      const jsonStr = fromBase64Url(encoded);
      if (jsonStr === null) return null;
      parsed = JSON.parse(jsonStr);
    } catch {
      return null;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    if (parsed.v !== 1 || (parsed.m !== 'dr' && parsed.m !== 'wd')) return null;
    if (!parsed.s || typeof parsed.s !== 'object' || Array.isArray(parsed.s)) return null;
    return parsed;
  }

  function peekShareMode(encoded) {
    const parsed = parseSharePayload(encoded);
    return parsed ? parsed.m : null;
  }

  function decodeShare(data, encoded) {
    const fail = { ok: false, error: 'INVALID_SHARE' };
    const parsed = parseSharePayload(encoded);
    if (!parsed) return fail;
    const targetData = (data && !data.mode && data[parsed.m]) ? data[parsed.m] : data;
    const isDR = targetData && targetData.mode === 'dr';
    const expectedMode = isDR ? 'dr' : 'wd';
    if (parsed.m !== expectedMode) return fail;

    const raw = defaults(targetData);
    if (isDR) {
      const pressures = (targetData.constants && targetData.constants.pressures) || [];
      const threats = (targetData.constants && targetData.constants.threats) || [];
      if (parsed.p !== undefined) {
        if (typeof parsed.p !== 'string' || !pressures.some(function (p) { return p.id === parsed.p; })) return fail;
        raw.__pressure = parsed.p;
      }
      if (parsed.t !== undefined) {
        if (typeof parsed.t !== 'string' || !threats.some(function (t) { return t.id === parsed.t; })) return fail;
        raw.__threat = parsed.t;
      }
      if (parsed.w !== undefined) {
        if (parsed.w !== 0 && parsed.w !== 1 && typeof parsed.w !== 'boolean') return fail;
        raw.__twisted = Boolean(parsed.w);
      }
    } else {
      const targets = (targetData && targetData.targets) || [];
      const shields = (targetData && targetData.shieldTypes) || [];
      if (parsed.e !== undefined) {
        if (parsed.e !== 0 && parsed.e !== 1 && typeof parsed.e !== 'boolean') return fail;
        raw.__enhanced = Boolean(parsed.e);
      }
      if (parsed.tg !== undefined) {
        if (typeof parsed.tg !== 'string' || !targets.some(function (t) { return t.id === parsed.tg; })) return fail;
        raw.__target = parsed.tg;
      }
      if (parsed.sh !== undefined) {
        if (typeof parsed.sh !== 'string' || !shields.some(function (s) { return s.id === parsed.sh; })) return fail;
        raw.__shield = parsed.sh;
      }
    }

    const LEGACY_SHARE = {
      wd: { hp: { id: 'hazardous-propulsion', val: 6 } }
    };
    const legacyMode = LEGACY_SHARE[parsed.m] || null;
    const byCode = Object.create(null);
    const list = (targetData && targetData.sources) || [];
    for (let i = 0; i < list.length; i++) byCode[list[i].code] = list[i];

    const keys = Object.keys(parsed.s);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const v = parsed.s[k];
      if (k.endsWith(':m')) {
        const base = k.slice(0, -2);
        if (!SHARE_CODE_RE.test(base) || typeof v !== 'number' || !Number.isFinite(v)) return fail;
        const src = byCode[base];
        if (!src || !src.mode) continue;
        raw[modeKey(src)] = v;
      } else {
        if (!SHARE_CODE_RE.test(k)) return fail;
        const src = byCode[k];
        if (!src) {
          const leg = legacyMode && legacyMode[k];
          if (leg && (v === 1 || v === true)) {
            if (!raw[leg.id]) raw[leg.id] = leg.val;
            continue;
          }
          if (v !== true && (typeof v !== 'number' || !Number.isFinite(v))) return fail;
          continue;
        }
        if (src.kind === 'toggle') {
          if (v !== 1 && v !== true) return fail;
          raw[src.id] = true;
        } else {
          if (typeof v !== 'number' || !Number.isFinite(v)) return fail;
          raw[src.id] = v;
        }
      }
    }

    return { ok: true, mode: parsed.m, state: sanitizeState(targetData, raw) };
  }

  function parseStatText(text) {
    if (typeof text === 'number' && Number.isFinite(text)) {
      return clamp(Math.round(text), 0, 200);
    }
    if (typeof text !== 'string') return 0;
    const s = text.trim();
    if (!s || s === '~' || s === '-' || s === '—') return 0;
    const m = /^(\d+)/.exec(s);
    if (!m) return 0;
    return clamp(parseInt(m[1], 10), 0, 200);
  }

  function buildIndexes(data) {
    const byHash = Object.create(null);
    const byName = Object.create(null);
    const bySet = Object.create(null);
    const list = (data && data.sources) || [];
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (Array.isArray(s.hashes)) {
        for (let j = 0; j < s.hashes.length; j++) {
          const h = String(s.hashes[j]);
          if (!byHash[h]) byHash[h] = [];
          byHash[h].push(s);
        }
      }
      if (s.name) {
        if (!byName[s.name]) byName[s.name] = [];
        byName[s.name].push(s);
      }
      if (s.setHash) {
        const sh = String(s.setHash);
        if (!bySet[sh]) bySet[sh] = [];
        bySet[sh].push(s);
      }
    }
    return { byHash, byName, bySet };
  }

  function defaultActiveValue(source, count) {
    if (source.kind === 'toggle') return true;
    if (source.kind === 'stacks') {
      if (count !== undefined && count > 0) return sanitizeStackValue(source, count);
      const init = source.stacks && source.stacks.initial !== undefined ? source.stacks.initial : 1;
      return sanitizeStackValue(source, init);
    }
    return undefined;
  }

  function importBuild(shard, slug, memberIdx, drData, wdData) {
    if (!shard || !shard.builds || typeof slug !== 'string' || !Object.prototype.hasOwnProperty.call(shard.builds, slug)) {
      return { ok: false, error: 'BUILD_NOT_FOUND' };
    }
    const build = shard.builds[slug];
    const members = Array.isArray(build.members) ? build.members : [build];
    const idx = memberIdx === undefined || memberIdx === null ? 0 : Number(memberIdx);
    if (!Number.isInteger(idx) || idx < 0 || idx >= members.length) {
      return { ok: false, error: 'MEMBER_OUT_OF_RANGE' };
    }

    const m = members[idx];
    const dim = m.dim || {};
    const params = dim.parameters || {};
    const slots = m.slots || {};
    const pool = shard.pool || {};

    const lockedArtifact = typeof slots.art === 'string' && slots.art ? slots.art : null;

    const hashCounts = Object.create(null);
    const addHash = function (h) {
      if (h === undefined || h === null) return;
      const key = String(h);
      hashCounts[key] = (hashCounts[key] || 0) + 1;
    };

    const equipped = Array.isArray(dim.equipped) ? dim.equipped : [];
    for (let i = 0; i < equipped.length; i++) {
      const eq = equipped[i];
      if (!eq) continue;
      addHash(eq.hash);
      if (eq.socketOverrides && typeof eq.socketOverrides === 'object') {
        const sk = Object.keys(eq.socketOverrides);
        for (let j = 0; j < sk.length; j++) addHash(eq.socketOverrides[sk[j]]);
      }
    }
    if (params.exoticArmorHash) addHash(params.exoticArmorHash);

    const modCounts = Object.create(null);
    const mods = Array.isArray(params.mods) ? params.mods : [];
    for (let i = 0; i < mods.length; i++) {
      const mh = String(mods[i]);
      modCounts[mh] = (modCounts[mh] || 0) + 1;
      addHash(mh);
    }

    function poolHashOf(entry) {
      if (!Array.isArray(entry) || typeof entry[8] !== 'string') return null;
      const sharp = entry[8].indexOf('#');
      if (sharp === -1) return null;
      const h = entry[8].slice(sharp + 1);
      return /^\d+$/.test(h) ? h : null;
    }

    const wdIdx = buildIndexes(wdData);
    const drIdx = buildIndexes(drData);
    const exoticArmorHash = params.exoticArmorHash ? String(params.exoticArmorHash) : '';
    const rawGuns = Array.isArray(slots.guns) ? slots.guns : [];
    const slotGunHashes = Object.create(null);
    const slotGunNames = Object.create(null);
    for (let i = 0; i < rawGuns.length; i++) {
      const g = rawGuns[i];
      if (!Array.isArray(g)) continue;
      const gEntry = pool[g[0]];
      if (!Array.isArray(gEntry)) continue;
      const gName = gEntry[0] ? String(gEntry[0]) : '';
      const gHash = poolHashOf(gEntry);
      if (gHash) slotGunHashes[gHash] = true;
      if (gName) slotGunNames[gName] = true;
    }

    function isExoticWpn(s) { return s.sub === '异域武器'; }
    function isWdPerk(s) { return s.sub === '武器 Perk' || s.sub === '起源特性'; }
    function isDrWpn(s) { return s.cat === 'weapons'; }
    function isDrGunGuard(s) {
      if (s.cat !== 'guards') return false;
      const hs = Array.isArray(s.hashes) ? s.hashes : [];
      if (exoticArmorHash && hs.some(function (h) { return String(h) === exoticArmorHash; })) {
        return false;
      }
      if (s.name && slotGunNames[s.name]) return true;
      for (let i = 0; i < hs.length; i++) {
        const h = String(hs[i]);
        if (slotGunHashes[h]) return true;
        if ((drIdx.byHash[h] || []).some(isDrWpn)) return true;
        if ((wdIdx.byHash[h] || []).some(isExoticWpn)) return true;
      }
      return false;
    }
    function isDrGun(s) { return isDrWpn(s) || isDrGunGuard(s); }
    function isDrPerk(s) { return s.cat === 'origin' || isDrGun(s); }

    function isWeaponSource(s, isDR) {
      return isDR ? isDrPerk(s) : isExoticWpn(s) || isWdPerk(s);
    }

    const setBonuses = (params.setBonuses && typeof params.setBonuses === 'object') ? params.setBonuses : {};

    function applyToMode(data, isDR, idxMap) {
      const raw = defaults(data);
      const matched = [];
      const seen = Object.create(null);

      const acceptSource = function (s, stackOverride) {
        if (!s || seen[s.id]) return;
        if (s.artifact && lockedArtifact && s.artifact !== lockedArtifact) return;
        const val = defaultActiveValue(s, stackOverride);
        if (val === undefined) return;
        raw[s.id] = val;
        seen[s.id] = true;
        matched.push(s.id);
      };

      const sourceModCount = Object.create(null);
      const modHashes = Object.keys(modCounts);
      for (let i = 0; i < modHashes.length; i++) {
        const mh = modHashes[i];
        const hits = idxMap.byHash[mh];
        if (!hits) continue;
        for (let j = 0; j < hits.length; j++) {
          const s = hits[j];
          sourceModCount[s.id] = (sourceModCount[s.id] || 0) + modCounts[mh];
        }
      }

      const allHashes = Object.keys(hashCounts);
      for (let i = 0; i < allHashes.length; i++) {
        const h = allHashes[i];
        const hits = idxMap.byHash[h];
        if (!hits) continue;
        for (let j = 0; j < hits.length; j++) {
          const s = hits[j];
          if (isWeaponSource(s, isDR)) continue;
          const cnt = sourceModCount[s.id];
          acceptSource(s, cnt);
        }
      }

      const setHashes = Object.keys(setBonuses);
      for (let i = 0; i < setHashes.length; i++) {
        const sh = setHashes[i];
        const pcs = Number(setBonuses[sh]) || 0;
        const hits = idxMap.bySet[sh];
        if (!hits) continue;
        for (let j = 0; j < hits.length; j++) {
          const s = hits[j];
          if (s.setPieces > 0 && s.setPieces <= pcs) {
            acceptSource(s);
          }
        }
      }

      const stats = Array.isArray(m.stats) ? m.stats : [];
      const applyStat = function (statIdx, id) {
        const val = parseStatText(stats[statIdx]);
        if (val > 0) {
          raw[id] = val;
          if (!seen[id]) {
            seen[id] = true;
            matched.push(id);
          }
        }
      };
      if (isDR) {
        applyStat(0, 'health-stat');
        applyStat(4, 'class-stat-overshield');
      } else {
        applyStat(5, 'weapons-stat');
      }

      const clean = sanitizeState(data, raw);
      const finalMatched = matched.filter(function (id) {
        const s = data.sources.find(function (x) { return x.id === id; });
        return Boolean(s && isActive(s, clean));
      });
      return { state: clean, matched: finalMatched };
    }

    const drRes = applyToMode(drData, true, drIdx);
    const wdRes = applyToMode(wdData, false, wdIdx);

    const buildGuns = [];
    const seenGunNames = Object.create(null);

    const pushGunIds = function (list, hits, filterFn) {
      if (!hits) return;
      for (let i = 0; i < hits.length; i++) {
        const s = hits[i];
        if (!filterFn(s)) continue;
        if (list.indexOf(s.id) === -1) list.push(s.id);
      }
    };

    const matchGunEntry = function (wdIds, drIds, hash, name, wdFilter, drFilter) {
      if (hash) {
        pushGunIds(wdIds, wdIdx.byHash[hash], wdFilter);
        pushGunIds(drIds, drIdx.byHash[hash], drFilter);
      }
      if (name) {
        pushGunIds(wdIds, wdIdx.byName[name], wdFilter);
        pushGunIds(drIds, drIdx.byName[name], drFilter);
      }
    };

    for (let i = 0; i < rawGuns.length; i++) {
      const g = rawGuns[i];
      if (!Array.isArray(g)) continue;
      const gEntry = pool[g[0]];
      const gName = Array.isArray(gEntry) && gEntry[0] ? String(gEntry[0]) : '';
      const gHash = poolHashOf(gEntry);
      const wdIds = [];
      const drIds = [];
      matchGunEntry(wdIds, drIds, gHash, gName, isExoticWpn, isDrGun);
      const pKeys = Array.isArray(g[1]) ? g[1] : [];
      for (let j = 0; j < pKeys.length; j++) {
        const pEntry = pool[pKeys[j]];
        if (!Array.isArray(pEntry)) continue;
        matchGunEntry(wdIds, drIds, poolHashOf(pEntry), pEntry[0] ? String(pEntry[0]) : '', isWdPerk, isDrPerk);
      }
      if (wdIds.length || drIds.length) {
        const label = gName || ('武器 ' + (buildGuns.length + 1));
        seenGunNames[label] = true;
        buildGuns.push({ name: label, wdIds, drIds });
      }
    }

    const eqHashes = Object.keys(hashCounts);
    for (let i = 0; i < eqHashes.length; i++) {
      const h = eqHashes[i];
      const wHits = (wdIdx.byHash[h] || []).filter(isExoticWpn);
      const dHits = (drIdx.byHash[h] || []).filter(isDrGun);
      if (!wHits.length && !dHits.length) continue;
      const gName = (wHits[0] || dHits[0]).name;
      if (seenGunNames[gName]) continue;
      seenGunNames[gName] = true;
      buildGuns.push({
        name: gName,
        wdIds: wHits.map(function (s) { return s.id; }),
        drIds: dHits.map(function (s) { return s.id; })
      });
    }

    const unmatchedStats = [];
    const stats = Array.isArray(m.stats) ? m.stats : [];
    const statLabels = ['生命', '近战', '手雷', '超能', '职业', '武器'];
    for (let i = 0; i < stats.length && i < statLabels.length; i++) {
      if (i === 1 || i === 2 || i === 3) {
        const v = parseStatText(stats[i]);
        if (v > 0) unmatchedStats.push({ stat: statLabels[i], raw: stats[i], value: v });
      }
    }

    const cls = m.cls || (typeof dim.classType === 'number' ? CLASS_NAMES[dim.classType] : '') || '';
    const title = m.t || dim.name || build.set || slug;
    const branch = m.br || '';

    return {
      ok: true,
      title,
      cls,
      branch,
      artifact: lockedArtifact || activeArtifact(drData, drRes.state) || activeArtifact(wdData, wdRes.state),
      drState: drRes.state,
      wdState: wdRes.state,
      matchedDR: drRes.matched,
      matchedWD: wdRes.matched,
      guns: buildGuns,
      unmatchedStats,
    };
  }

  return {
    defaults,
    sanitizeState,
    activeArtifact,
    artifactLocked,
    computeDR,
    computeWD,
    encodeShare,
    decodeShare,
    peekShareMode,
    importBuild,
    isActive,
    sourceMap,
    isBlocked,
    isMissingRequired,
    valueAt,
    drOf,
    makeWDContext,
    makeDRContext,
    modRoom,
    setRoom,
    chestModLocked,
    setLocked,
    superActive,
    activeSuper,
    effectiveResist,
    shieldHP,
    overshieldHP,
    parseStatText,
    stateKey,
    modeKey,
    SURGE_TABLE,
  };
});
