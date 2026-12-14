/**
 * 端到端冒烟测试（通过真实 HTTP 接口，不依赖内部实现）：
 * 登录 → 文档入库 → 检索 → 问答 → 评测 → 工作流审批 → 多模态识别回写
 * 运行前请先启动 API：npm run dev:api
 */
const BASE = process.env.SMOKE_BASE ?? 'http://127.0.0.1:8080'
const EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@edgemind.local'
const PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? 'Admin@12345'
const PNG_1PX =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

interface Result {
  name: string
  ok: boolean
  detail: string
  ms: number
}

const results: Result[] = []
let token = ''

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (init.body && !(init.body instanceof FormData)) headers.set('Content-Type', 'application/json')
  const response = await fetch(`${BASE}${path}`, { ...init, headers })
  const text = await response.text()
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`${path} 返回 ${response.status}：${text.slice(0, 300)}`)
  }
  return (text ? JSON.parse(text) : undefined) as T
}

async function step(name: string, run: () => Promise<string>): Promise<void> {
  const startedAt = Date.now()
  try {
    const detail = await run()
    results.push({ name, ok: true, detail, ms: Date.now() - startedAt })
    console.log(`✓ ${name}：${detail}`)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    results.push({ name, ok: false, detail, ms: Date.now() - startedAt })
    console.error(`✗ ${name}：${detail}`)
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitFor<T>(
  label: string,
  run: () => Promise<T | null>,
  timeoutMs = 90_000,
  intervalMs = 800
): Promise<T> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await run()
    if (value) return value
    await sleep(intervalMs)
  }
  throw new Error(`${label} 超时（${Math.round(timeoutMs / 1000)}s）`)
}

