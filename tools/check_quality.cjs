'use strict'
const { main } = require('./quality/harness.cjs')

const MODULES = [
  'api.cjs',
  'admin.cjs',
  'edit-studio.cjs',
  'frontend.cjs',
  'weapons.cjs',
  'rotation.cjs',
  'builds-equiv.cjs',
  'builds-dim.cjs',
  'recpack-equiv.cjs',
  'calc.cjs',
]

const requested = process.argv.slice(2)
const selected = requested.length ? requested : MODULES
for (const mod of selected) {
  if (!MODULES.includes(mod)) {
    throw new Error('unknown quality test module: ' + mod)
  }
  require('./quality/' + mod)
}

main().catch((error) => { console.error(error); process.exitCode = 1 })
