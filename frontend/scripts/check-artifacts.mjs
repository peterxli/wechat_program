import assert from 'node:assert/strict'
import { readFile, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'

const directory = 'dist/build/mp-weixin'
const json = async (filename) => JSON.parse(await readFile(join(directory, filename), 'utf8'))
const app = await json('app.json')
const project = await json('project.config.json')
assert.equal(project.appid, 'wx7b5802c75d69d5df')
assert.deepEqual(
  app.tabBar.list.map((item) => item.text),
  ['菜单', '买菜', '库存', '菜谱库', '我的与家庭'],
)
assert.equal(app.tabBar.custom, true)
assert.equal(app.__usePrivacyCheck__, true)
assert.equal(app.lazyCodeLoading, 'requiredComponents')
assert.equal((await json('custom-tab-bar/index.json')).component, true)
assert.ok((await stat('dist/build/h5/index.html')).isFile())

const credentialNames = [
  ['WECHAT', 'APP', 'SECRET'],
  ['AI', '(?:LLM|VLM)', 'API', 'KEY'],
  ['COS', 'SECRET', '(?:ID|KEY)'],
  ['JWT', 'SECRET'],
]
  .map((parts) => parts.join('_'))
  .join('|')
const forbidden = new RegExp(
  credentialNames + '|-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----|\\bsk-[A-Za-z0-9_-]{20,}\\b',
)
let count = 0
async function scan(folder) {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) await scan(path)
    else if (/\.(?:js|json|ts|vue|wxss|wxml|css|html|map)$/.test(path)) {
      assert.ok(!forbidden.test(await readFile(path, 'utf8')), 'Credential pattern found in ' + path)
      count++
    }
  }
}
await Promise.all(['src', 'dist/build/mp-weixin', 'dist/build/h5'].map(scan))
console.log(
  'AppID, 五 Tab, 自定义导航, 隐私开关, lazyCodeLoading, H5 入口校验通过。凭据格式扫描文件：' + count,
)
