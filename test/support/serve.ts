import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createRemote } from './remote.ts'

/** Login and WebSSH alone on a random port, for tests that need real sockets but no page. */
export async function serve(options?: Parameters<typeof createRemote>[0]) {
  const remote = createRemote(options)
  const server = createServer(async (req, res) => {
    if (await remote.http(req, res)) return
    res.writeHead(404)
    res.end()
  })
  server.on('upgrade', (req, socket, head) => {
    if (!remote.upgrade(req, socket, head)) socket.destroy()
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  return {
    ...remote,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    async close() {
      remote.close()
      server.closeAllConnections()
      await new Promise((done) => server.close(done))
    },
  }
}
