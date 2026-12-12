import { readdirSync, readFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve('src')
const tokenFiles = new Set(['styles/tokens.uni.css', 'styles/layout.tokens.css'])
const hex = /(?<![\w])#[0-9a-f]{3}(?:[0-9a-f]{1}|[0-9a-f]{3}|[0-9a-f]{5})?(?![0-9a-f\w-])/ig
const literalColor = /\b(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color)\s*\(/ig
const literalSize = /(?:^|[\s(,:])(?:\d+(?:\.\d+)?|\.\d+)(?:rpx|px)\b/i
const fontProperty = /(?:\bfont(?:-size)?|\bfontSize)\s*:\s*(["'][^"']*["']|[^;{}\n>"']*)/g
const themeForest = /\btheme-forest\b/
function scan(source: string) {
  return [
    ...Array.from(source.matchAll(hex), match => match[0]),
    ...Array.from(source.matchAll(literalColor), match => match[0]),
    ...Array.from(source.matchAll(fontProperty), match => match[1]).filter(value => literalSize.test(value.replace(/^["']|["']$/g, ''))),
    ...(themeForest.test(source) ? ['theme-forest'] : []),
  ]
}
describe('visual style contract', () => {
  it('rejects literal colors and pixel font sizes in CSS, inline expressions and native styling attributes', () => {
    for (const example of [
      '.test { background:#010203; }',
      '<view style="font-size: 18px">',
      '<view :style="{ fontSize: \'16rpx\' }">',
      '.test { font: 600 16px/1.4 serif; }',
      'color:rgb(10 20 30)',
      '<progress activeColor="#abc" />',
    ]) expect(scan(example)).not.toEqual([])
    expect(scan('.test { font-size: max(var(--fs-body), var(--reading-min)); color:var(--c-ink); }')).toEqual([])
  })
  it('scans every authored style, page and component, including inline styles', () => {
    const issues: string[] = []
    function visit(dir: string) {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const file = resolve(dir, entry.name)
        if (entry.isDirectory()) { visit(file); continue }
        const path = relative(root, file)
        if (!/\.(?:vue|css|wxss|ts|wxml)$/.test(path) || tokenFiles.has(path)) continue
        for (const problem of scan(readFileSync(file, 'utf8'))) issues.push(path + ': ' + problem)
      }
    }
    visit(root)
    expect(issues).toEqual([])
  })
})
