// @electron/universal 3.0.6 imports the old plist default. Patched plist 5
// provides the same parse/build methods as named exports. Remove when upstream
// switches to a namespace import. Windows CI installs with --ignore-scripts.
const fs = require('node:fs')
const path = require('node:path')
const entry = path.resolve(__dirname, '../node_modules/@electron/universal/dist/index.js')
if (fs.existsSync(entry)) {
  const text = fs.readFileSync(entry, 'utf8')
  const legacy = "import plist from 'plist';"
  const current = "import * as plist from 'plist';"
  if (text.includes(legacy)) fs.writeFileSync(entry, text.replace(legacy, current))
  else if (!text.includes(current)) throw new Error('Review @electron/universal plist integration')
}
