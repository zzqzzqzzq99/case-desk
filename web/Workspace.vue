<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  FolderOpen,
  ListChecks,
  ChevronLeft,
  ChevronRight,
  CalendarClock,
  Search,
  CalendarDays,
  ClipboardCheck,
  ArrowRight,
  LockKeyhole,
  UserPlus,
  ShieldCheck,
  HardDriveDownload,
  KeyRound,
} from 'lucide-vue-next'
import { dateKey, shift, stages, type Matter } from '../shared/types'
import {
  me,
  cases,
  closed,
  page,
  stage,
  q,
  leader,
  mode,
  filter,
  users,
  staff,
  name,
  role,
  go,
  open,
  show,
  tasks,
  reviews,
  returned,
  todo,
  events,
  alerts,
  requests,
  readerMaterials,
  backups,
  integrations,
  loadIntegrations,
  testAiIntegration,
  testStorageIntegration,
  loadBackups,
  createBackup,
  manageUser,
  demo,
  pending,
  today,
  month,
  selected,
  when,
  count,
  stamp,
} from './desk'
const active = computed(() => cases.value.filter((c) => !closed(c)))
const search = ref('')
const stats = computed(() => [
  { key: '办理中', text: '在办案件', count: active.value.length, icon: FolderOpen },
  {
    key: '待办理',
    text: me.value.reader ? '待办任务' : '我的待办',
    count: todo.value.length,
    icon: ListChecks,
  },
  { key: '待审核', text: '待我审核', count: reviews.value.length, icon: ClipboardCheck },
  {
    key: '近期',
    text: '七日内庭期',
    count: events.value.filter(
      (e) => e.kind === '开庭' && !e.done && e.date >= today.value && e.date < shift(7),
    ).length,
    icon: CalendarClock,
  },
])
const list = computed(() =>
  cases.value.filter(
    (c) =>
      (!leader.value || c.owner === leader.value) &&
      (!stage.value || c.stage === stage.value) &&
      (mode.value === '全部' ||
        (mode.value === '办理中'
          ? !closed(c)
          : mode.value === '已结案'
            ? closed(c)
            : role(c) === mode.value)) &&
      [
        c.title,
        c.number,
        c.cause,
        c.agency,
        c.party,
        name(c.owner),
        ...c.members.map(name),
        c.stage,
      ]
        .join(' ')
        .toLowerCase()
        .includes(q.value.toLowerCase().trim()),
  ),
)
const taskList = computed(() =>
  filter.value === '待办理'
    ? todo.value
    : filter.value === '待审核'
      ? reviews.value
      : tasks.value.filter((t) => filter.value === '全部' || t.state === filter.value),
)
const near = computed(() =>
  events.value.filter((e) => !e.done && e.date >= today.value && e.kind !== '任务计划').slice(0, 6),
)
function jump(key: string) {
  if (key === '办理中') {
    go('案件列表')
    mode.value = key
  } else if (key === '近期') {
    go('团队日历')
    const d =
      events.value.find(
        (e) => e.kind === '开庭' && !e.done && e.date >= today.value && e.date < shift(7),
      )?.date || today.value
    pick(d)
  } else {
    go('任务中心')
    filter.value = key
  }
}
function pick(d: string) {
  selected.value = d
  month.value = d.slice(0, 7)
}
function move(n: number) {
  const d = new Date(month.value + '-01T12:00:00')
  d.setMonth(d.getMonth() + n)
  pick(dateKey(d))
}
const days = computed(() => {
  const first = new Date(month.value + '-01T12:00:00')
  const offset = (first.getDay() + 6) % 7
  return Array.from({ length: 42 }, (_, i) => shift(i - offset, first))
})
const kindRank: Record<string, number> = {
  开庭: 0,
  案件期限: 1,
  任务截止: 2,
  任务计划: 3,
}
const inDay = (d: string) =>
  events.value
    .filter((e) => e.date === d)
    .sort(
      (a, b) =>
        Number(a.done) - Number(b.done) ||
        (kindRank[a.kind] ?? 9) - (kindRank[b.kind] ?? 9) ||
        (a.time || '').localeCompare(b.time || ''),
    )
