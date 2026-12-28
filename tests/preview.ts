import assert from 'node:assert/strict'
import { samples, names } from './samples.ts'
import { storeFile, meta, pagePath } from '../server/preview.ts'
import { mkdir } from 'node:fs/promises'
import { files } from '../server/db.ts'
import sharp from 'sharp'
import { randomUUID } from 'node:crypto'
await mkdir(files, { recursive: true })
for (const [i, b] of (await samples()).entries()) {
  const id = randomUUID()
  await storeFile(id, names[i], b)
  const info = await meta(id)
  console.log(names[i], info.pages)
  assert.equal(info.pages, [2, 1, 2, 0][i])
  if (info.sheets) {
    assert.deepEqual(
      info.sheets.map((s) => s.name),
      ['收款明细', '汇总核对'],
    )
    for (const s of info.sheets) {
      assert.equal(s.rows[0][31], '第32列')
      assert.equal(s.rows[2][31], '28600')
    }
  }
  for (let j = 1; j <= info.pages; j++) {
    const path = await pagePath(id, j)
    const image = sharp(path)
    if (i === 1) assert.equal((await image.metadata()).width, 800)
    await image.resize(370).toFile('.local/sample-' + i + '-' + j + '.png')
  }
}
