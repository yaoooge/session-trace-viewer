export async function fetchSessionById(sessionId: string): Promise<string> {
  const normalized = sessionId.trim()
  if (!/^ses_[A-Za-z0-9]+$/.test(normalized)) {
    throw new Error('Session ID 格式无效，应类似 ses_xxx')
  }

  let response: Response
  try {
    response = await fetch(`/api/sessions/${encodeURIComponent(normalized)}`)
  } catch {
    throw new Error('无法连接本地 Session 服务，请确认通过 npm run dev 启动 viewer。')
  }

  const payload = await response.json().catch(() => undefined) as Record<string, unknown> | undefined
  if (!response.ok) {
    throw new Error(typeof payload?.error === 'string' ? payload.error : `读取 Session 失败（${response.status}）`)
  }
  return JSON.stringify(payload)
}
