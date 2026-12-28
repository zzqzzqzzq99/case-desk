import type pg from 'pg'
import { create, change, uid } from './domain.ts'
import { insert, transaction, hash, demo, verify } from './db.ts'
import * as Excel from '@e965/xlsx'
import { storeFile } from './preview.ts'
import { shift, stages, type User, type Matter } from '../shared/types.ts'
export const team: User[] = [
  { id: 'lin', name: '林知夏', reader: false, admin: true, disabled: false },
  { id: 'zhou', name: '周明远', reader: false, admin: false, disabled: false },
  { id: 'chen', name: '陈景和', reader: false, admin: false, disabled: false },
  { id: 'shen', name: '沈清和', reader: true, admin: false, disabled: false },
  { id: 'xu', name: '许文静', reader: true, admin: false, disabled: false },
]
export async function demoFiles(c: Matter) {
  if (
    !demo ||
    c.files.length ||
    c.number !== '（模拟）浙 01 民初 1268 号' ||
    c.owner !== 'lin' ||
    c.tasks.length !== 2 ||
    !c.notes.length
  )
    return
  const book = Excel.utils.book_new()
  Excel.utils.book_append_sheet(
    book,
    Excel.utils.aoa_to_sheet([
      ['序号', '模拟材料', '页数', '核对结果'],
      ['A01', '设计服务协议', 8, '完整'],
      ['A02', '对账记录', 2, '完整'],
      ['A03', '交付确认单', 1, '待复核'],
    ]),
    '庭前证据目录',
  )
  Excel.utils.book_append_sheet(
    book,
    Excel.utils.aoa_to_sheet([
      ['核对事项', '经办人', '进展'],
      ['整理签收凭证', '周明远', '已完成'],
      ['复核目录', '林知夏', '待审核'],
    ]),
    '核对记录',
  )
  const fileId = uid(),
    name = '模拟庭前证据目录.xlsx'
  await storeFile(fileId, name, Excel.write(book, { type: 'buffer', bookType: 'xlsx' }))
  change(
    c,
    { type: 'upload', name, sensitive: true, links: [c.tasks[0].id, c.notes[0].id, c.events[0].id] },
    team[1],
    team,
    fileId,
  )
  change(c, { type: 'request', id: fileId }, team[3], team)
}
export async function seed(db: pg.Pool) {
  if (!demo) {
    const existing = await db.query(
      "SELECT password FROM people WHERE id IN ('lin','chen','zhou','shen','xu')",
    )
    if (existing.rows.some((u) => verify('demo2026', u.password)))
      throw Error('当前数据库含体验账号。请为非演示环境使用独立数据库与材料目录。')
    return
  }
  if ((await db.query('SELECT 1 FROM people LIMIT 1')).rowCount) {
    if (demo) {
      await db.query("UPDATE people SET admin=true WHERE id='lin' AND reader=false AND NOT admin")
    }
    return
  }
  await transaction(db, async (tx) => {
    for (const u of team)
      await tx.query(
        'INSERT INTO people(id,name,reader,password,admin,disabled) VALUES($1,$2,$3,$4,$5,$6)',
        [u.id, u.name, u.reader, hash('demo2026'), !!u.admin, !!u.disabled],
      )
    const rows = [
      ['云杉科技与栖岸设计', '服务合同纠纷', '西湖区人民法院', 0, 1, 3],
      ['何沐与远洲物流', '劳动争议', '滨江区仲裁委员会', 1, 0, 2],
      ['澄海贸易与铭川实业', '买卖合同纠纷', '拱墅区人民法院', 0, 2, 1],
      ['宋宁与云山置业', '房屋租赁合同纠纷', '上城区人民法院', 2, 1, 5],
      ['新桥建设与松庭工程', '建设工程合同纠纷', '余杭区人民法院', 0, 1, 4],
      ['顾言与白露文化', '著作权纠纷', '杭州互联网法院', 2, 0, 2],
      ['陆清与远山咨询', '委托合同纠纷', '西湖区人民法院', 0, 2, 7],
    ] as const
    for (const [i, [party, cause, agency, o, m, s]] of rows.entries()) {
      const u = team[o],
        v = team[m]
      const c = create(
        {
          title: party + cause,
          party,
          cause,
          agency,
          owner: u.id,
          members: [v.id],
          number: '（模拟）浙 01 民初 ' + (1268 - i * 13) + ' 号',
        },
        u,
        team,
      )
      const act = (input: object, who = u) => change(c, input, who, team)
      act({ type: 'contact', name: '王老师', role: '经办人', phone: '模拟分机 80' + i })
      act(
        { type: 'note', body: '已核实双方当事人信息，完成首次沟通。', next: '核对原件，补充书面材料。' },
        v,
      )
      act({
        type: 'task',
        title: '核对当事人资料',
        plan: shift(-4),
        due: shift(-1),
        review: false,
        assignee: v.id,
      })
      act({ type: 'submit', id: c.tasks[0].id, result: '已核对，信息一致。' }, v)
      if (s !== 7) {
        act({
          type: 'task',
          title: [
            '提交庭前证据目录',
            '整理考勤与工资明细',
            '起草民事起诉状',
            '跟进裁判进展',
            '核实工程款结算单',
            '核对作品首发记录',
          ][i],
          plan: shift(i - 2),
          due: shift(i + 1),
          review: true,
          assignee: v.id,
        })
        if (i === 0)
          act({ type: 'submit', id: c.tasks[0].id, result: '已逐项编号并核对页码，请复核。' }, v)
        const hearing = i % 2 === 0
        act({
          type: 'event',
          kind: hearing ? '开庭' : '案件期限',
          date: shift(i),
          time: hearing ? '14:30' : '17:00',
          detail: hearing ? agency + ' · 第三法庭' : '依据模拟通知书登记',
          title: hearing ? '开庭审理' : '提交补充材料',
          assignee: v.id,
        })
        act({ type: 'stage', stage: stages[s] })
      } else act({ type: 'close', confirm: true })
      if (!i) await demoFiles(c)
      c.updated = new Date(Date.now() - i * 3600000).toISOString()
      c.history.forEach((h, n) => (h.at = new Date(Date.parse(c.updated) - n * 1800000).toISOString()))
      await insert(tx, c)
    }
  })
}
