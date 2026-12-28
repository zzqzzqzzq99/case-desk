import { computed, ref, nextTick } from 'vue'
import {
  dateKey,
  shift,
  schedule,
  reminders,
  type Matter,
  type Desk,
  type Material,
} from '../shared/types'
export const desk = ref<Desk>(),
  demo = ref(false),
  pending = ref(false),
  boot = ref(true)
export const me = computed(() => desk.value!.me)
export const page = ref('工作台'),
  tab = ref('任务'),
  cid = ref(''),
  target = ref('')
export const modal = ref(''),
  form = ref<Record<string, any>>({}),
  error = ref(''),
  toast = ref('')
export const today = ref(dateKey())
export const q = ref(''),
  stage = ref(''),
  leader = ref(''),
  mode = ref('全部'),
  filter = ref('待办理')
export const selected = ref(today.value),
  month = ref(today.value.slice(0, 7)),
  mobile = ref(false)
export const cases = computed(() => desk.value?.cases || [])
export const current = computed(() => cases.value.find((c) => c.id === cid.value))
export const owner = computed(() => current.value?.owner === me.value?.id)
export const users = computed(() => desk.value?.users || [])
export const staff = computed(() => users.value.filter((u) => !u.reader && !u.disabled))
export const readers = computed(() => users.value.filter((u) => u.reader && !u.disabled))
export const members = computed(() => staff.value.filter((u) => current.value?.members.includes(u.id)))
export const backups = ref<{ name: string; at: string }[]>([])
export const integrations = ref<{
  ai: {
    configured: boolean
    provider: string
    model: string
    visionModel: string
    visionEnabled: boolean
    ocrMode: string
    endpointHost?: string
  }
  storage: {
    driver: 'local' | 's3'
    configured: boolean
    endpointHost?: string
    bucket?: string
    region?: string
    prefix?: string
  }
} | null>(null)
export const name = (id: string) => users.value.find((u) => u.id === id)?.name || '—'
export const closed = (c: Matter) => c.stage === '已结案'
export const count = (c: Matter) => c.tasks.filter((t) => t.state === '已完成').length
export const stamp = (iso: string) =>
  new Date(iso).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
export const role = (c: Matter) =>
  me.value.reader ? '阅览者' : c.owner === me.value.id ? '负责人' : '执行人'
