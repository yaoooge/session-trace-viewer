'use strict'

const $ = (selector) => document.querySelector(selector)
const icon = (name, className = '') => `<svg class="ai-icon ${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use href="#icon-${name}"></use></svg>`
const escapeText = (value) => String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character])
const count = new Intl.NumberFormat('zh-CN')
const drawer = $('#drawer')

const sessions = {
  A: { title: '首轮修复', model: 'opencode/deepseek', format: 'opencode-json', trace: 'ses_8c1…f27', color: '#5b8def', wall: 482000, execution: 361000, wait: 96000, token: 68000, steps: 22, repeats: 7, tools: { read: [12, 0], bash: [10, 2], edit: [4, 0], question: [1, 0] } },
  B: { title: '调整后会话', model: 'opencode/deepseek', format: 'opencode-json', trace: 'ses_e40…a83', color: '#9d7bea', wall: 371000, execution: 345000, wait: 10000, token: 52000, steps: 18, repeats: 2, tools: { read: [7, 0], bash: [7, 0], edit: [4, 0], question: [1, 0] } },
  C: { title: '长 Markdown 记录', model: 'HarmonyBot Markdown', format: 'harmonybot-markdown', trace: 'file_3ca…1d2', color: '#f0a84b', wall: 305000, execution: null, wait: null, token: null, steps: null, repeats: null, tools: null },
}

const evidence = [
  { id: 'E-A-04', session: 'A', step: 4, label: '确认输出规则', tool: 'question', input: '已有同名 CSV，是否覆盖？', output: '保留原文件。新导出使用独立目录。', waitMs: 96000 },
  { id: 'E-A-08', session: 'A', step: 8, label: '再次读取导出模块', tool: 'read', input: 'src/export.ts · 42–63 行', output: 'writeCsv(outputDirectory, rows)\n同一范围连续读取四次，期间没有对应文件编辑。' },
  { id: 'E-A-15', session: 'A', step: 15, label: '导出回归恢复', tool: 'bash', input: 'npm run test:export', output: '第 1、2 次：FAIL · 输出目录残留旧 CSV\n清理生成文件后，第 3 次：PASS' },
  { id: 'E-B-03', session: 'B', step: 3, label: '确认输出规则', tool: 'question', input: '请确认列顺序沿用原配置，导出使用独立目录。', output: '确认。', waitMs: 10000 },
  { id: 'E-B-09', session: 'B', step: 9, label: '改动后执行回归用例', tool: 'bash', input: 'npm run test:export', output: 'PASS · 3 项导出用例通过。' },
]

const longRecord = [
  '## 01 · 用户\n修复 CSV 导出。先核对已有列顺序和覆盖规则。',
  '## 02 · Assistant\n梳理导出入口、响应参数和生成目录。\n\n## 工具结果\n发现输出目录沿用历史路径。',
  '## 03 · 用户与工具\n保留原目录。\n\n## 修改结果\n将新任务指向独立的输出目录。',
  '## 04 · Assistant\n文件已写入独立目录。当前记录缺少完整的回归结果。',
]

function sessionInput(id) {
  const { format } = sessions[id]
  if (id === 'C') return { id, format, content: longRecord.join('\n\n'), locations: [] }
  const steps = evidence.filter(({ session }) => session === id)
  const messages = [
    { role: 'user', content: '修复 CSV 导出并保留原有导出文件。' },
    ...steps.map(({ step, tool, input, output, waitMs }) => ({ role: 'tool', step, tool, input, output, ...(waitMs === undefined ? {} : { waitMs }) })),
    { role: 'assistant', content: '导出流程已调整，导出回归通过。' },
  ]
  const locations = steps.map(({ id: evidenceId, step, tool }, index) => ({ id: evidenceId, step, part: tool, pointer: `/messages/${index + 1}` }))
  return { id, format, content: JSON.stringify({ messages }, null, 2), locations }
}

