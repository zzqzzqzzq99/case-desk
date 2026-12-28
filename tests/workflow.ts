import { chromium, type Page } from 'playwright-core'
import { strict as assert } from 'node:assert'
export async function browserTest(base: string, file: Buffer) {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  const issues: string[] = []
  const pages: Page[] = []
  try {
    const btn = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
    async function session(index: number) {
      const p = await browser.newPage({ viewport: { width: 1360, height: 900 } })
      pages.push(p)
      p.setDefaultTimeout(5000)
      p.on('pageerror', (e) => issues.push(e.message))
      await p.goto(base)
      await p.locator('.quick button').nth(index).click()
      await p.locator('.dashboard').waitFor()
      return p
    }
    const [lin, zhou, shen] = await Promise.all([session(0), session(1), session(3)])
    const save = async (p: Page) => {
      const fresh = p.waitForResponse((r) => r.url() === base + '/api/desk')
      await p.locator('dialog footer .primary').click()
      await (await fresh).finished()
      await p.locator('dialog').waitFor({ state: 'detached' })
      await p.locator('.toast').waitFor({ state: 'visible' })
    }
    const visit = async (p: Page) => {
      await p.reload()
      await p.locator('aside').getByText('案件列表').click()
      await p.locator('.filters input').fill('模拟乙案99')
      await p.locator('.caseRow:not(.head)').click()
    }
    await btn(lin, '新建案件').click()
    for (const [field, value] of [
      ['案件名称', '浏览器联调乙案'],
      ['案号', '模拟乙案99'],
      ['案由', '承揽合同'],
      ['当事人', '王老师'],
      ['办案机构', '模拟审理机构'],
    ])
      await lin.getByLabel(field, { exact: true }).fill(value)
    await lin.getByRole('checkbox', { name: '周明远', exact: true }).check()
    await save(lin)
    await lin.locator('aside').getByText('案件列表').click()
    const search = lin.locator('.filters input')
    for (const term of ['模拟乙案99', '承揽合同', '王老师', '模拟审理机构', '接案登记']) {
      await search.fill(term)
      assert.equal(await lin.locator('.caseRow:not(.head)').count(), 1)
    }
    await lin.getByLabel('负责人', { exact: true }).selectOption('zhou')
    assert.equal(await lin.locator('.caseRow:not(.head)').count(), 0)
    await lin.getByLabel('负责人', { exact: true }).selectOption('lin')
    await lin.getByLabel('阶段', { exact: true }).selectOption('等待开庭')
    assert.equal(await lin.locator('.caseRow:not(.head)').count(), 0)
    await lin.getByLabel('阶段', { exact: true }).selectOption('接案登记')
    await lin.locator('.caseRow:not(.head)').click()
    await btn(lin, '分派任务').click()
    await lin.getByLabel('任务名称').fill('核实回执')
    await save(lin)
    await visit(zhou)
    await btn(zhou, '提交审核').click()
    await zhou.getByLabel('办理结果').fill('核实无误')
    await save(zhou)
    await visit(lin)
    await btn(lin, '退回修改').click()
    await lin.getByLabel('退回原因').fill('请补充签收日期')
    await save(lin)
    await visit(zhou)
    await zhou.getByText('请补充签收日期', { exact: false }).waitFor()
    await btn(zhou, '提交审核').click()
    await zhou.getByLabel('办理结果').fill('周五已签收')
    await save(zhou)
    await visit(lin)
    await btn(lin, '审核通过').click()
    await save(lin)
    await btn(lin, '日程').click()
    await btn(lin, '登记日程').click()
    await lin.getByLabel('事项名称').fill('提交签收回执')
    await lin.getByLabel('日程类型').selectOption('案件期限')
    await lin.getByLabel('期限依据').fill('模拟通知')
    await save(lin)
    await btn(lin, '调整日程').click()
    await lin.getByLabel('时间', { exact: true }).fill('16:30')
    await save(lin)
    await lin.getByText('16:30', { exact: false }).waitFor()
    await btn(lin, '办理记录').click()
    await btn(lin, '添加办理日志').click()
    await lin.getByLabel('沟通与办理结果').fill('已签收')
    await lin.getByLabel('下一步安排').fill('上传回执')
    await save(lin)
    await btn(lin, '添加材料').click()
    await lin
      .locator('input[type=file]')
      .setInputFiles({ name: '模拟回执.pdf', mimeType: 'application/pdf', buffer: file })
    assert.ok(await lin.locator('input[type=radio]').first().isChecked())
    await lin.locator('input[type=checkbox]').first().check()
    await save(lin)
    await visit(shen)
    await btn(shen, '办理记录').click()
    assert.ok(!(await shen.locator('body').innerText()).includes('模拟回执.pdf'))
    await shen.locator('.record .link').first().click()
    await btn(shen, '申请查看').click()
    await shen.getByText('申请中', { exact: true }).waitFor()
    await visit(lin)
    await btn(lin, '电子卷宗').click()
    await lin.getByRole('button', { name: /材料授权/ }).click()
    await save(lin)
    await visit(shen)
    await btn(shen, '电子卷宗').click()
    await btn(shen, '在线预览').click()
    await shen.locator('.paper img').first().waitFor()
    assert.equal(await shen.locator('.paper img').count(), 2)
    assert.equal(await shen.getByText('下载原件').count(), 0)
    await btn(shen, '关闭').click()
    await btn(lin, '日程').click()
    await btn(lin, '确认办结').click()
    await save(lin)
    await btn(lin, '确认结案').click()
    await save(lin)
    await visit(shen)
    await shen.locator('.overview').getByText('已结案').waitFor()
    await shen.getByLabel('退出登录').click()
    await shen.getByText('登录工作台').waitFor()
    assert.deepEqual(issues, [])
    console.log(
      '通过：三个独立 Chrome 会话建案、分派、退回、重交、审批、改期、回执关联、预览、结案和登出',
    )
  } catch (e) {
    for (const [i, p] of pages.entries())
      await p.screenshot({ path: '.local/error-' + i + '.png' }).catch(() => {})
    console.error(issues)
    throw e
  } finally {
    await browser.close()
  }
}