export const events = computed(() =>
  cases.value.flatMap(schedule).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)),
)
export const alerts = computed(() => {
  const returnedIds = new Set(returned.value.map((t) => t.id))
  return cases.value
    .flatMap((c) => reminders(c, me.value, today.value))
    .filter((e) => !(e.tab === '任务' && returnedIds.has(e.id)))
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))
})
export const tasks = computed(() =>
  cases.value
    .flatMap((c) => c.tasks.map((t) => ({ ...t, c })))
    .sort((a, b) => a.due.localeCompare(b.due)),
)
export const reviews = computed(() =>
  tasks.value.filter((t) => t.state === '待审核' && (me.value.reader || me.value.id === t.c.owner)),
)
export const returned = computed(() =>
  me.value.reader
    ? []
    : tasks.value.filter((t) => t.state === '退回修改' && t.assignee === me.value.id),
)
export const todo = computed(() =>
  tasks.value.filter(
    (t) => ['待办理', '退回修改'].includes(t.state) && (me.value.reader || t.assignee === me.value.id),
  ),
)
export const requests = computed(() =>
  cases.value.flatMap((c) =>
    c.files.flatMap((f) =>
      Object.entries(f.grants)
        .filter(([, v]) => v === '申请中' || v === '申请下载')
        .map(([user, status]) => ({ c, f, user, status })),
    ),
  ),
)
export const readerMaterials = computed(() =>
  !me.value.reader
    ? []
    : cases.value.flatMap((c) =>
        c.files.filter((f) => !!f.status).map((f) => ({ c, f, status: f.status! })),
      ),
)
export const notices = computed(
  () =>
    alerts.value.length +
    requests.value.length +
    (me.value.reader ? 0 : reviews.value.length + returned.value.length),
)
export const links = computed(() => {
  const c = current.value
  if (!c) return []
  return [
    ...c.tasks.map((t) => ({ id: t.id, tab: '任务', title: t.title })),
    ...c.events.map((e) => ({ id: e.id, tab: '日程', title: e.title })),
    ...c.notes.map((n) => ({ id: n.id, tab: '办理记录', title: n.body })),
  ]
})
export const linked = (id: string) => current.value?.files.filter((f) => f.links.includes(id)) || []
let timeout: number
export function notify(s: string, ms = 3000) {
  toast.value = s
  clearTimeout(timeout)
  timeout = window.setTimeout(() => (toast.value = ''), ms)
}
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}
export function go(p: string) {
  modal.value = ''
  page.value = p
  cid.value = ''
  target.value = ''
  error.value = ''
  mobile.value = false
  q.value = ''
  mode.value = '全部'
  stage.value = ''
  leader.value = ''
  filter.value = '待办理'
  window.scrollTo(0, 0)
}
export function open(c: Matter, t = '任务', id = '') {
  page.value = '案件详情'
  cid.value = c.id
  tab.value = t
  target.value = id
  mobile.value = false
  modal.value = ''
  error.value = ''
  window.scrollTo(0, 0)
  if (id) nextTick(() => document.getElementById(id)?.scrollIntoView({ block: 'center' }))
}
export function show(title: string, data: Record<string, unknown> = {}) {
  form.value = structuredClone(JSON.parse(JSON.stringify(data)))
  error.value = ''
  modal.value = title
}
export const path = (f: Material) => '/api/cases/' + cid.value + '/files/' + f.id + '/'
export async function api(url: string, data?: object) {
  const isFile = data instanceof FormData
  const response = await fetch(
    url,
    data
      ? {
          method: 'POST',
          headers: { 'X-Desk': '1', ...(!isFile ? { 'Content-Type': 'application/json' } : {}) },
          body: isFile ? data : JSON.stringify(data),
        }
      : {},
  )
  const text = await response.text()
  let output: any = {}
  try {
    output = text ? JSON.parse(text) : {}
  } catch {
    output = {}
  }
  if (response.status === 401) {
    desk.value = undefined
    modal.value = ''
  }
  if (!response.ok) throw new ApiError(output.error || '请求失败', response.status)
  return output
}
let refreshId = 0
export async function refresh() {
  const key = ++refreshId
  const data = await api('/api/desk')
  if (key !== refreshId) return
  desk.value = data
  if (cid.value && !current.value) {
    go('案件列表')
    notify('你已不在该案件中，已返回案件列表', 4500)
  }
  if (
    modal.value === '在线预览' &&
    !current.value?.files.find((f) => f.id === form.value.file?.id)?.preview
  ) {
    modal.value = ''
    form.value = {}
    notify('该材料的预览权限已被撤销或变更，已关闭预览', 4500)
  }
}
export async function run(fn: () => Promise<void>) {
  if (pending.value) return
  pending.value = true
  error.value = ''
  try {
    await fn()
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    pending.value = false
  }
}
export function login(id: string, password: string) {
  run(async () => {
    await api('/api/login', { id, password })
    go('工作台')
    await refresh()
    loadIntegrations()
  })
}
export function logout() {
  run(async () => {
    await api('/api/logout', {})
    refreshId++
    desk.value = undefined
    go('工作台')
    form.value = {}
  })
}
export async function init() {
  try {
    const config = await api('/api/config')
    demo.value = config.demo
    if (config.signedIn) {
      await refresh()
      loadIntegrations()
    }
  } catch (e) {
    if ((e as Error).message !== '请先登录') error.value = (e as Error).message
  } finally {
    boot.value = false
  }
  setInterval(() => {
    today.value = dateKey()
    if (desk.value && !pending.value && !document.hidden)
      refresh().catch(() => notify('暂时无法更新，请检查本地服务'))
  }, 30000)
}
export function act(data: Record<string, any>, message = '已保存') {
  return run(async () => {
    const isFile = data instanceof FormData
    const isNew = !isFile && data.type === 'create',
      isEdit = !isFile && data.type === 'edit',
      id = cid.value
    let result: any
    try {
      result = await api(
        '/api/cases' + (isNew ? '' : '/' + id) + (isFile ? '/files' : ''),
        data,
      )
    } catch (e) {
      if (e instanceof ApiError && [403, 404, 409].includes(e.status)) {
        await refresh().catch(() => {})
      }
      throw e
    }
    modal.value = ''
    await refresh()
    if (isNew) open(cases.value.find((c) => c.id === result.id)!)
    if (isEdit && id && !cases.value.some((c) => c.id === id)) {
      notify('已交接负责人，你已移出该案件', 5000)
    } else if (isFile && result?.previewOk === false) {
      notify('原件已保存，但在线预览生成失败，请核对文件格式', 5000)
    } else {
      notify(message)
    }
  })
}
export async function preview(f: Material) {
  if (!f.preview) return
  await run(async () => {
    try {
      const view = await api(path(f) + 'preview')
      show('在线预览', { file: f, view, sheet: 0, zoom: 100 })
    } catch (e) {
      if (e instanceof ApiError && [403, 404].includes(e.status)) {
        await refresh().catch(() => {})
      }
      throw e
    }
  })
}
export async function downloadFile(f: Material) {
  await run(async () => {
    const response = await fetch(path(f) + 'download')
    if (response.status === 401) {
      desk.value = undefined
      modal.value = ''
      throw new ApiError('请先登录', 401)
    }
    if (!response.ok) {
      const text = await response.text()
      let msg = '无法下载原件，请确认访问权限'
      try {
        msg = (text ? JSON.parse(text).error : '') || msg
      } catch {}
      if ([403, 404, 409].includes(response.status)) {
        await refresh().catch(() => {})
      }
      throw new ApiError(msg, response.status)
    }
    const blob = await response.blob()
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = f.name
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  })
}
export const when = (date: string) =>
  date === today.value
    ? '今天'
    : date === shift(1, new Date(today.value + 'T12:00:00'))
      ? '明天'
      : date.slice(5).replace('-', '月') + '日'
