import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const text = (path: string) => readFileSync(join(__dirname, path), 'utf8')

describe('offline accessibility fonts', () => {
  it('uses only local assets, with no remote stylesheet or font preconnect', () => {
    expect(text('index.html')).not.toMatch(/<(?:link|script)\b[^>]+(?:href|src)=["'](?:https?:)?\/\//i)
    expect(text('main.tsx')).toContain("import './fonts/atkinson.css'")
    const css = text('fonts/atkinson.css')
    expect(css).not.toMatch(/https?:|@import/i)
    const files = Array.from(css.matchAll(/url\(\.\/([\w-]+\.woff2)\)/g), match => match[1]).sort()
    expect(new Set(files).size).toBe(12)
    expect(files).toEqual(readdirSync(join(__dirname, 'fonts')).filter(f => f.endsWith('.woff2')).sort())
    for (const file of files) {
      const bytes = readFileSync(join(__dirname, 'fonts', file))
      expect(bytes.toString('ascii', 0, 4)).toBe('wOF2')
      expect(bytes.readUInt32BE(8)).toBe(bytes.length)
    }
  })
  it('distributes the complete license with the desktop app', () => {
    expect(text('fonts/OFL.txt')).toContain('Braille Institute of America')
    expect(text('fonts/OFL.txt')).toContain('SIL OPEN FONT LICENSE Version 1.1')
    expect(text('../../electron-builder.yml').replace(/\r\n/g, '\n')).toContain("from: 'src/renderer/fonts/OFL.txt'\n    to: 'legal/ATKINSON-HYPERLEGIBLE-OFL.txt'")
  })
})