const metrics = {
  wall: { label: '总耗时', kind: 'wall_duration', unit: 'ms', source: '墙钟耗时' },
  wait: { label: '用户等待', kind: 'user_wait', unit: 'ms', source: '墙钟耗时拆分' },
  token: { label: 'Token · 扣除缓存读', kind: 'token_without_cache_read', unit: 'token', source: '逐 STEP 上报总量扣除缓存读' },
  execution: { label: 'STEP 执行', kind: 'step_execution', unit: 'ms', source: '已记录的 STEP 执行' },
  repeats: { label: '重复读文件与命令', kind: 'repeat_count', unit: 'count', source: '可识别的读文件与命令' },
}

const presets = {
  deepseek: { name: 'DeepSeek', url: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  glm: { name: 'GLM', url: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4.5' },
  kimi: { name: 'Kimi', url: 'https://api.moonshot.cn/v1', model: 'kimi-k2-0905-preview' },
  custom: { name: '自定义 URL', url: 'http://127.0.0.1:11434/v1', model: '' },
}

const state = {
  ids: ['A', 'B'], baseline: 'A', tab: 'ai', provider: { key: 'deepseek', ...presets.deepseek }, taskGoal: '',
  report: null, request: null, notice: null, previewOpen: false,
}
let dialogOpener
let connectionTest

function metricRows(ids, baseline) {
  return ids.flatMap((session) => Object.entries(metrics).map(([key, metric]) => {
    const value = sessions[session][key]
    const baselineValue = sessions[baseline][key]
    const source = key === 'wall' && session === 'C' ? 'Assistant 响应累计' : metric.source
    const comparable = value !== null && baselineValue !== null && (key !== 'wall' || (session !== 'C' && baseline !== 'C'))
    return {
      id: `M-${key}-${session}`, session, kind: metric.kind, unit: metric.unit, source, value, baselineValue,
      delta: comparable && session !== baseline ? value - baselineValue : null,
      ...(key === 'token' && value !== null ? { coverage: { observed: sessions[session].steps, total: sessions[session].steps } } : {}),
    }
  }))
}

function sourceLimitation(ids) {
  return ids.includes('C') ? ['C 仅有 Assistant 响应累计，缺少可比墙钟耗时与 Token 数据。'] : []
}

function requestInput() {
  return {
    schemaVersion: 2,
    baseline: state.baseline,
    ...(state.taskGoal.trim() ? { taskGoal: state.taskGoal.trim() } : {}),
    sessions: state.ids.map(sessionInput),
    metrics: metricRows(state.ids, state.baseline),
  }
}

function formatValue(value, unit, signed = false) {
  if (value === null) return '未提供'
  const sign = value < 0 ? '−' : signed && value > 0 ? '+' : ''
  const magnitude = Math.abs(value)
  if (unit === 'ms') {
    const seconds = Math.round(magnitude / 1000)
    const minutes = Math.floor(seconds / 60)
    return `${sign}${minutes ? `${minutes}分` : ''}${seconds % 60}秒`
  }
  return `${sign}${count.format(magnitude)}${unit === 'token' ? '' : ' 次'}`
}

function buildReport(input, provider) {
  const ids = input.sessions.map(({ id }) => id)
  const comparePair = ids.includes('A') && ids.includes('B') && input.baseline !== 'C'
  const recommendations = []
  if (ids.includes('A')) {
    recommendations.push(
      {
        priority: 'high', title: '在任务开始时确认导出规则',
        finding: comparePair ? 'A 等了 96 秒才收到确认，B 等了 10 秒。' : 'A 在确认覆盖规则时等了 96 秒。',
        impact: '导出规则在执行中才确认，收到回复前任务只能等待。',
        action: '开工先问一句「CSV 的列顺序、覆盖方式和验收范围是什么？」确认后再执行。',
        evidenceIds: comparePair ? [`M-wait-${input.baseline === 'A' ? 'B' : 'A'}`, 'E-A-04', 'E-B-03'] : ['E-A-04'],
      },
      {
        priority: 'medium', title: '复用已读的导出模块上下文',
        finding: 'A 四次读取导出文件的同一段代码，其间没改动这段代码。',
        impact: '每次读取都会把同样的代码带进上下文。',
        action: '第一次读完就记下函数位置、输入和生成目录。只有文件变化或需要新片段时再读。',
        evidenceIds: ['E-A-08'],
      },
      {
        priority: 'medium', title: '为每次回归创建独立输出目录',
        finding: 'A 的导出校验失败两次，清理旧 CSV 后通过。',
        impact: '旧文件可能混进结果，导致校验检查到上次生成的内容。',
        action: '让测试脚本每次创建一个新目录，只检查这次写入该目录的文件。',
        evidenceIds: ['E-A-15'],
      },
    )
  }
  return {
    input, provider, ids, recommendations,
    summary: comparePair ? '两条会话总耗时相差 1 分 51 秒，其中 1 分 26 秒来自用户等待。可以先调整确认时机，再减少重复读取。'
      : ids.includes('A') ? '当前可从首轮记录定位用户等待、重复读取和回归恢复。跨会话的耗时与 Token 差值缺少同口径数据。'
        : '当前会话缺少同口径的耗时和 Token。B 记录了回归通过，C 缺少完整的回归结果。',
    limitations: [...sourceLimitation(ids), '任务成果等价性尚待核对。', ...(ids.includes('B') ? ['B 的改动后复测计入验证步骤。'] : [])],
  }
}

function renderGroup() {
  $('#selection-count').textContent = `已选 ${state.ids.length} / ${Object.keys(sessions).length} 条`
  const selectAll = $('#select-all')
  selectAll.checked = state.ids.length === Object.keys(sessions).length
  selectAll.indeterminate = state.ids.length > 0 && !selectAll.checked
  const baseline = $('#baseline')
  baseline.closest('label').hidden = state.ids.length < 2
  baseline.innerHTML = state.ids.map((id) => `<option value="${id}">${id} · ${sessions[id].title}</option>`).join('')
  baseline.value = state.baseline ?? ''
  $('#session-members').innerHTML = Object.entries(sessions).map(([id, session]) => `
    <li class="${id === state.baseline ? 'group-member-baseline' : ''} ${state.ids.includes(id) ? '' : 'group-member-excluded'}">
      <input class="group-member-check" type="checkbox" data-session-check="${id}" aria-label="对比 ${id} · ${session.title}" ${state.ids.includes(id) ? 'checked' : ''}>
      <div class="group-member-info"><div class="session-identity">
        <span class="comparison-swatch" style="background:${session.color}"></span><span class="comparison-member-label">${id}</span>
        <button type="button" class="group-member-name" data-action="session" data-id="${id}" title="${session.title}">${session.title}</button>
      </div><span class="session-model">${session.model}</span><span class="session-baseline">${id === state.baseline ? '基准' : ''}</span></div>
    </li>`).join('')
  renderView()
}

function emptyView(title, detail) {
  return `<section class="panel empty-state group-empty">${icon('chart')}<h3>${title}</h3><p>${detail}</p></section>`
}

function renderView() {
  document.querySelectorAll('[data-tab]').forEach((button) => {
    if (button.dataset.tab === state.tab) button.setAttribute('aria-current', 'page')
    else button.removeAttribute('aria-current')
  })
  $('#ai-actions').hidden = state.tab !== 'ai'
  $('#start-analysis').disabled = state.ids.length < 2 || Boolean(state.request)
  renderPreview()
  if (state.tab === 'ai') $('#active-view').innerHTML = renderReport()
  else if (state.ids.length < 2) $('#active-view').innerHTML = emptyView('至少勾选 2 条会话才能对比', '从上方组内会话选择对比范围。')
  else $('#active-view').innerHTML = state.tab === 'metrics' ? renderComparison() : renderTools()
}

function renderComparison() {
  const rows = metricRows(state.ids, state.baseline)
  return `<div class="panel metric-table"><table class="comparison-table"><thead><tr><th scope="col">指标</th>${state.ids.map((id) => `<th scope="col">${id} · ${sessions[id].title}${id === state.baseline ? '（基准）' : ''}</th>`).join('')}</tr></thead><tbody>${Object.entries(metrics).map(([key, metric]) => `
    <tr><th scope="row">${metric.label}</th>${state.ids.map((id) => {
      const row = rows.find((entry) => entry.id === `M-${key}-${id}`)
      return `<td><button type="button" class="text-action" data-action="metric" data-id="${row.id}">${formatValue(row.value, row.unit)}</button><small>${row.delta === null ? row.source : `${formatValue(row.delta, row.unit, true)} · 同口径`}</small></td>`
    }).join('')}</tr>`).join('')}</tbody></table></div>`
}

function renderTools() {
  const names = Object.keys(sessions.A.tools)
  return `<div class="panel metric-table"><table class="comparison-table"><thead><tr><th scope="col">工具</th>${state.ids.map((id) => `<th scope="col">${id} · 调用 / 异常</th>`).join('')}</tr></thead><tbody>${names.map((name) => `<tr><th scope="row"><code>${name}</code></th>${state.ids.map((id) => `<td>${sessions[id].tools?.[name]?.join(' / ') ?? '未提供'}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
}

function renderNotice() {
  if (state.request) {
    const { provider, total, completed } = state.request
    const stage = total ? completed === total ? '正在对照汇总' : `正在读取 C · ${completed} / ${total} 段` : '正在分析完整会话'
    return `<div class="report-notice" role="status">${icon('loader', 'spinner')}<strong>${stage}</strong> ${escapeText(provider.name)}${total ? `<progress class="segment-progress" value="${completed}" max="${total}" aria-label="分段读取进度"></progress>` : ''}<button type="button" class="text-action" data-action="cancel">取消分析</button></div>`
  }
  if (state.notice) {
    const { error, title, detail } = state.notice
    return `<div class="report-notice ${error ? 'error' : ''}" role="${error ? 'alert' : 'status'}">${icon('info')}<strong>${title}</strong> ${detail}${state.ids.length >= 2 ? '<button type="button" class="text-action" data-action="preview">重新预览</button>' : ''}</div>`
  }
  return ''
}

function renderReport() {
  const report = state.report
  const notice = renderNotice()
  if (!report) return notice + emptyView('暂无分析报告', state.ids.length >= 2 ? '可以对当前选择发起分析。' : '至少勾选 2 条会话才能分析。')
  const stale = report.ids.join() !== state.ids.join() || report.input.baseline !== state.baseline
  const { input, ids, recommendations } = report
  const comparison = ids.find((id) => id !== input.baseline && ['A', 'B'].includes(id)) ?? ids.find((id) => id !== input.baseline)
  return `${notice}${stale ? `<div class="report-notice warning" role="status">${icon('info')}<strong>分析范围已变化</strong> 此报告对应 ${ids.join('、')}，以 ${input.baseline} 为基准。${state.ids.length < 2 ? ' 重新分析至少需要 2 条会话。' : ''}</div>` : ''}
    <section class="report-overview" aria-label="对比报告">
      <p class="report-summary">${report.summary}</p>
      <div class="report-stats">
        <div class="report-stat-header" aria-hidden="true"><span>指标</span><span>${input.baseline} · 基准</span><span>${comparison}</span><span>差值</span></div>
        ${['wall', 'wait', 'token'].map((key) => renderStat(input.metrics.find((entry) => entry.id === `M-${key}-${comparison}`), key, input.baseline)).join('')}
      </div>
    </section>
    <section class="recommendations" aria-labelledby="recommendations-title">
      <h3 class="section-heading" id="recommendations-title">优化建议</h3>
      ${recommendations.length ? recommendations.map(renderRecommendation).join('') : '<p class="no-recommendation">缺少同口径数据。</p>'}
    </section>
    <details class="report-notes">
      <summary><span>数据说明</span><span class="report-model">${escapeText(report.provider.name)} · ${escapeText(report.provider.model)}</span>${icon('chevron-down')}</summary>
      <dl class="report-coverage"><dt>记录覆盖</dt><dd>${ids.length} / ${ids.length} 条${ids.includes('C') ? ` · C ${longRecord.length} / ${longRecord.length} 段` : ' · 完整读取'}</dd></dl>
      <ul class="limits">${report.limitations.map((text) => `<li>${text}</li>`).join('')}</ul>
    </details>`
}

function renderStat(row, key, baseline) {
  const baselineValue = formatValue(row.baselineValue, row.unit)
  const value = formatValue(row.value, row.unit)
  const difference = row.delta === null ? '未提供' : formatValue(row.delta, row.unit, true)
  const panel = `report-metric-${row.id}`
  return `<button type="button" class="report-stat" data-action="inline-evidence" data-id="${row.id}" aria-controls="${panel}" aria-expanded="false"><span>${metrics[key].label}</span>
    <span><span class="sr-only">${baseline} 基准 </span>${baselineValue}</span><span><span class="sr-only">${row.session} </span>${value}</span>
    <strong><span class="sr-only">差值 </span>${difference}</strong>${icon('chevron-down')}</button>
    <div class="inline-evidence report-metric-evidence" id="${panel}" hidden></div>`
}

function renderRecommendation(item, index) {
  const labels = { high: '高优先', medium: '中优先', low: '低优先' }
  const panel = `rec-evidence-${index}`
  return `<article class="recommendation" aria-labelledby="rec-title-${index}">
    <header class="recommendation-heading"><h4 id="rec-title-${index}">${item.title}</h4><span class="priority ${item.priority}">${labels[item.priority]}</span></header>
    <div class="rec-body"><dl class="rec-steps">
      <div><dt>发现</dt><dd>${item.finding}</dd></div>
      <div><dt>为什么重要</dt><dd>${item.impact}</dd></div>
      <div><dt>怎么改</dt><dd>${item.action}</dd></div>
    </dl><div class="evidence-links">${item.evidenceIds.map((id) => {
      const step = evidence.find((entry) => entry.id === id)
      if (step) return `<button type="button" class="evidence-link" data-action="step-evidence" data-id="${id}" aria-haspopup="dialog" aria-controls="drawer">${step.session} · STEP ${String(step.step).padStart(2, '0')} ${icon('chevron-right')}</button>`
      return `<button type="button" class="evidence-link" data-action="inline-evidence" data-id="${id}" aria-controls="${panel}" aria-expanded="false">用户等待差值 ${icon('chevron-down')}</button>`
    }).join('')}</div><div class="inline-evidence" id="${panel}" hidden></div></div>
  </article>`
}

function openDrawer(title, body, footer = '', opener = document.activeElement) {
  if (!drawer.open) dialogOpener = opener
  drawer.innerHTML = `<header class="drawer-heading"><h2 id="drawer-title">${title}</h2><button type="button" class="table-icon" data-action="close" aria-label="关闭抽屉" title="关闭" autofocus>${icon('x')}</button></header>
    <div class="drawer-body">${body}</div><footer class="drawer-footer">${footer || '<button type="button" class="button secondary" data-action="close">关闭</button>'}</footer>`
  if (!drawer.open) drawer.showModal()
}

function settings() {
  const { key, url, model } = state.provider
  openDrawer('模型设置', `
    <form id="provider-form" class="drawer-section" autocomplete="off">
      <label class="drawer-field">模型提供者<select id="provider-kind">${Object.entries(presets).map(([id, preset]) => `<option value="${id}" ${key === id ? 'selected' : ''}>${preset.name}</option>`).join('')}</select></label>
      <label class="drawer-field">接口 URL<input id="provider-url" type="url" required value="${escapeText(url)}" ${key === 'custom' ? '' : 'readonly'}><small>可填写 Base URL 或完整的 /chat/completions 地址。</small></label>
      <label class="drawer-field">Model ID<input id="provider-model" required maxlength="120" value="${escapeText(model)}" placeholder="例如 deepseek-chat"></label>
      <label class="drawer-field"><span>API Key <small>可选</small></span><input id="provider-key" type="password" autocomplete="new-password"></label>
    </form>
    <div class="drawer-note">${icon('shield')}<span>连接测试使用模拟响应。</span></div>
    <p id="connection-status" class="drawer-status" role="status" hidden></p>`, `
    <button type="button" class="button secondary footer-leading" data-action="test-connection">测试连接</button>
    <button type="button" class="button primary" data-action="save-provider">保存模型</button>`)
  $('#provider-kind').focus()
}

function showConnectionStatus(message, error = false) {
  const status = $('#connection-status')
  if (!status) return
  status.hidden = false
  status.textContent = message
  status.classList.toggle('error', error)
}

function readProvider() {
  const key = $('#provider-kind').value
  const model = $('#provider-model').value.trim()
  const url = $('#provider-url').value.trim()
  try {
    const target = new URL(url)
    const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)
    if (!(target.protocol === 'https:' || (target.protocol === 'http:' && loopback)) || target.username || target.password || target.search || target.hash) throw new Error('URL')
  } catch {
    showConnectionStatus('请输入 HTTPS 地址，或使用 HTTP 回环地址。URL 不能包含凭据、查询参数或片段。', true)
    $('#provider-url').focus()
    return null
  }
  if (!model) {
    showConnectionStatus('请输入 Model ID。', true)
    $('#provider-model').focus()
    return null
  }
  return { key, name: presets[key].name, model, url }
}

function shouldTimeout(provider) {
  return new URL(provider.url).hostname.endsWith('.invalid')
}

function testConnection() {
  const provider = readProvider()
  if (!provider) return
  clearTimeout(connectionTest)
  showConnectionStatus('正在执行模拟连接测试…')
  connectionTest = setTimeout(() => {
    const timedOut = shouldTimeout(provider)
    showConnectionStatus(timedOut ? '模拟连接超时。请检查目标地址。' : '模拟连接成功。可以保存此模型配置。', timedOut)
  }, 600)
}

function saveProvider() {
  const provider = readProvider()
  if (!provider) return
  state.provider = provider
  renderPreview()
  drawer.close()
  $('#announcement').textContent = `已保存 ${provider.name} 模型。`
}

function preview() {
  if (state.ids.length < 2 || state.request) return
  state.previewOpen = true
  renderPreview()
  $('#analysis-preview-title').focus()
}

function closePreview() {
  state.previewOpen = false
  renderPreview()
  $('#start-analysis').focus()
}

function renderPreview() {
  const panel = $('#analysis-preview')
  const show = state.previewOpen && state.tab === 'ai' && state.ids.length >= 2 && !state.request
  panel.hidden = !show
  $('#start-analysis').setAttribute('aria-expanded', String(show))
  if (!show) return
  const host = new URL(state.provider.url).host
  const input = requestInput()
  panel.innerHTML = `<header class="report-heading"><h3 id="analysis-preview-title" tabindex="-1">确认分析范围</h3><button type="button" class="table-icon" data-action="close-preview" aria-label="收起确认区" title="收起确认区">${icon('x')}</button></header>
    <dl class="preview-meta"><div><dt>目标服务</dt><dd>${escapeText(host)} · ${escapeText(state.provider.model)}</dd></div>
    <div><dt>范围</dt><dd>${input.sessions.length} 条会话 · 基准 ${state.baseline}</dd></div><div><dt>读取方式</dt><dd>${state.ids.includes('C') ? `C 分 ${longRecord.length} 段读取（模拟）` : '完整会话直读'}</dd></div></dl>
    <div class="drawer-note">${icon('shield')}<span>接入后会发送完整会话，包括对话、推理、工具输入输出和日志。</span></div>
    <details class="raw-request"><summary>查看完整会话内容</summary><div class="raw-session-list">${input.sessions.map(({ id, content }) => `
      <details class="raw-session"><summary>${id} · ${sessions[id].title}</summary><pre tabindex="0">${escapeText(content)}</pre></details>`).join('')}</div></details>
    <div class="preview-footer"><label class="drawer-field"><span>任务目标 <small>可选</small></span><input id="task-goal" maxlength="500" value="${escapeText(state.taskGoal)}"></label>
    <button type="button" class="button primary" data-action="generate">生成报告</button></div>`
}

function generate() {
  if (state.request || !state.previewOpen || state.ids.length < 2) return
  const input = requestInput()
  const provider = { ...state.provider }
  const run = { provider, timer: 0, total: state.ids.includes('C') ? longRecord.length : 0, completed: 0 }
  const timedOut = shouldTimeout(provider)
  const finish = () => {
    if (state.request !== run) return
    state.request = null
    const sameRange = input.baseline === state.baseline && input.sessions.map(({ id }) => id).join() === state.ids.join()
    if (!sameRange) state.notice = { title: '分析范围已变化', detail: '返回结果对应先前的选择。' }
    else if (timedOut) state.notice = { error: true, title: '分析超时', detail: '模型服务未在时限内响应。' }
    else {
      state.report = buildReport(input, provider)
      state.notice = null
      $('#announcement').textContent = '分析报告已生成。'
    }
    renderView()
  }
  const advance = () => {
    if (state.request !== run) return
    if (run.completed === run.total) {
      finish()
      return
    }
    run.completed++
    const hadCancelFocus = document.activeElement?.dataset.action === 'cancel'
    renderView()
    if (hadCancelFocus) $('#active-view [data-action="cancel"]')?.focus()
    run.timer = setTimeout(advance, 420)
  }
  state.request = run
  state.notice = null
  state.previewOpen = false
  run.timer = setTimeout(run.total && !timedOut ? advance : finish, timedOut ? 1800 : run.total ? 420 : 1400)
  renderView()
  $('#active-view [data-action="cancel"]')?.focus()
}

function cancel() {
  if (!state.request) return
  clearTimeout(state.request.timer)
  state.request = null
  state.notice = { title: '已取消分析', detail: '可以重新预览并生成。' }
  renderView()
  $('#start-analysis').focus()
}

function metricDetails(id, rows, baseline) {
  const row = rows.find((item) => item.id === id)
  const title = Object.values(metrics).find(({ kind }) => kind === row.kind).label
  const base = rows.find((item) => item.kind === row.kind && item.session === baseline)
  const fields = `<dl class="comparison-detail-fields">
    <dt>${row.session} · ${sessions[row.session].title}</dt><dd>${formatValue(row.value, row.unit)}</dd>
    <dt>${baseline} · 基准</dt><dd>${formatValue(row.baselineValue, row.unit)}</dd>
    <dt>基准差</dt><dd>${row.delta === null ? '未提供' : formatValue(row.delta, row.unit, true)}</dd>
    <dt>${row.session} 数据口径</dt><dd>${row.source}</dd>
    ${row.session !== baseline ? `<dt>基准口径</dt><dd>${base.source}</dd>` : ''}
    ${row.coverage ? `<dt>STEP 用量覆盖</dt><dd>${row.coverage.observed} / ${row.coverage.total}</dd>` : ''}
  </dl>`
  return { title, fields }
}

function metricDetail(id) {
  const { title, fields } = metricDetails(id, metricRows(state.ids, state.baseline), state.baseline)
  openDrawer(title, fields)
}

function toggleInlineEvidence(button) {
  const panel = document.getElementById(button.getAttribute('aria-controls'))
  const show = button.getAttribute('aria-expanded') !== 'true'
  const openButton = button.closest('.report-stats, .evidence-links').querySelector('[aria-expanded="true"]')
  if (openButton && openButton !== button) {
    openButton.setAttribute('aria-expanded', 'false')
    document.getElementById(openButton.getAttribute('aria-controls')).hidden = true
  }
  button.setAttribute('aria-expanded', String(show))
  panel.hidden = !show
  if (!show) return

  const { metrics: rows, baseline } = state.report.input
  const { title, fields } = metricDetails(button.dataset.id, rows, baseline)
  panel.innerHTML = button.classList.contains('report-stat') ? fields : `<strong>${title}</strong>${fields}`
}

function openStepEvidence(id, opener) {
  const step = evidence.find((entry) => entry.id === id)
  const session = state.report.input.sessions.find((entry) => entry.id === step.session)
  const message = JSON.parse(session.content).messages.find((entry) => entry.step === step.step)
  openDrawer(`${session.id} · STEP ${String(step.step).padStart(2, '0')} · ${step.label}`, `
    <dl class="comparison-detail-fields">
      <dt>会话</dt><dd>${sessions[session.id].title}</dd>
      <dt>工具</dt><dd><code>${escapeText(message.tool)}</code></dd>
      ${message.waitMs === undefined ? '' : `<dt>用户等待</dt><dd>${formatValue(message.waitMs, 'ms')}</dd>`}
    </dl>
    <section class="raw-request step-evidence"><h3>输入</h3><pre tabindex="0">${escapeText(message.input)}</pre></section>
    <section class="raw-request step-evidence"><h3>输出</h3><pre tabindex="0">${escapeText(message.output)}</pre></section>`, '', opener)
}

function selectIds(ids, baseline = state.baseline, focusId) {
  state.ids = ids
  state.baseline = ids.includes(baseline) ? baseline : ids[0]
  renderGroup()
  if (focusId) $(`[data-session-check="${focusId}"]`).focus()
}

const actions = {
  close: () => drawer.close(),
  group: () => $('#group-title').focus(),
  settings,
  preview,
  'close-preview': closePreview,
  generate,
  cancel,
  'save-provider': saveProvider,
  'test-connection': testConnection,
  'step-evidence': openStepEvidence,
  metric: metricDetail,
  session: (id) => openDrawer(sessions[id].title, `<span class="session-model">${sessions[id].trace} · ${sessions[id].format}</span><div class="raw-request"><pre tabindex="0">${escapeText(sessionInput(id).content)}</pre></div>`),
  definitions: () => openDrawer('数据口径', `<dl class="comparison-definitions"><dt>总耗时</dt><dd>OpenCode 优先采用首次 Prompt 到最终 assistant 完成的墙钟时间。Markdown 样例只有 Assistant 响应累计。</dd><dt>Token</dt><dd>逐 STEP 统计上报用量，扣除可识别的缓存读，并保留用量覆盖率。</dd><dt>重复动作</dt><dd>读文件按范围、命令按工作目录与原文分组。诊断记录保留重试与复测原因。</dd></dl>`),
  history: () => openDrawer('历史会话', `<ul class="scope-list">${Object.entries(sessions).map(([id, session]) => `<li><span class="sample-letter">${id}</span><button type="button" class="text-action" data-action="session" data-id="${id}">${session.title}</button></li>`).join('')}</ul>`),
}

document.addEventListener('click', (event) => {
  const button = event.target.closest('button')
  if (!button || button.disabled) return
  if (button.dataset.tab) {
    state.tab = button.dataset.tab
    renderView()
  }
  if (button.dataset.action === 'inline-evidence') toggleInlineEvidence(button)
  else actions[button.dataset.action]?.(button.dataset.id, button)
})

document.addEventListener('change', (event) => {
  const field = event.target
  if (field.id === 'baseline') selectIds(state.ids, field.value)
  if (field.id === 'select-all') selectIds(field.checked ? Object.keys(sessions) : [])
  if (field.dataset.sessionCheck) {
    const id = field.dataset.sessionCheck
    const ids = Object.keys(sessions).filter((entry) => entry === id ? field.checked : state.ids.includes(entry))
    selectIds(ids, state.baseline, id)
  }
  if (field.id === 'provider-kind') {
    const preset = presets[field.value]
    $('#provider-url').readOnly = field.value !== 'custom'
    $('#provider-url').value = preset.url
    $('#provider-model').value = preset.model
    $('#provider-key').value = ''
  }
})

$('#analysis-preview').addEventListener('input', (event) => {
  if (event.target.id === 'task-goal') state.taskGoal = event.target.value
})

drawer.addEventListener('input', (event) => {
  if (event.target.closest('#provider-form')) {
    clearTimeout(connectionTest)
    $('#connection-status').hidden = true
  }
})

drawer.addEventListener('close', () => {
  clearTimeout(connectionTest)
  const keyField = $('#provider-key')
  if (keyField) keyField.value = ''
  if (dialogOpener?.isConnected && !dialogOpener.closest('[hidden]') && !drawer.open && !drawer.contains(document.activeElement) && document.activeElement === document.body) dialogOpener.focus()
})

document.querySelectorAll('[data-icon]').forEach((element) => { element.innerHTML = icon(element.dataset.icon) })
state.report = buildReport(requestInput(), { ...state.provider })
renderGroup()
