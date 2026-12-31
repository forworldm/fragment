/** `npm run mock`: the built site with a scripted backend, for trying login and WebSSH by hand. */
import type { AuthMode } from './support/remote'
// @ts-expect-error The shared fixture is a plain module.
import { start } from './server.mjs'

const mode = (process.env.MOCK_AUTH_MODE ?? 'web') as AuthMode
if (!['none', 'web', 'all'].includes(mode)) throw new Error('MOCK_AUTH_MODE must be none, web or all')
const server = await start({ mode, port: Number(process.env.PORT ?? 8080) })
server.config = { boot_screen: 'session' }
setInterval(server.send, 2000)
const origin = new URL(server.url).origin
console.log(`Site   ${server.url}  (login: ${mode === 'none' ? 'not deployed' : 'admin / example-password'})`)
console.log(`TOTP   curl -X POST ${origin}/__test/totp   one code per terminal`)
console.log(`Drop   curl -X POST ${origin}/__test/drop   cut every terminal connection`)
