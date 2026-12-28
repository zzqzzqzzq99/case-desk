<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { X, Minus, Plus } from 'lucide-vue-next'
import { stages, materialFolders } from '../shared/types'
import {
  form as f,
  modal,
  act,
  staff,
  current as c,
  error,
  readers,
  links,
  pending,
  path,
  me,
  closed,
  refresh,
  notify,
  desk,
  changePassword,
  createUser,
  manageUser,
  smartImport,
} from './desk'
const box = ref<HTMLDialogElement>(),
  file = ref<File>(),
  batchFiles = ref<File[]>([]),
  importing = ref(false)
const grant = computed(() => c.value?.files.find((x) => x.id === f.value.id))
const openLinkIds = computed(() => {
  if (!c.value) return new Set<string>()
  return new Set([
    ...c.value.tasks.filter((t) => t.state !== '已完成').map((t) => t.id),
    ...c.value.events.filter((e) => !e.done).map((e) => e.id),
  ])
})
const selectableLinks = computed(() =>
  c.value && closed(c.value) ? links.value.filter((x) => openLinkIds.value.has(x.id)) : links.value,
)
const closeSummary = computed(() => {
  if (!c.value) return { tasks: 0, pending: 0, events: 0, reqs: 0 }
  return {
    tasks: c.value.tasks.filter((t) => t.state !== '已完成').length,
    pending: c.value.tasks.filter((t) => t.state === '待审核').length,
    events: c.value.events.filter((e) => !e.done).length,
    reqs: c.value.files.reduce(
      (sum, m) =>
        sum + Object.values(m.grants).filter((g) => g === '申请中' || g === '申请下载').length,
      0,
    ),
  }
})
const isHandingOver = computed(
  () => f.value.type === 'edit' && !!c.value && f.value.owner !== c.value.owner,
)
const willRemoveSelf = computed(
  () => isHandingOver.value && !!c.value && !f.value.members.includes(c.value.owner),
)
onMounted(() => box.value?.showModal())
function close() {
  if (!pending.value) {
    modal.value = ''
    error.value = ''
  }
}
function onOwnerChange() {
  const prevOwner = c.value?.owner
  f.value.members = f.value.members.filter((id: string) => id !== f.value.owner)
  if (f.value.type === 'edit' && prevOwner && f.value.owner !== prevOwner) {
    if (!f.value.members.includes(prevOwner)) f.value.members.push(prevOwner)
  }
}
async function switchSheet(event: Event) {
  const nextIndex = Number((event.target as HTMLSelectElement).value)
  const targetFile = f.value.file
  const resp = await fetch(path(targetFile) + 'preview')
  if (resp.status === 401) {
    desk.value = undefined
    modal.value = ''
    return
  }
  if (!resp.ok) {
    modal.value = ''
    await refresh().catch(() => {})
    notify(
      resp.status === 403 || resp.status === 404
        ? '该材料的预览权限已被撤销或变更，已关闭预览'
        : '暂时无法读取工作表，请稍后重试',
      4500,
    )
    return
  }
  const latest = await resp.json()
  f.value.view = latest
  f.value.sheet = Math.min(nextIndex, Math.max(0, (latest.sheets?.length || 1) - 1))
}
function save() {
  const a = f.value
  if (a.type === 'password') {
    changePassword(a.currentPassword, a.newPassword)
    return
  }
  if (a.type === 'user_create') {
    createUser({ id: a.id, name: a.name, role: a.role, password: a.password })
    return
  }
  if (a.type === 'user_reset') {
    manageUser(a.userId, { action: 'reset', password: a.password }, '已重置该成员密码并清空旧会话')
    return
  }
  if (a.type === 'smart_import') {
    if (a.results) {
      close()
      return
    }
    if (!batchFiles.value.length || !a.confirm) {
      error.value = '请选择压缩包或文件并确认分类'
      return
    }
    importing.value = true
    error.value = ''
    const data = new FormData()
    data.append('sensitive', String(a.sensitive))
    for (const item of batchFiles.value) data.append('files', item, item.name)
    smartImport(data)
      .then((res) => {
        a.results = res
        notify(`已智能导入 ${res.imported.length} 份材料`, 4500)
      })
      .catch((e) => {
        error.value = (e as Error).message
      })
      .finally(() => {
        importing.value = false
      })
    return
  }
  if (a.type === 'upload') {
    if (!file.value || !a.confirm) {
      error.value = '请选择文件并确认分类'
      return
    }
    if (c.value && closed(c.value) && !a.links.length) {
      error.value = '已结案案件需关联至少一项未完任务或未办日程'
      return
    }
    const data = new FormData()
    data.append('name', file.value.name)
    data.append('file', file.value)
    data.append('sensitive', String(a.sensitive))
    data.append('links', JSON.stringify(a.links))
    act(data, '已上传材料')
  } else if (a.type === 'link' && c.value && closed(c.value) && !a.links.length) {
    error.value = '已结案案件需关联至少一项未完任务或未办日程'
  } else if (a.type === 'edit' || a.type === 'create') {
    const { type, owner, title, number, members, cause, party, agency } = a
    act({ type, owner, title, number, members, cause, party, agency })
  } else act({ ...a })
}
function changeFile(event:Event){
  file.value=(event.target as HTMLInputElement).files?.[0]
  f.value.confirm=false
}
function changeBatchFiles(event: Event) {
  batchFiles.value = Array.from((event.target as HTMLInputElement).files || [])
  f.value.confirm = false
}
</script>
<template>
  <dialog ref="box" @cancel.prevent="close" :class="{ viewer: modal === '在线预览' }">
    <div class="bar">
      <h2>
        {{ modal }} <small v-if="f.file">{{ f.file.name }}</small>
      </h2>
      <button aria-label="关闭" @click="close"><X /></button>
    </div>
    <template v-if="f.view">
      <div class="row pad" v-if="f.view.sheets">
        <select aria-label="切换工作表" :value="f.sheet" @change="switchSheet">
          <option v-for="(s, i) in f.view.sheets" :value="i">{{ s.name }}</option></select
        ><span>工作表 {{ f.sheet + 1 }} / {{ f.view.sheets.length }}</span>
      </div>
      <div class="row pad" v-else>
        <button @click="f.zoom = Math.max(50, f.zoom - 25)" aria-label="缩小"><Minus /></button
        >{{ f.zoom }}%<button @click="f.zoom = Math.min(300, f.zoom + 25)" aria-label="放大">
          <Plus /></button
        >共 {{ f.view.pages }} 页
      </div>
      <div class="paper">
        <table v-if="f.view.sheets">
          <tbody>
            <tr v-for="r in f.view.sheets[f.sheet].rows">
              <td v-for="v in r">{{ v }}</td>
            </tr>
          </tbody>
        </table>
        <img
          v-else
          v-for="i in f.view.pages"
          :src="path(f.file) + i"
          :style="{ width: f.zoom + '%' }"
          :alt="'第 ' + i + ' 页'"
        />
      </div>
    </template>
    <form v-else @submit.prevent="save">
      <div class="form">
        <template v-if="['create', 'edit'].includes(f.type)">
          <label
            >案件名称<input
              v-model.trim="f.title"
              required
              maxlength="160"
              placeholder="当事人及纠纷名称"
          /></label>
          <div class="pair">
            <label>案号<input v-model.trim="f.number" required maxlength="160" /></label
            ><label>案由<input v-model.trim="f.cause" required maxlength="160" /></label>
          </div>
          <label>当事人<input v-model.trim="f.party" required maxlength="160" /></label>
          <label>办案机构<input v-model.trim="f.agency" required maxlength="160" /></label>
          <label
            >负责人<select v-model="f.owner" required @change="onOwnerChange">
              <option v-for="u in staff" :value="u.id">{{ u.name }}</option>
            </select></label
          >
          <fieldset>
            <legend>执行人（可多选）</legend>
            <label class="choice" v-for="u in staff.filter((u) => u.id !== f.owner)"
              ><input type="checkbox" v-model="f.members" :value="u.id" />{{ u.name }}</label
            >
          </fieldset>
          <p v-if="f.type === 'create' && f.owner !== me.id">请将自己加入本案执行人。</p>
          <div v-if="willRemoveSelf" class="alert">
            注意：你未将自己保留为执行人，保存交接后将立即失去本案查看与操作权限。
          </div>
          <p v-else-if="isHandingOver">
            交接后，你将转为本案执行人，案件管理与材料授权职责将移交新负责人。
          </p>
        </template>
        <label v-if="f.type === 'stage'"
          >当前阶段<select v-model="f.stage">
            <option v-for="s in stages.slice(0, -1)">{{ s }}</option>
          </select></label
        >
        <template v-if="f.type === 'close'">
          <p>
            确认将「{{ c?.title }}」（{{ c?.number }}）标记为已结案？结案后将停止新增事项和编辑案情；已有未完任务和期限仍可继续办理、审核并补交关联材料，材料权限仍可维护。
          </p>
          <div
            v-if="closeSummary.tasks || closeSummary.events || closeSummary.reqs"
            class="alert"
          >
            当前仍有：
            <template v-if="closeSummary.tasks">
              {{ closeSummary.tasks }} 项未完任务<template v-if="closeSummary.pending"
                >（含 {{ closeSummary.pending }} 项待审核）</template
              >
            </template>
            <template v-if="closeSummary.events">
              {{ closeSummary.tasks ? '、' : '' }}{{ closeSummary.events }} 项未办日程/期限
            </template>
            <template v-if="closeSummary.reqs">
              {{ closeSummary.tasks || closeSummary.events ? '、' : '' }}{{ closeSummary.reqs }}
              项待处理材料申请
            </template>
          </div>
        </template>
        <p v-if="f.type === 'done'">请确认这项工作已经实际办结。确认后将停止对应的提醒。</p>
        <template v-if="f.type === 'contact'">
          <label>姓名<input v-model="f.name" required /></label
          ><label>身份或单位<input v-model="f.role" required /></label
          ><label>联系方式<input v-model="f.phone" required /></label>
          <p>登记联系人不会授予登录或案件查看权限。</p>
        </template>
        <template v-if="f.type === 'task' || f.type === 'task_edit'">
          <label>任务名称<input v-model="f.title" required /></label>
          <label
            >执行人<select v-model="f.assignee" required>
              <option v-for="u in staff.filter((u) => c?.members.includes(u.id))" :value="u.id">
                {{ u.name }}
              </option>
            </select></label
          >
          <div class="pair">
            <label>计划日<input type="date" required v-model="f.plan" /></label
            ><label>截止日<input type="date" required v-model="f.due" :min="f.plan" /></label>
          </div>
          <label class="choice"><input type="checkbox" v-model="f.review" />完成前需要我审核</label>
        </template>
        <template v-if="f.type === 'reopen'">
          <p>重开「{{ c?.title }}」（{{ c?.number }}）后将恢复新建任务、登记日程与编辑案情。</p>
          <label
            >恢复至阶段<select v-model="f.stage">
              <option v-for="s in stages.slice(0, -1)">{{ s }}</option>
            </select></label
          >
          <label>重开原因<textarea required v-model="f.reason" maxlength="2000"></textarea></label>
        </template>
        <template v-if="f.type === 'task_cancel'">
          <p>确认取消任务「{{ f.title }}」？取消后将解除相关材料关联，操作记录会永久留痕。</p>
          <label>取消原因<textarea required v-model="f.reason" maxlength="2000"></textarea></label>
        </template>
        <p v-if="f.type === 'withdraw'">
          确认撤回「{{ f.title }}」的待审核提交？撤回后任务将恢复为「待办理」，负责人不再收到审核提醒。
        </p>
        <template v-if="f.type === 'undone'">
          <p>确认撤销「{{ f.title }}」的已办结状态？撤销后将恢复为未办结并重新按日期触发提醒。</p>
          <label>撤销原因<textarea required v-model="f.reason" maxlength="2000"></textarea></label>
        </template>
        <template v-if="f.type === 'event_delete'">
          <p>确认删除未办日程「{{ f.title }}」？删除后将解除相关材料关联，操作记录会永久留痕。</p>
          <label>删除原因<textarea required v-model="f.reason" maxlength="2000"></textarea></label>
        </template>
        <p v-if="f.type === 'contact_delete'">
          确认删除联系人「{{ f.name }}」？操作将记入时间线留痕。
        </p>
        <template v-if="f.type === 'file_delete'">
          <div class="alert">
            确认删除材料「{{ f.name }}」？删除后原件与预览副本将从服务器磁盘清理且无法恢复，操作记录仅留存材料编号与原因。
          </div>
          <label>删除原因<textarea required v-model="f.reason" maxlength="2000"></textarea></label>
        </template>
        <template v-if="f.type === 'password'">
          <label
            >当前密码<input type="password" required autocomplete="current-password" v-model="f.currentPassword"
          /></label>
          <label
            >新密码（至少 12 位）<input
              type="password"
              required
              minlength="12"
              maxlength="256"
              autocomplete="new-password"
              v-model="f.newPassword"
          /></label>
          <p>修改后其他设备的登录会话将自动失效。</p>
        </template>
        <template v-if="f.type === 'user_create'">
          <div class="pair">
            <label
              >登录账号<input
                v-model.trim="f.id"
                required
                pattern="[a-z][a-z0-9_-]{1,31}"
                placeholder="如 wang01"
            /></label>
            <label>姓名<input v-model.trim="f.name" required maxlength="40" /></label>
          </div>
          <label
            >角色<select v-model="f.role">
              <option value="worker">案件经办人（按案分工）</option>
              <option value="reader">上层阅览者（全局只读+申请材料）</option>
              <option value="admin">管理员（经办人+成员与备份管理）</option>
            </select></label
          >
          <label
            >初始密码（至少 12 位）<input
              type="password"
              required
              minlength="12"
              maxlength="256"
              v-model="f.password"
          /></label>
        </template>
        <template v-if="f.type === 'user_reset'">
          <p>为成员「{{ f.userName }}」（{{ f.userId }}）设置新密码，重置后其现有登录会话将立即失效。</p>
          <label
            >新密码（至少 12 位）<input
              type="password"
              required
              minlength="12"
              maxlength="256"
              v-model="f.password"
          /></label>
        </template>
        <label v-if="f.type === 'submit'"
          >办理结果<textarea required v-model="f.result" maxlength="2000"></textarea>
        </label>
        <label v-if="f.type === 'review'"
          >{{ f.pass ? '审核意见（选填）' : '退回原因'
          }}<textarea :required="!f.pass" v-model="f.feedback"></textarea>
        </label>
        <template v-if="f.type === 'event'">
          <label
            >日程类型<select v-model="f.kind" :disabled="!!f.id" @change="f.detail = ''">
              <option>开庭</option>
              <option>案件期限</option>
            </select></label
          >
          <label>事项名称<input v-model="f.title" required /></label>
          <div class="pair">
            <label>日期<input type="date" required v-model="f.date" /></label
            ><label>时间<input type="time" :required="f.kind === '开庭'" v-model="f.time" /></label>
          </div>
          <label
            >{{ f.kind === '开庭' ? '开庭地点' : '期限依据' }}<input v-model="f.detail" required
          /></label>
          <label
            >经办人<select v-model="f.assignee" required>
              <option
                v-for="u in staff.filter((u) => u.id === c?.owner || c?.members.includes(u.id))"
                :value="u.id"
              >
                {{ u.name }}
              </option>
            </select></label
          >
        </template>
        <template v-if="f.type === 'note'"
          ><label>沟通与办理结果<textarea v-model="f.body" required></textarea></label
          ><label>下一步安排<textarea v-model="f.next" required></textarea></label
        ></template>
        <template v-if="f.type === 'smart_import'">
          <template v-if="!f.results">
            <label
              >选择压缩包（.zip）或多个文件<input
                type="file"
                multiple
                required
                accept=".zip,.pdf,.jpg,.jpeg,.png,.gif,.webp,.tif,.tiff,.doc,.docx,.xls,.xlsx"
                @change="changeBatchFiles"
            /></label>
            <small
              >自动解包 ZIP（兼容 Windows 中文编码），对图片型/乱码 PDF 自动 OCR 识别，按「日期-案号-文书类型」重命名并归类到标准文件夹。单包最多 50 份文件、总大小不超过 100 MB。</small
            >
            <fieldset>
              <legend>默认材料分类</legend>
              <label class="choice"
                ><input
                  type="radio"
                  :value="true"
                  v-model="f.sensitive"
                  @change="f.confirm = false"
                />敏感</label
              ><label class="choice"
                ><input
                  type="radio"
                  :value="false"
                  v-model="f.sensitive"
                  @change="f.confirm = false"
                />普通</label
              >
            </fieldset>
            <label class="choice"
              ><input type="checkbox" v-model="f.confirm" required />确认本批导入文件均标为{{
                f.sensitive ? '敏感' : '普通'
              }}材料</label
            >
          </template>
          <template v-else>
            <p>已完成智能导入 {{ f.results.imported.length }} 份材料：</p>
            <div class="importTableWrap">
              <table class="importTable">
                <thead>
                  <tr>
                    <td>原文件名</td>
                    <td>重命名后</td>
                    <td>归类目录</td>
                    <td>识别方式</td>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="row in f.results.imported" :key="row.fileId">
                    <td>{{ row.originalName }}</td>
                    <td>{{ row.newName }}</td>
                    <td>{{ row.folder }}</td>
                    <td>{{ row.ocrSource }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div v-if="f.results.skipped?.length" class="alert">
              已跳过 {{ f.results.skipped.length }} 项：{{
                f.results.skipped.map((x: any) => x.name + '（' + x.reason + '）').join('；')
              }}
            </div>
          </template>
        </template>
        <template v-if="f.type === 'file_meta'">
          <label>文件名<input v-model.trim="f.name" required maxlength="160" /></label>
          <label
            >归类文件夹<select v-model="f.folder">
              <option value="">未归类</option>
              <option v-for="fld in materialFolders">{{ fld }}</option>
            </select></label
          >
          <label>文书类型（选填）<input v-model.trim="f.docType" maxlength="40" /></label>
        </template>
        <template v-if="f.type === 'upload'">
          <label
            >选择文件<input
              type="file"
              required
              accept=".pdf,.jpg,.jpeg,.png,.gif,.webp,.tif,.tiff,.doc,.docx,.xls,.xlsx"
              @change="changeFile"
          /></label>
          <small>支持 PDF、图片、Word 和 Excel，单份不超过 25 MB。</small>
          <fieldset>
            <legend>材料分类</legend>
            <label class="choice"
              ><input
                type="radio"
                :value="true"
                v-model="f.sensitive"
                @change="f.confirm = false"
              />敏感</label
            ><label class="choice"
              ><input
                type="radio"
                :value="false"
                v-model="f.sensitive"
                @change="f.confirm = false"
              />普通</label
            >
          </fieldset>
          <label class="choice"
            ><input type="checkbox" v-model="f.confirm" required />确认将该文件标为{{
              f.sensitive ? '敏感' : '普通'
            }}材料</label
          >
        </template>
        <fieldset v-if="['upload', 'link'].includes(f.type)">
          <legend>{{ c && closed(c) ? '关联未完事项（必选）' : '关联事项（可多选）' }}</legend>
          <p v-if="!selectableLinks.length">
            {{ c && closed(c) ? '暂无未完任务或未办日程可关联' : '暂无可关联的任务、日程或日志' }}
          </p>
          <label class="choice stack" v-for="x in selectableLinks"
            ><input type="checkbox" v-model="f.links" :value="x.id" />{{ x.tab }} ·
            {{ x.title.slice(0, 45) }}</label
          >
        </fieldset>
        <p v-if="f.type === 'classify'">
          {{
            f.sensitive
              ? '转为敏感材料后，阅览者的旧链接将失效。此前已下载的副本无法收回。'
              : '转为普通材料后，所有阅览者均能查看并下载原件。'
          }}分类变更会清除原有授权。
        </p>
        <template v-if="f.type === 'grant'">
          <b>{{ grant?.name }}</b>
          <label
            >上层阅览者<select
              v-model="f.user"
              required
              @change="f.status = grant?.grants[f.user] === '申请下载' ? '可下载' : '仅预览'"
            >
              <option v-for="r in readers" :value="r.id">
                {{ r.name }} · {{ grant?.grants[r.id] || '未授权' }}
              </option>
            </select></label
          >
          <fieldset>
            <legend>仅针对这份材料</legend>
            <label
              class="choice stack"
              v-for="(text, k) in {
                仅预览: '允许在线预览',
                可下载: '允许在线预览并下载原件',
                已拒绝: '拒绝申请',
                撤销: '撤销授权',
              }"
              ><input type="radio" :value="k" v-model="f.status" />{{ text }}</label
            >
          </fieldset>
          <p>仅允许预览时，系统不会提供原文件。已保存的副本和截图无法收回。</p>
        </template>
        <div class="alert" v-if="error">{{ error }}</div>
      </div>
      <footer>
        <button class="border" type="button" @click="close" :disabled="pending || importing">
          {{ f.results ? '完成' : '取消' }}</button
        ><button class="primary" v-if="!f.results" :disabled="pending || importing">
          {{
            importing
              ? '正在解包与 OCR 归类…'
              : pending
                ? f.type === 'upload'
                  ? '正在生成预览…'
                  : '正在处理…'
                : f.type === 'smart_import'
                  ? '开始智能导入'
                  : [
                        'close',
                        'submit',
                        'review',
                        'done',
                        'reopen',
                        'task_cancel',
                        'withdraw',
                        'undone',
                        'event_delete',
                        'contact_delete',
                        'file_delete',
                      ].includes(f.type)
                    ? modal
                    : '确认保存'
          }}
        </button>
      </footer>
    </form>
  </dialog>
</template>
