import { connect, stopLocal, hash } from '../server/db.ts'
import { backup, restore } from './snapshot.ts'
import { z } from 'zod'
const [cmd, arg, ...args] = process.argv.slice(2)
if (cmd === 'stop') {
  stopLocal()
} else {
  const db = await connect()
  try {
    if (cmd === 'account') {
      const [id, name, role, password] = z
        .tuple([
          z.string().regex(/^[a-z][a-z0-9_-]{1,31}$/),
          z.string().min(1),
          z.enum(['worker', 'reader', 'admin']),
          z.string().min(12).max(256),
        ])
        .parse([arg, ...args, process.env.ACCOUNT_PASSWORD])
      await db.query(
        'INSERT INTO people(id,name,reader,password,admin,disabled) VALUES($1,$2,$3,$4,$5,$6)',
        [id, name, role === 'reader', hash(password), role === 'admin', false],
      )
      console.log('已创建账号', id)
    } else {
      if (cmd === 'restore' && !arg) throw Error('请指定备份目录')
      const path = arg || 'backups/' + new Date().toISOString().replaceAll(':', '-')
      const [cases, files] = await (cmd === 'backup' ? backup : restore)(db, path)
      console.log(cmd, path, '案件', cases, '材料', files)
    }
  } finally {
    await db.end()
  }
}
