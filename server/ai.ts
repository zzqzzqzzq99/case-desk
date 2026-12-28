import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dateKey, materialFolders, type Matter } from '../shared/types.ts'

export type AiStatus = {
  configured: boolean
  provider: 'openai-compatible' | 'none'
  model: string
  visionModel: string
  visionEnabled: boolean
  ocrMode: 'external-ocr' | 'ai-vision' | 'tesseract' | 'none'
  endpointHost?: string
}

export type ChatMessage = {
  role: 'system' | 'user' | 'assistant'
  content:
    | string
    | (
        | { type: 'text'; text: string }
        | { type: 'image_url'; image_url: { url: string } }
      )[]
}

export type CaseAnalysisResult = {
  mode: 'enterprise-ai' | 'local-fallback'
  model: string
  generatedAt: string
  summary: string
  disputeFocus: string[]
  timeline: string[]
  evidenceGaps: string[]
  risks: string[]
  nextActions: string[]
}

export type DraftResult = {
  mode: 'enterprise-ai' | 'local-fallback'
  model: string
  generatedAt: string
  title: string
  docType: string
  folder: string
  suggestedFilename: string
  content: string
}

const docTypeFolders: Record<string, string> = {
  民事起诉状: '起诉与立案',
  民事答辩状: '答辩与反诉',
  代理词: '庭审与代理',
  证据目录与证明目的说明: '证据材料',
  律师函: '程序与沟通',
  庭前质证意见: '庭审与代理',
  自定义文书: '其他材料',
}

function getAiConfig() {
  const provider = (process.env.AI_PROVIDER || '').toLowerCase()
  const apiUrl = (process.env.AI_API_URL || '').trim().replace(/\/+$/, '')
  const apiKey = (process.env.AI_API_KEY || '').trim()
  const enabled = provider !== 'none' && Boolean(apiUrl)
  const model = (process.env.AI_MODEL || 'qwen-plus').trim()
  const visionModel = (process.env.AI_VISION_MODEL || model).trim()
  const visionEnabled = process.env.AI_VISION_ENABLED !== 'false'
  const ocrUrl = (process.env.AI_OCR_URL || '').trim()
  const ocrKey = (process.env.AI_OCR_KEY || '').trim()
  const tesseract = (process.env.TESSERACT_PATH || '').trim()
  const timeoutMs = Math.max(5000, Number(process.env.AI_TIMEOUT_MS || 60000))
  return { enabled, apiUrl, apiKey, model, visionModel, visionEnabled, ocrUrl, ocrKey, tesseract, timeoutMs }
}

let tesseractProbe: string | null = null
async function detectTesseract(): Promise<string> {
  const cfg = getAiConfig()
  if (cfg.tesseract) return cfg.tesseract
  if (tesseractProbe !== null) return tesseractProbe
  try {
    await promisify(execFile)('tesseract', ['--version'], { timeout: 4000, windowsHide: true })
    tesseractProbe = 'tesseract'
  } catch {
    tesseractProbe = ''
  }
  return tesseractProbe
}

export async function getAiStatus(): Promise<AiStatus> {
  const cfg = getAiConfig()
  const hasTess = Boolean(await detectTesseract())
  const ocrMode: AiStatus['ocrMode'] = cfg.ocrUrl
    ? 'external-ocr'
    : cfg.enabled && cfg.visionEnabled
      ? 'ai-vision'
      : hasTess
        ? 'tesseract'
        : 'none'
  let endpointHost: string | undefined
  if (cfg.enabled) {
    try {
      endpointHost = new URL(cfg.apiUrl).host
    } catch {
      endpointHost = cfg.apiUrl
    }
  }
  return {
    configured: cfg.enabled,
    provider: cfg.enabled ? 'openai-compatible' : 'none',
    model: cfg.enabled ? cfg.model : '本地规则兜底',
    visionModel: cfg.enabled && cfg.visionEnabled ? cfg.visionModel : '',
    visionEnabled: cfg.enabled && cfg.visionEnabled,
    ocrMode,
    endpointHost,
  }
}

