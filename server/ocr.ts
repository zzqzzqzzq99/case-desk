import { extname, resolve, join } from 'node:path'
import { unzipSync } from 'fflate'
import * as Excel from '@e965/xlsx'
import { Document, Packer, Paragraph, TextRun, HeadingLevel } from 'docx'
import { dateKey, materialFolders, type Matter } from '../shared/types.ts'
import { getPageBuffer, meta } from './preview.ts'
import { chatCompletion, getAiStatus, ocrImageBuffer } from './ai.ts'

const ALLOWED_EXT = /^\.(pdf|png|jpe?g|webp|tiff?|gif|docx?|xlsx?)$/i
const MAX_ZIP_FILES = 50
const MAX_SINGLE_BYTES = 25 * 1024 * 1024
const MAX_TOTAL_BYTES = 100 * 1024 * 1024

export type UnpackedFile = { name: string; buffer: Buffer }
export type UnpackResult = { files: UnpackedFile[]; skipped: { name: string; reason: string }[] }

/**
 * 解析 ZIP 并修正 Windows 压缩工具常用的 GB18030 非 UTF-8 文件名编码
 */
function readZipFilenames(buf: Buffer): Map<number, string> {
  const out = new Map<number, string>()
  const gb = new TextDecoder('gb18030')
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) return out
  const cdOffset = buf.readUInt32LE(eocd + 16)
  const cdSize = buf.readUInt32LE(eocd + 12)
  let pos = cdOffset
  let idx = 0
  while (pos + 46 <= buf.length && pos < cdOffset + cdSize) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) break
    const flag = buf.readUInt16LE(pos + 8)
    const nameLen = buf.readUInt16LE(pos + 28)
    const extraLen = buf.readUInt16LE(pos + 30)
    const commentLen = buf.readUInt16LE(pos + 32)
    const rawName = buf.subarray(pos + 46, pos + 46 + nameLen)
    if (!(flag & 0x0800)) {
      const hasHigh = rawName.some((b) => b >= 0x80)
      if (hasHigh) out.set(idx, gb.decode(rawName))
    }
    idx++
    pos += 46 + nameLen + extraLen + commentLen
  }
  return out
}

export function unpackZip(zipBuffer: Buffer): UnpackResult {
  const files: UnpackedFile[] = []
  const skipped: { name: string; reason: string }[] = []
  const gbNames = readZipFilenames(zipBuffer)
  let total = 0

  let entryIdx = 0
  const map = unzipSync(new Uint8Array(zipBuffer), {
    filter: (info) => {
      const idx = entryIdx++
      const rawName = gbNames.get(idx) || info.name
      if (rawName.endsWith('/')) return false
      if (rawName.includes('__MACOSX/') || /(^|\/)(\._|\.DS_Store$|Thumbs\.db$)/i.test(rawName)) {
        return false
      }
      if (rawName.includes('..') || rawName.startsWith('/') || rawName.startsWith('\\')) {
        skipped.push({ name: rawName, reason: '非法路径已忽略' })
        return false
      }
      const base = rawName.split(/[\\/]/).pop() || rawName
      if (!ALLOWED_EXT.test(extname(base))) {
        skipped.push({ name: base, reason: '不支持的文件格式' })
        return false
      }
      if (info.originalSize > MAX_SINGLE_BYTES) {
        skipped.push({ name: base, reason: '超过单文件 25 MB 限制' })
        return false
      }
      if (files.length + skipped.length >= MAX_ZIP_FILES) {
        skipped.push({ name: base, reason: '超过单包 50 份文件上限' })
        return false
      }
      if (total + info.originalSize > MAX_TOTAL_BYTES) {
        skipped.push({ name: base, reason: '超过解压总大小 100 MB 限制' })
        return false
      }
      total += info.originalSize
      return true
    },
  })

  // 重新按顺序映射回 GB18030 中文名
  const origKeys = Object.keys(map)
  const fallbackNames = new Map<string, string>()
  try {
    let eocd = -1
    for (let i = zipBuffer.length - 22; i >= Math.max(0, zipBuffer.length - 65557); i--) {
      if (zipBuffer.readUInt32LE(i) === 0x06054b50) {
        eocd = i
        break
      }
    }
    if (eocd >= 0) {
      const cdOffset = zipBuffer.readUInt32LE(eocd + 16)
      const cdSize = zipBuffer.readUInt32LE(eocd + 12)
      let pos = cdOffset
      const gb = new TextDecoder('gb18030')
      const latin = new TextDecoder('latin1')
      while (pos + 46 <= zipBuffer.length && pos < cdOffset + cdSize) {
        if (zipBuffer.readUInt32LE(pos) !== 0x02014b50) break
        const flag = zipBuffer.readUInt16LE(pos + 8)
        const nameLen = zipBuffer.readUInt16LE(pos + 28)
        const extraLen = zipBuffer.readUInt16LE(pos + 30)
        const commentLen = zipBuffer.readUInt16LE(pos + 32)
        const raw = zipBuffer.subarray(pos + 46, pos + 46 + nameLen)
        if (!(flag & 0x0800) && raw.some((b) => b >= 0x80)) {
          const decoded = gb.decode(raw)
          fallbackNames.set(latin.decode(raw), decoded)
          fallbackNames.set(new TextDecoder('utf-8', { fatal: false }).decode(raw), decoded)
        }
        pos += 46 + nameLen + extraLen + commentLen
      }
    }
  } catch {}

  for (const key of origKeys) {
    const fixed = fallbackNames.get(key) || key
    const base = (fixed.split(/[\\/]/).pop() || fixed).replace(/[\x00-\x1f\\/]/g, '_').trim()
    const buf = Buffer.from(map[key])
    if (!buf.length) {
      skipped.push({ name: base, reason: '文件为空' })
      continue
    }
    if (buf.length > MAX_SINGLE_BYTES) {
      skipped.push({ name: base, reason: '超过单文件 25 MB 限制' })
      continue
    }
    files.push({ name: base.slice(0, 150), buffer: buf })
  }
  return { files, skipped }
}

