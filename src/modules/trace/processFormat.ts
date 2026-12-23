import type { StepTokenPoint } from '@/domain/trace/stepTokenUsage'

const seconds = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 3 })
export const signedTokens = new Intl.NumberFormat('zh-CN', { signDisplay: 'exceptZero' })

export function formatElapsed(ms?: number) {
  if (ms === undefined) return '未提供'
  return ms < 1000 ? seconds.format(ms) + ' ms' : seconds.format(ms / 1000) + ' s'
}

const reasons = {
  last: '无下一步',
  boundary: '会话或上下文切换',
  model: '模型变更或未知',
  overlap: '请求时间重叠',
  usage: '用量不足或口径不明',
}

export function formatContextDelta(point: StepTokenPoint) {
  if (point.contextDelta !== undefined) return signedTokens.format(point.contextDelta)
  return point.deltaUnavailable ? reasons[point.deltaUnavailable] : '未提供'
}
