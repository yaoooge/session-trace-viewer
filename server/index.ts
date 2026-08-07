import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer, type ServerResponse } from 'node:http'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getSession, SessionNotFoundError } from './sessionSource.js'

const root = fileURLToPath(new URL('..', import.meta.url))
const dist = join(root, 'dist')
const port = Number(process.env.PORT || 4174)
const host = '127.0.0.1'

const contentTypes: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
}

function json(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  response.end(JSON.stringify(body))
}

function serveStatic(pathname: string, response: ServerResponse) {
  const relative = pathname === '/' ? 'index.html' : pathname.slice(1)
  const candidate = normalize(join(dist, relative))
  const insideDist = candidate === dist || candidate.startsWith(`${dist}/`)
  const target = insideDist && existsSync(candidate) && statSync(candidate).isFile()
    ? candidate
    : join(dist, 'index.html')
  if (!existsSync(target)) {
    json(response, 404, { error: '前端尚未构建，请运行 npm run dev 或 npm run build。' })
    return
  }
  response.writeHead(200, { 'Content-Type': contentTypes[extname(target)] ?? 'application/octet-stream' })
  createReadStream(target).pipe(response)
}

export const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', `http://${request.headers.host ?? `${host}:${port}`}`)
  const match = url.pathname.match(/^\/api\/sessions\/(ses_[A-Za-z0-9]+)$/)

  if (request.method === 'GET' && match) {
    try {
      json(response, 200, await getSession(match[1]))
    } catch (error) {
      if (error instanceof SessionNotFoundError) json(response, 404, { error: error.message })
      else if (error instanceof TypeError) json(response, 400, { error: error.message })
      else json(response, 500, { error: error instanceof Error ? error.message : String(error) })
    }
    return
  }

  if (url.pathname.startsWith('/api/')) {
    json(response, 404, { error: '接口不存在' })
    return
  }
  serveStatic(url.pathname, response)
})

server.listen(port, host, () => {
  console.log(`Session API: http://${host}:${port}`)
  if (existsSync(join(dist, 'index.html'))) console.log(`Viewer: http://${host}:${port}`)
})