function decodeXmlEntities(s: string) {
  return s
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&')
}

async function extractPdfText(buffer: Buffer): Promise<string> {
  try {
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const modules = resolve('node_modules/pdfjs-dist')
    const doc = await getDocument({
      data: new Uint8Array(buffer),
      useSystemFonts: true,
      cMapUrl: join(modules, 'cmaps') + '/',
      cMapPacked: true,
      standardFontDataUrl: join(modules, 'standard_fonts') + '/',
      wasmUrl: join(modules, 'wasm') + '/',
    }).promise
    try {
      const limit = Math.min(doc.numPages, 5)
      const chunks: string[] = []
      for (let i = 1; i <= limit; i++) {
        const page = await doc.getPage(i)
        const content = await page.getTextContent()
        const line = content.items.map((it: any) => (typeof it.str === 'string' ? it.str : '')).join(' ')
        if (line.trim()) chunks.push(line.trim())
        page.cleanup()
      }
      return chunks.join('\n').trim()
    } finally {
      await doc.destroy()
    }
  } catch {
    return ''
  }
}

export async function extractDocumentText(
  fileId: string,
  filename: string,
  buffer: Buffer,
  previewOk: boolean,
): Promise<{ text: string; source: string }> {
  const ext = extname(filename).toLowerCase()

  if (ext === '.pdf') {
    const embedded = await extractPdfText(buffer)
    if (embedded.replace(/\s+/g, '').length >= 20) {
      return { text: embedded.slice(0, 4000), source: 'pdf-text' }
    }
    // 图片型 / 扫描件 PDF：自动取渲染页进行 OCR
    if (previewOk) {
      try {
        const info = await meta(fileId)
        const pages = Math.min(info.pages, 3)
        const parts: string[] = []
        let usedSource = 'none'
        for (let i = 1; i <= pages; i++) {
          const png = await getPageBuffer(fileId, i)
          const ocr = await ocrImageBuffer(png, `${filename}#p${i}.png`)
          if (ocr.text) {
            parts.push(ocr.text)
            usedSource = ocr.source
          } else if (i === 1) {
            break
          }
        }
        if (parts.length) return { text: parts.join('\n').slice(0, 4000), source: usedSource }
      } catch {}
    }
    return { text: embedded.slice(0, 4000), source: embedded ? 'pdf-text' : 'none' }
  }

  if (/^\.(png|jpe?g|webp|tiff?|gif)$/.test(ext)) {
    if (previewOk) {
      try {
        const png = await getPageBuffer(fileId, 1)
        const ocr = await ocrImageBuffer(png, filename)
        if (ocr.text) return { text: ocr.text.slice(0, 4000), source: ocr.source }
      } catch {}
    }
    return { text: '', source: 'none' }
  }

  if (ext === '.docx') {
    try {
      const files = unzipSync(new Uint8Array(buffer))
      const xmlBytes = files['word/document.xml']
      if (xmlBytes) {
        const xml = new TextDecoder('utf-8').decode(xmlBytes)
        const text = decodeXmlEntities(
          xml.replace(/<\/w:p>/g, '\n').replace(/<w:tab\/>/g, ' ').replace(/<[^>]+>/g, ''),
        )
          .replace(/\n{3,}/g, '\n\n')
          .trim()
        if (text) return { text: text.slice(0, 4000), source: 'docx-xml' }
      }
    } catch {}
    return { text: '', source: 'none' }
  }

  if (ext === '.xlsx' || ext === '.xls') {
    try {
      const book = Excel.read(buffer, { type: 'buffer', cellHTML: false, cellFormula: false })
      const chunks: string[] = []
      for (const sheetName of book.SheetNames.slice(0, 5)) {
        const sheet = book.Sheets[sheetName]
        const rows = Excel.utils.sheet_to_json<string[]>(sheet, { header: 1, raw: false, defval: '' })
        const body = rows
          .slice(0, 80)
          .map((r) => r.filter(Boolean).join(' '))
          .filter(Boolean)
          .join('\n')
        chunks.push(`【工作表：${sheetName}】\n${body}`)
      }
      const text = chunks.join('\n\n').trim()
      if (text) return { text: text.slice(0, 4000), source: 'xlsx-cells' }
    } catch {}
    return { text: '', source: 'none' }
  }

  return { text: '', source: 'none' }
}

