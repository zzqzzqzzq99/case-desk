<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  ArrowLeft,
  Plus,
  Upload,
  FileText,
  LockKeyhole,
  Download,
  Contact,
  Link2,
  Paperclip,
  FolderArchive,
  Sparkles,
  Copy,
  FileEdit,
} from 'lucide-vue-next'
import {
  current as c,
  tab,
  owner,
  me,
  target,
  name,
  members,
  closed,
  role,
  show,
  open,
  go,
  act,
  today,
  stamp,
  linked,
  links,
  preview,
  downloadFile,
  readers,
  integrations,
  analyzeCase,
  draftDocument,
  exportDraft,
  notify,
  error,
} from './desk'
import { materialFolders, type Material } from '../shared/types'
const editable = computed(() => c.value && !closed(c.value) && !me.value.reader)
const manage = computed(() => editable.value && owner.value)
const hasOpenWork = computed(
  () =>
    !!c.value &&
    (c.value.tasks.some((t) => t.state !== '已完成') || c.value.events.some((e) => !e.done)),
)
const pendingCount = (f: Material) =>
  Object.values(f.grants).filter((g) => g === '申请中' || g === '申请下载').length
const onlyLogs = ref(false)
function upload(id?: string) {
  show('上传材料', { type: 'upload', sensitive: true, links: id ? [id] : [] })
}
const labels = computed(() =>
  me.value.reader
    ? ['任务', '日程', '办理记录', '电子卷宗', '联系人', '操作记录']
    : ['任务', '日程', '办理记录', '电子卷宗', '联系人', '操作记录', '智能助手'],
)
const folderFilter = ref('全部')
const expandedOcr = ref<Record<string, boolean>>({})
const folderStats = computed(() => {
  const list = c.value?.files || []
  const counts: Record<string, number> = {}
  let unclassified = 0
  for (const f of list) {
    if (!f.preview) continue
    if (f.folder) counts[f.folder] = (counts[f.folder] || 0) + 1
    else unclassified++
  }
  const tabs: { label: string; count: number }[] = [{ label: '全部', count: list.length }]
  for (const name of materialFolders) {
    if (counts[name]) tabs.push({ label: name, count: counts[name] })
  }
  if (unclassified) tabs.push({ label: '未归类', count: unclassified })
  return tabs
})
const filteredFiles = computed(() => {
  const list = c.value?.files || []
  if (folderFilter.value === '全部') return list
  if (folderFilter.value === '未归类') return list.filter((f) => f.preview && !f.folder)
  return list.filter((f) => f.preview && f.folder === folderFilter.value)
})
const ocrSourceLabel = (s?: string) =>
  s === 'ai-vision'
    ? 'AI 视觉识别'
    : s === 'external-ocr'
      ? '企业 OCR'
      : s === 'tesseract'
        ? '离线 OCR'
        : s === 'pdf-text'
          ? 'PDF 文本'
          : s === 'docx-xml'
            ? 'Word 文本'
            : s === 'xlsx-cells'
              ? '表格文本'
              : s === 'ai-draft'
                ? 'AI 草稿'
                : '无文本'

