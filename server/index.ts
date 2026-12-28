import { connect, port, host } from './db.ts'
import { build } from './app.ts'
import { seed } from './seed.ts'
const db = await connect()
await seed(db)
const server = build(db).listen(port, host, (err?: Error) => {
  if (err) throw err
  console.log('案件管理系统 http://' + (host === '0.0.0.0' ? '127.0.0.1' : host) + ':' + port)
})
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close(() => db.end()))