export async function chatCompletion(
  messages: ChatMessage[],
  opts: { model?: string; json?: boolean; temperature?: number; maxTokens?: number } = {},
): Promise<{ text: string; model: string }> {
  const cfg = getAiConfig()
  if (!cfg.enabled) throw new Error('尚未配置企业 AI API 接口（AI_API_URL）')
  const endpoint = cfg.apiUrl.endsWith('/chat/completions')
    ? cfg.apiUrl
    : cfg.apiUrl + '/chat/completions'
  const model = opts.model || cfg.model
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`
  const payload: Record<string, unknown> = {
    model,
    messages,
    temperature: opts.temperature ?? 0.2,
  }
  if (opts.maxTokens) payload.max_tokens = opts.maxTokens
  if (opts.json) payload.response_format = { type: 'json_object' }

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(cfg.timeoutMs),
  })
  if (!resp.ok) {
    const errText = (await resp.text()).slice(0, 200)
    throw new Error(`企业 AI 接口返回异常（HTTP ${resp.status}）：${errText}`)
  }
  const data = (await resp.json()) as {
    choices?: { message?: { content?: string | { text?: string }[] } }[]
    model?: string
  }
  const raw = data.choices?.[0]?.message?.content
  const text =
    typeof raw === 'string'
      ? raw
      : Array.isArray(raw)
        ? raw.map((x) => x.text || '').join('\n')
        : ''
  if (!text.trim()) throw new Error('企业 AI 接口返回了空内容')
  return { text: text.trim(), model: data.model || model }
}

export async function testAiConnection() {
  const start = Date.now()
  const cfg = getAiConfig()
  if (!cfg.enabled) {
    return {
      ok: false,
      configured: false,
      message: '尚未配置 AI_API_URL，当前使用本地规则兜底模式',
      latencyMs: 0,
    }
  }
  try {
    const out = await chatCompletion([{ role: 'user', content: '请回复 OK' }], {
      maxTokens: 16,
      temperature: 0,
    })
    return {
      ok: true,
      configured: true,
      model: out.model,
      message: `企业 AI 接口连接正常（模型：${out.model}）`,
      latencyMs: Date.now() - start,
    }
  } catch (e) {
    return {
      ok: false,
      configured: true,
      message: (e as Error).message.slice(0, 200),
      latencyMs: Date.now() - start,
    }
  }
}

export async function ocrImageBuffer(
  pngBuffer: Buffer,
  filename = 'page.png',
): Promise<{ text: string; source: 'external-ocr' | 'ai-vision' | 'tesseract' | 'none' }> {
  const cfg = getAiConfig()

  // 1) 独立企业 OCR HTTP 接口（接收 JSON { imageBase64, filename }，返回 { text } 或 { lines: string[] }）
  if (cfg.ocrUrl) {
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (cfg.ocrKey) headers.Authorization = `Bearer ${cfg.ocrKey}`
      const resp = await fetch(cfg.ocrUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({ imageBase64: pngBuffer.toString('base64'), filename }),
        signal: AbortSignal.timeout(cfg.timeoutMs),
      })
      if (resp.ok) {
        const body = (await resp.json()) as { text?: string; lines?: string[] }
        const text = (body.text || body.lines?.join('\n') || '').trim()
        if (text) return { text, source: 'external-ocr' }
      }
    } catch (e) {
      console.warn('独立 OCR 接口调用失败，尝试降级：', (e as Error).message.slice(0, 120))
    }
  }

  // 2) OpenAI 兼容多模态视觉模型 OCR
  if (cfg.enabled && cfg.visionEnabled) {
    try {
      const dataUrl = 'data:image/png;base64,' + pngBuffer.toString('base64')
      const out = await chatCompletion(
        [
          {
            role: 'system',
            content:
              '你是专业中文法律文书 OCR 识别助手。请准确提取图片中的全部文字，保留案号、日期、当事人、金额与标题层级，直接输出纯文本，不要添加解释或多余标记。',
          },
          {
            role: 'user',
            content: [
              { type: 'text', text: '请逐字识别这张法律文书图片中的文字：' },
              { type: 'image_url', image_url: { url: dataUrl } },
            ],
          },
        ],
        { model: cfg.visionModel, temperature: 0, maxTokens: 3000 },
      )
      if (out.text.trim()) return { text: out.text.trim(), source: 'ai-vision' }
    } catch (e) {
      console.warn('AI 视觉 OCR 调用失败，尝试降级：', (e as Error).message.slice(0, 120))
    }
  }

  // 3) 本机或 Docker 内置 Tesseract 离线 OCR
  const tess = await detectTesseract()
  if (tess) {
    const work = await mkdtemp(join(tmpdir(), 'case-ocr-'))
    try {
      const imgPath = join(work, 'page.png')
      await writeFile(imgPath, pngBuffer)
      const { stdout } = await promisify(execFile)(
        tess,
        [imgPath, 'stdout', '-l', 'chi_sim+eng'],
        { timeout: 45000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
      )
      if (stdout.trim()) return { text: stdout.trim(), source: 'tesseract' }
    } catch (e) {
      console.warn('Tesseract OCR 调用失败：', (e as Error).message.slice(0, 120))
    } finally {
      await rm(work, { recursive: true, force: true })
    }
  }

  return { text: '', source: 'none' }
}

function parseJsonObject(text: string): Record<string, any> | null {
  try {
    return JSON.parse(text)
  } catch {
    const m = text.match(/\{[\s\S]*\}/)
    if (!m) return null
    try {
      return JSON.parse(m[0])
    } catch {
      return null
    }
  }
}

function buildCaseContext(c: Matter, selectedFileIds?: string[]) {
  const files = selectedFileIds?.length
    ? c.files.filter((f) => selectedFileIds.includes(f.id))
    : c.files
  const fileLines = files
    .filter((f) => f.preview)
    .slice(0, 20)
    .map(
      (f, i) =>
        `${i + 1}. ${f.name}（分类：${f.folder || '未归类'}，类型：${f.docType || '未识别'}）${
          f.ocrText ? '\n   识别摘要：' + f.ocrText.slice(0, 600).replace(/\s+/g, ' ') : ''
        }`,
    )
  const taskLines = c.tasks
    .slice(0, 15)
    .map((t) => `- [${t.state}] ${t.title}（计划 ${t.plan} / 截止 ${t.due}）${t.result ? '：' + t.result : ''}`)
  const eventLines = c.events
    .slice(0, 15)
    .map((e) => `- [${e.done ? '已办结' : '未办'}] ${e.kind}：${e.title}（${e.date} ${e.time}）${e.detail}`)
  const noteLines = c.notes.slice(0, 10).map((n) => `- ${n.body}｜下一步：${n.next}`)
  return [
    `案件名称：${c.title}`,
    `案号：${c.number}`,
    `案由：${c.cause}`,
    `当事人：${c.party}`,
    `办案机构：${c.agency}`,
    `当前阶段：${c.stage}`,
    `电子卷宗：\n${fileLines.join('\n') || '暂无可见材料'}`,
    `办理任务：\n${taskLines.join('\n') || '暂无任务'}`,
    `庭期与外部期限：\n${eventLines.join('\n') || '暂无日程'}`,
    `办理记录：\n${noteLines.join('\n') || '暂无办理日志'}`,
  ].join('\n\n')
}

export async function analyzeCaseWithAi(c: Matter): Promise<CaseAnalysisResult> {
  const cfg = getAiConfig()
  const now = new Date().toISOString()
  if (cfg.enabled) {
    const out = await chatCompletion(
      [
        {
          role: 'system',
          content:
            '你是资深中国执业律师助理。请基于提供的案件结构化信息和卷宗 OCR 摘要进行分析，仅输出合法 JSON 对象，字段必须包含：summary（string，150字内案情概述）、disputeFocus（string[]，3-5条争议焦点）、timeline（string[]，关键时间节点）、evidenceGaps（string[]，建议补强或核对的证据缺口）、risks（string[]，程序与实体风险提示）、nextActions（string[]，可执行下一步行动）。严禁编造案卷外事实，缺信息之处直接标注“待核实”。',
        },
        { role: 'user', content: buildCaseContext(c) },
      ],
      { json: true, temperature: 0.2, maxTokens: 2000 },
    )
    const parsed = parseJsonObject(out.text)
    if (parsed) {
      const arr = (v: unknown) => (Array.isArray(v) ? v.map(String).filter(Boolean) : [])
      return {
        mode: 'enterprise-ai',
        model: out.model,
        generatedAt: now,
        summary: String(parsed.summary || out.text.slice(0, 300)),
        disputeFocus: arr(parsed.disputeFocus),
        timeline: arr(parsed.timeline),
        evidenceGaps: arr(parsed.evidenceGaps),
        risks: arr(parsed.risks),
        nextActions: arr(parsed.nextActions),
      }
    }
  }

  // 本地确定性规则兜底
  const openTasks = c.tasks.filter((t) => t.state !== '已完成')
  const openEvents = c.events.filter((e) => !e.done)
  const foldersPresent = new Set(c.files.map((f) => f.folder || ''))
  const gaps: string[] = []
  if (!foldersPresent.has('起诉与立案')) gaps.push('卷宗中暂未归类「起诉与立案」材料（如起诉状、受理通知书、授权委托书）。')
  if (!foldersPresent.has('证据材料')) gaps.push('卷宗中暂未归类「证据材料」（如合同原件、往来对账单、付款凭证、交付回执）。')
  if (!foldersPresent.has('庭审与代理')) gaps.push('暂未见「庭审与代理」文书（如开庭传票、代理词、质证意见）。')
  if (c.files.some((f) => f.previewOk === false)) gaps.push('存在预览未生成的异常文件，请先下载核对原件清晰度与格式。')
  if (!gaps.length) gaps.push('核心文件夹已有基础材料，建议进一步核对关键原件签名盖章及页码连续性。')

  return {
    mode: 'local-fallback',
    model: '本地规则兜底（尚未配置企业 AI API）',
    generatedAt: now,
    summary: `本案系「${c.party}」${c.cause}（案号：${c.number}），受理机构为${c.agency}，目前处于「${c.stage}」阶段。当前卷宗共 ${c.files.length} 份材料，未完任务 ${openTasks.length} 项，未办庭期/期限 ${openEvents.length} 项。（配置 AI_API_URL 与 AI_API_KEY 后将自动调用企业大模型生成深度法律分析。）`,
    disputeFocus: [
      `围绕「${c.cause}」项下的基础法律关系是否成立及效力核实。`,
      '双方核心权利义务履行情况、履行节点及违约/责任归属。',
      '诉讼请求金额、利息/违约金计算依据及抵扣事实核查。',
    ],
    timeline: [
      ...c.events
        .slice(0, 6)
        .map((e) => `${e.date} ${e.time ? e.time + ' ' : ''}[${e.kind}] ${e.title}（${e.done ? '已办结' : '未办'}）`),
      ...openTasks.slice(0, 4).map((t) => `${t.due} [任务截止] ${t.title}（${t.state}）`),
    ].sort(),
    evidenceGaps: gaps,
    risks: [
      ...(openEvents.length
        ? [`当前有 ${openEvents.length} 项未办庭期或外部期限，请重点核对举证/答辩/上诉截止日。`]
        : ['当前暂无登记未办外部期限，请核实法院/仲裁通知书是否已全部录入日程。']),
      ...(openTasks.some((t) => t.state === '退回修改')
        ? ['存在被退回修改的任务，建议优先补齐审核意见要求的内容。']
        : []),
      '涉及敏感卷宗外发或向阅览者授权前，请确认材料分类及原件下载权限边界。',
    ],
    nextActions: [
      ...openTasks.slice(0, 3).map((t) => `优先推进任务「${t.title}」（截止 ${t.due}）。`),
      ...c.notes.slice(0, 2).map((n) => `跟进日志下一步：${n.next}`),
      '在「团队与设置」或部署环境变量配置企业 AI 接口后，可重新生成深度案件分析与定制文书。',
    ],
  }
}

export async function draftDocumentWithAi(
  c: Matter,
  input: { docType: string; stance: string; requirements: string; fileIds?: string[] },
): Promise<DraftResult> {
  const cfg = getAiConfig()
  const now = new Date().toISOString()
  const today = dateKey()
  const docType = input.docType.trim() || '自定义文书'
  const folder =
    docTypeFolders[docType] ||
    (materialFolders.find((f) => docType.includes(f.slice(0, 2))) ?? '其他材料')
  const cleanNum = c.number.replace(/^（模拟）/, '').replace(/\s+/g, '')
  const suggestedFilename = `${today}-${cleanNum}-${docType}.docx`
  const title = `${c.title} · ${docType}`

  if (cfg.enabled) {
    const out = await chatCompletion(
      [
        {
          role: 'system',
          content:
            '你是资深中国诉讼律师。请根据案件事实和卷宗材料起草规范、可直接审校修改的中文法律文书。使用严谨的法律书面语与清晰段落结构；凡案卷中未明确给出的身份证号、住所地、精确金额或证据页码，统一用「【待填写】」占位，严禁编造事实或虚假法条。直接输出文书正文。',
        },
        {
          role: 'user',
          content: [
            `文书类型：${docType}`,
            `我方立场：${input.stance || '原告/申请人方'}`,
            `补充要求与诉请要点：${input.requirements || '按案卷既有信息起草标准初稿'}`,
            '---',
            buildCaseContext(c, input.fileIds),
          ].join('\n'),
        },
      ],
      { temperature: 0.3, maxTokens: 3500 },
    )
    return {
      mode: 'enterprise-ai',
      model: out.model,
      generatedAt: now,
      title,
      docType,
      folder,
      suggestedFilename,
      content: out.text,
    }
  }

  const fileList = (input.fileIds?.length ? c.files.filter((f) => input.fileIds!.includes(f.id)) : c.files)
    .filter((f) => f.preview)
    .map((f, i) => `  ${i + 1}. ${f.name}（${f.docType || f.folder || '待分类'}）`)
    .join('\n')

  const template = [
    `${docType}`,
    '',
    `致：${c.agency}`,
    `案号：${c.number}`,
    `案由：${c.cause}`,
    `当事人：${c.party}`,
    `我方立场：${input.stance || '【待确认】'}`,
    '',
    '一、基础信息',
    `  原告/申请人：【待填写名称、统一社会信用代码/身份证号、住所地、联系方式】`,
    `  被告/被申请人：【待填写名称、统一社会信用代码/身份证号、住所地、联系方式】`,
    `  委托诉讼代理人：【待填写律师姓名、律所及执业证号】`,
    '',
    `二、${docType.includes('答辩') ? '答辩意见' : docType.includes('质证') ? '质证要点' : '请求事项 / 核心观点'}`,
    input.requirements?.trim()
      ? `  ${input.requirements.trim()}`
      : '  1. 【请结合本案诉讼目标补充具体请求事项或核心代理意见】\n  2. 【请补充金额计算基数、起算时间及标准】',
    '',
    '三、事实与理由（已自动带入案卷摘要）',
    `  本案系${c.party}之间的${c.cause}，当前处于「${c.stage}」阶段。`,
    c.notes.length
      ? c.notes
          .slice(0, 3)
          .map((n) => `  - ${n.body}`)
          .join('\n')
      : '  【请补充合同签订、履行经过、违约事实及沟通催告情况】',
    '',
    '四、关联证据清单',
    fileList || '  【请从电子卷宗勾选或补充证据名称、来源及证明目的】',
    '',
    '五、落款',
    `  提交人/具状人：【待填写】`,
    `  日期：${today.replace('-', '年').replace('-', '月')}日`,
    '',
    '---',
    '（提示：当前未配置企业 AI API，以上为基于案卷数据自动预填的本地初稿模板。配置 AI_API_URL 与 AI_API_KEY 后可生成完整定制法律文书。）',
  ].join('\n')

  return {
    mode: 'local-fallback',
    model: '本地文书模板（尚未配置企业 AI API）',
    generatedAt: now,
    title,
    docType,
    folder,
    suggestedFilename,
    content: template,
  }
}
