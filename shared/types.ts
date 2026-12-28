export const stages = [
  '接案登记',
  '立案准备',
  '证据整理',
  '等待开庭',
  '庭审中',
  '等待裁判',
  '执行中',
  '已结案',
]
export const materialFolders = [
  '起诉与立案',
  '答辩与反诉',
  '证据材料',
  '庭审与代理',
  '裁判与执行',
  '程序与沟通',
  '其他材料',
] as const
export type MaterialFolder = (typeof materialFolders)[number]
export type User = {
  id: string
  name: string
  reader: boolean
  admin?: boolean
  disabled?: boolean
}
export type Contact = { id: string; name: string; role: string; phone: string }
export type Task = {
  id: string
  title: string
  assignee: string
  plan: string
  due: string
  review: boolean
  state: '待办理' | '待审核' | '退回修改' | '已完成'
  result: string
  feedback: string
}
export type Meeting = {
  id: string
  kind: '开庭' | '案件期限'
  title: string
  date: string
  time: string
  detail: string
  assignee: string
  done: boolean
}
export type Note = { id: string; body: string; next: string }
export type Grant = '申请中' | '申请下载' | '已拒绝' | '仅预览' | '可下载'
export type Material = {
  id: string
  name: string
  originalName?: string
  folder?: string
  docType?: string
  ocrText?: string
  ocrSource?: string
  tag: string
  sensitive: boolean
  links: string[]
  by: string
  at: string
  preview: boolean
  previewOk?: boolean
  download: boolean
  grants: Record<string, Grant>
  status?: Grant
}
export type History = {
  id: string
  at: string
  by: string
  action: string
  detail: string
  target: string
  critical: boolean
}
export type Matter = {
  id: string
  number: string
  title: string
  party: string
  cause: string
  agency: string
  stage: string
  owner: string
  members: string[]
  updated: string
  contacts: Contact[]
  tasks: Task[]
  events: Meeting[]
  notes: Note[]
  files: Material[]
  history: History[]
}
export type Desk = { me: User; users: User[]; cases: Matter[] }
export function dateKey(d = new Date()) {
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-')
}
export function shift(n: number, d = new Date()) {
  const copy = new Date(d)
  copy.setDate(copy.getDate() + n)
  return dateKey(copy)
}
export function schedule(c: Matter) {
  const events = c.events.map((e) => ({ ...e, c, tab: '日程' }))
  const tasks = c.tasks.flatMap((t) => {
    const base = {
      c,
      id: t.id,
      title: t.title,
      assignee: t.assignee,
      tab: '任务',
      time: '',
      detail: t.state,
      done: t.state === '已完成',
    }
    if (t.plan === t.due) return [{ ...base, kind: '任务截止', date: t.due }]
    return [
      { ...base, kind: '任务计划', date: t.plan },
      { ...base, kind: '任务截止', date: t.due },
    ]
  })
  return [...events, ...tasks].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))
}
export function reminders(c: Matter, me: User, today: string) {
  if (me.reader) return []
  return schedule(c).filter(
    (e) =>
      !e.done &&
      (me.id === c.owner || me.id === e.assignee) &&
      e.date <= shift(3, new Date(today + 'T12:00:00')) &&
      (e.kind !== '任务计划' ||
        (e.date >= today &&
          !c.tasks.some((t) => t.id === e.id && (t.plan === t.due || t.state !== '待办理')))) &&
      (e.kind !== '任务截止' || !c.tasks.some((t) => t.id === e.id && t.state === '待审核')),
  )
}
