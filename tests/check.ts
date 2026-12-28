import { connect, stopLocal, users } from '../server/db.ts'
import { build } from '../server/app.ts'
import { seed } from '../server/seed.ts'
import { backup, restore } from '../tools/snapshot.ts'
import { samples, names } from './samples.ts'
import { shift, reminders, schedule, type Matter, type Desk } from '../shared/types.ts'
import { writeFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { type AddressInfo } from 'node:net'
import { browserTest } from './workflow.ts'
const [mode, work] = process.argv.slice(2)
assert.ok(work && process.env.DATA_DIR?.startsWith(work) && !process.env.DATABASE_URL)
const snap = join(work, 'backup')
const db = await connect()
const app = build(db).listen(0, '127.0.0.1')
await once(app, 'listening')
const base = 'http://127.0.0.1:' + (app.address() as AddressInfo).port
const cookies: Record<string, string> = {}
let checks = 0
async function request(user: string, url: string, data?: object, status = 200, binary = false) {
  const headers: Record<string, string> = { 'x-desk': '1', cookie: cookies[user] || '' }
  if (!(data instanceof FormData)) headers['Content-Type'] = 'application/json'
  const response = await fetch(base + '/api/' + url, {
    method: data ? 'POST' : 'GET',
    headers,
    body: data instanceof FormData ? data : JSON.stringify(data),
  })
  if (response.status !== status)
    throw Error(
      [user, url, response.status, 'expected', status, (await response.text()).slice(0, 200)].join(' '),
    )
  checks++
  if (response.headers.has('set-cookie'))
    cookies[user] = response.headers.get('set-cookie')!.split(';')[0]
  return binary ? Buffer.from(await response.arrayBuffer()) : response.json()
}
const get = async (user: string): Promise<Desk> => request(user, 'desk')
const login = async (user: string) => request(user, 'login', { id: user, password: 'demo2026' })
const data = {
  number: '模拟甲案001',
  title: '验收甲案',
  party: '青榆',
  agency: '演示机构',
  cause: '合同纠纷',
  owner: 'lin',
  members: ['zhou'],
}
const key = 'cases/'
try {
  if (mode === 'restore') {
    const result = await restore(db, snap)
    assert.ok(result[0] >= 8 && result[1] >= 5)
    await assert.rejects(() => restore(db, snap), /空数据库/)
  } else await seed(db)
  await request('guest', 'desk', undefined, 401)
  await request('guest', 'login', { id: 'lin', password: 'wrong' }, 401)
  for (const u of await users(db)) await login(u.id)
  if (mode === 'source') {
    assert.equal((await get('shen')).cases.length, 7)
    const lin = await get('lin')
    assert.ok(lin.cases.some((c) => c.owner === 'zhou' && c.members.includes('lin')))
    assert.ok(lin.cases.length < 7)
    const other = (await get('shen')).cases.find(
      (c) => c.owner === 'chen' && !c.members.includes('lin'),
    )!
    await request('lin', key + other.id, { type: 'stage', stage: '等待开庭' }, 404)
    await request('shen', 'cases', data, 403)
    const { id } = await request('lin', 'cases', data, 201)
    const mutate = (who: string, cmd: object, status = 200) => request(who, key + id, cmd, status)
    const read = async (who = 'lin') => (await get(who)).cases.find((c) => c.id === id)!
    await request('lin', 'cases', data, 409)
    await mutate('lin', { type: 'contact', role: '法院', phone: '分机 561', name: '陈老师' })
    assert.equal((await get('lin')).users.length, 5)
    assert.equal(await read('chen'), undefined)
    for (const user of ['shen', 'zhou']) await mutate(user, { type: 'stage', stage: '等待开庭' }, 403)
    await mutate('lin', { type: 'stage', stage: '等待开庭' })
    const hearing = {
      type: 'event',
      title: '模拟庭审',
      kind: '开庭',
      time: '09:00',
      detail: '第三法庭',
      date: shift(0),
      assignee: 'zhou',
    }
    await mutate('lin', hearing)
    const hid = (await read()).events[0].id
    await mutate('lin', { ...hearing, id: hid, date: shift(1) })
    const deadline = {
      ...hearing,
      title: '提交证据',
      date: shift(2),
      kind: '案件期限',
      detail: '依据模拟通知',
    }
    await mutate('lin', deadline)
    const task = {
      type: 'task',
      title: '核对清单',
      assignee: 'zhou',
      plan: shift(0),
      due: shift(1),
      review: false,
    }
    await mutate('lin', task)
    await mutate('lin', { ...task, title: '整理证据', review: true })
    const [t, s] = (await read()).tasks
    const submit = { type: 'submit', id: t.id, result: '提交证据目录' }
    await mutate('zhou', { ...submit, id: s.id })
    await mutate('lin', submit, 403)
    await mutate('zhou', submit)
    await mutate('zhou', submit, 409)
    const done = (c: Matter) => c.tasks.filter((t) => t.state === '已完成').length
    assert.equal(done(await read('shen')), 1)
    const review = { type: 'review', pass: false, id: t.id, feedback: '补页码' }
    await mutate('zhou', review, 403)
    await mutate('lin', review)
    assert.equal(done(await read('shen')), 1)
    await mutate('zhou', { ...submit, result: '补充完整' })
    await mutate('lin', { ...review, pass: true, feedback: '' })
    const c = await read('shen')
    assert.equal(done(c), 2)
    assert.equal(c.stage, '等待开庭')
    assert.equal(schedule(c).filter((x) => x.id === hid).length, 1)
    assert.equal(schedule(c).find((x) => x.id === hid)?.date, shift(1))
    const responsible = (await get('zhou')).me
    assert.deepEqual(
      reminders(c, responsible, shift(0)).map((x) => x.title),
      ['模拟庭审', '提交证据'],
    )
    await mutate('zhou', { type: 'done', id: c.events[1].id })
    await mutate('zhou', { type: 'note', body: '已联系，回执见扫描证据.pdf', next: '核实庭期' })
    assert.deepEqual(
      reminders(await read(), responsible, shift(0)).map((x) => x.title),
      ['模拟庭审'],
    )
    console.log('通过：三类角色、跨案访问、退回重交、两条任务路径、改期、期限、交接')
    const buffers = await samples()
    const ids: string[] = []
    for (const [i, buffer] of [...buffers, Buffer.from('broken')].entries()) {
      const fd = new FormData()
      const filename = names[i] || '损坏文件.xlsx'
      fd.append('name', filename)
      fd.append('file', new Blob([new Uint8Array(buffer)]), filename)
      fd.append('links', JSON.stringify([hid, t.id, (await read()).notes[0].id]))
      fd.append('sensitive', String(i !== 1))
      const out = await request('zhou', key + id + '/files', fd, 201)
      ids.push(out.fileId)
    }
    const file = (n: number, action = 'preview') => key + id + '/files/' + ids[n] + '/' + action
    const grant = (n: number, status: string, user = 'shen') =>
      mutate('lin', { type: 'grant', user, status, id: ids[n] })
    await request('shen', file(1))
    await request('shen', file(1, 'download'), undefined, 200, true)
    await mutate('lin', { type: 'classify', id: ids[1], sensitive: true })
    const hidden = await get('shen')
    for (const filename of names) assert.ok(!JSON.stringify(hidden).includes(filename))
    assert.equal((await read('shen')).files.at(-1)?.name, '受限材料 01')
    for (const action of ['1', 'preview', 'download']) {
      for (const n of [0, 1]) await request('shen', file(n, action), undefined, 403)
      await request('chen', file(0, action), undefined, 404)
    }
    await mutate('shen', { type: 'request', id: ids[0] })
    await grant(0, '已拒绝')
    await request('shen', file(0), undefined, 403)
    await mutate('shen', { type: 'request', id: ids[0] })
    for (const i of [0, 1, 2, 3, 4]) {
      await grant(i, '仅预览')
      const info = await request('shen', file(i), undefined, i === 4 ? 422 : 200)
      if (i < 3) {
        assert.equal(info.pages, [2, 1, 2][i])
        const png = await request('shen', file(i, '1'), undefined, 200, true)
        assert.ok(!png.equals(buffers[i]))
        assert.equal(png.toString('hex', 0, 4), '89504e47')
      } else if (i === 3) assert.equal(info.sheets[1].rows[2][31], '28600')
      await request('shen', file(i, 'download'), undefined, 403)
      await request('xu', file(i), undefined, 403)
    }
    await grant(1, '可下载')
    assert.deepEqual(await request('shen', file(1, 'download'), undefined, 200, true), buffers[1])
    await grant(2, '撤销')
    await request('shen', file(2, '1'), undefined, 403)
    await mutate('zhou', { type: 'close', confirm: true }, 403)
    await mutate('lin', { type: 'close', confirm: true })
    const now = await read()
    assert.equal(now.stage, '已结案')
    for (const action of ['退回修改', '调整开庭', '变更材料分类', '处理材料授权', '确认结案']) {
      assert.ok(now.history.find((x) => x.action === action && x.by === 'lin' && x.at && x.critical))
    }
    console.log('通过：四类文件、旧链接、申请及拒绝、按份授权、预览失败、原件校验、手动结案')
    await browserTest(base, buffers[0])
    await writeFile(join(work, 'expect.json'), JSON.stringify(await get('shen')))
    await backup(db, snap)
  } else {
    const result = await get('shen')
    assert.deepEqual(result, JSON.parse(await readFile(join(work, 'expect.json'), 'utf8')))
    const c = result.cases.find((c) => c.number === data.number)!
    const id = c.files.at(-1)!.id
    const url = key + c.id + '/files/' + id
    await request('shen', url + '/1', undefined, 200, true)
    await request('shen', url + '/download', undefined, 403)
    await request('xu', url + '/preview', undefined, 403)
    assert.deepEqual(
      reminders(c, (await get('zhou')).me, shift(0)).map((e) => e.title),
      ['模拟庭审'],
    )
    console.log('通过：' + mode + '，比对人员、案件、历史、提醒、材料和权限')
  }
  const old = cookies.lin
  await request('lin', 'logout', {})
  cookies.lin = old
  await request('lin', 'desk', undefined, 401)
  console.log(mode, checks, '次 HTTP 校验通过')
} finally {
  app.close()
  await db.end()
  stopLocal()
}
