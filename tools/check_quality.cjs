'use strict'
const { main } = require('./quality/harness.cjs')

require('./quality/api.cjs')
require('./quality/admin.cjs')
require('./quality/edit-studio.cjs')
require('./quality/frontend.cjs')
require('./quality/weapons.cjs')
require('./quality/rotation.cjs')
require('./quality/builds-equiv.cjs')
require('./quality/builds-dim.cjs')
require('./quality/recpack-equiv.cjs')
require('./quality/calc.cjs')

main().catch((error) => { console.error(error); process.exitCode = 1 })
