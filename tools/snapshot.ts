import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { createHash } from 'node:crypto'
import type pg from 'pg'
import { z } from 'zod'
import { files, transaction, insert } from '../server/db.ts'
import { getStorage } from '../server/storage.ts'
import { check } from '../server/domain.ts'
import type { Matter, User } from '../shared/types.ts'

type Snapshot = {
  version: 1
  people: (User & { password: string })[]
  cases: Matter[]
  hashes: Record<string, string>
}
const sha = async (p: string) =>
  createHash('sha256')
    .update(await readFile(p))
    .digest('hex')
function documents(data: Snapshot) {
  return data.cases.flatMap((c) => c.files.map((f) => z.uuid().parse(f.id)))
}
export async function backup(db: pg.Pool, folder: string) {
  const dest = resolve(folder)
  await mkdir(resolve(dest, '..'), { recursive: true })
  await mkdir(dest)
  const data: Snapshot = await transaction(db, async (tx) => {
    await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
    return {
      version: 1,
      people: (await tx.query('SELECT * FROM people ORDER BY id')).rows,
      cases: (await tx.query('SELECT body FROM matters ORDER BY id')).rows.map((r) => r.body),
      hashes: {},
    }
  })
  const storage = getStorage()
  for (const id of documents(data)) {
    await mkdir(join(dest, id))
    const keys = await storage.list(id + '/')
    const list = keys
      .map((k) => k.slice(id.length + 1))
      .filter((p) => /^(original|index\.json|\d+\.png)$/.test(p))
    check(list.includes('original'), '缺少材料原件')
    for (const item of list) {
      const file = join(dest, id, item)
      const buf = await storage.get(id + '/' + item)
      await writeFile(file, buf, { flag: 'wx' })
      data.hashes[id + '/' + item] = createHash('sha256').update(buf).digest('hex')
    }
  }
  await writeFile(join(dest, 'snapshot.json'), JSON.stringify(data), { flag: 'wx' })
  return [data.cases.length, documents(data).length]
}
export async function restore(db: pg.Pool, folder: string) {
  const data: Snapshot = JSON.parse(await readFile(join(folder, 'snapshot.json'), 'utf8'))
  check(data.version === 1, '不支持该备份版本')
  const ids = documents(data)
  for (const id of ids) check(data.hashes[id + '/original'], '备份缺少原件')
  const keys = Object.keys(data.hashes)
  for (const key of keys) {
    const [id, item, ...rest] = key.split('/')
    check(
      ids.includes(id) && rest.length === 0 && /^(original|index\.json|\d+\.png)$/.test(item),
      '文件清单无效',
    )
    check((await sha(join(folder, key))) === data.hashes[key], '校验失败 ' + key)
  }
  const storage = getStorage()
  await transaction(db, async (tx) => {
    await tx.query('LOCK TABLE people,matters IN ACCESS EXCLUSIVE MODE')
    const storageEmpty =
      storage.driver === 'local'
        ? !(await readdir(files)).length
        : !(await storage.list('')).length
    check(
      !(await tx.query('SELECT 1 FROM people UNION ALL SELECT 1 FROM matters LIMIT 1')).rowCount &&
        storageEmpty,
      '仅允许恢复到空数据库与空材料目录',
    )
    for (const u of data.people)
      await tx.query(
        'INSERT INTO people(id,name,reader,password,admin,disabled) VALUES($1,$2,$3,$4,$5,$6)',
        [u.id, u.name, u.reader, u.password, !!u.admin, !!u.disabled],
      )
    for (const c of data.cases) await insert(tx, c)
    for (const key of keys) {
      const buf = await readFile(join(folder, key))
      check(createHash('sha256').update(buf).digest('hex') === data.hashes[key], '写入校验失败')
      await storage.put(key, buf)
    }
  })
  return [data.cases.length, ids.length]
}
