'use strict'
const { assert, fs, path, site, vm, test, funcSource, readGz, loadPinyin } = require('./harness.cjs')
const eng = require('../../site/calc/engine.js')

const dr = readGz('calc/dr.json.gz')
const wd = readGz('calc/wd.json.gz')
const s29 = readGz('builds/shards/s29.json.gz')

const approx = (actual, expected, eps = 1e-4, msg) => {
  assert.ok(Math.abs(actual - expected) <= eps, `${msg || 'approx'}: got ${actual}, expected ${expected} (±${eps})`)
}

test('calc I3: empty DR baseline, GM -50 pressure, threat + twisted, and 100% DR Infinity', () => {
  const empty = eng.computeDR(dr, eng.defaults(dr))
  assert.equal(empty.totalDR, 0)
  assert.equal(empty.multiplier, 1)
  assert.equal(empty.incomingMult, 1)
  assert.equal(empty.effectiveDR, 0)
  approx(empty.ehp.health, 70 / 0.659, 1e-3, 'empty health EHP')
  assert.equal(empty.ehp.shields, 130)
  assert.equal(empty.ehp.overshield, 0)
  approx(empty.ehp.total, 70 / 0.659 + 130, 1e-3, 'empty total EHP')
  assert.equal(empty.activeCount, 0)

  const gm = eng.computeDR(dr, { ...eng.defaults(dr), __pressure: 'gm' })
  assert.equal(gm.incomingMult, 2.5)
  approx(gm.effectiveDR, -1.5, 1e-6)
  approx(gm.ehp.total, (70 / 0.659 + 130) / 2.5, 1e-3, 'GM -50 total EHP')

  const combo = eng.computeDR(dr, {
    ...eng.defaults(dr),
    __pressure: 'ult',
    __threat: 't50',
    __twisted: true,
    'woven-mail': true,
  })
  const expectedMult = 0.55 * 1.85 * 1.5 * 1.3
  approx(combo.incomingMult, expectedMult, 1e-6, 'combo incomingMult')
  approx(combo.ehp.shields, 130 / expectedMult, 1e-3)

  const invuln = eng.computeDR(dr, { ...eng.defaults(dr), 'praxic-blade-block': true })
  assert.equal(invuln.totalDR, 1)
  assert.equal(invuln.incomingMult, 0)
  assert.equal(invuln.ehp.health, Infinity)
  assert.equal(invuln.ehp.shields, Infinity)
  assert.equal(invuln.ehp.total, Infinity)
})

test('calc DR: 11-knot shield curve & overshield EHP (classStat, void, juggernaut, heir-apparent + legions-bulwark)', () => {
  assert.equal(eng.shieldHP(0), 130)
  assert.equal(eng.shieldHP(100), 130)
  assert.equal(eng.shieldHP(110), 134)
  assert.equal(eng.shieldHP(150), 144.2)
  assert.equal(eng.shieldHP(200), 150)
  approx(eng.shieldHP(105), 132, 1e-6)

  const cls200 = eng.computeDR(dr, { ...eng.defaults(dr), 'health-stat': 200, 'class-stat-overshield': 200 })
  assert.equal(cls200.ehp.shields, 150)
  approx(cls200.ehp.overshield, 40 / 0.75, 1e-3, 'classStat 200 overshield EHP')

  const voidOS = eng.computeDR(dr, { ...eng.defaults(dr), 'void-overshield': true })
  approx(voidOS.ehp.overshield, 45 / 0.30, 1e-3, 'void overshield EHP')

  const jugNoAmp = eng.computeDR(dr, { ...eng.defaults(dr), 'juggernaut-overshield': true })
  approx(jugNoAmp.ehp.overshield, 50, 1e-3, 'juggernaut without amplified')
  const jugAmp = eng.computeDR(dr, { ...eng.defaults(dr), 'juggernaut-overshield': true, amplified: true })
  approx(jugAmp.ehp.overshield, 50 / (0.67 * 0.85), 1e-3, 'juggernaut with amplified')

  const heir = eng.computeDR(dr, { ...eng.defaults(dr), 'heir-apparent': true, 'legions-bulwark': true })
  approx(heir.ehp.overshield, 80 / 0.25, 1e-3, 'heir-apparent with legions-bulwark')
})

test('calc DR: all 14 formula types evaluate accurately', () => {
  const byId = Object.fromEntries(dr.sources.map((s) => [s.id, s]))
  const base = eng.defaults(dr)
  /** @type {[string, Record<string, unknown>, number, number?][]} */
  const cases = [
    ['health-stat', {}, 0],
    ['amplified', { amplified: true }, 0.15],
    ['wolfsbane', { wolfsbane: 3 }, 0.30],
    ['sword-guard', { 'sword-guard': 0 }, 0.825, 1e-6],
    ['sword-guard', { 'sword-guard': 100 }, 0.95, 1e-6],
    ['concussive', { concussive: 1 }, 0.15, 1e-6],
    ['concussive', { concussive: 2 }, 0.25, 1e-6],
    ['concussive', { concussive: 3 }, 0.30, 1e-6],
    ['resist', { resist: 1 }, 0.10, 1e-4],
    ['resist', { resist: 4 }, 0.50, 1e-4],
    ['woven-mail', { 'woven-mail': true }, 0.45],
    ['woven-mail', { 'woven-mail': true, 'golden-gun': true }, 0],
    ['juggernaut-overshield', { 'juggernaut-overshield': true }, 0],
    ['juggernaut-overshield', { 'juggernaut-overshield': true, amplified: true }, 0.33],
    ['spark', { spark: true }, 0.25],
    ['spark', { spark: true, 'woven-mail': true }, 0.15],
    ['spark', { spark: true, resist: 1 }, 0.15],
    ['spark', { spark: true, resist: 1, 'woven-mail': true }, 0.075],
    ['spark', { spark: true, resist: 2 }, 0],
    ['frost-armor', { 'frost-armor': 7 }, 0.50, 1e-6],
    ['frost-armor', { 'frost-armor': 7, resist: 2 }, 0.34, 1e-6],
    ['frost-armor', { 'frost-armor': 7, 'woven-mail': true, resist: 1 }, 0.28, 1e-6],
    ['frost-armor', { 'frost-armor': 7, 'golden-gun': true, resist: 2 }, 0.25, 1e-6],
    ['facet-of-protection', { 'facet-of-protection': true }, 0.15],
    ['facet-of-protection', { 'facet-of-protection': true, transcendence: true }, 0.25],
    ['facet-of-protection', { 'facet-of-protection': true, resist: 1 }, 0.075],
    ['facet-of-protection', { 'facet-of-protection': true, transcendence: true, resist: 1 }, 0.15],
    ['facet-of-protection', { 'facet-of-protection': true, resist: 2 }, 0],
    ['yearning-echo', { 'yearning-echo': 25 }, 0.15, 0.01],
    ['stunning-emotes', { 'stunning-emotes': 3 }, 0.875],
  ]
  for (const [id, patch, want, eps] of cases) {
    const got = eng.drOf(dr, { ...base, ...patch }, byId[id])
    if (eps) approx(got, want, eps, id)
    else assert.equal(got, want, id)
  }
  const tech999 = eng.drOf(dr, { ...base, 'techeuns-regalia': 999 }, byId['techeuns-regalia'])
  assert.ok(tech999 > 0.14 && tech999 < 0.16, `techeun(999)=${tech999}`)
})

