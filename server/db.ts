import pg from 'pg'
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync, symlinkSync, realpathSync } from 'node:fs'
import { resolve, join } from 'node:path'
import type { User, Matter } from '../shared/types.ts'

process.loadEnvFile && existsSync('.env') && process.loadEnvFile('.env')
export const root = resolve(process.env.DATA_DIR || '.local/data')
export const files = join(root, 'files')
export const port = Number(process.env.PORT || 47821)
export const host = process.env.HOST || '127.0.0.1'
export const allowedHosts = (process.env.ALLOWED_HOSTS || '127.0.0.1,localhost')
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean)
export const trustProxy = process.env.TRUST_PROXY === 'true'
export const cookieSecure = process.env.COOKIE_SECURE || 'auto'
export const backupRoot = resolve(process.env.BACKUP_DIR || 'backups')
export const demo = process.env.DEMO !== 'false'
// Windows initdb embeds the ANSI path to its share directory into UTF-8 SQL.
function pgBin() {
  const native = resolve('node_modules/@embedded-postgres/windows-x64/native')
  if (process.env.DATABASE_URL || !/[^\x00-\x7F]/.test(native)) return join(native, 'bin')
  const alias = resolve(
    native.slice(0, 3),
    '.case-pg-' + createHash('sha256').update(native).digest('hex').slice(0, 12),
  )
  if (!existsSync(alias)) symlinkSync(native, alias, 'junction')
  if (realpathSync.native(alias) !== realpathSync.native(native)) throw Error('PostgreSQL 目录映射异常')
  return join(alias, 'bin')
}
const bin = pgBin()
async function local() {
  const passwordFile = join(root, 'db.pass')
  if (!existsSync(passwordFile))
    writeFileSync(passwordFile, randomBytes(24).toString('hex'), { flag: 'wx', mode: 0o600 })
  const password = readFileSync(passwordFile, 'utf8').trim()
  const run = (tool: string, args: string[]) =>
    execFileSync(join(bin, tool + '.exe'), args, {
      cwd: root,
      windowsHide: true,
      stdio: 'inherit',
      timeout: 90000,
    })
  if (!existsSync(join(root, 'pg/PG_VERSION')))
    run('initdb', [
      '-D',
      'pg',
      '-U',
      'desk',
      '--auth=scram-sha-256',
      '--pwfile=db.pass',
      '--locale=C',
      '-E',
      'UTF8',
    ])
  const pgport = Number(process.env.LOCAL_PG_PORT || 55437)
  if (!Number.isInteger(pgport) || pgport < 1024 || pgport > 65535) throw Error('数据库端口无效')
  const cfg = { host: '127.0.0.1', port: pgport, database: 'postgres', user: 'desk', password }
  let active = false
  if (existsSync(join(root, 'pg/postmaster.pid'))) {
    const probe = new pg.Client({ ...cfg, connectionTimeoutMillis: 2500 })
    try {
      await probe.connect()
      active = true
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ECONNREFUSED') throw e
    } finally {
      await probe.end()
    }
  }
  if (!active)
    run('pg_ctl', ['start', '-D', 'pg', '-l', 'postgres.log', '-o', '-h 127.0.0.1 -p ' + pgport, '-w'])
  return { host: '127.0.0.1', port: pgport, database: 'postgres', user: 'desk', password }
}
export function stopLocal() {
  if (!process.env.DATABASE_URL)
    execFileSync(join(bin, 'pg_ctl.exe'), ['stop', '-m', 'fast', '-D', 'pg', '-w'], {
      cwd: root,
      windowsHide: true,
      stdio: 'inherit',
    })
}
export function hash(pass: string, salt = randomBytes(16).toString('hex')) {
  return salt + ':' + scryptSync(pass, salt, 64).toString('hex')
}
export function verify(pass: string, value: string) {
  return timingSafeEqual(Buffer.from(hash(pass, value.split(':')[0])), Buffer.from(value))
}
export async function connect() {
  mkdirSync(files, { recursive: true })
  const db = new pg.Pool(
    process.env.DATABASE_URL ? { connectionString: process.env.DATABASE_URL } : await local(),
  )
  await db.query(readFileSync(new URL('./001.sql', import.meta.url), 'utf8'))
  return db
}
export async function transaction<T>(db: pg.Pool, f: (tx: pg.PoolClient) => Promise<T>) {
  const tx = await db.connect()
  try {
    await tx.query('BEGIN')
    const result = await f(tx)
    await tx.query('COMMIT')
    return result
  } catch (e) {
    await tx.query('ROLLBACK')
    throw e
  } finally {
    tx.release()
  }
}
export async function users(db: pg.Pool | pg.PoolClient) {
  return (await db.query<User>('SELECT id,name,reader,admin,disabled FROM people ORDER BY id')).rows
}
export async function insert(tx: pg.PoolClient, c: Matter) {
  await tx.query('INSERT INTO matters(id,body) VALUES($1,$2)', [c.id, c])
}