const cnDigits: Record<string, string> = {
  〇: '0',
  零: '0',
  一: '1',
  二: '2',
  三: '3',
  四: '4',
  五: '5',
  六: '6',
  七: '7',
  八: '8',
  九: '9',
}
function parseCnNum(s: string) {
  if (/^\d+$/.test(s)) return Number(s)
  if (s.includes('十')) {
    const [tens, ones] = s.split('十')
    const t = tens ? Number(cnDigits[tens] || 0) : 1
    const o = ones ? Number(cnDigits[ones] || 0) : 0
    return t * 10 + o
  }
  return Number([...s].map((c) => cnDigits[c] ?? '').join(''))
}
function extractDate(text: string): string {
  const iso = text.match(/(20\d{2})\s*[年\-./]\s*(1[0-2]|0?[1-9])\s*[月\-./]\s*(3[01]|[12]\d|0?[1-9])\s*日?/)
  if (iso) {
    return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`
  }
  const cn = text.match(/([二][〇零一二三四五六七八九]{3})\s*年\s*([一二三四五六七八九十]{1,3})\s*月\s*([一二三四五六七八九十]{1,3})\s*日/)
  if (cn) {
    const y = [...cn[1]].map((c) => cnDigits[c] ?? '').join('')
    const m = parseCnNum(cn[2])
    const d = parseCnNum(cn[3])
    if (y.length === 4 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
    }
  }
  return ''
}

function extractCaseNumber(text: string, fallback: string): string {
  const m = text.match(
    /[（(]\s*(?:20\d{2})\s*[）)]\s*[\u4e00-\u9fa5]{1,3}\s*\d{0,4}\s*[\u4e00-\u9fa5]{1,4}\s*\d{1,6}\s*号/,
  )
  if (m) return m[0].replace(/\s+/g, '').replace(/[（()）]/g, '')
  const m2 = text.match(/[\u4e00-\u9fa5]{1,3}\s*\d{2,4}\s*[\u4e00-\u9fa5]{1,4}\s*\d{1,6}\s*号/)
  if (m2) return m2[0].replace(/\s+/g, '')
  return fallback.replace(/^（模拟）/, '').replace(/\s+/g, '')
}

const DOC_RULES: [RegExp, string, string][] = [
  [/民事起诉状|行政起诉状|起诉状|起诉书/, '民事起诉状', '起诉与立案'],
  [/受理案件通知书|立案通知书|交纳诉讼费用通知书|缴费通知/, '立案受理通知书', '起诉与立案'],
  [/授权委托书/, '授权委托书', '起诉与立案'],
  [/财产保全申请书|保全申请/, '财产保全申请书', '起诉与立案'],
  [/管辖权异议/, '管辖权异议书', '答辩与反诉'],
  [/反诉状/, '反诉状', '答辩与反诉'],
  [/民事答辩状|答辩状|答辩意见/, '民事答辩状', '答辩与反诉'],
  [/举证通知书/, '举证通知书', '证据材料'],
  [/证据目录|证据清单/, '证据目录', '证据材料'],
  [/对账单|明细账|结算单|流水|收款明细|汇总核对/, '对账与结算明细', '证据材料'],
  [/交付确认单|签收单|验收单|物流单|发货单/, '交付签收凭证', '证据材料'],
  [/发票|收据|付款凭证|转账回单/, '付款与发票凭证', '证据材料'],
  [/合同|协议书|补充协议|服务协议/, '合同协议', '证据材料'],
  [/庭审笔录|开庭笔录/, '庭审笔录', '庭审与代理'],
  [/质证意见/, '质证意见', '庭审与代理'],
  [/代理词|辩论意见/, '代理词', '庭审与代理'],
  [/开庭传票|传票|开庭通知/, '开庭传票', '庭审与代理'],
  [/民事判决书|判决书/, '民事判决书', '裁判与执行'],
  [/民事裁定书|裁定书/, '民事裁定书', '裁判与执行'],
  [/调解书/, '调解书', '裁判与执行'],
  [/仲裁裁决书|裁决书/, '仲裁裁决书', '裁判与执行'],
  [/强制执行申请书|执行申请书|执行通知/, '执行文书', '裁判与执行'],
  [/送达回证|邮寄回执|签收回执/, '送达回证', '程序与沟通'],
  [/律师函|催告函|通知函/, '律师函', '程序与沟通'],
]

function sanitizeSegment(s: string, maxLen = 40) {
  return s
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '')
    .replace(/\s+/g, '')
    .slice(0, maxLen)
}

export type Classification = {
  newName: string
  folder: string
  docType: string
  date: string
  caseNumber: string
  summary: string
}

export async function classifyAndRename(
  originalName: string,
  text: string,
  c: Matter,
  usedNames: Set<string>,
): Promise<Classification> {
  const ext = extname(originalName).toLowerCase()
  const fallbackDate = dateKey()
  const combined = `${originalName}\n${text.slice(0, 2500)}`

  let date = extractDate(text) || extractDate(originalName) || fallbackDate
  let caseNumber = extractCaseNumber(text, c.number)
  let docType = ''
  let folder = '其他材料'
  let summary = ''

  // 规则引擎先识别一轮
  for (const [pattern, typeName, targetFolder] of DOC_RULES) {
    if (pattern.test(combined)) {
      docType = typeName
      folder = targetFolder
      break
    }
  }

  // 如配置企业 AI 且有可读文本，则优先采用大模型结构化分类与信息抽取
  const ai = await getAiStatus()
  if (ai.configured && text.trim().length >= 10) {
    try {
      const out = await chatCompletion(
        [
          {
            role: 'system',
            content:
              `你是法律电子卷宗自动归档助手。请根据文件内容抽取以下字段，只输出合法 JSON：\n` +
              `- date: 文书关键日期（如起诉/落款/开庭日期），格式 YYYY-MM-DD，未知填空字符串\n` +
              `- caseNumber: 案号（去掉空格与括号），未知填空字符串\n` +
              `- docType: 简短文书类型（如 民事起诉状、证据目录、开庭传票、合同协议、民事判决书 等，不超过12字）\n` +
              `- folder: 必须从以下选项中选一个：${materialFolders.join('、')}\n` +
              `- summary: 不超过60字的内容摘要`,
          },
          {
            role: 'user',
            content: `原文件名：${originalName}\n所属案件：${c.number} ${c.title}\n---\n${text.slice(0, 2500)}`,
          },
        ],
        { json: true, temperature: 0, maxTokens: 300 },
      )
      const parsed = JSON.parse(out.text.match(/\{[\s\S]*\}/)?.[0] || out.text)
      if (parsed.date && /^\d{4}-\d{2}-\d{2}$/.test(parsed.date)) date = parsed.date
      if (typeof parsed.caseNumber === 'string' && parsed.caseNumber.trim()) {
        caseNumber = parsed.caseNumber.trim()
      }
      if (typeof parsed.docType === 'string' && parsed.docType.trim()) {
        docType = parsed.docType.trim().slice(0, 16)
      }
      if (materialFolders.includes(parsed.folder)) folder = parsed.folder
      if (typeof parsed.summary === 'string') summary = parsed.summary.trim().slice(0, 120)
    } catch (e) {
      console.warn('AI 分类调用失败，使用本地规则：', (e as Error).message.slice(0, 120))
    }
  }

  if (!docType) docType = '待分类材料'
  const base = [sanitizeSegment(date, 10), sanitizeSegment(caseNumber, 36), sanitizeSegment(docType, 24)]
    .filter(Boolean)
    .join('-')

  let candidate = `${base}${ext}`
  let n = 2
  while (usedNames.has(candidate.toLowerCase())) {
    candidate = `${base}-${n++}${ext}`
  }
  usedNames.add(candidate.toLowerCase())

  return { newName: candidate.slice(0, 155), folder, docType, date, caseNumber, summary }
}

export async function buildDraftDocx(title: string, content: string): Promise<Buffer> {
  const lines = content.split(/\r?\n/)
  const children: Paragraph[] = [
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      children: [new TextRun({ text: title, bold: true, size: 32, font: 'Microsoft YaHei' })],
    }),
  ]
  for (const line of lines) {
    children.push(
      new Paragraph({
        spacing: { after: 120 },
        children: [new TextRun({ text: line || ' ', size: 22, font: 'Microsoft YaHei' })],
      }),
    )
  }
  const doc = new Document({ sections: [{ children }] })
  return Buffer.from(await Packer.toBuffer(doc))
}