test('calc I4 DR: single-artifact hard lock, chest 3-slot cap, elemental chest max-only, 5-piece set cap, super exclusion', () => {
  const byId = Object.fromEntries(dr.sources.map((s) => [s.id, s]))
  const base = eng.defaults(dr)

  const drArts = dr.sources.filter((s) => s.artifact)
  const a1 = drArts[0]
  const a2 = drArts.find((s) => s.artifact !== a1.artifact)
  assert.ok(a1 && a2, 'need two DR sources from distinct s29 artifacts')
  const stA1 = { ...base, [a1.id]: true }
  assert.equal(eng.activeArtifact(dr, stA1), a1.artifact)
  assert.equal(eng.artifactLocked(dr, stA1, a2), true)
  assert.equal(eng.artifactLocked(dr, stA1, a1), false)
  const cleanedArt = eng.sanitizeState(dr, { ...base, [a1.id]: true, [a2.id]: true })
  assert.equal(cleanedArt[a1.id], true)
  assert.equal(cleanedArt[a2.id], undefined)

  const chest4 = eng.sanitizeState(dr, { ...base, concussive: 2, 'arc-res': 2 })
  assert.equal(chest4.concussive, 2)
  assert.equal(chest4['arc-res'], 1)
  assert.equal(eng.modRoom(dr, chest4), 0)
  assert.equal(eng.chestModLocked(dr, chest4, byId['solar-res']), true)

  const elemBoth = eng.computeDR(dr, { ...base, 'arc-res': 2, 'solar-res': 1 })
  approx(elemBoth.totalDR, 0.25, 1e-6, 'elemental chest mods take highest only')
  const solarRow = elemBoth.rows.find((r) => r.id === 'solar-res')
  assert.equal(solarRow.superseded, true)

  const sharedSet = eng.sanitizeState(dr, {
    ...base,
    'queensfoil-rush': true,
    'techeuns-regalia': 500,
    thunderhead: 5,
  })
  assert.equal(sharedSet['queensfoil-rush'], true)
  assert.equal(sharedSet['techeuns-regalia'], 500)
  assert.equal(sharedSet.thunderhead, undefined, '4pc + 2pc = 6pc exceeds 5pc cap')

  const aionShared = eng.sanitizeState(dr, {
    ...base,
    'queensfoil-rush': true,
    'aion-splash': true,
    'aion-self': true,
  })
  assert.equal(aionShared['queensfoil-rush'], true)
  assert.equal(aionShared['aion-splash'], true)
  assert.equal(aionShared['aion-self'], true)
  assert.equal(eng.setRoom(dr, aionShared), 1, '2pc + shared 2pc = 4pc -> 1 room left')
  assert.equal(eng.setLocked(dr, aionShared, byId['rapid-repair']), true, 'adding another 2pc exceeds 5pc')

  const twoSupers = eng.sanitizeState(dr, { ...base, 'golden-gun': true, 'well-of-radiance': true })
  assert.equal(twoSupers['golden-gun'], true)
  assert.equal(twoSupers['well-of-radiance'], undefined)

  const ggKed = eng.computeDR(dr, { ...base, 'golden-gun': true, 'knock-em-down': true })
  approx(ggKed.multiplier, 0.4 * 0.85, 1e-6, 'golden-gun + knock-em-down coexist')

  const autoRes = eng.computeDR(dr, { ...base, 'emergency-reinforcement': true })
  assert.equal(autoRes.effectiveResist, 1)
  approx(autoRes.totalDR, 0.10, 1e-4, 'emergency-reinforcement auto-grants resist x1')

  const omniSuper = eng.computeDR(dr, { ...base, omnioculus: true, 'golden-gun': true })
  assert.equal(omniSuper.effectiveResist, 0, 'omnioculus disabled in super')
})

