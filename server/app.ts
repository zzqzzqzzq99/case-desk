import express from 'express'
import type { ErrorRequestHandler, Response } from 'express'
import type pg from 'pg'
import { createHash, randomBytes } from 'node:crypto'
import { readdir, stat } from 'node:fs/promises'
import { join, extname } from 'node:path'
import multer from 'multer'
import { z } from 'zod'
import {
  verify,
  hash,
  users,
  insert,
  transaction,
  demo,
  allowedHosts,
  trustProxy,
  cookieSecure,
  backupRoot,
} from './db.ts'
import { backup } from '../tools/snapshot.ts'
import { getStorage } from './storage.ts'
import { getAiStatus, testAiConnection, analyzeCaseWithAi, draftDocumentWithAi } from './ai.ts'
import { unpackZip, extractDocumentText, classifyAndRename, buildDraftDocx } from './ocr.ts'
import { storeFile, meta, getOriginal, getPageBuffer, deleteFileAssets } from './preview.ts'
import { create, change, visible, canSee, rights, find, check, Problem, uid } from './domain.ts'
import type { Matter, User } from '../shared/types.ts'

const digest = (s: string) => createHash('sha256').update(s).digest('hex')
const token = (cookie = '') => digest(cookie.match(/(?:^|; *)desk=([a-f0-9]{64})/)?.[1] || '')
const demoPresetIds = new Set(['lin', 'zhou', 'chen', 'shen', 'xu'])
const loginFailures = new Map<string, { count: number; resetAt: number }>()
const LOGIN_WINDOW_MS = 15 * 60 * 1000
const LOGIN_MAX_FAIL = 10
function checkLoginLimit(key: string) {
  const row = loginFailures.get(key)
  if (row && Date.now() > row.resetAt) {
    loginFailures.delete(key)
    return
  }
  check(!row || row.count < LOGIN_MAX_FAIL, '登录尝试过多，请 15 分钟后再试', 429)
}
function recordLoginFail(key: string) {
  const now = Date.now()
  const row = loginFailures.get(key)
  if (!row || now > row.resetAt) loginFailures.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS })
  else row.count++
}
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, files: 1, fields: 4 },
})
const batchUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 60 * 1024 * 1024, files: 10, fields: 4 },
})
const actor = (r: Response) => r.locals.user as User
async function load(db: pg.Pool | pg.PoolClient, id: string, u: User, lock = false) {
  const c = (
    await db.query<{ body: Matter }>(
      'SELECT body FROM matters WHERE id=$1' + (lock ? ' FOR UPDATE' : ''),
      [z.uuid().parse(id)],
    )
  ).rows[0]?.body
  check(c && canSee(c, u), '案件不存在或无权访问', 404)
  return c
}
export function build(db: pg.Pool) {
  const app = express()
  app.disable('x-powered-by')
  if (trustProxy) app.set('trust proxy', 1)
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy':
        "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    })
    check(allowedHosts.includes('*') || allowedHosts.includes(req.hostname.toLowerCase()))
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      check(req.get('x-desk') === '1')
      const origin = req.get('origin')
      if (origin) check(new URL(origin).host === req.get('host'))
    }
    next()
  })
  app.use(
    '/api',
    (req, res, next) => {
      res.set('Cache-Control', 'private, no-store')
      next()
    },
    express.json({ limit: '128kb' }),
  )
  app.get('/api/health', async (_req, res) => {
    try {
      await db.query('SELECT 1')
      res.json({ ok: true, db: 'up', demo, uptimeSec: Math.round(process.uptime()) })
    } catch {
      res.status(503).json({ ok: false, db: 'down' })
    }
  })
  app.get('/api/config', async (req, res) => {
    const session = await db.query(
      'SELECT 1 FROM sessions JOIN people ON person=id WHERE token=$1 AND expires>now() AND NOT disabled',
      [token(req.headers.cookie)],
    )
    res.json({ demo, signedIn: !!session.rowCount })
  })
  app.post('/api/login', async (req, res) => {
    const { id, password } = z
      .object({ id: z.string().max(100), password: z.string().max(256) })
      .parse(req.body)
    const rateKey = (req.ip || 'local') + ':' + id
    checkLoginLimit(rateKey)
    const person = (await db.query('SELECT * FROM people WHERE id=$1', [id])).rows[0]
    if (!person || !verify(password, person.password)) {
      recordLoginFail(rateKey)
      throw new Problem('账号或密码不正确', 401)
    }
    check(!person.disabled, '账号已停用，请联系管理员', 403)
    loginFailures.delete(rateKey)
    const secret = randomBytes(32).toString('hex')
    await db.query('DELETE FROM sessions WHERE expires < now() OR token=$1', [token(req.headers.cookie)])
    await db.query("INSERT INTO sessions VALUES($1,$2,now()+interval '12 hours')", [digest(secret), id])
    const secure = cookieSecure === 'true' || (cookieSecure === 'auto' && req.secure)
    res
      .cookie('desk', secret, { httpOnly: true, sameSite: 'strict', secure, maxAge: 43200000 })
      .json({ ok: true })
  })
  app.post('/api/logout', async (req, res) => {
    await db.query('DELETE FROM sessions WHERE token=$1', [token(req.headers.cookie)])
    res.clearCookie('desk').json({ ok: true })
  })
  app.use('/api', async (req, res, next) => {
    res.locals.user = (
      await db.query(
        'SELECT id,name,reader,admin,disabled FROM people JOIN sessions ON person=id WHERE token=$1 AND expires>now() AND NOT disabled',
        [token(req.headers.cookie)],
      )
    ).rows[0]
    check(actor(res), '请先登录', 401)
    next()
  })
  app.post('/api/password', async (req, res) => {
    const me = actor(res)
    check(
      !(demo && demoPresetIds.has(me.id)),
      '演示模式体验账号口令固定；切换到非演示环境（DEMO=false）后可自助修改密码',
      409,
    )
    const { currentPassword, newPassword } = z
      .object({
        currentPassword: z.string().min(1).max(256),
        newPassword: z.string().min(12).max(256),
      })
      .parse(req.body)
    const row = (await db.query('SELECT password FROM people WHERE id=$1', [me.id])).rows[0]
    check(row && verify(currentPassword, row.password), '当前密码不正确', 401)
    check(currentPassword !== newPassword, '新密码不能与当前密码相同', 400)
    await db.query('UPDATE people SET password=$2 WHERE id=$1', [me.id, hash(newPassword)])
    await db.query('DELETE FROM sessions WHERE person=$1 AND token<>$2', [
      me.id,
      token(req.headers.cookie),
    ])
    res.json({ ok: true })
  })
  app.post('/api/admin/users', async (req, res) => {
    check(actor(res).admin, '仅管理员可管理成员账号', 403)
    const data = z
      .object({
        id: z.string().regex(/^[a-z][a-z0-9_-]{1,31}$/),
        name: z.string().trim().min(1).max(40),
        role: z.enum(['worker', 'reader', 'admin']),
        password: z.string().min(12).max(256),
      })
      .parse(req.body)
    try {
      await db.query(
        'INSERT INTO people(id,name,reader,password,admin,disabled) VALUES($1,$2,$3,$4,$5,$6)',
        [data.id, data.name, data.role === 'reader', hash(data.password), data.role === 'admin', false],
      )
    } catch (e: any) {
      if (e.code === '23505') throw new Problem('该登录账号已存在', 409)
      throw e
    }
    res.status(201).json({ ok: true, id: data.id })
  })
  app.post('/api/admin/users/:id', async (req, res) => {
    const me = actor(res)
    check(me.admin, '仅管理员可管理成员账号', 403)
    const targetId = z.string().min(1).max(64).parse(req.params.id)
    const target = (
      await db.query<User>('SELECT id,name,reader,admin,disabled FROM people WHERE id=$1', [targetId])
    ).rows[0]
    check(target, '账号不存在', 404)
    const body = z
      .discriminatedUnion('action', [
        z.object({ action: z.literal('reset'), password: z.string().min(12).max(256) }),
        z.object({ action: z.literal('toggle'), disabled: z.boolean() }),
      ])
      .parse(req.body)
    if (body.action === 'reset') {
      check(
        !(demo && demoPresetIds.has(targetId)),
        '演示模式体验账号口令固定；请用非演示环境或新建账号测试重置密码',
        409,
      )
      await db.query('UPDATE people SET password=$2 WHERE id=$1', [targetId, hash(body.password)])
      await db.query('DELETE FROM sessions WHERE person=$1', [targetId])
      res.json({ ok: true })
      return
    }
    if (body.disabled) {
      check(targetId !== me.id, '不能停用当前登录的账号', 409)
      if (target.admin) {
        const activeAdmins = await db.query(
          'SELECT COUNT(*)::int AS n FROM people WHERE admin=true AND NOT disabled',
        )
        check(activeAdmins.rows[0].n > 1, '至少需保留一名活跃管理员', 409)
      }
      const activeCases = await db.query<{ body: Matter }>(
        "SELECT body FROM matters WHERE body->>'stage'<>'已结案' AND (body->>'owner'=$1 OR (body->'members') ? $1)",
        [targetId],
      )
      const owned = activeCases.rows.filter((r) => r.body.owner === targetId).length
      const openTasks = activeCases.rows.reduce(
        (n, r) =>
          n + r.body.tasks.filter((t) => t.state !== '已完成' && t.assignee === targetId).length,
        0,
      )
      const openEvents = activeCases.rows.reduce(
        (n, r) => n + r.body.events.filter((e) => !e.done && e.assignee === targetId).length,
        0,
      )
      check(
        !owned && !openTasks && !openEvents,
        `该成员仍有在办工作（负责 ${owned} 案、未完任务 ${openTasks} 项、未办日程 ${openEvents} 项），请先交接后再停用`,
        409,
      )
    }
    await db.query('UPDATE people SET disabled=$2 WHERE id=$1', [targetId, body.disabled])
    if (body.disabled) await db.query('DELETE FROM sessions WHERE person=$1', [targetId])
    res.json({ ok: true })
  })
  app.get('/api/admin/backups', async (_req, res) => {
    check(actor(res).admin, '仅管理员可查看备份', 403)
    try {
      const entries = await readdir(backupRoot, { withFileTypes: true })
      const items = []
      for (const e of entries) {
        if (!e.isDirectory()) continue
        const info = await stat(join(backupRoot, e.name))
        items.push({ name: e.name, at: info.mtime.toISOString() })
      }
      items.sort((a, b) => b.at.localeCompare(a.at))
      res.json({ items })
    } catch {
      res.json({ items: [] })
    }
  })
  app.post('/api/admin/backup', async (_req, res) => {
    check(actor(res).admin, '仅管理员可创建备份', 403)
    const name = 'snap-' + new Date().toISOString().replaceAll(':', '-').replace(/\..+/, '')
    const [casesCount, filesCount] = await backup(db, join(backupRoot, name))
    res.status(201).json({ name, cases: casesCount, files: filesCount, at: new Date().toISOString() })
  })
  app.get('/api/integrations/status', async (_req, res) => {
    res.json({
      ai: await getAiStatus(),
      storage: getStorage().status(),
    })
  })
  app.post('/api/admin/integrations/test-ai', async (_req, res) => {
    check(actor(res).admin, '仅管理员可测试企业 AI 接口', 403)
    res.json(await testAiConnection())
  })
  app.post('/api/admin/integrations/test-storage', async (_req, res) => {
    check(actor(res).admin, '仅管理员可测试云存储接口', 403)
    res.json(await getStorage().testConnection())
  })
  app.get('/api/desk', async (req, res) => {
    const me = actor(res)
    const result = await db.query<{ body: Matter }>(
      "SELECT body FROM matters WHERE $1::boolean OR body->>'owner'=$2 OR (body->'members') ? $2 ORDER BY body->>'updated' DESC",
      [me.reader, me.id],
    )
    res.json({ me, users: await users(db), cases: result.rows.map(({ body }) => visible(body, me)) })
  })
  app.post('/api/cases', async (req, res) => {
    const c = create(req.body, actor(res), await users(db))
    await transaction(db, (tx) => insert(tx, c))
    res.status(201).json({ id: c.id })
  })
  const save = async (id: string, input: unknown, user: User, fileId?: string) =>
    transaction(db, async (tx) => {
      const c = await load(tx, id, user, true)
      change(c, input, user, await users(tx), fileId)
      await tx.query('UPDATE matters SET body=$2 WHERE id=$1', [c.id, c])
      return { id: c.id }
    })
  app.post('/api/cases/:id', async (req, res) => {
    const out = await save(req.params.id, req.body, actor(res))
    if (req.body?.type === 'file_delete' && typeof req.body.id === 'string') {
      await deleteFileAssets(req.body.id).catch(() => {})
    }
    res.json(out)
  })
  app.post('/api/cases/:id/files', upload.single('file'), async (req, res) => {
    const user = actor(res),
      fileId = uid(),
      id = String(req.params.id)
    check(!user.reader)
    const c = await load(db, id, user)
    check(req.file, '请选择文件', 400)
    const fields = z
      .object({
        name: z
          .string()
          .trim()
          .min(1)
          .max(160)
          .regex(/^[^\\/\x00-\x1f]+$/),
        sensitive: z.enum(['true', 'false']),
        links: z.string(),
      })
      .parse(req.body)
    const input = {
      type: 'upload',
      name: fields.name,
      sensitive: fields.sensitive === 'true',
      links: JSON.parse(fields.links),
    }
    change(c, input, user, await users(db), fileId)
    let previewOk = true
    try {
      previewOk = await storeFile(fileId, fields.name, req.file.buffer)
      await save(id, { ...input, previewOk }, user, fileId)
    } catch (e) {
      await deleteFileAssets(fileId).catch(() => {})
      throw e
    }
    res.status(201).json({ id, fileId, previewOk })
  })
  app.post('/api/cases/:id/files/smart-import', batchUpload.array('files', 10), async (req, res) => {
    const user = actor(res),
      id = String(req.params.id)
    check(!user.reader)
    const c = await load(db, id, user)
    check(c.stage !== '已结案', '已结案案件请使用任务或日程上的「补交材料」', 409)
    const uploaded = (req.files as Express.Multer.File[]) || []
    check(uploaded.length > 0, '请选择至少一个压缩包或文件', 400)
    const fields = z.object({ sensitive: z.enum(['true', 'false']) }).parse(req.body)
    const sensitive = fields.sensitive === 'true'

    const candidates: { name: string; buffer: Buffer }[] = []
    const skipped: { name: string; reason: string }[] = []

    for (const f of uploaded) {
      const originalName = Buffer.from(f.originalname, 'latin1').toString('utf8')
      const safeName =
        /[^\x00-\x7f]/.test(f.originalname) && !originalName.includes('\ufffd')
          ? originalName
          : f.originalname
      if (extname(safeName).toLowerCase() === '.zip') {
        try {
          const unpacked = unpackZip(f.buffer)
          candidates.push(...unpacked.files)
          skipped.push(...unpacked.skipped)
        } catch (e) {
          skipped.push({ name: safeName, reason: '压缩包解析失败：' + (e as Error).message.slice(0, 60) })
        }
      } else {
        if (f.buffer.length > 25 * 1024 * 1024) {
          skipped.push({ name: safeName, reason: '超过单文件 25 MB 限制' })
        } else {
          candidates.push({ name: safeName.slice(0, 150), buffer: f.buffer })
        }
      }
    }
    check(candidates.length > 0, skipped[0]?.reason || '未找到可导入的有效文件', 400)

    const usedNames = new Set(c.files.map((x) => x.name.toLowerCase()))
    const createdIds: string[] = []
    const imported: {
      fileId: string
      originalName: string
      newName: string
      folder: string
      docType: string
      ocrSource: string
      previewOk: boolean
      textLength: number
      summary: string
    }[] = []
    const uploadCmds: { fileId: string; cmd: Record<string, unknown> }[] = []

    try {
      for (const item of candidates) {
        const fileId = uid()
        let previewOk = false
        try {
          previewOk = await storeFile(fileId, item.name, item.buffer)
        } catch (e) {
          skipped.push({ name: item.name, reason: (e as Error).message.slice(0, 60) })
          continue
        }
        createdIds.push(fileId)
        const extracted = await extractDocumentText(fileId, item.name, item.buffer, previewOk)
        const cls = await classifyAndRename(item.name, extracted.text, c, usedNames)
        uploadCmds.push({
          fileId,
          cmd: {
            type: 'upload',
            name: cls.newName,
            originalName: item.name,
            folder: cls.folder,
            docType: cls.docType,
            ocrText: extracted.text || undefined,
            ocrSource: extracted.source,
            sensitive,
            links: [],
            previewOk,
          },
        })
        imported.push({
          fileId,
          originalName: item.name,
          newName: cls.newName,
          folder: cls.folder,
          docType: cls.docType,
          ocrSource: extracted.source,
          previewOk,
          textLength: extracted.text.length,
          summary: cls.summary,
        })
      }

      check(uploadCmds.length > 0, skipped[0]?.reason || '未能成功导入任何文件', 400)

      await transaction(db, async (tx) => {
        const fresh = await load(tx, id, user, true)
        const staffList = await users(tx)
        for (const entry of uploadCmds) {
          change(fresh, entry.cmd, user, staffList, entry.fileId)
        }
        await tx.query('UPDATE matters SET body=$2 WHERE id=$1', [fresh.id, fresh])
      })
    } catch (e) {
      for (const fid of createdIds) await deleteFileAssets(fid).catch(() => {})
      throw e
    }
    res.status(201).json({ imported, skipped })
  })
  app.post('/api/cases/:id/ai/analyze', async (req, res) => {
    const user = actor(res)
    check(!user.reader, '仅经办人可使用智能分析', 403)
    const c = await load(db, req.params.id, user)
    res.json(await analyzeCaseWithAi(visible(c, user)))
  })
  app.post('/api/cases/:id/ai/draft', async (req, res) => {
    const user = actor(res)
    check(!user.reader, '仅经办人可使用辅助起草', 403)
    const c = await load(db, req.params.id, user)
    const input = z
      .object({
        docType: z.string().trim().min(1).max(40),
        stance: z.string().trim().max(60).default('原告/申请人方'),
        requirements: z.string().trim().max(2000).default(''),
        fileIds: z.array(z.uuid()).max(30).optional(),
      })
      .parse(req.body)
    res.json(await draftDocumentWithAi(visible(c, user), input))
  })
  app.post('/api/cases/:id/ai/draft/export', async (req, res) => {
    const user = actor(res),
      id = String(req.params.id)
    check(!user.reader, '仅经办人可导出或归档文书草稿', 403)
    const c = await load(db, id, user)
    const input = z
      .object({
        title: z.string().trim().min(1).max(160),
        filename: z
          .string()
          .trim()
          .min(1)
          .max(150)
          .regex(/^[^\\/\x00-\x1f]+$/),
        docType: z.string().trim().max(40).default('法律文书草稿'),
        folder: z.string().trim().max(40).default('其他材料'),
        content: z.string().min(1).max(60000),
        archive: z.boolean().default(false),
        sensitive: z.boolean().default(true),
      })
      .parse(req.body)
    const finalName = input.filename.toLowerCase().endsWith('.docx')
      ? input.filename
      : input.filename + '.docx'
    const docxBuffer = await buildDraftDocx(input.title, input.content)
    if (!input.archive) {
      res
        .type('application/vnd.openxmlformats-officedocument.wordprocessingml.document')
        .attachment(finalName)
        .send(docxBuffer)
      return
    }
    check(c.stage !== '已结案', '已结案案件不可直接归档新草稿，请先下载 Word 或重开案件', 409)
    const fileId = uid()
    let previewOk = true
    try {
      previewOk = await storeFile(fileId, finalName, docxBuffer)
      await save(
        id,
        {
          type: 'upload',
          name: finalName,
          folder: input.folder,
          docType: input.docType,
          ocrText: input.content.slice(0, 4000),
          ocrSource: 'ai-draft',
          sensitive: input.sensitive,
          links: [],
          previewOk,
        },
        user,
        fileId,
      )
    } catch (e) {
      await deleteFileAssets(fileId).catch(() => {})
      throw e
    }
    res.status(201).json({ id, fileId, name: finalName, folder: input.folder, previewOk })
  })
  app.get('/api/cases/:id/files/:file/:action', async (req, res) => {
    const u = actor(res),
      p = req.params
    const c = await load(db, p.id, u)
    const f = find(c.files, p.file)
    const access = rights(f, u)
    if (p.action === 'download') {
      check(access.download)
      const buf = await getOriginal(f.id)
      res.set('Cache-Control', 'private, no-store').attachment(f.name).send(buf)
      return
    }
    check(access.preview)
    const role = u.reader ? 'reader' : c.owner === u.id ? 'owner' : 'worker'
    if (p.action === 'preview') res.json(await meta(f.id, role))
    else {
      const png = await getPageBuffer(f.id, Number(p.action))
      res.set('Cache-Control', 'private, no-store').type('png').send(png)
    }
  })
  app.use('/api', (_, res) => {
    res.status(404).json({ error: '接口不存在' })
  })
  app.use(express.static('dist', { dotfiles: 'deny' }))
  const onError: ErrorRequestHandler = (err, req, res, next) => {
    if (res.headersSent) {
      next(err)
      return
    }
    if (err instanceof Problem) res.status(err.status).json({ error: err.message })
    else if (err instanceof z.ZodError || err instanceof SyntaxError)
      res.status(400).json({ error: '请核对必填项、日期格式和内容长度' })
    else if (err instanceof multer.MulterError)
      res.status(400).json({ error: '请上传单个不超过 25 MB 的文件' })
    else if (err.code === '23505') res.status(409).json({ error: '案号已存在，请核对' })
    else {
      console.error(err.code || err.name)
      res.status(500).json({ error: '处理失败，请检查数据库与文件存储' })
    }
  }
  app.use(onError)
  return app
}