async function main() {
  console.log(`冒烟测试目标：${BASE}\n`)

  await step('健康检查', async () => {
    const health = await api<{ ok: boolean; database: string; provider: string }>('/api/health')
    return `database=${health.database}, provider=${health.provider}`
  })

  await step('管理员登录', async () => {
    const result = await api<{ accessToken: string; user: { role: string; orgName: string } }>(
      '/api/auth/login',
      { method: 'POST', body: JSON.stringify({ email: EMAIL, password: PASSWORD }) }
    )
    token = result.accessToken
    return `${result.user.orgName} / role=${result.user.role}`
  })

  const stamp = Date.now()
  const docName = `冒烟测试合同-${stamp}.txt`
  await step('文本入库（异步流水线）', async () => {
    const created = await api<{ id: string }>('/api/kb/documents/text', {
      method: 'POST',
      body: JSON.stringify({
        name: docName,
        text: `付款条款：合同总金额 480,000 元，按季度支付，每季度 120,000 元。
甲方在收到合规发票后 30 日内完成付款，逾期按未付金额万分之五每日计违约金，累计不超过 10%。
服务可用性低于 99.5% 时，乙方按当月服务费 10% 赔付；连续两个月未达标，甲方有权解除合同。`
      })
    })
    const ready = await waitFor('文档入库', async () => {
      const doc = await api<{ status: string; chunk_count: number; error: string | null }>(
        `/api/kb/documents/${created.id}`
      )
      return doc.status === 'ready' ? doc : null
    })
    return `docId=${created.id}, chunks=${ready.chunk_count}`
  })

  await step('混合检索', async () => {
    const result = await api<{ hits: { docName: string; score: number }[] }>('/api/kb/search', {
      method: 'POST',
      body: JSON.stringify({ query: '逾期付款违约金怎么算', topK: 5, rerank: false })
    })
    if (!result.hits.length) throw new Error('没有召回结果')
    return `hits=${result.hits.length}, top1=${result.hits[0].docName}（${result.hits[0].score}）`
  })

  await step('问答与引用（非流式）', async () => {
    const result = await api<{ answer: string; citations: unknown[] }>('/api/kb/ask', {
      method: 'POST',
      body: JSON.stringify({ question: '逾期付款违约金怎么计算？', topK: 5, stream: false })
    })
    if (!result.answer) throw new Error('回答为空')
    return `answer=${result.answer.length} 字, citations=${result.citations.length}`
  })

  await step('示例文档 + 评测运行', async () => {
    await api('/api/kb/documents/samples', { method: 'POST' })
    await waitFor('示例文档入库', async () => {
      const docs = await api<{ name: string; status: string }[]>('/api/kb/documents')
      const samples = docs.filter((doc) => doc.name.includes('云服务采购合同') || doc.name.includes('报销管理制度'))
      return samples.length >= 2 && samples.every((doc) => doc.status === 'ready' || doc.status === 'failed')
        ? true
        : null
    })
    const run = await api<{ metrics: { hitRate: number; mrr: number; avgLatencyMs: number; total: number } }>(
      '/api/kb/eval/runs',
      { method: 'POST', body: JSON.stringify({ topK: 5, withAnswer: true, withJudge: false }) }
    )
    return `cases=${run.metrics.total}, hitRate=${(run.metrics.hitRate * 100).toFixed(0)}%, MRR=${run.metrics.mrr.toFixed(3)}, ${run.metrics.avgLatencyMs}ms`
  })

  await step('工作流：发起 → 人工审批 → 完成', async () => {
    const run = await api<{ id: string }>('/api/flow/runs', {
      method: 'POST',
      body: JSON.stringify({
        templateKey: 'contract-review',
        input: { topic: '云服务采购合同的付款与违约责任' }
      })
    })
    const waiting = await waitFor('等待人工卡点', async () => {
      const snapshot = await api<{ status: string; steps: { step_key: string; status: string }[] }>(
        `/api/flow/runs/${run.id}`
      )
      return snapshot.status === 'waiting_human' ? snapshot : null
    }, 240_000)
    const approvalStep = waiting.steps.find((item) => item.status === 'waiting_human')
    if (!approvalStep) throw new Error('没有进入人工卡点的步骤')

    await api(`/api/flow/runs/${run.id}/approve`, {
      method: 'POST',
      body: JSON.stringify({ stepKey: approvalStep.step_key, decision: 'approve', note: '冒烟测试自动通过' })
    })
    const finished = await waitFor('流程完成', async () => {
      const snapshot = await api<{ status: string; context: { report?: string } }>(
        `/api/flow/runs/${run.id}`
      )
      return snapshot.status === 'succeeded' ? snapshot : null
    }, 240_000)
    if (!finished.context.report) throw new Error('流程没有生成报告')
    return `runId=${run.id}, report=${finished.context.report.length} 字`
  })

  await step('多模态：上传 → 识别 → 回写知识库', async () => {
    const form = new FormData()
    form.append('file', new Blob([Buffer.from(PNG_1PX, 'base64')], { type: 'image/png' }), 'invoice.png')
    form.append('mode', 'invoice')
    const asset = await api<{ id: string }>('/api/vision/assets', { method: 'POST', body: form })
    await waitFor('视觉识别', async () => {
      const detail = await api<{ status: string }>(`/api/vision/assets/${asset.id}`)
      return detail.status === 'done' ? true : null
    })
    const writeback = await api<{ document: { id: string } }>(
      `/api/vision/assets/${asset.id}/writeback`,
      { method: 'POST', body: JSON.stringify({ target: 'kb' }) }
    )
    return `assetId=${asset.id}, docId=${writeback.document.id}`
  })

  await step('审计流水（admin）', async () => {
    const logs = await api<{ action: string }[]>('/api/audit/logs?limit=5')
    return `最近 ${logs.length} 条，如 ${logs[0]?.action ?? '-'}`
  })

  const failed = results.filter((item) => !item.ok)
  console.log('\n================ 冒烟结果 ================')
  for (const item of results) {
    console.log(`${item.ok ? 'PASS' : 'FAIL'}  ${item.name}  ${item.ms}ms  ${item.detail}`)
  }
  console.log(`\n合计 ${results.length} 项，通过 ${results.length - failed.length} 项`)
  if (failed.length) process.exit(1)
}

main().catch((error) => {
  console.error('冒烟测试异常：', error)
  process.exit(1)
})