test('calc I4 WD: buckets, radiant, construct immunity, weaponsStat, enhanced toggle, providers, single-artifact lock', () => {
  const byId = Object.fromEntries(wd.sources.map((s) => [s.id, s]))
  const base = eng.defaults(wd)

  const twoDebuffs = eng.computeWD(wd, { ...base, 'tractor-cannon': true, divinity: true })
  approx(twoDebuffs.perTarget.boss.multiplier, 1.30, 1e-6, 'global bucket takes max 30% over 15%')
  assert.equal(twoDebuffs.perTarget.construct.multiplier, 1.0, 'construct ignores debuffs')
  const divRow = twoDebuffs.rows.find((r) => r.id === 'divinity')
  assert.equal(divRow.superseded, true)

  const rad = eng.computeWD(wd, { ...base, radiant: true })
  approx(rad.perTarget.champion.increase, 0.30, 1e-6, 'radiant 30% on champion')
  approx(rad.perTarget.miniboss.increase, 0.20, 1e-6, 'radiant 20% on miniboss')

  const radProvider = eng.computeWD(wd, { ...base, 'facet-of-dawn': true })
  approx(radProvider.perTarget.champion.increase, 0.30, 1e-6, 'facet-of-dawn grants radiant')

  const blessProvider = eng.computeWD(wd, { ...base, lumina: true, radiant: true })
  approx(blessProvider.perTarget.boss.increase, 0.35, 1e-6, 'lumina blessing 35% beats radiant 20%')

  const surgeProvider = eng.computeWD(wd, { ...base, foetracer: true })
  approx(surgeProvider.perTarget.boss.increase, 0.25, 1e-6, 'foetracer grants 4x surge = 25%')

  const expAbyss = eng.computeWD(wd, { ...base, weaken: 15, 'expanding-abyss': true })
  approx(expAbyss.perTarget.boss.increase, 0.25, 1e-6, 'expanding-abyss lifts 15% weaken to 25% without double-counting')
  const eaRow = expAbyss.rows.find((r) => r.id === 'expanding-abyss')
  approx(eaRow.val, 1.25 / 1.15 - 1, 1e-4, 'expanding-abyss marginal row readout')
  assert.equal(eaRow.effectiveVal, 0, 'modifierOnly does not double multiply')

  const wsStd = eng.computeWD(wd, { ...base, 'weapons-stat': 150 })
  approx(wsStd.perTarget.minor.increase, 0.15, 1e-6, 'weapons-stat 150 standard minor 15%')
  approx(wsStd.perTarget.boss.increase, 0.075, 1e-6, 'weapons-stat 150 standard boss 7.5%')
  assert.equal(wsStd.perTarget.construct.increase, 0)

  const wsPwr = eng.computeWD(wd, { ...base, 'weapons-stat': 150, 'weapons-stat:m': 1 })
  approx(wsPwr.perTarget.minor.increase, 0.10, 1e-6, 'weapons-stat 150 power minor 10%')
  approx(wsPwr.perTarget.boss.increase, 0.05, 1e-6, 'weapons-stat 150 power boss 5%')

  const shieldMatch = eng.computeWD(wd, { ...base, __shield: 'matching' })
  approx(shieldMatch.perTarget.shield.multiplier, 3.0, 1e-6, 'matching shield +200% = 3x')

  const enhOn = eng.computeWD(wd, { ...base, __enhanced: true, surrounded: true })
  const enhOff = eng.computeWD(wd, { ...base, __enhanced: false, surrounded: true })
  assert.ok(enhOn.perTarget.boss.increase > enhOff.perTarget.boss.increase, 'enhanced toggle increases surrounded')

  const lp = eng.computeWD(wd, { ...base, 'lucky-pants': 10 })
  approx(lp.perTarget.major.increase, 4.5, 1e-6)
  approx(lp.perTarget.boss.increase, 4.5 * 0.67, 1e-6, 'bossScale 0.67 on boss')

  const bipod = eng.computeWD(wd, { ...base, bipod: true })
  approx(bipod.perTarget.boss.multiplier, 0.75, 1e-6, 'penalty -25%')

  const meleeBucket = eng.computeWD(wd, { ...base, 'close-to-melee': true })
  approx(meleeBucket.perTarget.boss.increase, 0.60, 1e-6, 'melee bucket')

  const actBucket = eng.computeWD(wd, { ...base, 'activity-surge': true, overcharge: true })
  approx(actBucket.perTarget.boss.increase, 0.25, 1e-6, 'activity max-only bucket')

  const wdArt1 = byId['particle-reconstruction']
  const wdArt2 = byId['expanding-abyss']
  assert.notEqual(wdArt1.artifact, wdArt2.artifact)
  const stWdArt = { ...base, [wdArt1.id]: 5 }
  assert.equal(eng.artifactLocked(wd, stWdArt, wdArt2), true)
  const cleanWdArt = eng.sanitizeState(wd, { ...base, [wdArt1.id]: 5, [wdArt2.id]: true })
  assert.equal(cleanWdArt[wdArt1.id], 5)
  assert.equal(cleanWdArt[wdArt2.id], undefined)
})