const now = computed(() =>
  new Date(today.value + 'T12:00:00').toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    weekday: 'long',
  }),
)
const home = computed(() => page.value === '工作台')
const aiTestMsg = ref('')
const storageTestMsg = ref('')
const testingAi = ref(false)
const testingStorage = ref(false)
async function runTestAi() {
  testingAi.value = true
  aiTestMsg.value = ''
  try {
    const out = await testAiIntegration()
    aiTestMsg.value = (out.ok ? '正常：' : '未就绪：') + out.message
  } catch (e) {
    aiTestMsg.value = '检测失败：' + (e as Error).message
  } finally {
    testingAi.value = false
  }
}
async function runTestStorage() {
  testingStorage.value = true
  storageTestMsg.value = ''
  try {
    const out = await testStorageIntegration()
    storageTestMsg.value = (out.ok ? '正常：' : '异常：') + out.message
  } catch (e) {
    storageTestMsg.value = '检测失败：' + (e as Error).message
  } finally {
    testingStorage.value = false
  }
}
watch(
  () => page.value,
  (val) => {
    if (val === '团队与设置') {
      loadIntegrations()
      if (me.value?.admin) loadBackups()
    }
  },
  { immediate: true },
)
const urgent = computed(() => {
  const seen = new Set<string>()
  const pool = [...(me.value.reader ? [] : [...returned.value, ...reviews.value]), ...todo.value]
  return pool
    .filter((t) => {
      if (seen.has(t.id)) return false
      seen.add(t.id)
      return true
    })
    .slice(0, 4)
})
function doSearch() {
  go('案件列表')
  q.value = search.value
  search.value = ''
}
function progress(c: Matter) {
  return c.tasks.length ? Math.round((count(c) * 100) / c.tasks.length) : 0
}
</script>
<template>
  <template v-if="home || page === '案件列表'">
    <div class="heading">
      <div>
        <h1>{{ home ? me.name + '，你好' : '案件列表' }}</h1>
        <p v-if="home">
          {{ now }}　·　{{
            me.reader
              ? '全部案件进展一览 · 已获授权 ' +
                readerMaterials.filter((m) => ['仅预览', '可下载', '申请下载'].includes(m.status))
                  .length +
                ' 份，申请中 ' +
                readerMaterials.filter((m) => ['申请中', '申请下载'].includes(m.status)).length +
                ' 份'
              : '今天有 ' +
                alerts.filter((e) => e.date === today).length +
                ' 项安排，' +
                reviews.length +
                ' 项任务待审核' +
                (returned.length ? '，' + returned.length + ' 项退回待改' : '') +
                (requests.length ? '，' + requests.length + ' 项材料申请' : '')
          }}
        </p>
        <p v-else>共 {{ list.length }} 件案件</p>
      </div>
      <form class="search" v-if="home" @submit.prevent="doSearch">
        <Search /><input placeholder="搜索案号、当事人或案由" v-model="search" /><button
          aria-label="搜索"
        >
          <ArrowRight />
        </button>
      </form>
    </div>
    <div v-if="home" class="stats">
      <button v-for="s in stats" @click="jump(s.key)" class="card">
        <div>
          <span>{{ me.reader && s.key === '待审核' ? '待审核任务' : s.text }}</span
          ><b>{{ s.count }}</b>
        </div>
        <i><component :is="s.icon" /></i>
      </button>
    </div>
    <div :class="{ dashboard: home }">
      <div>
        <section class="card">
          <div v-if="home" class="bar">
            <h2>最近案件</h2>
            <button @click="go('案件列表')">全部案件<ChevronRight /></button>
          </div>
          <div class="filters" v-else>
            <div class="search">
              <Search /><input
                type="search"
                v-model="q"
                placeholder="搜索案号、当事人、案由、机构或经办人"
              />
            </div>
            <select v-model="mode" aria-label="范围">
              <option value="全部">全部案件</option>
              <option>办理中</option>
              <option>已结案</option>
              <template v-if="!me.reader"
                ><option value="负责人">我负责的</option>
                <option value="执行人">我执行的</option></template
              >
            </select>
            <select v-model="stage" aria-label="阶段">
              <option value="">全部阶段</option>
              <option v-for="s in stages">{{ s }}</option>
            </select>
            <select v-model="leader" aria-label="负责人">
              <option value="">全部负责人</option>
              <option v-for="u in staff" :value="u.id">{{ u.name }}</option>
            </select>
            <button @click="go('案件列表')">重置</button>
          </div>
          <div class="scroller">
            <div class="caseGrid" :class="{ wide: !home }">
              <div class="caseRow head">
                <span>案件名称 / 案号</span><span>办理阶段</span><span>负责人</span
                ><span v-if="!home">我的角色</span><span>任务进度</span><span v-if="!home">最近更新</span
                ><span></span>
              </div>
              <button v-for="c in home ? cases.slice(0, 5) : list" class="caseRow" @click="open(c)">
                <div>
                  <strong>{{ c.title }}</strong
                  ><small
                    >{{ c.number
                    }}<span class="mobileOwner"> · 负责：{{ name(c.owner) }}</span></small
                  >
                </div>
                <span class="pill" :class="{ grey: closed(c), amber: c.stage === '等待开庭' }">{{
                  c.stage
                }}</span
                ><span>{{ name(c.owner) }}</span> <span v-if="!home">{{ role(c) }}</span>
                <div class="progress">
                  <div><i :style="{ width: progress(c) + '%' }"></i></div>
                  {{ count(c) }}/{{ c.tasks.length }}
                </div>
                <small v-if="!home">{{ stamp(c.updated) }}</small
                ><ChevronRight />
              </button>
            </div>
          </div>
          <p class="empty" v-if="home ? !cases.length : !list.length">
            {{ cases.length ? '没有匹配的案件' : '暂无案件' }}
          </p>
        </section>
        <section class="card" v-if="home">
          <div class="bar">
            <h2>{{ me.reader ? '待办任务' : '需要我处理' }}</h2>
            <button @click="go('任务中心')">任务中心<ChevronRight /></button>
          </div>
          <button v-for="t in urgent" class="line" @click="open(t.c, '任务', t.id)">
            <span
              class="dot"
              :class="{ gold: t.state === '待审核', red: t.state === '退回修改' }"
            ></span>
            <div class="grow">
              <strong>{{ t.title }}</strong
              ><small>{{ t.c.title }} · {{ t.c.number }}</small>
            </div>
            <span
              class="pill"
              :class="{ amber: t.state === '待审核', red: t.state === '退回修改' }"
              >{{ t.state }}</span
            ><span>{{ when(t.due) }}截止</span>
          </button>
          <p class="empty" v-if="!urgent.length">当前没有待处理任务</p>
        </section>
      </div>
      <section v-if="home" class="card agenda">
        <div class="bar">
          <h2>近期安排</h2>
          <button @click="go('团队日历')"><CalendarDays />日历</button>
        </div>
        <button v-for="(e, i) in near" class="agendaItem" @click="open(e.c, e.tab, e.id)">
          <div v-if="!i || e.date !== near[i - 1].date" class="day">
            {{ when(e.date) }}<small>{{ e.date.slice(5).replace('-', ' / ') }}</small>
          </div>
          <div class="slot" :data-kind="e.kind">
            <div class="row">
              <b>{{ e.kind }}</b
              ><small>{{ e.time }}</small>
            </div>
            <strong>{{ e.title }}</strong
            ><small>{{ e.c.title }} · {{ e.c.number }}</small>
          </div>
        </button>
        <p v-if="!near.length" class="empty">暂无近期安排</p>
      </section>
    </div>
  </template>
  <template v-else-if="page === '任务中心'">
    <div class="heading"><h1>任务中心</h1></div>
    <section class="card">
      <div class="tabs">
        <button
          v-for="s in ['待办理', '待审核', '已完成', '全部']"
          @click="filter = s"
          :class="{ chosen: s === filter }"
        >
          {{ !me.reader && s === '待办理' ? '我的待办' : !me.reader && s === '待审核' ? '待我审核' : s }}
        </button>
      </div>
      <button class="line" v-for="t in taskList" @click="open(t.c, '任务', t.id)">
        <div class="grow">
          <strong>{{ t.title }}</strong
          ><small>{{ t.c.title }} · {{ t.c.number }} · {{ name(t.assignee) }} 执行</small>
          <small v-if="t.state === '退回修改' && t.feedback" class="danger"
            >退回原因：{{ t.feedback }}</small
          >
        </div>
        <span
          class="pill"
          :class="{
            amber: t.state === '待审核',
            red: t.state === '退回修改',
            grey: t.state === '已完成',
          }"
          >{{ t.state }}</span
        ><span :class="{ danger: t.due < today && t.state !== '已完成' }">{{ t.due }} 截止</span
        ><ChevronRight />
      </button>
      <p v-if="!taskList.length" class="empty">当前没有相关任务</p>
    </section>
  </template>
  <template v-else-if="page === '团队与设置'">
    <div class="heading">
      <div>
        <h1>团队与设置</h1>
        <p>管理账号安全、团队成员启停与本地数据快照备份</p>
      </div>
    </div>
    <section class="card">
      <div class="bar">
        <h2><KeyRound /> 我的账号</h2>
        <button
          class="border"
          @click="show('修改密码', { type: 'password', currentPassword: '', newPassword: '' })"
        >
          修改密码
        </button>
      </div>
      <div class="block">
        <div class="fields compactFields">
          <div><small>姓名</small>{{ me.name }}</div>
          <div><small>登录账号</small>{{ me.id }}</div>
          <div>
            <small>身份</small
            ><span class="pill">{{
              me.reader ? '上层阅览者' : me.admin ? '管理员 · 经办人' : '案件经办人'
            }}</span>
          </div>
          <div>
            <small>运行模式</small
            ><span class="pill" :class="{ amber: demo }">{{
              demo ? '本地演示模式' : '正式/独立模式'
            }}</span>
          </div>
        </div>
        <p v-if="demo">
          当前为演示模式，预置的 5 个体验账号口令固定为 demo2026；切换到 DEMO=false 的独立环境后可在线自助修改密码。
        </p>
      </div>
    </section>
    <section class="card" v-if="me.admin">
      <div class="bar">
        <h2><ShieldCheck /> 团队成员管理 <small>{{ users.length }} 人</small></h2>
        <button
          class="primary"
          @click="show('新增成员', { type: 'user_create', role: 'worker', id: '', name: '', password: '' })"
        >
          <UserPlus />新增成员
        </button>
      </div>
      <div class="line" v-for="u in users" :key="u.id">
        <div class="grow">
          <strong>{{ u.name }} <small class="inlineCode">{{ u.id }}</small></strong>
          <small>{{
            u.reader ? '上层阅览者' : u.admin ? '管理员 · 案件经办人' : '案件经办人'
          }}</small>
        </div>
        <span class="pill" :class="{ grey: u.disabled }">{{ u.disabled ? '已停用' : '正常' }}</span>
        <div class="row wrap tightGap">
          <button
            class="border"
            @click="show('重置密码', { type: 'user_reset', userId: u.id, userName: u.name, password: '' })"
          >
            重置密码
          </button>
          <button
            v-if="u.id !== me.id"
            class="border"
            :class="{ dangerBtn: !u.disabled }"
            :disabled="pending"
            @click="
              manageUser(
                u.id,
                { action: 'toggle', disabled: !u.disabled },
                u.disabled ? '已重新启用该账号' : '已停用该账号并作废其会话',
              )
            "
          >
            {{ u.disabled ? '启用' : '停用' }}
          </button>
        </div>
      </div>
    </section>
    <section class="card" v-if="me.admin">
      <div class="bar">
        <h2><ShieldCheck /> 企业 AI 与云存储接口</h2>
      </div>
      <div class="line">
        <div class="grow">
          <strong>企业 AI API（OpenAI 兼容）</strong>
          <small v-if="integrations?.ai.configured">
            模型：{{ integrations.ai.model }} · 端点：{{ integrations.ai.endpointHost }} · OCR：{{
              integrations.ai.ocrMode
            }}
          </small>
          <small v-else
            >未配置 AI_API_URL，当前自动使用本地规则分析/模板兜底；OCR 模式：{{
              integrations?.ai.ocrMode || 'none'
            }}</small
          >
          <small v-if="aiTestMsg" :class="{ danger: aiTestMsg.startsWith('检测') || aiTestMsg.startsWith('未就绪') }">{{
            aiTestMsg
          }}</small>
        </div>
        <span class="pill" :class="{ amber: !integrations?.ai.configured }">{{
          integrations?.ai.configured ? '已接入' : '待配置'
        }}</span>
        <button class="border" :disabled="testingAi" @click="runTestAi">
          {{ testingAi ? '检测中…' : '测试 AI 连通性' }}
        </button>
      </div>
      <div class="line">
        <div class="grow">
          <strong>文件与卷宗存储</strong>
          <small v-if="integrations?.storage.driver === 's3'">
            S3 兼容对象存储 · {{ integrations.storage.endpointHost }} / {{ integrations.storage.bucket }}
          </small>
          <small v-else>本地磁盘存储（设置 STORAGE_DRIVER=s3 可无缝切换至 OSS/COS/MinIO/S3）</small>
          <small v-if="storageTestMsg" :class="{ danger: storageTestMsg.startsWith('检测') || storageTestMsg.startsWith('异常') }">{{
            storageTestMsg
          }}</small>
        </div>
        <span class="pill">{{
          integrations?.storage.driver === 's3' ? 'S3 云存储' : '本地磁盘'
        }}</span>
        <button class="border" :disabled="testingStorage" @click="runTestStorage">
          {{ testingStorage ? '检测中…' : '测试存储连通性' }}
        </button>
      </div>
      <div class="block">
        <p>密钥仅保存在服务端环境变量（.env / 容器变量）中，前端永不读取或回显。具体配置见部署方案指南。</p>
      </div>
    </section>
    <section class="card" v-if="me.admin">
      <div class="bar">
        <h2><HardDriveDownload /> 本地数据备份</h2>
        <button class="primary" :disabled="pending" @click="createBackup">
          {{ pending ? '正在备份…' : '立即生成快照备份' }}
        </button>
      </div>
      <div class="line" v-for="b in backups" :key="b.name">
        <div class="grow">
          <strong>{{ b.name }}</strong
          ><small>更新时间：{{ stamp(b.at) }}</small>
        </div>
        <span class="pill grey">快照目录</span>
      </div>
      <p class="empty" v-if="!backups.length">暂无备份快照，建议定期点击右上角生成本地备份</p>
      <div class="block">
        <p>
          备份包含数据库与材料原件校验值，未加密，请妥善保管在独立存储或加密硬盘。恢复需在新空库执行
          <code>npm run restore -- backups/目录名</code>。
        </p>
      </div>
    </section>
  </template>
  <template v-else>
    <div class="heading">
      <h1>{{ page }}</h1>
      <div class="row" v-if="page === '团队日历'">
        <button class="border" @click="pick(today)">今天</button
        ><button @click="move(-1)" aria-label="上月"><ChevronLeft /></button
        ><b>{{ month.replace('-', ' 年 ') }} 月</b
        ><button @click="move(1)" aria-label="下月"><ChevronRight /></button>
      </div>
    </div>
    <section class="card calendar" v-if="page === '团队日历'">
      <div class="calLegend" aria-label="图例">
        <span v-for="k in ['开庭', '案件期限', '任务截止', '任务计划']" class="slot" :data-kind="k">{{
          k
        }}</span>
      </div>
      <div class="cal">
        <b v-for="d in '一二三四五六日'">周{{ d }}</b>
        <button
          v-for="d in days"
          @click="pick(d)"
          :class="{ muted: !d.startsWith(month), selected: d === selected }"
        >
          <strong :class="{ today: d === today }">{{ Number(d.slice(-2)) }}</strong>
          <span
            v-for="e in inDay(d).slice(0, 2)"
            class="slot"
            :class="{ done: e.done }"
            :data-kind="e.kind"
            >{{ e.kind }} · {{ e.title }}</span
          >
          <small v-if="inDay(d).length > 2" class="moreCount"
            ><span class="deskOnly">另 {{ inDay(d).length - 2 }} 项</span
            ><span class="mobOnly">+{{ inDay(d).length - 2 }}</span></small
          >
        </button>
      </div>
    </section>
    <section class="card" v-if="page === '站内提醒'">
      <div class="bar"><h2>{{ me.reader ? '我的材料申请与授权' : '需要处理' }}</h2></div>
      <template v-if="me.reader">
        <button
          class="line"
          v-for="m in readerMaterials"
          @click="open(m.c, '电子卷宗', m.f.id)"
        >
          <LockKeyhole />
          <div class="grow">
            <strong>{{ m.f.name }}</strong
            ><small>{{ m.c.title }} · {{ m.c.number }}</small>
          </div>
          <span
            class="pill"
            :class="{
              amber: ['申请中', '申请下载'].includes(m.status),
              red: m.status === '已拒绝',
            }"
            >{{ m.status }}</span
          >
          <ChevronRight />
        </button>
        <p class="empty" v-if="!readerMaterials.length">暂无材料申请或授权记录</p>
      </template>
      <template v-else>
        <button class="line" v-for="r in requests" @click="open(r.c, '电子卷宗', r.f.id)">
          <LockKeyhole />
          <div class="grow">
            {{ name(r.user) }} {{ r.status === '申请下载' ? '申请下载原件：' : '申请查看'
            }}{{ r.f.tag }}<small>{{ r.c.title }} · {{ r.c.number }}</small>
          </div>
          <ChevronRight />
        </button>
        <button class="line" v-for="t in reviews" @click="open(t.c, '任务', t.id)">
          <ClipboardCheck />
          <div class="grow">
            {{ t.title }} · 待审核<small>{{ t.c.title }} · {{ t.c.number }}</small>
          </div>
          <ChevronRight />
        </button>
        <button class="line" v-for="t in returned" @click="open(t.c, '任务', t.id)">
          <span class="pill red">退回修改</span>
          <div class="grow">
            <strong>{{ t.title }}</strong
            ><small>{{ t.c.title }} · {{ t.c.number }}</small>
            <small v-if="t.feedback" class="danger">退回原因：{{ t.feedback }}</small>
          </div>
          <span :class="{ danger: t.due < today }">{{ t.due }} 截止</span>
          <ChevronRight />
        </button>
        <p class="empty" v-if="!requests.length && !reviews.length && !returned.length">
          暂无待审批或退回事项
        </p>
      </template>
    </section>
    <section class="card">
      <div class="bar">
        <h2>{{ page === '团队日历' ? selected + ' 的安排' : '已过期与未来三天' }}</h2>
      </div>
      <button
        v-for="e in page === '团队日历' ? inDay(selected) : alerts"
        class="line"
        @click="open(e.c, e.tab, e.id)"
      >
        <span class="slot" :data-kind="e.kind">{{ e.kind }}</span>
        <div class="grow">
          <strong>{{ e.title }} {{ e.done ? ' · 已办结' : '' }}</strong
          ><small>{{ e.c.title }} · {{ e.c.number }} · {{ name(e.assignee) }} · {{ e.detail }}</small>
        </div>
        <span :class="{ danger: !e.done && e.date < today }">{{ e.date }} {{ e.time }}</span
        ><ChevronRight />
      </button>
      <p class="empty" v-if="!(page === '团队日历' ? inDay(selected) : alerts).length">暂无安排</p>
    </section>
  </template>
</template>
