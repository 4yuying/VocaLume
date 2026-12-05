// npm audit gate that tolerates only the `tar` advisories. Their fix is tar 8, which
// removes the streaming extract that node-gyp and cmake-js still use. Remove this
// exception once those tools support tar 8.
import { execSync } from 'node:child_process'

const ALLOWED_PACKAGES = new Set(['tar'])
const BLOCKING = new Set(['moderate', 'high', 'critical'])

let output
try {
  output = execSync('npm audit --json', { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
} catch (error) {
  output = error.stdout // npm audit exits non-zero when it finds anything
}
const report = JSON.parse(output)
if (!report.vulnerabilities) throw new Error(`npm audit did not return a report: ${output.slice(0, 500)}`)
const blocking = Object.values(report.vulnerabilities).flatMap(entry =>
  entry.via.filter(via => typeof via === 'object' && BLOCKING.has(via.severity) && !ALLOWED_PACKAGES.has(via.name))
)
for (const advisory of blocking) console.error(`${advisory.severity} ${advisory.name}: ${advisory.url}`)
if (blocking.length) process.exit(1)
console.log('No blocking advisories (tar advisories are temporarily accepted).')
