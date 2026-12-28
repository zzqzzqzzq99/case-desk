import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
mkdirSync(resolve('.local'), { recursive: true })
const work = mkdtempSync(resolve('.local/accept-'))
for (const mode of ['source', 'restart', 'restore']) {
  const dir = resolve(work, mode === 'restore' ? 'fresh' : 'source')
  execFileSync(process.execPath, ['--import', 'tsx', 'tests/check.ts', mode, work], {
    windowsHide: true,
    timeout: 240000,
    stdio: 'inherit',
    env: {
      ...process.env,
      DATABASE_URL: '',
      DEMO: 'true',
      DATA_DIR: dir,
      LOCAL_PG_PORT: mode === 'restore' ? '55439' : '55438',
    },
  })
}
console.log('验收通过', work)