// 智能助手状态
const aiLoading = ref(false)
const draftLoading = ref(false)
const exportLoading = ref(false)
const analysis = ref<any>(null)
const draftForm = ref({
  docType: '民事起诉状',
  stance: '原告/申请人方',
  requirements: '',
  fileIds: [] as string[],
})
const draftResult = ref<any>(null)
const draftContent = ref('')
const draftFilename = ref('')
const draftFolder = ref('起诉与立案')
const draftDocTypes = [
  '民事起诉状',
  '民事答辩状',
  '代理词',
  '庭前质证意见',
  '证据目录与证明目的说明',
  '律师函',
  '自定义文书',
]
async function runAnalyze() {
  aiLoading.value = true
  error.value = ''
  try {
    analysis.value = await analyzeCase()
    notify(analysis.value.mode === 'enterprise-ai' ? '已完成企业 AI 分析' : '已生成本地规则分析简报')
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    aiLoading.value = false
  }
}
async function copyText(text: string, label = '已复制') {
  try {
    await navigator.clipboard.writeText(text)
    notify(label)
  } catch {
    notify('浏览器限制自动复制，请手动选中复制', 4000)
  }
}
function analysisToText(a: any) {
  return [
    `【案情概述】\n${a.summary}`,
    `【争议焦点】\n${a.disputeFocus.map((x: string, i: number) => `${i + 1}. ${x}`).join('\n')}`,
    `【关键节点】\n${a.timeline.map((x: string) => `- ${x}`).join('\n')}`,
    `【证据缺口】\n${a.evidenceGaps.map((x: string) => `- ${x}`).join('\n')}`,
    `【风险提示】\n${a.risks.map((x: string) => `- ${x}`).join('\n')}`,
    `【下一步建议】\n${a.nextActions.map((x: string) => `- ${x}`).join('\n')}`,
  ].join('\n\n')
}
function saveAnalysisToNote() {
  if (!analysis.value) return
  act(
    {
      type: 'note',
      body: analysis.value.summary + '\n风险：' + analysis.value.risks.slice(0, 2).join('；'),
      next: analysis.value.nextActions.slice(0, 2).join('；') || '持续推进案件办理',
    },
    '已写入办理日志',
  )
}
async function runDraft() {
  draftLoading.value = true
  error.value = ''
  try {
    const out = await draftDocument({ ...draftForm.value })
    draftResult.value = out
    draftContent.value = out.content
    draftFilename.value = out.suggestedFilename
    draftFolder.value = out.folder
    notify(out.mode === 'enterprise-ai' ? '已生成文书初稿' : '已生成本地预填模板')
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    draftLoading.value = false
  }
}
async function handleDraftExport(archive: boolean) {
  if (!draftContent.value.trim()) return
  exportLoading.value = true
  error.value = ''
  try {
    await exportDraft({
      title: draftResult.value?.title || `${c.value?.title} · ${draftForm.value.docType}`,
      filename: draftFilename.value || `${today.value}-${draftForm.value.docType}.docx`,
      docType: draftForm.value.docType,
      folder: draftFolder.value,
      content: draftContent.value,
      archive,
      sensitive: true,
    })
    notify(archive ? `已归档至电子卷宗「${draftFolder.value}」` : '已开始下载 Word 草稿', 4000)
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    exportLoading.value = false
  }
}
const timeline = computed(() =>
  c.value?.history.filter((h) =>
    tab.value === '操作记录' ? h.critical : onlyLogs.value ? h.action === '办理日志' : true,
  ),
)
function changeTab(label:string){
  tab.value = label
  target.value = ''
}
function defaultGrantStatus(f: Material) {
  const user =
    readers.value.find((r) => f.grants[r.id] === '申请中' || f.grants[r.id] === '申请下载')?.id ||
    readers.value[0]?.id
  return { user, status: user && f.grants[user] === '申请下载' ? '可下载' : '仅预览' }
}
</script>
<template>
  <template v-if="c">
    <button class="back" @click="go('案件列表')"><ArrowLeft />返回案件列表</button>
    <section class="card overview">
      <div class="row wrap">
        <div class="grow">
          <small>{{ c.number }}　·　{{ role(c) }}</small>
          <h1>{{ c.title }}</h1>
        </div>
        <button class="border" v-if="manage" @click="show('编辑案件', { ...c, type: 'edit' })">
          编辑案件
        </button>
        <button
          class="border"
          v-if="manage"
          @click="show('更新阶段', { type: 'stage', stage: c.stage })"
        >
          更新阶段
        </button>
        <button
          class="primary"
          v-if="manage"
          @click="show('确认结案', { type: 'close', confirm: true })"
        >
          确认结案
        </button>
        <button
          class="border"
          v-if="owner && closed(c)"
          @click="show('重开案件', { type: 'reopen', stage: '等待开庭', reason: '' })"
        >
          重开案件
        </button>
      </div>
      <div class="fields">
        <div>
          <small>办理阶段</small
          ><span class="pill">{{ closed(c) ? '已结案' : '办理中 · ' + c.stage }}</span>
        </div>
        <div><small>负责人</small>{{ name(c.owner) }}</div>
        <div><small>执行人</small>{{ c.members.map(name).join('、') || '暂未指定' }}</div>
        <div><small>办案机构</small>{{ c.agency }}</div>
        <div><small>当事人</small>{{ c.party }}</div>
        <div><small>案由</small>{{ c.cause }}</div>
      </div>
    </section>
    <section class="card">
      <div class="tabs">
        <button
          v-for="l in labels"
          :class="{ chosen: tab === l }"
          @click="changeTab(l)"
        >
          {{ l }}
        </button>
      </div>
      <template v-if="tab === '任务'">
        <div class="bar">
          <h2>
            办理任务
            <small
              >{{ c.tasks.filter((t) => t.state === '已完成').length }} /
              {{ c.tasks.length }} 已完成</small
            >
          </h2>
          <button
            class="primary"
            v-if="manage"
            @click="
              members.length
                ? show('分派任务', {
                    type: 'task',
                    review: true,
                    assignee: members[0].id,
                    plan: today,
                    due: today,
                  })
                : show('编辑案件', { ...c, type: 'edit' })
            "
          >
            <Plus />{{ members.length ? '分派任务' : '添加执行人' }}
          </button>
        </div>
        <div class="block" v-for="t in c.tasks" :id="t.id" :class="{ focus: t.id === target }">
          <div class="row wrap">
            <span class="pill" :class="{ amber: t.state === '待审核', red: t.state === '退回修改' }">{{
              t.state
            }}</span>
            <h3 class="grow">{{ t.title }}</h3>
            <button v-if="!me.reader && (!closed(c) || t.state !== '已完成')" @click="upload(t.id)">
              <Paperclip />{{ closed(c) ? '补交材料' : '添加材料' }}
            </button>
            <button
              v-if="manage && ['待办理', '退回修改'].includes(t.state)"
              @click="
                show('调整任务', {
                  type: 'task_edit',
                  id: t.id,
                  title: t.title,
                  assignee: t.assignee,
                  plan: t.plan,
                  due: t.due,
                  review: t.review,
                })
              "
            >
              调整任务
            </button>
            <button
              v-if="manage && t.state !== '已完成'"
              class="dangerText"
              @click="show('取消任务', { type: 'task_cancel', id: t.id, title: t.title, reason: '' })"
            >
              取消任务
            </button>
            <button
              class="border"
              v-if="t.assignee === me.id && t.state === '待审核'"
              @click="show('撤回提交', { type: 'withdraw', id: t.id, title: t.title })"
            >
              撤回提交
            </button>
            <button
              class="border"
              v-if="t.assignee === me.id && ['待办理', '退回修改'].includes(t.state)"
              @click="
                show(t.review ? '提交审核' : '完成任务', { type: 'submit', id: t.id, result: t.result })
              "
            >
              {{ t.review ? '提交审核' : '完成任务' }}
            </button>
            <template v-if="owner && t.state === '待审核'"
              ><button
                class="border"
                @click="show('退回修改', { type: 'review', id: t.id, pass: false, feedback: '' })"
              >
                退回修改</button
              ><button
                class="primary"
                @click="show('审核通过', { type: 'review', id: t.id, pass: true, feedback: '' })"
              >
                审核通过
              </button></template
            >
          </div>
          <p>
            {{ name(t.assignee) }} 执行　·　{{ t.review ? '需要审核' : '无需审核' }}　·　计划
            {{ t.plan }}　·　<span :class="{ danger: t.due < today && t.state !== '已完成' }"
              >截止 {{ t.due }}</span
            >
          </p>
          <div class="note" v-if="t.result || t.feedback">
            <div v-if="t.result">办理结果　{{ t.result }}</div>
            <div v-if="t.feedback" :class="{ danger: t.state === '退回修改' }">
              <b v-if="t.state === '退回修改'">退回原因　</b>
              <template v-else>{{ t.state === '待审核' ? '上次退回意见' : '审核意见' }}　</template
              >{{ t.feedback }}
            </div>
          </div>
          <button class="link" v-for="f in linked(t.id)" @click="open(c, '电子卷宗', f.id)">
            <FileText />{{ f.name }}
          </button>
        </div>
        <p class="empty" v-if="!c.tasks.length">暂无任务</p>
      </template>
      <template v-if="tab === '日程'">
        <div class="bar">
          <h2>庭期与案件期限</h2>
          <button
            class="primary"
            v-if="manage"
            @click="
              show('登记日程', {
                type: 'event',
                kind: '开庭',
                date: today,
                time: '09:00',
                assignee: c.owner,
              })
            "
          >
            <Plus />登记日程
          </button>
        </div>
        <div
          class="block"
          v-for="e in [...c.events].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))"
          :id="e.id"
          :class="{ focus: target === e.id }"
        >
          <div class="row wrap">
            <span class="slot" :data-kind="e.kind">{{ e.kind }}</span>
            <h3 class="grow">{{ e.title }}</h3>
            <button v-if="!me.reader && (!closed(c) || !e.done)" @click="upload(e.id)">
              <Paperclip />{{ closed(c) ? '补交材料' : '添加材料' }}
            </button>
            <button
              v-if="manage && !e.done"
              class="border"
              @click="show('调整日程', { ...e, type: 'event' })"
            >
              调整日程
            </button>
            <button
              v-if="manage && !e.done"
              class="dangerText"
              @click="show('删除日程', { type: 'event_delete', id: e.id, title: e.title, reason: '' })"
            >
              删除日程
            </button>
            <span class="pill" v-if="e.done">已办结</span
            ><button
              v-if="e.done && !closed(c) && (owner || e.assignee === me.id)"
              @click="show('撤销办结', { type: 'undone', id: e.id, title: e.title, reason: '' })"
            >
              撤销办结
            </button
            ><button
              v-else-if="!e.done && (owner || e.assignee === me.id)"
              class="primary"
              @click="show('确认办结', { type: 'done', id: e.id })"
            >
              确认办结
            </button>
          </div>
          <p>
            {{ e.date }} {{ e.time }}　·　{{ name(e.assignee) }}　·　{{
              e.kind === '开庭' ? '地点' : '依据'
            }}　{{ e.detail }}
          </p>
          <button class="link" v-for="f in linked(e.id)" @click="open(c, '电子卷宗', f.id)">
            <FileText />{{ f.name }}
          </button>
        </div>
        <p class="empty" v-if="!c.events.length">暂无庭期或期限</p>
      </template>
      <template v-if="tab === '联系人'">
        <div class="bar">
          <h2>案件联系人</h2>
          <button v-if="editable" class="primary" @click="show('登记联系人', { type: 'contact' })">
            <Plus />登记联系人
          </button>
        </div>
        <div class="line" v-for="x in c.contacts">
          <Contact />
          <div class="grow">
            <strong>{{ x.name }}</strong
            ><small>{{ x.role }}</small>
          </div>
          {{ x.phone
          }}<button v-if="editable" @click="show('编辑联系人', { ...x, type: 'contact' })">编辑</button
          ><button
            v-if="editable"
            class="dangerText"
            @click="show('删除联系人', { type: 'contact_delete', id: x.id, name: x.name })"
          >
            删除
          </button>
        </div>
        <p class="empty" v-if="!c.contacts.length">尚未登记联系人</p>
      </template>
      <template v-if="tab === '电子卷宗'">
        <div class="bar">
          <h2>
            电子卷宗 <small>{{ filteredFiles.length }} / {{ c.files.length }} 份</small>
          </h2>
          <div class="row wrap tightGap" v-if="editable">
            <button
              class="border"
              @click="show('智能导入', { type: 'smart_import', sensitive: true, results: null })"
            >
              <FolderArchive />智能导入（OCR/压缩包）
            </button>
            <button class="primary" @click="upload()"><Upload />上传材料</button>
          </div>
        </div>
        <div class="folderBar" v-if="folderStats.length > 2">
          <button
            v-for="fs in folderStats"
            :key="fs.label"
            class="folderChip"
            :class="{ active: folderFilter === fs.label }"
            @click="folderFilter = fs.label"
          >
            {{ fs.label }} <span>{{ fs.count }}</span>
          </button>
        </div>
        <div v-for="f in filteredFiles" class="block" :id="f.id" :class="{ focus: target === f.id }">
          <div class="row wrap">
            <component :is="f.sensitive ? LockKeyhole : FileText" />
            <h3 class="grow">{{ f.name }}</h3>
            <span class="pill grey" v-if="f.preview && f.folder">{{ f.folder }}</span
            ><span class="pill" v-if="f.preview && f.docType">{{ f.docType }}</span
            ><span class="pill amber" v-if="f.sensitive && f.preview">敏感</span
            ><span class="pill red" v-if="f.preview && f.previewOk === false">预览未生成</span
            ><span v-if="f.status" class="pill">{{ f.status }}</span>
            <button class="border" v-if="f.preview" @click="preview(f)">在线预览</button>
            <button class="border" v-if="f.download" @click="downloadFile(f)">
              <Download />下载原件
            </button>
            <button
              v-if="f.preview && !f.download && f.status !== '申请下载'"
              class="border"
              @click="act({ type: 'request', id: f.id }, '已提交原件申请')"
            >
              申请原件权限
            </button>
            <button
              v-if="!f.preview && f.status !== '申请中'"
              class="primary"
              @click="act({ type: 'request', id: f.id }, '已提交申请')"
            >
              申请查看
            </button>
          </div>
          <p v-if="f.preview">
            {{ name(f.by) }} 上传　·　{{ stamp(f.at) }}　{{ f.sensitive ? f.tag : ''
            }}<template v-if="f.ocrSource && f.ocrSource !== 'none'">
              　·　{{ ocrSourceLabel(f.ocrSource) }}</template
            ><template v-if="f.originalName && f.originalName !== f.name">
              　·　原名：{{ f.originalName }}</template
            >
          </p>
          <div v-if="f.preview && f.ocrText" class="ocrBox">
            <button class="ocrToggle" @click="expandedOcr[f.id] = !expandedOcr[f.id]">
              {{ expandedOcr[f.id] ? '收起识别文本' : '查看识别文本摘要' }}
            </button>
            <pre v-if="expandedOcr[f.id]" class="ocrText">{{ f.ocrText }}</pre>
          </div>
          <div class="row wrap" v-if="!me.reader">
            <button
              v-if="editable"
              @click="
                show('重命名与归类', {
                  type: 'file_meta',
                  id: f.id,
                  name: f.name,
                  folder: f.folder || '',
                  docType: f.docType || '',
                })
              "
            >
              <FileEdit />重命名/改目录
            </button>
            <button
              v-if="editable || hasOpenWork"
              @click="show('关联事项', { type: 'link', id: f.id, links: f.links })"
            >
              <Link2 />关联事项
            </button>
            <button
              v-if="owner"
              @click="show('调整分类', { type: 'classify', id: f.id, sensitive: !f.sensitive })"
            >
              转为{{ f.sensitive ? '普通' : '敏感' }}
            </button>
            <button
              v-if="owner && f.sensitive"
              class="border"
              @click="
                show('材料授权', {
                  type: 'grant',
                  id: f.id,
                  ...defaultGrantStatus(f),
                })
              "
            >
              材料授权 {{ pendingCount(f) ? '(' + pendingCount(f) + ' 待处理)' : '' }}
            </button>
            <button
              v-if="editable && (owner || f.by === me.id)"
              class="dangerText"
              @click="show('删除材料', { type: 'file_delete', id: f.id, name: f.name, reason: '' })"
            >
              删除材料
            </button>
          </div>
          <button
            class="link"
            v-for="x in links.filter((x) => f.links.includes(x.id))"
            @click="open(c, x.tab, x.id)"
          >
            {{ x.tab }} · {{ x.title.slice(0, 35) }}
          </button>
        </div>
        <p class="empty" v-if="!filteredFiles.length">
          {{ c.files.length ? '该分类下暂无材料' : '暂无电子材料' }}
        </p>
      </template>
      <template v-if="tab === '智能助手' && !me.reader">
        <div class="bar">
          <h2><Sparkles /> 智能案情分析与辅助起草</h2>
          <span class="pill" :class="{ amber: !integrations?.ai.configured }">
            {{
              integrations?.ai.configured
                ? '企业 AI 已接入 · ' + integrations.ai.model
                : '本地规则兜底（未配置企业 AI API）'
            }}
          </span>
        </div>
        <div class="block aiSection">
          <div class="row wrap">
            <div class="grow">
              <h3>案件智能分析</h3>
              <p>基于本案结构化信息、办理记录与卷宗 OCR 摘要，梳理争议焦点、证据缺口与风险。</p>
            </div>
            <button class="primary" :disabled="aiLoading" @click="runAnalyze">
              <Sparkles />{{ aiLoading ? '正在分析…' : '一键分析案件' }}
            </button>
          </div>
          <div v-if="analysis" class="aiResult">
            <div class="row wrap tightGap aiMeta">
              <small>{{ analysis.model }} · {{ stamp(analysis.generatedAt) }}</small>
              <button class="border" @click="copyText(analysisToText(analysis), '已复制分析报告')">
                <Copy />复制报告
              </button>
              <button class="border" v-if="!closed(c)" @click="saveAnalysisToNote">
                写入办理日志
              </button>
            </div>
            <div class="aiCard">
              <strong>案情概述</strong>
              <p>{{ analysis.summary }}</p>
            </div>
            <div class="aiGrid">
              <div class="aiCard">
                <strong>争议焦点</strong>
                <ul>
                  <li v-for="x in analysis.disputeFocus">{{ x }}</li>
                </ul>
              </div>
              <div class="aiCard">
                <strong>关键节点</strong>
                <ul>
                  <li v-for="x in analysis.timeline">{{ x }}</li>
                </ul>
              </div>
              <div class="aiCard">
                <strong>证据缺口</strong>
                <ul>
                  <li v-for="x in analysis.evidenceGaps">{{ x }}</li>
                </ul>
              </div>
              <div class="aiCard">
                <strong>风险与下一步</strong>
                <ul>
                  <li v-for="x in analysis.risks">{{ x }}</li>
                  <li v-for="x in analysis.nextActions"><b>建议：</b>{{ x }}</li>
                </ul>
              </div>
            </div>
          </div>
        </div>
        <div class="block aiSection">
          <h3>AI 辅助文书起草</h3>
          <p>选择文书类型与立场后生成初稿，可直接在线修改、下载 Word（.docx）或一键归档进电子卷宗。</p>
          <div class="draftControls">
            <div class="pair">
              <label
                >文书类型<select v-model="draftForm.docType">
                  <option v-for="dt in draftDocTypes">{{ dt }}</option>
                </select></label
              >
              <label
                >我方立场<input v-model="draftForm.stance" placeholder="如 原告/申请人方"
              /></label>
            </div>
            <label
              >补充事实、诉请要点或重点说明（选填）<textarea
                v-model="draftForm.requirements"
                placeholder="例如：要求支付拖欠款项本金及逾期利息，重点引用交付确认单。"
              ></textarea>
            </label>
            <fieldset v-if="c.files.length">
              <legend>重点参考卷宗（不勾选则自动引用全部可见材料）</legend>
              <div class="chipChecks">
                <label class="choice" v-for="f in c.files.filter((x) => x.preview)" :key="f.id">
                  <input type="checkbox" v-model="draftForm.fileIds" :value="f.id" />{{ f.name }}
                </label>
              </div>
            </fieldset>
            <div class="row wrap">
              <button class="primary" :disabled="draftLoading" @click="runDraft">
                <Sparkles />{{ draftLoading ? '正在起草…' : '生成文书初稿' }}
              </button>
            </div>
          </div>
          <div v-if="draftResult" class="aiResult">
            <div class="pair">
              <label>归档文件名<input v-model="draftFilename" /></label>
              <label
                >归档文件夹<select v-model="draftFolder">
                  <option v-for="fld in materialFolders">{{ fld }}</option>
                </select></label
              >
            </div>
            <textarea class="draftEditor" v-model="draftContent" rows="14"></textarea>
            <div class="row wrap tightGap">
              <button class="border" @click="copyText(draftContent, '已复制文书全文')">
                <Copy />复制全文
              </button>
              <button class="border" :disabled="exportLoading" @click="handleDraftExport(false)">
                <Download />下载 Word
              </button>
              <button
                class="primary"
                v-if="!closed(c)"
                :disabled="exportLoading"
                @click="handleDraftExport(true)"
              >
                <FolderArchive />归档至电子卷宗
              </button>
            </div>
          </div>
        </div>
      </template>
      <template v-if="tab === '办理记录' || tab === '操作记录'">
        <div class="bar">
          <h2>{{ tab === '办理记录' ? '案件时间线' : '关键操作记录' }}</h2>
          <div class="row wrap" v-if="tab === '办理记录'">
            <button
              class="border logToggle"
              :class="{ chosenLog: onlyLogs }"
              :aria-pressed="onlyLogs"
              @click="onlyLogs = !onlyLogs"
            >
              仅看办理日志
            </button>
            <button v-if="editable" class="primary" @click="show('添加办理日志', { type: 'note' })">
              <Plus />添加办理日志
            </button>
          </div>
        </div>
        <div class="timeline">
          <div
            class="record"
            v-for="h in timeline"
            :id="h.action === '办理日志' ? h.target : h.id"
            :class="{ focus: target && target === h.target }"
          >
            <div class="row wrap">
              <b>{{ h.action }}</b
              ><span>{{ name(h.by) }}</span
              ><small>{{ new Date(h.at).toLocaleString('zh-CN') }}</small>
              <button v-if="h.action === '办理日志' && editable" @click="upload(h.target)">
                <Paperclip />添加材料
              </button>
            </div>
            <p>{{ h.detail }}</p>
            <button
              class="link"
              v-for="f in c.files.filter((f) => f.id === h.target || f.links.includes(h.target))"
              @click="open(c, '电子卷宗', f.id)"
            >
              <FileText />{{ f.name }}
            </button>
          </div>
        </div>
      </template>
    </section>
  </template>
</template>