export async function loadBackups() {
  if (!me.value?.admin) return
  try {
    const out = await api('/api/admin/backups')
    backups.value = out.items || []
  } catch {
    backups.value = []
  }
}
export function createBackup() {
  return run(async () => {
    const out = await api('/api/admin/backup', {})
    await loadBackups()
    notify(`已生成备份 ${out.name}（${out.cases} 案 / ${out.files} 份材料）`, 5000)
  })
}
export function changePassword(currentPassword: string, newPassword: string) {
  return run(async () => {
    await api('/api/password', { currentPassword, newPassword })
    modal.value = ''
    notify('密码已更新，其他设备会话已失效', 4500)
  })
}
export function createUser(payload: { id: string; name: string; role: string; password: string }) {
  return run(async () => {
    await api('/api/admin/users', payload)
    modal.value = ''
    await refresh()
    notify('已创建成员账号', 4000)
  })
}
export function manageUser(
  userId: string,
  payload: { action: 'reset'; password: string } | { action: 'toggle'; disabled: boolean },
  message = '已更新账号状态',
) {
  return run(async () => {
    await api('/api/admin/users/' + encodeURIComponent(userId), payload)
    modal.value = ''
    await refresh()
    notify(message, 4000)
  })
}
export async function loadIntegrations() {
  try {
    integrations.value = await api('/api/integrations/status')
  } catch {}
}
export async function testAiIntegration() {
  return api('/api/admin/integrations/test-ai', {})
}
export async function testStorageIntegration() {
  return api('/api/admin/integrations/test-storage', {})
}
export async function smartImport(formData: FormData) {
  const out = await api('/api/cases/' + cid.value + '/files/smart-import', formData)
  await refresh()
  return out as {
    imported: {
      fileId: string
      originalName: string
      newName: string
      folder: string
      docType: string
      ocrSource: string
      previewOk: boolean
      textLength: number
      summary: string
    }[]
    skipped: { name: string; reason: string }[]
  }
}
export async function analyzeCase() {
  return api('/api/cases/' + cid.value + '/ai/analyze', {})
}
export async function draftDocument(payload: {
  docType: string
  stance: string
  requirements: string
  fileIds?: string[]
}) {
  return api('/api/cases/' + cid.value + '/ai/draft', payload)
}
export async function exportDraft(payload: {
  title: string
  filename: string
  docType: string
  folder: string
  content: string
  archive: boolean
  sensitive: boolean
}) {
  if (payload.archive) {
    const out = await api('/api/cases/' + cid.value + '/ai/draft/export', payload)
    await refresh()
    return out
  }
  const resp = await fetch('/api/cases/' + cid.value + '/ai/draft/export', {
    method: 'POST',
    headers: { 'X-Desk': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!resp.ok) {
    const txt = await resp.text()
    let msg = '导出 Word 失败'
    try {
      msg = JSON.parse(txt).error || msg
    } catch {}
    throw new ApiError(msg, resp.status)
  }
  const blob = await resp.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = payload.filename.toLowerCase().endsWith('.docx')
    ? payload.filename
    : payload.filename + '.docx'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  return { ok: true }
}
export function newCase() {
  show('新建案件', { type: 'create', owner: me.value.id, members: [] })
}