test('calc WD: remaining formula types (primaryHoning, targetMap, modeTargetMap, modeStackTable, modeStackLinear, dmt, torch, wrecker, inverseLinear, lerp, stepThreshold, nlb, outbreak)', () => {
  const byId = Object.fromEntries(wd.sources.map((s) => [s.id, s]))
  const base = eng.defaults(wd)
  /** @type {[string, string, Record<string, unknown>, number, number?][]} */
  const cases = [
    ['primary-honing', 'minor', { 'weapons-stat': 200 }, 0.12, 1e-6],
    ['primary-honing', 'minor', { 'weapons-stat': 100 }, 0.03, 1e-6],
    ['primary-honing', 'boss', { 'weapons-stat': 200 }, 0],
    ['hakke-breach-armaments', 'vehicle', { __enhanced: false }, 0.15, 1e-6],
    ['hakke-breach-armaments', 'vehicle', { __enhanced: true }, 0.20, 1e-6],
    ['hakke-breach-armaments', 'construct', { __enhanced: true }, 0.35, 1e-6],
    ['praxic-blade-forms', 'boss', { 'praxic-blade-forms:m': 1 }, 0.15, 1e-6],
    ['elemental-honing', 'boss', { 'elemental-honing': 5, 'elemental-honing:m': 1 }, 0.40, 1e-6],
    ['adaptive-munitions', 'shield', { 'adaptive-munitions': 5, 'adaptive-munitions:m': 0, __enhanced: false }, 0.50, 1e-6],
    ['adaptive-munitions', 'shield', { 'adaptive-munitions': 5, 'adaptive-munitions:m': 0, __enhanced: true }, 0.70, 1e-6],
    ['snipers-mediation', 'boss', { 'snipers-mediation': 5 }, 0.15, 1e-6],
    ['adrenaline-junkie', 'boss', { 'adrenaline-junkie': 5 }, 0.333, 1e-6],
    ['swashbuckler', 'boss', { swashbuckler: 5 }, 0.333, 1e-6],
    ['precision-instrument', 'boss', { 'precision-instrument': 6, __enhanced: false }, 0.25, 1e-6],
    ['precision-instrument', 'boss', { 'precision-instrument': 6, __enhanced: true }, 0.30, 1e-6],
    ['rampage', 'boss', { rampage: 3, __enhanced: false }, 0.33, 1e-6],
    ['rampage', 'boss', { rampage: 3, __enhanced: true }, 0.33, 1e-6],
    ['recombination', 'boss', { recombination: 10, __enhanced: false }, 1.0, 1e-6],
    ['recombination', 'boss', { recombination: 8, __enhanced: true }, 1.0, 1e-6],
    ['hazardous-propulsion', 'boss', { 'hazardous-propulsion': 1 }, 0.10, 1e-6],
    ['hazardous-propulsion', 'boss', { 'hazardous-propulsion': 6 }, 0.35, 1e-6],
    ['harmonic-resonance', 'boss', { 'harmonic-resonance': 2 }, 0.0333, 1e-6],
    ['harmonic-resonance', 'boss', { 'harmonic-resonance': 3 }, 0.10, 1e-6],
    ['dead-mans-tale', 'boss', { 'dead-mans-tale': 5, 'dead-mans-tale:m': 1 }, 0.45, 1e-6],
    ['dead-mans-tale', 'boss', { 'dead-mans-tale': 5, 'dead-mans-tale:m': 0 }, 0.17, 1e-6],
    ['torch', 'minor', {}, 0],
    ['torch', 'minor', { radiant: true }, 0.05, 1e-6],
    ['torch', 'boss', { radiant: true }, 0],
    ['torch', 'construct', { radiant: true, 'torch:m': 1 }, 0.20, 1e-6],
    ['wrecker', 'shield', { __shield: 'kinetic' }, 2.0, 1e-6],
    ['wrecker', 'shield', { __shield: 'matching' }, 0],
    ['wrecker', 'construct', {}, 0.15, 1e-6],
    ['knucklehead-radar', 'boss', { 'knucklehead-radar': 10 }, 0.20, 1e-6],
    ['high-impact-reserves', 'boss', { 'high-impact-reserves': 50 }, 0.121, 1e-4],
    ['high-impact-reserves', 'boss', { 'high-impact-reserves': 1 }, 0.256, 1e-4],
    ['eyes-up', 'boss', { 'eyes-up': 15 }, 0.05, 1e-6],
    ['thermal-atomization', 'boss', { 'thermal-atomization': 90 }, 0.15, 1e-6],
    ['thermal-atomization', 'boss', { 'thermal-atomization': 50 }, 0.0825, 1e-6],
    ['new-land-beyond', 'boss', { 'new-land-beyond': 20 }, 0.70, 1e-6],
    ['new-land-beyond', 'boss', { 'new-land-beyond': 100 }, 0.73, 1e-6],
    ['outbreak-perfected', 'boss', { 'outbreak-perfected': 5 }, 1.50, 1e-6],
    ['outbreak-perfected', 'boss', { 'outbreak-perfected': 100 }, 3.0, 1e-6],
  ]
  for (const [id, target, patch, want, eps] of cases) {
    const got = eng.valueAt(wd, { ...base, ...patch }, byId[id], target)
    if (eps) approx(got, want, eps, `${id}/${target}`)
    else assert.equal(got, want, `${id}/${target}`)
  }

  // Universal stack scaling + ref/info integrity + DR enemyDebuff/exhaust/sever/old-gods-boon/promised-4pc regressions
  assert.deepEqual(byId['bastion-exotic'].hashes, ['2415517654'], 'bastion-exotic 仅应绑定异域融合步枪哈希，不得混入虚空星相')
  assert.match(byId['bastion-exotic'].info, /圣人之怒|35%/, 'bastion-exotic 详情须保留异域固有 Perk 正文，不得被本体简述截断')
  assert.deepEqual(byId['focused-fire'].hashes, [], '活动赐福集中火力不得绑定三头犬催化主键')
  const drById = Object.fromEntries(dr.sources.map((s) => [s.id, s]))
  assert.match(drById['renewal-grasps'].info, /50%/, 'renewal-grasps 详情须保留固有 Perk 50% 敌方减伤正文')
  assert.ok(drById['heir-apparent'].info.length > 150, 'heir-apparent 详情须拼接异域固有 Perk 正文')
  for (const eid of ['exhaust', 'sever', 'juggernaut-enemy', 'promised-4pc', 'renewal-grasps']) {
    assert.equal(drById[eid].enemyDebuff, true, `DR ${eid} 应声明 enemyDebuff: true 以正确归入敌方降伤`)
  }
  for (const s of wd.sources) {
    if (s.kind !== 'stacks' || s.surgeGrant === 'stacks') continue
    const st = s.stacks || {}
    const lo = Array.isArray(st.options) ? Math.min(...st.options) : (st.input?.min ?? 1)
    const hi = Array.isArray(st.options) ? Math.max(...st.options) : (st.input?.max ?? 5)
    if (lo === hi) continue
    const tgt = (s.targets && s.targets[0]) || 'boss'
    const vLo = eng.valueAt(wd, { ...base, [s.id]: lo }, s, tgt)
    const vHi = eng.valueAt(wd, { ...base, [s.id]: hi }, s, tgt)
    assert.notEqual(vLo, vHi, `WD ${s.id} kind=stacks 在端点 ${lo} 与 ${hi} 计算结果相同，疑似误配 const`)
  }
  const drBase = eng.defaults(dr)
  approx(eng.computeDR(dr, { ...drBase, 'old-gods-boon': 4 }).totalDR, 0.40, 1e-6, '旧神恩惠 4 层应为 40%')
  approx(eng.computeDR(dr, { ...drBase, promised: true, 'promised-4pc': true }).totalDR, 1 - 0.75 * 0.75, 1e-6, '应许之物 2+4 件应由抵抗×2 与疲惫乘算得 43.75%')
  approx(eng.computeDR(dr, { ...drBase, exhaust: true, 'promised-4pc': true }).totalDR, 0.25, 1e-6, '通用疲惫开启时应阻断应许之物 4 件防重复叠加')
  approx(eng.computeDR(dr, { ...drBase, resist: 2, sever: true }).totalDR, 1 - 0.75 * 0.60, 1e-6, '割裂为敌方降伤，应与玩家抵抗乘算得 55%')
})

test('calc share codec: round-trip and malformed input -> INVALID_SHARE', () => {
  const drState = eng.sanitizeState(dr, {
    ...eng.defaults(dr),
    __pressure: 'gm',
    __threat: 't50',
    __twisted: true,
    'health-stat': 180,
    concussive: 2,
    'woven-mail': true,
  })
  const encDR = eng.encodeShare(dr, drState)
  const decDR = eng.decodeShare(dr, encDR)
  assert.equal(decDR.ok, true)
  assert.deepEqual(decDR.state, drState)

  const wdState = eng.sanitizeState(wd, {
    ...eng.defaults(wd),
    __enhanced: false,
    __target: 'champion',
    __shield: 'matching',
    'weapons-stat': 160,
    'weapons-stat:m': 1,
    'tractor-cannon': true,
    radiant: true,
  })
  const encWD = eng.encodeShare(wd, wdState)
  const decWD = eng.decodeShare(wd, encWD)
  assert.equal(decWD.ok, true)
  assert.deepEqual(decWD.state, wdState)

  // Legacy share token {"hp":1} for hazardous-propulsion (toggle +35%) must migrate to 6 stacks (+35%), while new hp2 round-trips
  const legacyHp = Buffer.from(JSON.stringify({ v: 1, m: 'wd', s: { hp: 1 } })).toString('base64url')
  const decLegacyHp = eng.decodeShare(wd, legacyHp)
  assert.equal(decLegacyHp.ok, true)
  assert.equal(decLegacyHp.state['hazardous-propulsion'], 6, '旧短码 hp:1 须迁移为满层 6 层 (+35%)')
  const hp3Enc = eng.encodeShare(wd, { ...eng.defaults(wd), 'hazardous-propulsion': 3 })
  assert.equal(eng.decodeShare(wd, hp3Enc).state['hazardous-propulsion'], 3)

  const badInputs = [
    '',
    '!!!',
    'not-valid-json',
    Buffer.from('{}').toString('base64url'),
    Buffer.from(JSON.stringify({ v: 2, m: 'dr', s: {} })).toString('base64url'),
    Buffer.from(JSON.stringify({ v: 1, m: 'wd', s: {} })).toString('base64url'),
    Buffer.from(JSON.stringify({ v: 1, m: 'dr', s: { unknown_code_xyz: 1 } })).toString('base64url'),
    Buffer.from(JSON.stringify({ v: 1, m: 'dr', p: 'bogus', s: {} })).toString('base64url'),
  ]
  for (const bad of badInputs) {
    const res = eng.decodeShare(dr, bad)
    assert.deepEqual(res, { ok: false, error: 'INVALID_SHARE' }, `must reject ${bad}`)
  }
})

