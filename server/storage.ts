import { createHash, createHmac } from 'node:crypto'
import { mkdir, readFile, writeFile, rm, readdir, stat } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { files } from './db.ts'

export type StorageStatus = {
  driver: 'local' | 's3'
  configured: boolean
  endpointHost?: string
  bucket?: string
  region?: string
  prefix?: string
  forcePathStyle?: boolean
}

export interface FileStorage {
  readonly driver: 'local' | 's3'
  put(key: string, data: Buffer, contentType?: string): Promise<void>
  get(key: string): Promise<Buffer>
  exists(key: string): Promise<boolean>
  list(prefix: string): Promise<string[]>
  removePrefix(prefix: string): Promise<void>
  testConnection(): Promise<{ ok: boolean; driver: 'local' | 's3'; message: string; latencyMs: number }>
  status(): StorageStatus
}

function normalizeKey(key: string) {
  const clean = key.replaceAll('\\', '/').replace(/^\/+/, '')
  if (!clean || clean.split('/').some((seg) => seg === '..' || seg === '.')) {
    throw new Error('无效的对象键')
  }
  return clean
}

export class LocalFileStorage implements FileStorage {
  readonly driver = 'local' as const
  private full(key: string) {
    return join(files, normalizeKey(key))
  }
  async put(key: string, data: Buffer) {
    const dest = this.full(key)
    await mkdir(dirname(dest), { recursive: true })
    await writeFile(dest, data)
  }
  async get(key: string) {
    return readFile(this.full(key))
  }
  async exists(key: string) {
    try {
      await stat(this.full(key))
      return true
    } catch {
      return false
    }
  }
  async list(prefix = '') {
    const clean = prefix.replaceAll('\\', '/').replace(/^\/+/, '').replace(/\/+$/, '')
    const base = clean ? join(files, clean) : files
    const out: string[] = []
    async function walk(cur: string, rel: string) {
      let entries
      try {
        entries = await readdir(cur, { withFileTypes: true })
      } catch {
        return
      }
      for (const e of entries) {
        const nextRel = rel ? rel + '/' + e.name : e.name
        const nextAbs = join(cur, e.name)
        if (e.isDirectory()) await walk(nextAbs, nextRel)
        else if (e.isFile()) out.push(nextRel)
      }
    }
    await walk(base, clean)
    return out.sort()
  }
  async removePrefix(prefix: string) {
    const clean = normalizeKey(prefix.replace(/\/+$/, ''))
    await rm(join(files, clean), { recursive: true, force: true })
  }
  async testConnection() {
    const start = Date.now()
    try {
      await mkdir(files, { recursive: true })
      await readdir(files)
      return {
        ok: true,
        driver: 'local' as const,
        message: '本地材料目录可读写',
        latencyMs: Date.now() - start,
      }
    } catch (e) {
      return {
        ok: false,
        driver: 'local' as const,
        message: '本地材料目录不可用：' + (e as Error).message,
        latencyMs: Date.now() - start,
      }
    }
  }
  status(): StorageStatus {
    return { driver: 'local', configured: true }
  }
}

function sha256Hex(data: Buffer | string) {
  return createHash('sha256').update(data).digest('hex')
}
function hmac(key: Buffer | string, data: string) {
  return createHmac('sha256', key).update(data).digest()
}
function rfc3986(str: string) {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())
}
function decodeXml(s: string) {
  return s
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
}

export type S3Config = {
  endpoint: string
  region: string
  bucket: string
  accessKeyId: string
  secretAccessKey: string
  prefix?: string
  forcePathStyle?: boolean
}

export class S3CompatibleStorage implements FileStorage {
  readonly driver = 's3' as const
  private readonly endpointUrl: URL
  private readonly prefix: string
  private readonly forcePathStyle: boolean

  constructor(private readonly cfg: S3Config) {
    this.endpointUrl = new URL(cfg.endpoint)
    this.prefix = (cfg.prefix || '').replaceAll('\\', '/').replace(/^\/+|\/+$/g, '')
    this.forcePathStyle = cfg.forcePathStyle !== false
  }

