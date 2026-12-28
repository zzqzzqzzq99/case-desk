<script setup lang="ts">
import { ref, onMounted } from 'vue'
import {
  Scale,
  LayoutGrid,
  FolderOpen,
  CalendarDays,
  ClipboardList,
  LogOut,
  Bell,
  Plus,
  Menu,
  ArrowRight,
  ChevronRight,
  PanelsTopLeft,
  Settings,
} from 'lucide-vue-next'
import {
  boot,
  me,
  page,
  mobile,
  desk,
  notices,
  go,
  login,
  logout,
  pending,
  modal,
  error,
  demo,
  toast,
  init,
  newCase,
} from './desk'
import Workspace from './Workspace.vue'
import Detail from './Detail.vue'
import Dialog from './Dialog.vue'
const id = ref(''),
  pass = ref('')
const nav = [
  { label: '工作台', icon: LayoutGrid },
  { label: '案件列表', icon: FolderOpen },
  { label: '任务中心', icon: ClipboardList },
  { label: '团队日历', icon: CalendarDays },
  { label: '站内提醒', icon: Bell },
  { label: '团队与设置', icon: Settings },
]
const examples = [
  ['lin', '林知夏'],
  ['zhou', '周明远'],
  ['chen', '陈景和'],
  ['shen', '沈清和'],
  ['xu', '许文静'],
]
onMounted(() => {
  init()
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !pending.value) {
      modal.value = ''
      mobile.value = false
      error.value = ''
    }
  })
})
</script>
<template>
  <div v-if="boot" class="center">正在打开工作台…</div>
  <div v-else-if="!desk" class="entry">
    <section class="art">
      <div class="brand"><Scale />案件管理系统</div>
      <div class="slogan">
        <small>CASE MANAGEMENT</small>
        <h1>案有序，事有期。</h1>
        <p>从建档到结案，让每一次交接都有迹可循。</p>
      </div>
      <svg viewBox="0 0 800 580" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="sun" x2="0" y2="1">
            <stop stop-color="#f5dcac" />
            <stop offset="1" stop-color="#d7a76b" />
          </linearGradient>
          <g id="col" stroke="#bfd6c8" stroke-width="1.5" fill="#124749">
            <path
              d="M0 0H60V9H0ZM6 9H54L50 22H10ZM11 22H49V220H11ZM9 220H51L57 232H3ZM0 232H60V242H0Z"
            />
            <path v-for="i in 6" :key="i" :d="'M' + (10 + i * 5.6) + ' 25v190'" />
          </g>
        </defs>
        <circle cx="540" cy="234" r="157" fill="url(#sun)" />
        <g fill="none" stroke="#8db3a6" opacity=".5">
          <circle cx="540" cy="234" r="180" />
          <circle cx="540" cy="234" r="187" />
          <path
            v-for="i in 24"
            :key="i"
            :d="
              'M-10 ' +
              (240 + i * 7) +
              'Q120 ' +
              (110 + i * 9) +
              ' 300 ' +
              (226 + i * 6) +
              'T840 ' +
              (100 + i * 11)
            "
          />
        </g>
        <g transform="translate(-78 162)" stroke="#b7d4c6" stroke-width="2" fill="#113b40">
          <path
            d="M0 120L332 0L664 120V129H0ZM40 112L332 10L624 112ZM24 130H640V159H24ZM12 160H652V169H12Z"
          />
          <path v-for="i in 46" :d="'M' + (19 + i * 13) + ' 135v19'" stroke-width="5" />
          <circle cx="332" cy="72" r="26" />
          <path d="M318 78l14-23 14 23z" />
          <use href="#col" v-for="i in 7" :x="45 + (i - 1) * 86" y="170" />
        </g>
        <g fill="none" stroke="#91b3a8" stroke-width="1">
          <path
            v-for="i in 45"
            :d="
              'M-50 ' +
              (430 + i * 6) +
              'Q240 ' +
              (390 + i * 8) +
              ' 430 ' +
              (500 + i * 4) +
              'T830 ' +
              (326 + i * 6)
            "
          />
        </g>
      </svg>
    </section>
    <form class="login" @submit.prevent="login(id, pass)">
      <div class="brand"><Scale />案件管理系统</div>
      <h1>登录工作台</h1>
      <p>使用团队账号查看案件与办理安排</p>
      <label>账号<input required autocomplete="username" v-model="id" placeholder="请输入账号" /></label>
      <label
        >密码<input
          required
          type="password"
          autocomplete="current-password"
          v-model="pass"
          placeholder="请输入密码"
      /></label>
      <p class="danger" v-if="error">{{ error }}</p>
      <button class="primary" :disabled="pending">登录 <ArrowRight /></button>
      <template v-if="demo"
        ><div class="divide">本地体验 · 仅限模拟数据</div>
        <div class="quick">
          <button
            type="button"
            v-for="([key, n], i) in examples"
            @click="login(key, 'demo2026')"
            :disabled="pending"
          >
            <b>{{ n }}</b
            ><small>{{ i < 3 ? '经办人' : '阅览者' }}</small>
          </button>
        </div></template
      >
    </form>
  </div>
  <template v-else>
    <div class="shade mobile" v-if="mobile" @click="mobile = false"></div>
    <aside :class="{ shown: mobile }">
      <button class="brand" @click="go('工作台')"><Scale />案件管理系统</button>
      <small class="cap">办公空间</small>
      <button
        class="nav"
        v-for="n in nav"
        :class="{ active: page === n.label || (page === '案件详情' && n.label === '案件列表') }"
        @click="go(n.label)"
      >
        <component :is="n.icon" />{{ n.label
        }}<em v-if="n.label === '站内提醒' && notices">{{ notices }}</em>
      </button>
      <div class="spacer"></div>
      <div class="user">
        <div class="avatar">{{ me.name[0] }}</div>
        <div>
          <strong
            >{{ me.name }}<span v-if="me.admin" class="tagAdmin">管理</span></strong
          ><small>{{ me.reader ? '上层阅览者' : me.admin ? '管理员 · 经办人' : '案件经办人' }}</small>
        </div>
        <button title="退出登录" aria-label="退出登录" :disabled="pending" @click="logout">
          <LogOut />
        </button>
      </div>
    </aside>
    <main>
      <header>
        <button class="mobile" @click="mobile = true" aria-label="打开导航"><Menu /></button>
        <button @click="go('工作台')" aria-label="工作台"><PanelsTopLeft /></button><ChevronRight />
        <button v-if="page === '案件详情'" class="crumb" @click="go('案件列表')">案件列表</button
        ><ChevronRight v-if="page === '案件详情'" class="crumb" /> <strong>{{ page }}</strong
        ><span v-if="demo" class="pill demo">模拟数据</span>
        <div class="spacer"></div>
        <button class="bell" @click="go('站内提醒')" title="站内提醒">
          <Bell /><i v-if="notices"></i>
        </button>
        <button class="primary" v-if="!me.reader" @click="newCase"><Plus />新建案件</button>
      </header>
      <article>
        <div v-if="error && !modal" class="alert floating" role="alert">
          <span>{{ error }}</span><button @click="error = ''">关闭</button>
        </div>
        <Detail v-if="page === '案件详情'" /><Workspace v-else />
      </article>
    </main>
    <Dialog v-if="modal" />
    <div v-if="toast" class="toast" role="status">{{ toast }}</div>
  </template>
</template>