test('calc property tests: DR & WD invariants + share round-trip (fast-check or 200-trial deterministic)', () => {
  let fc = null
  try { fc = require('fast-check') } catch {}

  function checkDRState(raw) {
    const clean = eng.sanitizeState(dr, raw)
    const res = eng.computeDR(dr, clean)
    assert.ok(res.totalDR >= 0 && res.totalDR <= 1, `totalDR out of [0,1]: ${res.totalDR}`)
    assert.ok(res.chestUsed <= 3, `chestUsed > 3: ${res.chestUsed}`)
    assert.ok(res.setPieces <= 5, `setPieces > 5: ${res.setPieces}`)
    const activeArts = new Set(dr.sources.filter((s) => s.artifact && eng.isActive(s, clean)).map((s) => s.artifact))
    assert.ok(activeArts.size <= 1, `multiple DR artifacts: ${[...activeArts].join(', ')}`)
    const dec = eng.decodeShare(dr, eng.encodeShare(dr, clean))
    assert.equal(dec.ok, true)
    assert.deepEqual(dec.state, clean)
  }

  function checkWDState(raw) {
    const clean = eng.sanitizeState(wd, raw)
    const res = eng.computeWD(wd, clean)
    assert.ok(res.setPieces <= 5, `WD setPieces > 5: ${res.setPieces}`)
    const activeArts = new Set(wd.sources.filter((s) => s.artifact && eng.isActive(s, clean)).map((s) => s.artifact))
    assert.ok(activeArts.size <= 1, `multiple WD artifacts: ${[...activeArts].join(', ')}`)
    for (const t of wd.targets) {
      const m = res.perTarget[t.id].multiplier
      assert.ok(Number.isFinite(m) && m > 0, `invalid WD multiplier for ${t.id}: ${m}`)
    }
    const dec = eng.decodeShare(wd, eng.encodeShare(wd, clean))
    assert.equal(dec.ok, true)
    assert.deepEqual(dec.state, clean)
  }

  if (fc) {
    const drSampleIds = dr.sources.map((s) => s.id)
    const wdSampleIds = wd.sources.map((s) => s.id)
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.integer({ min: 0, max: drSampleIds.length - 1 }), fc.integer({ min: 0, max: 200 })), { maxLength: 18 }),
        fc.constantFrom('std', 'ult', 'gm'),
        fc.constantFrom('none', 't25', 't50', 't66'),
        fc.boolean(),
        (pairs, pressure, threat, twisted) => {
          const raw = { __pressure: pressure, __threat: threat, __twisted: twisted }
          for (const [idx, val] of pairs) {
            const s = dr.sources[idx]
            raw[s.id] = s.kind === 'toggle' ? (val % 2 === 1) : val
          }
          checkDRState(raw)
        }
      ),
      { numRuns: 150, seed: 20260401 }
    )
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.integer({ min: 0, max: wdSampleIds.length - 1 }), fc.integer({ min: 0, max: 200 })), { maxLength: 18 }),
        fc.boolean(),
        fc.constantFrom('boss', 'minor', 'major', 'champion', 'miniboss', 'vehicle', 'construct', 'shield'),
        fc.constantFrom('kinetic', 'nonmatching', 'matching'),
        (pairs, enhanced, target, shield) => {
          const raw = { __enhanced: enhanced, __target: target, __shield: shield }
          for (const [idx, val] of pairs) {
            const s = wd.sources[idx]
            raw[s.id] = s.kind === 'toggle' ? (val % 2 === 1) : val
          }
          checkWDState(raw)
        }
      ),
      { numRuns: 150, seed: 20260402 }
    )
  } else {
    let seed = 1337
    const next = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0
      return seed
    }
    for (let i = 0; i < 200; i++) {
      const drRaw = { __pressure: ['std', 'ult', 'gm'][next() % 3], __threat: ['none', 't25', 't50', 't66'][next() % 4], __twisted: (next() & 1) === 1 }
      for (let k = 0; k < 12; k++) {
        const s = dr.sources[next() % dr.sources.length]
        drRaw[s.id] = s.kind === 'toggle' ? true : (next() % 201)
      }
      checkDRState(drRaw)

      const wdRaw = { __enhanced: (next() & 1) === 1, __target: wd.targets[next() % wd.targets.length].id, __shield: wd.shieldTypes[next() % wd.shieldTypes.length].id }
      for (let k = 0; k < 12; k++) {
        const s = wd.sources[next() % wd.sources.length]
        wdRaw[s.id] = s.kind === 'toggle' ? true : (next() % 201)
      }
      checkWDState(wdRaw)
    }
  }
})

