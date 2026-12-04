import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { extname, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { handleAi } from './ai/routes.js'
import { getSession, listDatabaseSessions, SessionDatabaseError, SessionNotFoundError, type SessionListCursor } from './sessionSource.js'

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

function isLocalApiRequest(request: IncomingMessage): boolean {
  const requestHost = request.headers.host ?? ''
  const origin = request.headers.origin
  const fetchSite = request.headers['sec-fetch-site']
  return /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(requestHost)
    && (!origin || origin === `http://${requestHost}`)
    && (!fetchSite || fetchSite === 'same-origin' || fetchSite === 'none')
}

async function readSource(request: IncomingMessage) {
  const contentType = request.headers['content-type']?.split(';', 1)[0].trim().toLowerCase()
  if (contentType !== 'application/json') throw new TypeError('请求必须使用 JSON。')

  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length
    if (bytes > 16_384) {
      request.resume()
      throw new TypeError('请求内容过长。')
    }
    chunks.push(chunk)
  }

  let source: unknown
  try {
    source = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new TypeError('请求中的 JSON 无效。')
  }
  if (!source || typeof source !== 'object' || Array.isArray(source)) throw new TypeError('请求内容无效。')
  const { databasePath, query, cursor } = source as Record<string, unknown>
  if (databasePath !== undefined && (typeof databasePath !== 'string' || !databasePath.trim() || databasePath.includes('\u0000'))) {
    throw new TypeError('SQLite 数据库路径无效。')
  }
  if (query !== undefined && typeof query !== 'string') throw new TypeError('搜索词无效。')
  let next: SessionListCursor | undefined
  if (cursor !== undefined) {
    if (typeof cursor !== 'object' || cursor === null || !('id' in cursor) || typeof cursor.id !== 'string'
      || !cursor.id || cursor.id.length > 512 || !('updatedAt' in cursor)
      || (cursor.updatedAt !== null && (typeof cursor.updatedAt !== 'number' || !Number.isSafeInteger(cursor.updatedAt)))) {
      throw new TypeError('会话分页位置无效。')
    }
    next = { id: cursor.id, updatedAt: cursor.updatedAt }
  }
  return { databasePath: databasePath?.trim(), query: query?.trim(), cursor: next }
}

function serveStatic(pathname: string, response: ServerResponse) {
  const relative = pathname === '/' ? 'index.html' : pathname.slice(1)
  const candidate = normalize(join(dist, relative))
  const insideDist = candidate === dist || candidate.startsWith(`${dist}${sep}`)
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
  const url = new URL(request.url ?? '/', `http://${host}:${port}`)
  const match = url.pathname.match(/^\/api\/sessions\/(ses_[A-Za-z0-9]+)$/)

  if (url.pathname.startsWith('/api/')) {
    if (!isLocalApiRequest(request)) {
      json(response, 403, { error: 'Session API 仅接受本机页面的请求。' })
      return
    }

    if (url.pathname.startsWith('/api/ai/')) {
      await handleAi(request, response, url.pathname, json)
      return
    }

    try {
      if (request.method === 'GET' && match) {
        json(response, 200, await getSession(match[1]))
      } else if (request.method === 'POST' && (match || url.pathname === '/api/sessions/search')) {
        const { databasePath, query, cursor } = await readSource(request)
        const data = match ? await getSession(match[1], { path: databasePath }) : listDatabaseSessions(databasePath, query, cursor)
        json(response, 200, data)
      } else {
        json(response, 404, { error: '接口不存在' })
      }
    } catch (error) {
      if (error instanceof SessionNotFoundError) json(response, 404, { error: error.message })
      else if (error instanceof TypeError) json(response, 400, { error: error.message })
      else if (error instanceof SessionDatabaseError) json(response, 422, { error: error.message })
      else json(response, 500, { error: error instanceof Error ? error.message : String(error) })
    }
    return
  }
  serveStatic(url.pathname, response)
})

server.listen(port, host, () => {
  console.log(`Session API: http://${host}:${port}`)
  if (existsSync(join(dist, 'index.html'))) console.log(`Viewer: http://${host}:${port}`)
})