  private objectKey(key: string) {
    const clean = normalizeKey(key)
    return this.prefix ? this.prefix + '/' + clean : clean
  }
  private stripPrefix(fullKey: string) {
    if (!this.prefix) return fullKey
    const p = this.prefix + '/'
    return fullKey.startsWith(p) ? fullKey.slice(p.length) : fullKey
  }

  private buildUrl(key = '', query: Record<string, string> = {}) {
    const url = new URL(this.endpointUrl.toString())
    const basePath = url.pathname.replace(/\/+$/, '')
    const encodedKey = key ? key.split('/').map(rfc3986).join('/') : ''
    if (this.forcePathStyle) {
      url.pathname = basePath + '/' + rfc3986(this.cfg.bucket) + (encodedKey ? '/' + encodedKey : '')
    } else {
      url.hostname = this.cfg.bucket + '.' + url.hostname
      url.pathname = basePath + '/' + encodedKey
    }
    const entries = Object.entries(query).sort(([a], [b]) => a.localeCompare(b))
    url.search = entries.map(([k, v]) => rfc3986(k) + '=' + rfc3986(v)).join('&')
    return { url, canonicalQuery: url.search.replace(/^\?/, '') }
  }

  private async request(
    method: 'PUT' | 'GET' | 'HEAD' | 'DELETE',
    key: string,
    query: Record<string, string> = {},
    body?: Buffer,
    contentType?: string,
  ) {
    const { url, canonicalQuery } = this.buildUrl(key, query)
    const now = new Date()
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '')
    const dateStamp = amzDate.slice(0, 8)
    const payloadHash = sha256Hex(body || Buffer.alloc(0))
    const hostHeader = url.host

    const headerMap: Record<string, string> = {
      host: hostHeader,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
    }
    if (contentType) headerMap['content-type'] = contentType