test('calc I5: exhaustive importBuild across all s29 builds/members + concrete 00vivy2a-hunter assertions', () => {
  assert.equal(eng.parseStatText('150+'), 150)
  assert.equal(eng.parseStatText('80～100'), 80)
  assert.equal(eng.parseStatText('80-100'), 80)
  assert.equal(eng.parseStatText('~'), 0)
  assert.equal(eng.parseStatText('250+'), 200)

  assert.deepEqual(eng.importBuild(s29, 'nonexistent-slug', 0, dr, wd), { ok: false, error: 'BUILD_NOT_FOUND' })
  assert.deepEqual(eng.importBuild(s29, '00vivy2a-hunter', 99, dr, wd), { ok: false, error: 'MEMBER_OUT_OF_RANGE' })
  assert.deepEqual(eng.importBuild(s29, '00vivy2a-hunter', -1, dr, wd), { ok: false, error: 'MEMBER_OUT_OF_RANGE' })

  const slugs = Object.keys(s29.builds)
  assert.ok(slugs.length > 0, 's29 shard must contain builds')
  let totalMembers = 0
  for (const slug of slugs) {
    const b = s29.builds[slug]
    const members = Array.isArray(b.members) ? b.members : [b]
    for (let mi = 0; mi < members.length; mi++) {
      totalMembers++
      const res = eng.importBuild(s29, slug, mi, dr, wd)
      assert.equal(res.ok, true, `importBuild failed on ${slug}[${mi}]`)
      const drCalc = eng.computeDR(dr, res.drState)
      const wdCalc = eng.computeWD(wd, res.wdState)
      assert.ok(drCalc.totalDR >= 0 && drCalc.totalDR <= 1)
      assert.ok(drCalc.chestUsed <= 3, `${slug}[${mi}] chestUsed=${drCalc.chestUsed}`)
      assert.ok(drCalc.setPieces <= 5, `${slug}[${mi}] dr setPieces=${drCalc.setPieces}`)
      assert.ok(wdCalc.setPieces <= 5, `${slug}[${mi}] wd setPieces=${wdCalc.setPieces}`)
      const drArts = new Set(dr.sources.filter((s) => s.artifact && eng.isActive(s, res.drState)).map((s) => s.artifact))
      const wdArts = new Set(wd.sources.filter((s) => s.artifact && eng.isActive(s, res.wdState)).map((s) => s.artifact))
      assert.ok(drArts.size <= 1, `${slug}[${mi}] multiple DR artifacts`)
      assert.ok(wdArts.size <= 1, `${slug}[${mi}] multiple WD artifacts`)
      assert.ok(Array.isArray(res.guns), `${slug}[${mi}] missing guns array`)
      const leakedWdWpn = wd.sources.filter((s) => (s.sub === '武器 Perk' || s.sub === '起源特性' || s.sub === '异域武器') && eng.isActive(s, res.wdState))
      assert.equal(leakedWdWpn.length, 0, `${slug}[${mi}] default wdState leaked weapon sources: ${leakedWdWpn.map((s) => s.id)}`)
      if (members[mi].slots && members[mi].slots.art) {
        for (const a of drArts) assert.equal(a, members[mi].slots.art)
        for (const a of wdArts) assert.equal(a, members[mi].slots.art)
      }
    }
  }
  assert.ok(totalMembers >= 400, `expected >=400 members, got ${totalMembers}`)

  const sample = eng.importBuild(s29, '00vivy2a-hunter', 0, dr, wd)
  assert.equal(sample.ok, true)
  assert.equal(sample.cls, '猎人')
  assert.equal(sample.artifact, '杀手公爵药剂师背包')
  assert.equal(sample.drState.concussive, 1)
  assert.equal(sample.drState['solar-res'], 1)
  assert.equal(sample.drState['radiolaria-breach'], true)
  assert.equal(sample.drState['total-carnage'], true)
  assert.equal(sample.drState['class-stat-overshield'], 100)
  assert.equal(sample.wdState['weapon-surge'], 1)
  assert.equal(sample.wdState['weapons-stat'], 150)
  assert.equal(sample.wdState['weakened-clear'], true)
  assert.equal(sample.wdState['arc-compounding'], true)
  assert.ok(!sample.wdState['chaos-reshaped'], 'legendary gun perk chaos-reshaped stays off in role-only default')
  assert.ok(sample.guns.some((g) => g.wdIds.includes('chaos-reshaped')), 'chaos-reshaped grouped into per-gun switcher')
})

test('calc I5: 食莲者 owns 枯萎凝视, independent of 狼毒 and the character’s artifact', () => {
  for (const mi of [3, 4]) {
    const { guns, wdState } = eng.importBuild(s29, '5nunme89-hunter', mi, dr, wd)
    const lotus = guns.find((g) => g.name === '食莲者')
    assert.deepEqual(lotus?.wdIds, ['withering-gaze'])
    assert.ok(guns.some((g) => g.name === '狼毒' && g.wdIds.includes('wolfsbane')))
    assert.ok(!wdState['withering-gaze'])
    assert.equal(eng.makeWDContext(wd, wdState).baseWeaken, mi === 3 ? 15 : 0)
    const selected = { ...wdState, [lotus.wdIds[0]]: true }
    const weaken = eng.computeWD(wd, selected).rows.find((r) => r.id === 'weaken')
    assert.equal(weaken.effectiveVal, 0.15)
    assert.equal(weaken.perTarget.construct, 0)
  }
})

test('calc I5: perk hashes in DIM sockets stay off until their gun is selected; unrelated debuffs are not perks', () => {
  const pool = {
    a: ['甲'], b: ['乙'], gaze: ['枯萎凝视'], origin: ['加速突击'], fragment: ['弱化回声'],
    demoralize: ['Demoralize', 'weapon-perks', 'sec-1', '瓦解', '', 'perk', '', '武器 PERK', '瓦解#2813913866'],
  }
  const build = {
    slots: { guns: [['a', ['gaze']], ['b', ['demoralize', 'origin', 'fragment']]] },
    dim: { equipped: [{ socketOverrides: { 1: 2904194311, 2: 2813913866, 3: 2697390518, 4: 2272984668 } }] },
  }
  const { guns, matchedWD, wdState } = eng.importBuild({ pool, builds: { build } }, 'build', 0, dr, wd)
  assert.deepEqual(matchedWD, ['echo-of-undermining'])
  assert.equal(wdState['echo-of-undermining'], true)
  assert.deepEqual(guns.map((g) => [g.name, g.wdIds]), [
    ['甲', ['withering-gaze']], ['乙', ['demoralize', 'accelerated-assault']],
  ])
})

function openCalculator(search) {
  const location = new URL('https://starside.work/calc/index.html' + search)
  const requests = { wd: [], dr: [], shard: [] }
  const nodes = {}
  class El {
    listeners = {}
    addEventListener(type, fn) { this.listeners[type] = fn }
    appendChild(el) { if (el.id) nodes['#' + el.id] = el }
    setAttribute(name, value) { this[name] = value }
    getAttribute(name) { return this[name] || null }
    querySelector(sel) { return nodes[sel] || null }
    querySelectorAll() { return [] }
    focus() { document.activeElement = this }
  }
  for (const sel of ['#calc-app', '#calc-sources', '#calc-search', '.calc-search-clear', '.calc-cls-bar', '.calc-cat-bar', '.calc-bucket-bar']) nodes[sel] = new El()
  const modes = ['wd', 'dr'].map((mode) => Object.assign(new El(), { 'data-mode': mode }))
  const document = Object.assign(new El(), {
    body: new El(), createElement: () => new El(), getElementById: (id) => nodes['#' + id],
    querySelectorAll: () => modes,
  })
  document.activeElement = document.body
  const window = Object.assign(new El(), {
    starsideCalcEngine: eng,
    starsideBoot: { load(url, _ver, opts) {
      let resolve, reject
      const promise = new Promise((res, rej) => { resolve = res; reject = rej })
      const request = { promise, resolve, reject, opts }
      const key = String(url).includes('shards/') ? 'shard' : url.split('.')[0]
      requests[key].push(request)
      return promise
    } },
  })
  class DialogEl extends El {}
  DialogEl.prototype.closedBy = 'any'
  vm.runInNewContext(fs.readFileSync(path.join(site, 'calc/app.js'), 'utf8'), {
    window, document, location, URL, URLSearchParams, HTMLDialogElement: DialogEl,
    history: { replaceState(_state, _title, href) { location.href = new URL(href, location).href } },
    getComputedStyle: () => ({ top: '0' }), requestAnimationFrame() {},
  })
  const select = (mode) => modes.find((el) => el['data-mode'] === mode).listeners.click()
  return { location, requests, nodes, document, select }
}

const settle = () => new Promise((resolve) => setImmediate(resolve))

