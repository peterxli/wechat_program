import { readdirSync, readFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const srcRoot = resolve('src')

function allFiles(dir: string, ext: RegExp): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = resolve(dir, entry.name)
    if (entry.isDirectory()) out.push(...allFiles(file, ext))
    else if (ext.test(entry.name)) out.push(file)
  }
  return out
}

describe('mp-weixin compiler & runtime safety guards', () => {
  it('forbids .self event modifier that uni-mp-compiler silently drops (BUG-P0-01)', () => {
    const offenders: string[] = []
    for (const file of allFiles(srcRoot, /\.vue$/)) {
      const content = readFileSync(file, 'utf8')
      if (/@(?:tap|click)\.self\b/.test(content)) offenders.push(relative(srcRoot, file))
    }
    expect(offenders).toEqual([])
  })

  it('requires WeChat official privacy authorization button in PrivacyAuthModal (BUG-P0-03)', () => {
    const modal = readFileSync(resolve(srcRoot, 'components/PrivacyAuthModal.vue'), 'utf8')
    expect(modal).toContain('open-type="agreePrivacyAuthorization"')
    expect(modal).toContain('@agreeprivacyauthorization')
  })

  it('keeps elder layout selectors local in menu page instead of crossing Shadow DOM (BUG-P0-02)', () => {
    const menu = readFileSync(resolve(srcRoot, 'pages/menu/index.vue'), 'utf8')
    expect(menu).not.toMatch(/\.mode-elder\s+\.(?:meal-layout|meal-time|today-hero|days)/)
    expect(menu).toContain('.meal-layout.is-elder')
  })

  it('avoids ES2022 Object.hasOwn for older iOS WebView compatibility (BUG-P2-11)', () => {
    const domain = readFileSync(resolve(srcRoot, 'domain.ts'), 'utf8')
    expect(domain).not.toContain('Object.hasOwn(')
  })

  it('wires global wx.onNeedPrivacyAuthorization and clipboard privacy errors for setClipboardData', () => {
    const app = readFileSync(resolve(srcRoot, 'App.vue'), 'utf8')
    const privacyStore = readFileSync(resolve(srcRoot, 'stores/privacy.ts'), 'utf8')
    const modal = readFileSync(resolve(srcRoot, 'components/PrivacyAuthModal.vue'), 'utf8')
    const services = readFileSync(resolve(srcRoot, 'services.ts'), 'utf8')
    expect(app).toContain('privacy.init()')
    expect(privacyStore).toContain('onNeedPrivacyAuthorization')
    expect(modal).toContain(':id="buttonId"')
    expect(services).toContain('errno === 112')
  })
})
