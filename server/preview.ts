import { mkdir, readFile, rm, stat, mkdtemp, writeFile } from 'node:fs/promises'
import { join, extname, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import sharp from 'sharp'
import { createCanvas } from '@napi-rs/canvas'
import * as Excel from '@e965/xlsx'
import { files } from './db.ts'
import { getStorage } from './storage.ts'
import { check, Problem } from './domain.ts'

export const dir = (id: string) => join(files, id)
export const original = (id: string) => join(dir(id), 'original')
export type Preview = { pages: number; sheets?: { name: string; rows: string[][] }[] }

async function renderPdf(id: string, buffer: Buffer): Promise<Preview> {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const modules = resolve('node_modules/pdfjs-dist')
  const storage = getStorage()
  const doc = await getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    cMapUrl: join(modules, 'cmaps') + '/',
    cMapPacked: true,
    standardFontDataUrl: join(modules, 'standard_fonts') + '/',
    wasmUrl: join(modules, 'wasm') + '/',
    stopAtErrors: true,
  }).promise
  try {
    check(doc.numPages > 0 && doc.numPages <= 120, '超出预览页数限制')
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i)
      const size = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: Math.min(3, 2300 / Math.max(size.width, size.height)) })
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height))
      await page.render({ canvas: canvas as unknown as HTMLCanvasElement, viewport }).promise
      await storage.put(`${id}/${i}.png`, Buffer.from(await canvas.encode('png')), 'image/png')
      page.cleanup()
    }
    return { pages: doc.numPages }
  } finally {
    await doc.destroy()
  }
}

async function convert(id: string, ext: string, buffer: Buffer): Promise<Preview> {
  const storage = getStorage()
  if (ext === '.pdf') return renderPdf(id, buffer)
  if (['.doc', '.docx'].includes(ext)) {
    const work = await mkdtemp(join(tmpdir(), 'case-office-'))
    try {
      const office = process.env.SOFFICE || resolve('.local/office/program/soffice.com')
      const input = join(work, 'source' + ext)
      await writeFile(input, buffer)
      await mkdir(join(work, 'user'))
      await promisify(execFile)(
        office,
        [
          '-env:UserInstallation=' + pathToFileURL(join(work, 'user')).href,
          '--headless',
          '--nologo',
          '--norestore',
          '--convert-to',
          'pdf',
          '--outdir',
          work,
          input,
        ],
        { timeout: 60000, windowsHide: true },
      )
      return await renderPdf(id, await readFile(join(work, 'source.pdf')))
    } finally {
      await rm(work, { force: true, recursive: true, maxRetries: 3 })
    }
  }
  if (ext === '.xlsx' || ext === '.xls') {
    check(buffer[0] === 0x50 || buffer[0] === 0xd0, '格式错误')
    const book = Excel.read(buffer, { type: 'buffer', cellHTML: false, cellFormula: false })
    let cells = 0
    const sheets = book.SheetNames.filter((n, i) => !book.Workbook?.Sheets?.[i]?.Hidden).map((name) => {
      const sheet = book.Sheets[name]
      const range = Excel.utils.decode_range(sheet['!ref'] || 'A1')
      cells += (range.e.c + 1) * (range.e.r + 1)
      check(cells <= 250000, '超出工作表预览限制')
      return {
        name,
        rows: Excel.utils.sheet_to_json<string[]>(sheet, {
          header: 1,
          raw: false,
          defval: '',
          blankrows: true,
          range: 0,
        }),
      }
    })
    check(sheets.length, '没有可显示的工作表')
    return { pages: 0, sheets }
  }
  const png = await sharp(buffer)
    .rotate()
    .resize(3000, 3000, { fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .png()
    .toBuffer()
  await storage.put(`${id}/1.png`, png, 'image/png')
  return { pages: 1 }
}

const maxConcurrency = Math.max(1, Number(process.env.CONVERT_CONCURRENCY || 2))
let activeConverts = 0
const convertWaiters: (() => void)[] = []
async function withConvertSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (activeConverts >= maxConcurrency) {
    await new Promise<void>((resolve) => convertWaiters.push(resolve))
  }
  activeConverts++
  try {
    return await fn()
  } finally {
    activeConverts--
    convertWaiters.shift()?.()
  }
}

export async function storeFile(id: string, name: string, buffer: Buffer): Promise<boolean> {
  const ext = extname(name).toLowerCase()
  check(
    /^\.(pdf|png|jpe?g|webp|tiff?|gif|docx?|xlsx?)$/.test(ext),
    '请选择 PDF、图片、Word 或 Excel 文件',
    400,
  )
  check(buffer.length > 0, '文件为空', 400)
  const storage = getStorage()
  await storage.put(`${id}/original`, buffer, 'application/octet-stream')
  try {
    const data = await withConvertSlot(() => convert(id, ext, buffer))
    await storage.put(`${id}/index.json`, Buffer.from(JSON.stringify(data)), 'application/json')
    return true
  } catch (e) {
    console.warn('未生成预览', id, (e as Error).message.slice(0, 200))
    return false
  }
}

export async function meta(id: string, role?: 'owner' | 'worker' | 'reader'): Promise<Preview> {
  try {
    const raw = await getStorage().get(`${id}/index.json`)
    return JSON.parse(raw.toString('utf8'))
  } catch {
    const message =
      role === 'owner'
        ? '未能生成完整预览，请下载原件核对文件格式，或检查本地转换工具。'
        : role === 'worker'
          ? '未能生成完整预览，请下载原件核对文件格式，或联系负责人检查转换工具。'
          : role === 'reader'
            ? '未能生成完整预览，请联系负责人核对文件格式，或点击「申请原件权限」向负责人申请原件。'
            : '未能生成完整预览，请联系负责人核对文件格式或转换工具。'
    throw new Problem(message, 422)
  }
}

export async function getOriginal(id: string): Promise<Buffer> {
  return getStorage().get(`${id}/original`)
}

export async function getPageBuffer(id: string, n: number): Promise<Buffer> {
  const data = await meta(id)
  check(Number.isInteger(n) && n > 0 && n <= data.pages, '无此页面', 404)
  return getStorage().get(`${id}/${n}.png`)
}

export async function deleteFileAssets(id: string): Promise<void> {
  await getStorage().removePrefix(id)
}

export async function pagePath(id: string, n: number) {
  const data = await meta(id)
  check(Number.isInteger(n) && n > 0 && n <= data.pages, '无此页面', 404)
  const path = join(dir(id), n + '.png')
  await stat(path)
  return path
}
