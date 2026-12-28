import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { stages, type User, type Matter, type Material, type Grant } from '../shared/types.ts'

export const uid = () => randomUUID()
export class Problem extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message)
  }
}
export function check(value: unknown, msg = '无权执行此操作', status = 403): asserts value {
  if (!value) throw new Problem(msg, status)
}
const str = z.string().trim().min(1).max(160)
const memo = z.string().trim().min(1).max(2000)
const date = z.iso.date()
const details = z.object({ number: str, title: str, agency: str, party: str, cause: str })
const members = z
  .array(str)
  .max(80)
  .transform((xs) => [...new Set(xs)])
const meeting = z.object({
  title: str,
  kind: z.enum(['开庭', '案件期限']),
  assignee: str,
  date,
  time: z.union([z.literal(''), z.iso.time({ precision: -1 })]),
  detail: memo,
})
const links = z.array(z.uuid()).max(200)
const command = z.discriminatedUnion('type', [
  details.extend({ type: z.literal('edit'), members, owner: str }),
  z.object({ type: z.literal('stage'), stage: z.enum(stages.slice(0, -1)) }),
  z.object({ type: z.literal('close'), confirm: z.literal(true) }),
  z.object({ type: z.literal('reopen'), stage: z.enum(stages.slice(0, -1)), reason: memo }),
  z.object({ type: z.literal('contact'), name: str, role: str, phone: str, id: z.uuid().optional() }),
  z.object({ type: z.literal('contact_delete'), id: z.uuid() }),
  z.object({
    type: z.literal('task'),
    title: str,
    assignee: str,
    plan: date,
    due: date,
    review: z.boolean(),
  }),
  z.object({
    type: z.literal('task_edit'),
    id: z.uuid(),
    title: str,
    assignee: str,
    plan: date,
    due: date,
    review: z.boolean(),
  }),
  z.object({ type: z.literal('task_cancel'), id: z.uuid(), reason: memo }),
  z.object({ type: z.literal('withdraw'), id: z.uuid() }),
  z.object({ type: z.literal('submit'), id: z.uuid(), result: memo }),
  z.object({
    type: z.literal('review'),
    id: z.uuid(),
    pass: z.boolean(),
    feedback: z.string().trim().max(2000),
  }),
  meeting.extend({ type: z.literal('event'), id: z.uuid().optional() }),
  z.object({ type: z.literal('done'), id: z.uuid() }),
  z.object({ type: z.literal('undone'), id: z.uuid(), reason: memo }),
  z.object({ type: z.literal('event_delete'), id: z.uuid(), reason: memo }),
  z.object({ type: z.literal('note'), body: memo, next: memo }),
  z.object({
    type: z.literal('upload'),
    name: str,
    sensitive: z.boolean(),
    links,
    previewOk: z.boolean().optional(),
    originalName: z.string().trim().max(160).optional(),
    folder: z.string().trim().max(40).optional(),
    docType: z.string().trim().max(40).optional(),
    ocrText: z.string().max(4000).optional(),
    ocrSource: z.string().trim().max(40).optional(),
  }),
  z.object({
    type: z.literal('file_meta'),
    id: z.uuid(),
    name: str.regex(/^[^\\/\x00-\x1f]+$/),
    folder: z.string().trim().max(40),
    docType: z.string().trim().max(40).optional(),
  }),
  z.object({ type: z.literal('link'), id: z.uuid(), links }),
  z.object({ type: z.literal('file_delete'), id: z.uuid(), reason: memo }),
  z.object({ type: z.literal('classify'), id: z.uuid(), sensitive: z.boolean() }),
  z.object({ type: z.literal('request'), id: z.uuid() }),
  z.object({
    type: z.literal('grant'),
    id: z.uuid(),
    user: str,
    status: z.enum(['已拒绝', '仅预览', '可下载', '撤销']),
  }),
])
export function record(
  c: Matter,
  u: User,
  action: string,
  detail: string,
  target = '',
  critical = true,
) {
  c.updated = new Date().toISOString()
  c.history.unshift({ by: u.id, id: uid(), at: c.updated, action, detail, target, critical })
}
function staff(users: User[], id: string) {
  return users.some((u) => u.id === id && !u.reader && !u.disabled)
}
export function create(input: unknown, u: User, users: User[]): Matter {
  check(!u.reader)
  const data = details.extend({ members, owner: str }).parse(input)
  check(
    staff(users, data.owner) && data.members.every((id) => staff(users, id)),
    '请选择有效的经办人',
    400,
  )
  check(data.owner === u.id || data.members.includes(u.id), '建档人应参与本案', 400)
  const c: Matter = {
    ...data,
    id: uid(),
    members: data.members.filter((id) => id !== data.owner),
    updated: '',
    stage: stages[0],
    contacts: [],
    tasks: [],
    events: [],
    notes: [],
    files: [],
    history: [],
  }
  record(c, u, '建立案件', data.number + ' · ' + users.find((x) => x.id === data.owner)?.name + ' 负责')
  return c
}
export function canSee(c: Matter, u: User) {
  return u.reader || u.id === c.owner || c.members.includes(u.id)
}
export function rights(f: Material, u: User) {
  const status = f.grants[u.id]
  const full = !f.sensitive || !u.reader || status === '可下载'
  return { preview: full || status === '仅预览' || status === '申请下载', download: full, status }
}
export function visible(c: Matter, u: User): Matter {
  check(canSee(c, u))
  const view = {
    ...c,
    files: c.files.map((f) => {
      const access = rights(f, u)
      return {
        ...f,
        ...access,
        name: access.preview ? f.name : f.tag,
        originalName: access.preview ? f.originalName : undefined,
        folder: access.preview ? f.folder : undefined,
        docType: access.preview ? f.docType : undefined,
        ocrText: access.preview ? f.ocrText : undefined,
        ocrSource: access.preview ? f.ocrSource : undefined,
        previewOk: access.preview ? f.previewOk : undefined,
        grants: c.owner === u.id ? f.grants : {},
        by: access.preview ? f.by : '',
        at: access.preview ? f.at : '',
      }
    }),
  }
  if (!u.reader) return view
  // The same name may have been typed into a note before a classification change.
  const restricted = c.files.filter((f) => !rights(f, u).preview)
  if (!restricted.length) return view
  const scrub = (text: string) =>
    restricted.reduce((s, f) => {
      let out = s.replaceAll(f.name, f.tag)
      if (f.originalName) out = out.replaceAll(f.originalName, f.tag)
      return out
    }, text)
  return JSON.parse(
    JSON.stringify(view, (key, value) =>
      typeof value === 'string' &&
      [
        'title',
        'result',
        'feedback',
        'detail',
        'body',
        'next',
        'cause',
        'party',
        'agency',
        'number',
        'role',
        'phone',
      ].includes(key)
        ? scrub(value)
        : value,
    ),
  )
}
export function find<T extends { id: string }>(xs: T[], id: string) {
  const row = xs.find((x) => x.id === id)
  check(row, '记录不存在', 404)
  return row
}
export function change(c: Matter, input: unknown, u: User, users: User[], uploadId?: string) {
  check(canSee(c, u))
  const a = command.parse(input)
  const owner = c.owner === u.id
  const worker = !u.reader
  const checkOwner = () => check(owner)
  const assigned = (id: string) =>
    check(c.members.includes(id) || id === c.owner, '请选择本案经办人', 400)
  const validateLinks = (ids: string[]) =>
    ids.forEach((id) => find([...c.tasks, ...c.notes, ...c.events], id))
  const validateOpenLinks = (ids: string[]) => {
    check(
      ids.length > 0 &&
        ids.every((id) =>
          [...c.tasks.filter((t) => t.state !== '已完成'), ...c.events.filter((e) => !e.done)].some(
            (x) => x.id === id,
          ),
        ),
      '已结案案件仅可为未完任务或未办日程补交或关联材料',
      409,
    )
  }
  const log = (action: string, detail: string, id = '', critical = true) =>
    record(c, u, action, detail, id, critical)
  const name = (id: string) => find(users, id).name
  if (c.stage === '已结案')
    check(
      ['request', 'grant', 'classify', 'submit', 'review', 'done', 'upload', 'link', 'reopen'].includes(
        a.type,
      ),
      '案件已结案，不可新增或修改该项；仅可继续办理未完任务与日程（含补交其关联材料）或维护材料权限',
      409,
    )
  switch (a.type) {
    case 'edit': {
      checkOwner()
      const { type, ...info } = a
      check(staff(users, a.owner) && a.members.every((id) => staff(users, id)), '经办人无效', 400)
      const blocking = c.tasks.find((t) => t.state !== '已完成' && t.assignee === a.owner)
      check(
        !blocking,
        blocking?.state === '待审核'
          ? '新负责人仍有待审核的任务，请先完成审核后再交接'
          : '新负责人仍有待执行的任务，请先办理',
        409,
      )
      check(
        [...c.tasks.filter((t) => t.state !== '已完成'), ...c.events.filter((e) => !e.done)].every(
          (t) => t.assignee === a.owner || a.members.includes(t.assignee),
        ),
        '有未办事项的成员不能移出案件',
        409,
      )
      log(
        '更新案情与分工',
        name(c.owner) +
          ' → ' +
          name(a.owner) +
          ' 负责 · ' +
          a.members
            .filter((x) => x !== a.owner)
            .map(name)
            .join('、'),
      )
      Object.assign(c, info, { members: a.members.filter((id) => id !== a.owner) })
      break
    }
    case 'stage':
      checkOwner()
      log('变更办理阶段', c.stage + ' → ' + a.stage)
      c.stage = a.stage
      break
    case 'close':
      checkOwner()
      log('确认结案', c.stage + ' → 已结案')
      c.stage = '已结案'
      break
    case 'reopen':
      checkOwner()
      check(c.stage === '已结案', '当前案件尚未结案', 409)
      log('重开案件', '已结案 → ' + a.stage + ' · ' + a.reason)
      c.stage = a.stage
      break
    case 'contact': {
      check(worker)
      const { name, role, phone } = a
      if (a.id) Object.assign(find(c.contacts, a.id), { name, role, phone })
      else c.contacts.push({ id: uid(), name, role, phone })
      log(a.id ? '修改联系人' : '登记联系人', name + ' · ' + role, '', false)
      break
    }
    case 'contact_delete': {
      check(worker)
      const x = find(c.contacts, a.id)
      c.contacts = c.contacts.filter((row) => row.id !== a.id)
      log('删除联系人', x.name + ' · ' + x.role, '', false)
      break
    }
    case 'task': {
      checkOwner()
      assigned(a.assignee)
      check(c.members.includes(a.assignee), '请将任务分派给本案执行人', 400)
      check(a.plan <= a.due, '截止日不能早于计划日', 400)
      const { type, ...fields } = a,
        id = uid()
      c.tasks.unshift({ ...fields, id, state: '待办理', feedback: '', result: '' })
      log('分派任务', a.title + ' · ' + name(a.assignee) + (a.review ? ' · 需审核' : ' · 无需审核'), id)
      break
    }
    case 'task_edit': {
      checkOwner()
      const t = find(c.tasks, a.id)
      check(['待办理', '退回修改'].includes(t.state), '仅可调整待办理或退回修改的任务', 409)
      assigned(a.assignee)
      check(c.members.includes(a.assignee), '请将任务分派给本案执行人', 400)
      check(a.plan <= a.due, '截止日不能早于计划日', 400)
      Object.assign(t, {
        title: a.title,
        assignee: a.assignee,
        plan: a.plan,
        due: a.due,
        review: a.review,
      })
      log(
        '调整任务',
        a.title + ' · ' + name(a.assignee) + ' · ' + a.plan + ' ~ ' + a.due + (a.review ? ' · 需审核' : ' · 无需审核'),
        t.id,
      )
      break
    }
    case 'task_cancel': {
      checkOwner()
      const t = find(c.tasks, a.id)
      check(t.state !== '已完成', '已完成的任务不可取消', 409)
      c.tasks = c.tasks.filter((row) => row.id !== a.id)
      c.files.forEach((f) => {
        f.links = f.links.filter((id) => id !== a.id)
      })
      log('取消任务', t.title + ' · ' + a.reason, t.id)
      break
    }
    case 'withdraw': {
      const t = find(c.tasks, a.id)
      check(t.assignee === u.id)
      check(t.state === '待审核', '当前任务不在待审核状态，无法撤回', 409)
      t.state = '待办理'
      log('撤回提交', t.title, t.id)
      break
    }
    case 'submit': {
      const t = find(c.tasks, a.id)
      check(t.assignee === u.id)
      check(['待办理', '退回修改'].includes(t.state), '任务状态已变更，请刷新', 409)
      t.state = t.review ? '待审核' : '已完成'
      t.result = a.result
      log(t.review ? '提交审核' : '完成任务', t.title + ' · ' + a.result, t.id)
      break
    }
    case 'review': {
      checkOwner()
      const t = find(c.tasks, a.id)
      check(t.state === '待审核', '当前任务没有待审结果', 409)
      check(a.pass || a.feedback, '请填写退回原因', 400)
      t.state = a.pass ? '已完成' : '退回修改'
      t.feedback = a.feedback
      log(a.pass ? '审核通过' : '退回修改', t.title + (a.feedback ? ' · ' + a.feedback : ''), t.id)
      break
    }
    case 'note': {
      check(worker)
      const id = uid()
      c.notes.unshift({ id, body: a.body, next: a.next })
      log('办理日志', a.body + '\n下一步：' + a.next, id, false)
      break
    }
    case 'event': {
      checkOwner()
      assigned(a.assignee)
      const { type, id, ...fields } = a
      check(a.kind !== '开庭' || a.time, '请填写开庭时间', 400)
      const e = id ? find(c.events, id) : null
      check(!e || (!e.done && e.kind === a.kind), '该事项不能修改', 409)
      const key = id || uid()
      log(
        (e ? '调整' : '登记') + a.kind,
        a.title +
          ' · ' +
          (e ? e.date + ' ' + e.time + ' → ' : '') +
          a.date +
          ' ' +
          a.time +
          ' · ' +
          a.detail,
        key,
      )
      if (e) Object.assign(e, fields)
      else c.events.push({ ...fields, id: key, done: false })
      break
    }
    case 'done': {
      const e = find(c.events, a.id)
      check(owner || u.id === e.assignee)
      check(!e.done, '该事项已办结', 409)
      e.done = true
      log('办结' + e.kind, e.title, e.id)
      break
    }
    case 'undone': {
      const e = find(c.events, a.id)
      check(owner || u.id === e.assignee)
      check(e.done, '该事项尚未办结', 409)
      e.done = false
      log('撤销办结', e.title + ' · ' + a.reason, e.id)
      break
    }
    case 'event_delete': {
      checkOwner()
      const e = find(c.events, a.id)
      check(!e.done, '已办结的日程不可删除', 409)
      c.events = c.events.filter((row) => row.id !== a.id)
      c.files.forEach((f) => {
        f.links = f.links.filter((id) => id !== a.id)
      })
      log('删除' + e.kind, e.title + ' · ' + a.reason, e.id)
      break
    }
    case 'upload': {
      check(worker && uploadId)
      validateLinks(a.links)
      if (c.stage === '已结案') validateOpenLinks(a.links)
      let maxNum = 0
      for (const f of c.files) {
        const m = f.tag.match(/(\d+)$/)
        if (m) maxNum = Math.max(maxNum, Number(m[1]))
      }
      for (const h of c.history) {
        const m = h.detail.match(/材料编号\s+(\d+)/) || h.detail.match(/受限材料\s+(\d+)/)
        if (m) maxNum = Math.max(maxNum, Number(m[1]))
      }
      const tag = '受限材料 ' + String(maxNum + 1).padStart(2, '0')
      c.files.unshift({
        id: uploadId,
        name: a.name,
        originalName: a.originalName || undefined,
        folder: a.folder || undefined,
        docType: a.docType || undefined,
        ocrText: a.ocrText || undefined,
        ocrSource: a.ocrSource || undefined,
        tag,
        sensitive: a.sensitive,
        by: u.id,
        at: new Date().toISOString(),
        links: a.links,
        grants: {},
        preview: true,
        previewOk: a.previewOk ?? true,
        download: true,
      })
      log(
        '上传材料',
        '材料编号 ' +
          tag.slice(5) +
          (a.sensitive ? ' · 敏感' : ' · 普通' + (a.folder ? ' · ' + a.folder : '')),
        uploadId,
      )
      break
    }
    default: {
      const f = find(c.files, a.id)
      if (a.type === 'request') {
        check(u.reader && f.sensitive)
        const access = rights(f, u)
        check(!access.download, '已有原件下载权限', 409)
        const nextStatus: Grant = access.preview ? '申请下载' : '申请中'
        check(f.grants[u.id] !== nextStatus, '已提交申请，请等待负责人处理', 409)
        f.grants[u.id] = nextStatus
        log(nextStatus === '申请下载' ? '申请下载原件' : '申请查看', f.tag, f.id)
      } else if (a.type === 'link') {
        check(worker)
        validateLinks(a.links)
        if (c.stage === '已结案') validateOpenLinks(a.links)
        f.links = a.links
        log('更新材料关联', '关联 ' + a.links.length + ' 项', f.id)
      } else if (a.type === 'file_meta') {
        check(worker)
        f.name = a.name
        f.folder = a.folder || undefined
        if (a.docType !== undefined) f.docType = a.docType || undefined
        log(
          '调整材料归类',
          f.tag + (f.sensitive ? '' : a.folder ? ' · ' + a.folder : ' · 未归类'),
          f.id,
        )
      } else if (a.type === 'file_delete') {
        check(worker && (owner || f.by === u.id))
        c.files = c.files.filter((row) => row.id !== a.id)
        log('删除材料', f.tag + ' · ' + a.reason, f.id)
      } else if (a.type === 'classify') {
        checkOwner()
        check(a.sensitive !== f.sensitive, '材料分类已变更', 409)
        f.sensitive = a.sensitive
        f.grants = {}
        log('变更材料分类', '编号 ' + f.tag.slice(5) + ' · ' + (f.sensitive ? '敏感' : '普通'), f.id)
      } else {
        checkOwner()
        check(f.sensitive && find(users, a.user).reader)
        if (a.status === '撤销') delete f.grants[a.user]
        else f.grants[a.user] = a.status as Grant
        log('处理材料授权', f.tag + ' · ' + name(a.user) + ' · ' + a.status, f.id)
      }
    }
  }
}