test('calc: a delayed share survives a mode change without replacing a later edit', async () => {
  const token = eng.encodeShare(wd, { __target: 'minor' })
  const { select, requests, location, nodes } = openCalculator('?m=wd&s=' + token)
  select('dr')
  requests.dr[0].resolve({ ...dr, sources: [] })
  await settle()
  const otherUrl = location.href
  assert.equal(location.searchParams.get('m'), 'dr')
  requests.wd[0].resolve({ ...wd, sources: [] })
  await settle()
  assert.equal(location.href, otherUrl)
  select('wd')
  await settle()
  assert.equal(location.searchParams.get('s'), token, '切回时应恢复分享状态，不能用默认状态覆盖链接')

  nodes['#calc-side'].listeners.click({ target: {
    closest: (sel) => sel === '[data-promote]' ? { getAttribute: () => 'major' } : null,
  } })
  select('dr')
  await settle()
  select('wd')
  await settle()
  assert.equal(eng.decodeShare(wd, location.searchParams.get('s')).state.__target, 'major')
})

test('calc: target activation does not also focus search, but Enter on the page still does', async () => {
  const { requests, nodes, document, location } = openCalculator('')
  requests.wd[0].resolve({ ...wd, sources: [] })
  await settle()
  const card = { closest: () => card, getAttribute: () => 'major' }
  const enter = { key: 'Enter', target: card, preventDefault() { this.defaultPrevented = true } }
  nodes['#calc-side'].listeners.keydown(enter)
  document.listeners.keydown(enter)
  assert.equal(eng.decodeShare(wd, location.searchParams.get('s')).state.__target, 'major')
  assert.notEqual(document.activeElement, nodes['#calc-search'], '目标切换后的同一次回车不能触发搜索')
  document.listeners.keydown({ key: 'Enter', target: document.body, preventDefault() {} })
  assert.equal(document.activeElement, nodes['#calc-search'])
})

test('calc: retry restores the shared mode and stale errors do not replace it', async () => {
  const token = eng.encodeShare(dr, { __pressure: 'gm' })
  const { select, requests, location, nodes } = openCalculator('?s=' + token)
  select('wd')
  select('dr')
  select('wd')
  select('dr')
  requests.dr[2].reject(new Error('offline'))
  await settle()
  const error = nodes['#calc-error']
  assert.equal(error.hidden, false)
  requests.dr[1].resolve({ ...dr, sources: [] })
  await settle()
  error.listeners.click({ target: { closest: () => ({ getAttribute: () => 'retry' }) } })
  requests.dr.at(-1).resolve({ ...dr, sources: [] })
  await settle()
  assert.equal(location.searchParams.get('m'), 'dr')
  assert.equal(location.searchParams.get('s'), token)
  requests.dr[0].reject(new Error('stale'))
  requests.wd.forEach((req) => req.reject(new Error('inactive')))
  await settle()
  assert.equal(error.hidden, true)
})

test('calc/app.js requestPinyin refreshes both cat bar and groups, and pinyin-dict covers all calc chars', () => {
  const py = loadPinyin()

  assert.equal(py.match('PvE 基础抗性', 'jckx'), true, '计算器专属字「础」应可拼音匹配')
  assert.equal(py.match('匹配元素', 'ppys'), true, '计算器专属字「匹」应可拼音匹配')

  let catCalls = 0
  let groupCalls = 0
  const pyCalls = []
  const ctx = {
    window: {},
    ASSETS_BASE: 'https://starside.work/assets/',
    curMode: 'wd',
    ui: { query: { wd: 'gyzj', dr: '' } },
    BOOT: { ensurePinyin(cb, opts) { pyCalls.push({ cb, opts }) } },
    renderCatBar() { catCalls += 1 },
    renderGroups() { groupCalls += 1 },
  }
  vm.createContext(ctx)
  vm.runInContext(funcSource('calc/app.js', 'requestPinyin'), ctx)
  ctx.requestPinyin()
  assert.equal(pyCalls.length, 1)
  pyCalls[0].cb()
  assert.equal(catCalls, 1, '拼音字典就绪后应同步刷新分类计数栏')
  assert.equal(groupCalls, 1, '拼音字典就绪后应同步刷新条目列表')
})

test('calc/app.js activeGrantProviders respects superActive, isBlocked, and isMissingRequired via engine exports', () => {
  const base = eng.defaults(dr)
  const byId = eng.sourceMap(dr)
  assert.equal(eng.isBlocked(byId['healing-rift'], { ...base, 'void-overshield': true }, byId), true)
  assert.equal(eng.isBlocked(byId['healing-rift'], base, byId), false)
  assert.equal(eng.isMissingRequired(byId['knock-em-down'], base, byId), true)
  assert.equal(eng.isMissingRequired(byId['knock-em-down'], { ...base, 'golden-gun': true }, byId), false)

  const ctx = { curMode: 'dr', E: eng }
  vm.createContext(ctx)
  vm.runInContext(funcSource('calc/app.js', 'activeGrantProviders'), ctx)

  const spec = {
    mode: 'dr',
    baseId: 'resist',
    prop: 'resistGrant',
    tier: (s, st) => (s.resistGrant === 'stacks' ? Math.round(Number(st[s.id] || 0)) : (Number(s.resistGrant) || 0)),
  }

  const activeOnly = ctx.activeGrantProviders(dr, { ...base, omnioculus: true, 'emergency-reinforcement': true }, spec)
  assert.deepEqual(Array.from(activeOnly, (p) => p.src.id), ['emergency-reinforcement', 'omnioculus'])

  const inSuper = ctx.activeGrantProviders(dr, { ...base, omnioculus: true, 'emergency-reinforcement': true, 'golden-gun': true }, spec)
  assert.deepEqual(Array.from(inSuper, (p) => p.src.id), ['emergency-reinforcement'], '超能期间应排除 disabledInSuper 的全知之眼')

  const syntheticData = {
    ...dr,
    sources: dr.sources.concat([
      { id: 'syn-blocked-res', name: '受阻抗性', kind: 'toggle', resistGrant: 3, blockedBy: ['void-overshield'] },
      { id: 'syn-req-res', name: '前置抗性', kind: 'toggle', resistGrant: 2, requires: 'amplified' },
    ]),
  }
  const blockedAndMissing = ctx.activeGrantProviders(
    syntheticData,
    { ...base, 'void-overshield': true, 'syn-blocked-res': true, 'syn-req-res': true },
    spec
  )
  assert.deepEqual(Array.from(blockedAndMissing), [], '被 blockedBy 阻断或缺 requires 前置的抗性来源不应计入有效提供者')

  const reqSatisfied = ctx.activeGrantProviders(
    syntheticData,
    { ...base, amplified: true, 'syn-blocked-res': true, 'syn-req-res': true },
    spec
  )
  assert.deepEqual(Array.from(reqSatisfied, (p) => p.src.id), ['syn-blocked-res', 'syn-req-res'])
})

