import type { ChatMessage, VisionMode } from './llm.types'

/**
 * Mock provider：无任何外部依赖时可完整跑通全链路。
 * - 向量：字符 bigram 哈希到固定维度并归一化，能保留一定的字面相似度
 * - 对话：识别 RAG 的【资料】块，输出带引用编号的结论式回答
 */
export function mockEmbed(texts: string[], dim: number): number[][] {
  return texts.map((text) => {
    const vec = new Array<number>(dim).fill(0)
    const normalized = text.toLowerCase().replace(/\s+/g, ' ')
    for (let index = 0; index < normalized.length - 1; index++) {
      const gram = normalized.slice(index, index + 2)
      if (!gram.trim()) continue
      let hash = 2166136261
      for (let cursor = 0; cursor < gram.length; cursor++) {
        hash ^= gram.charCodeAt(cursor)
        hash = Math.imul(hash, 16777619)
      }
      const slot = Math.abs(hash) % dim
      const sign = (hash & 1) === 0 ? 1 : -1
      vec[slot] += sign
    }
    const norm = Math.sqrt(vec.reduce((sum, value) => sum + value * value, 0)) || 1
    return vec.map((value) => value / norm)
  })
}

function extractContext(messages: ChatMessage[]): string {
  const user = messages.filter((item) => item.role === 'user').map((item) => item.content).join('\n')
  const matched = user.match(/【资料】([\s\S]*?)【问题】/)
  return matched ? matched[1].trim() : ''
}

export function mockChat(messages: ChatMessage[], json = false): string {
  const context = extractContext(messages)
  if (json) {
    return JSON.stringify({
      verdict: 'pass',
      risks: [
        { level: 'medium', title: '付款周期与验收节点绑定不明确', suggestion: '明确验收标准与付款触发条件' },
        { level: 'low', title: '违约责任表述较笼统', suggestion: '补充逾期违约金计算方式' }
      ],
      summary: 'Mock 模式下返回的结构化示例结果，用于验证解析与回填链路。'
    })
  }

  if (!context) {
    return '（Mock 模型）当前未配置真实模型密钥，这是用于验证链路的占位回答。配置 GLM_API_KEY 后即可获得真实生成结果。'
  }

  const blocks = context
    .split(/\n(?=\[\d+\])/)
    .map((item) => item.trim())
    .filter(Boolean)

  const citations = blocks.map((_, index) => `[${index + 1}]`).slice(0, 3)
  const firstLine = blocks[0]?.replace(/^\[\d+\][^\n]*\n?/, '').replace(/\s+/g, ' ').slice(0, 90) ?? ''

  return [
    `结论：根据资料，相关内容集中在 ${citations.join('、') || '[1]'}。`,
    firstLine ? `依据：${firstLine}…` : '依据：资料中未提及具体细节。',
    '说明：以上为 Mock 模式生成的示例回答，用于验证检索、引用与流式输出链路。'
  ].join('\n')
}

export function mockVision(mode: VisionMode): { text: string; json: Record<string, unknown> } {
  const invoice = {
    invoiceNumber: 'MOCK-20251213-001',
    issueDate: '2025-12-13',
    seller: '示例供应商有限公司',
    buyer: 'EdgeMind 演示企业',
    amount: 12800.0,
    tax: 754.72,
    currency: 'CNY',
    items: [{ name: '企业 AI 平台服务费', quantity: 1, amount: 12800.0 }]
  }
  const table = {
    columns: ['项目', '数量', '金额'],
    rows: [
      ['知识库授权', '1', '6800'],
      ['工作流引擎', '1', '6000']
    ]
  }
  const json = mode === 'table' ? table : invoice
  return {
    text: `Mock 识别结果（${mode}）：\n${JSON.stringify(json, null, 2)}`,
    json
  }
}
