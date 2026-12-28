import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const p = await browser.newPage({ viewport: { width: 1440, height: 950 } })
  const issues: string[] = []
  p.on('pageerror', (e) => issues.push(e.message))
  p.on('console', (e) => {
    if (e.type() === 'error') issues.push(e.text())
  })
  p.setDefaultTimeout(6000)
  await p.goto('http://127.0.0.1:47821')
  const capture = (n: string) => p.screenshot({ path: '.local/' + n + '.png', fullPage: true })
  await p.getByText('登录工作台').waitFor()
  await capture('entry')
  await p.locator('.quick button').first().click()
  await p.locator('.dashboard').waitFor()
  await capture('home')
  await p.locator('.caseRow:not(.head)').first().click()
  await capture('detail')
  await p.setViewportSize({ width: 390, height: 850 })
  await capture('mobile')
  await p.getByLabel('打开导航').click()
  await p.locator('aside').getByText('团队日历').click()
  await capture('calendar')
  console.log(issues)
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 390)
  assert.deepEqual(issues, [])
} finally {
  await browser.close()
}