test('calc: reset for a malformed import becomes available with the mode data and clears the broken URL', async () => {
  const { nodes, requests, location } = openCalculator('?from=invalid-only-season')
  const error = nodes['#calc-error']
  assert.match(error.innerHTML, /配装导入参数无效/)
  assert.doesNotMatch(error.innerHTML, /data-err-act="reset"/)
  requests.wd[0].resolve({ ...wd, sources: [] })
  await settle()
  assert.match(error.innerHTML, /data-err-act="reset"/)
  error.listeners.click({ target: { closest: () => ({ getAttribute: () => 'reset' }) } })
  assert.equal(error.hidden, true)
  assert.equal(location.searchParams.has('from'), false)
  assert.equal(location.searchParams.get('m'), 'wd')
  assert.equal(location.searchParams.get('s'), eng.encodeShare(wd, eng.defaults(wd)))
})

test('calc: reset after import data fails loads the current mode without retrying the build', async () => {
  const { nodes, requests, location } = openCalculator('?m=dr&from=s29/00vivy2a-hunter')
  const error = nodes['#calc-error']
  requests.dr[0].reject(new Error('offline'))
  await settle()
  assert.match(error.innerHTML, /data-err-act="reset"/)
  error.listeners.click({ target: { closest: () => ({ getAttribute: () => 'reset' }) } })
  requests.dr.at(-1).resolve({ ...dr, sources: [] })
  await settle()
  assert.equal(error.hidden, true)
  assert.equal(location.searchParams.has('from'), false)
  assert.equal(location.searchParams.get('m'), 'dr')
  assert.equal(requests.shard.length, 1)
})

test('calc: invalid ?from= handles payload rejection cleanly and concurrent switchMode blocks stale runBuildImport', async () => {
  const bad = openCalculator('?from=invalid-only-season')
  assert.equal(bad.nodes['#calc-error'].hidden, false)
  bad.requests.wd[0].reject(new Error('network down'))
  await settle()
  assert.equal(bad.nodes['#calc-error'].hidden, false)
  assert.match(bad.nodes['#calc-error'].innerHTML, /数据载入失败/)

  const raced = openCalculator('?from=s29/00vivy2a-hunter')
  raced.select('dr')
  raced.requests.dr.at(-1).resolve({ ...dr, sources: [] })
  await settle()
  const drUrl = raced.location.href
  assert.equal(raced.location.searchParams.get('m'), 'dr')
  raced.requests.shard[0].resolve(s29)
  raced.requests.dr[0].resolve(dr)
  raced.requests.wd[0].resolve(wd)
  await settle()
  assert.equal(raced.location.href, drUrl, '过期配装导入完成时不得覆盖已切换的 dr 模式')
  assert.equal(raced.nodes['#calc-error'].hidden, true)
})

test('calc S2: importBuild routes weapon guards to guns and armor guards to drState, stacks vary WD, and SURGE_TABLE matches', () => {
  assert.deepEqual(eng.SURGE_TABLE, [0.10, 0.17, 0.22, 0.25])
  for (let tier = 1; tier <= 4; tier++) {
    const out = eng.computeWD(wd, { ...eng.defaults(wd), 'weapon-surge': tier })
    approx(out.perTarget.boss.multiplier - 1, eng.SURGE_TABLE[tier - 1], 1e-6, `weapon-surge tier ${tier}`)
  }

  let praxicCount = 0
  for (const [slug, build] of Object.entries(s29.builds)) {
    const members = Array.isArray(build.members) ? build.members : [build]
    members.forEach((m, idx) => {
      const res = eng.importBuild(s29, slug, idx, dr, wd)
      assert.equal(res.ok, true, `importBuild failed: ${slug}#${idx}`)
      assert.equal(Boolean(res.drState && res.drState['praxic-blade-block']), false, `praxic-blade-block leaked into role-only drState: ${slug}#${idx}`)
      const hasPraxicEq = (m.dim && Array.isArray(m.dim.equipped) ? m.dim.equipped : []).some((e) => e && String(e.hash) === '3049715579')
      if (hasPraxicEq) {
        praxicCount++
        const praxicGun = res.guns.find((g) => g.drIds.includes('praxic-blade-block'))
        assert.ok(praxicGun, `praxic-blade-block missing from guns[].drIds: ${slug}#${idx}`)
        const mounted = { ...res.drState }
        for (const id of praxicGun.drIds) mounted[id] = true
        const blockSrc = dr.sources.find((s) => s.id === 'praxic-blade-block')
        assert.equal(eng.isActive(blockSrc, mounted), true, `single-gun toggle should activate praxic-blade-block: ${slug}#${idx}`)
        assert.equal(eng.computeDR(dr, mounted).totalDR, 1, `praxic-blade-block toggle should apply 100% DR: ${slug}#${idx}`)
      }
    })
  }
  assert.ok(praxicCount >= 10, `expected >=10 Praxic Blade members in s29, got ${praxicCount}`)

  const stronghold = eng.importBuild({
    pool: {},
    builds: {
      sh: {
        members: [{
          dim: { equipped: [{ hash: 1731450287 }], parameters: { exoticArmorHash: '1731450287' } },
        }],
      },
    },
  }, 'sh', 0, dr, wd)
  assert.equal(stronghold.ok, true)
  assert.equal(stronghold.drState['clenched-fist'], true, 'exotic armor guard clenched-fist must stay in role-only drState')
  assert.equal(stronghold.guns.some((g) => g.drIds.includes('clenched-fist')), false, 'exotic armor guard clenched-fist must not be grouped as a gun')

  const stacksSources = wd.sources.filter((s) => s.kind === 'stacks' && s.stacks)
  assert.ok(stacksSources.length > 0, 'expected WD stacks sources')
  const baseWd = eng.defaults(wd)
  for (const s of stacksSources) {
    const minVal = s.stacks.options ? Math.min(...s.stacks.options) : s.stacks.input.min
    const maxVal = s.stacks.options ? Math.max(...s.stacks.options) : s.stacks.input.max
    const rMin = eng.computeWD(wd, { ...baseWd, [s.id]: minVal })
    const rMax = eng.computeWD(wd, { ...baseWd, [s.id]: maxVal })
    const targets = new Set([...Object.keys(rMin.perTarget), ...Object.keys(rMax.perTarget)])
    const changed = [...targets].some((k) => Math.abs(rMax.perTarget[k].multiplier - rMin.perTarget[k].multiplier) > 1e-9)
    assert.equal(changed, true, `stacks source ${s.id} (${minVal} -> ${maxVal}) must change computeWD perTarget multiplier`)
  }

  const imported = openCalculator('?m=dr&from=s29/00vivy2a-hunter')
  assert.deepEqual({ ...imported.requests.shard[0].opts }, { cache: 'starside-builds-v1', strict: true })
})