    const sortedKeys = Object.keys(headerMap).sort()
    const canonicalHeaders = sortedKeys.map((k) => `${k}:${headerMap[k].trim()}\n`).join('')
    const signedHeaders = sortedKeys.join(';')
    const canonicalRequest = [
      method,
      url.pathname,
      canonicalQuery,
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join('\n')

    const scope = `${dateStamp}/${this.cfg.region}/s3/aws4_request`
    const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n')
    const kDate = hmac('AWS4' + this.cfg.secretAccessKey, dateStamp)
    const kRegion = hmac(kDate, this.cfg.region)
    const kService = hmac(kRegion, 's3')
    const kSigning = hmac(kService, 'aws4_request')
    const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex')

    const reqHeaders: Record<string, string> = {
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      Authorization: `AWS4-HMAC-SHA256 Credential=${this.cfg.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    }
    if (contentType) reqHeaders['Content-Type'] = contentType

    return fetch(url.toString(), {
      method,
      headers: reqHeaders,
      body: body ? new Uint8Array(body) : undefined,
      signal: AbortSignal.timeout(30000),
    })
  }

  async put(key: string, data: Buffer, contentType = 'application/octet-stream') {
    const resp = await this.request('PUT', this.objectKey(key), {}, data, contentType)
    if (!resp.ok) throw new Error(`对象存储写入失败（HTTP ${resp.status}）`)
  }
  async get(key: string) {
    const resp = await this.request('GET', this.objectKey(key))
    if (!resp.ok) throw new Error(`对象存储读取失败（HTTP ${resp.status}）`)
    return Buffer.from(await resp.arrayBuffer())
  }
  async exists(key: string) {
    const resp = await this.request('HEAD', this.objectKey(key))
    return resp.ok
  }
  async list(prefix = '') {
    const clean = prefix.replaceAll('\\', '/').replace(/^\/+/, '')
    const fullPrefix = this.prefix
      ? clean
        ? this.prefix + '/' + clean
        : this.prefix + '/'
      : clean
    const out: string[] = []
    let token = ''
    while (true) {
      const query: Record<string, string> = { 'list-type': '2', 'max-keys': '1000' }
      if (fullPrefix) query.prefix = fullPrefix
      if (token) query['continuation-token'] = token
      const resp = await this.request('GET', '', query)
      if (!resp.ok) throw new Error(`对象存储列举失败（HTTP ${resp.status}）`)
      const xml = await resp.text()
      for (const m of xml.matchAll(/<Key>([^<]+)<\/Key>/g)) {
        out.push(this.stripPrefix(decodeXml(m[1])))
      }
      const truncated = /<IsTruncated>\s*true\s*<\/IsTruncated>/i.test(xml)
      const next = xml.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/)?.[1]
      if (!truncated || !next) break
      token = decodeXml(next)
    }
    return out.sort()
  }
  async removePrefix(prefix: string) {
    const clean = normalizeKey(prefix.replace(/\/+$/, ''))
    const keys = await this.list(clean + '/')
    for (const k of keys) {
      await this.request('DELETE', this.objectKey(k))
    }
  }
  async testConnection() {
    const start = Date.now()
    try {
      const query: Record<string, string> = { 'list-type': '2', 'max-keys': '1' }
      if (this.prefix) query.prefix = this.prefix + '/'
      const resp = await this.request('GET', '', query)
      if (!resp.ok) {
        return {
          ok: false,
          driver: 's3' as const,
          message: `对象存储连接失败（HTTP ${resp.status}），请检查端点、Bucket 或密钥`,
          latencyMs: Date.now() - start,
        }
      }
      return {
        ok: true,
        driver: 's3' as const,
        message: `对象存储连接正常（Bucket: ${this.cfg.bucket}）`,
        latencyMs: Date.now() - start,
      }
    } catch (e) {
      return {
        ok: false,
        driver: 's3' as const,
        message: '对象存储连接异常：' + (e as Error).message.slice(0, 120),
        latencyMs: Date.now() - start,
      }
    }
  }
  status(): StorageStatus {
    return {
      driver: 's3',
      configured: true,
      endpointHost: this.endpointUrl.host,
      bucket: this.cfg.bucket,
      region: this.cfg.region,
      prefix: this.prefix,
      forcePathStyle: this.forcePathStyle,
    }
  }
}

let cachedStorage: FileStorage | null = null
let cachedSig = ''

function currentSig() {
  return [
    process.env.STORAGE_DRIVER || 'local',
    process.env.S3_ENDPOINT || '',
    process.env.S3_REGION || '',
    process.env.S3_BUCKET || '',
    process.env.S3_ACCESS_KEY_ID || '',
    process.env.S3_SECRET_ACCESS_KEY || '',
    process.env.S3_PREFIX || '',
    process.env.S3_FORCE_PATH_STYLE || '',
  ].join('|')
}

export function createStorageFromEnv(): FileStorage {
  const driver = (process.env.STORAGE_DRIVER || 'local').toLowerCase()
  if (driver === 's3') {
    const endpoint = process.env.S3_ENDPOINT || ''
    const bucket = process.env.S3_BUCKET || ''
    const accessKeyId = process.env.S3_ACCESS_KEY_ID || ''
    const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY || ''
    if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
      throw new Error(
        '启用 S3 云存储需完整配置 S3_ENDPOINT、S3_BUCKET、S3_ACCESS_KEY_ID 和 S3_SECRET_ACCESS_KEY',
      )
    }
    return new S3CompatibleStorage({
      endpoint,
      region: process.env.S3_REGION || 'us-east-1',
      bucket,
      accessKeyId,
      secretAccessKey,
      prefix: process.env.S3_PREFIX || 'cases',
      forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== 'false',
    })
  }
  return new LocalFileStorage()
}

export function getStorage(): FileStorage {
  const sig = currentSig()
  if (!cachedStorage || sig !== cachedSig) {
    cachedStorage = createStorageFromEnv()
    cachedSig = sig
  }
  return cachedStorage
}
