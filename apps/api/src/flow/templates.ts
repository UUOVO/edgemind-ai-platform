export interface StepTemplate {
  key: string
  name: string
  kind: 'tool' | 'human'
  tool?: string
  input?: Record<string, unknown>
  timeoutMs?: number
  maxAttempts?: number
}

export interface FlowTemplate {
  key: string
  name: string
  description: string
  icon: 'contract' | 'receipt' | 'report'
  inputLabel: string
  inputPlaceholder: string
  defaultInput: Record<string, unknown>
  steps: StepTemplate[]
}

export const TEMPLATES: FlowTemplate[] = [
  {
    key: 'contract-review',
    name: '合同审阅',
    description: '检索合同条款 → 生成风险清单 → 法务人工复核 → 出具报告',
    icon: 'contract',
    inputLabel: '审阅主题',
    inputPlaceholder: '例如：云服务采购合同的付款与违约责任',
    defaultInput: { topic: '云服务采购合同的付款与违约责任' },
    steps: [
      {
        key: 'retrieve',
        name: '检索合同条款',
        kind: 'tool',
        tool: 'kb.search',
        input: { query: '{{input.topic}}', topK: 5 },
        timeoutMs: 25000,
        maxAttempts: 2
      },
      {
        key: 'analysis',
        name: '生成风险清单',
        kind: 'tool',
        tool: 'llm.generate',
        input: {
          system:
            '你是资深法务。基于给定的合同资料输出风险清单，每条包含：风险点、原文依据（引用编号）、影响等级、修改建议。资料不足时明确说明。',
          prompt: '审阅主题：{{input.topic}}\n\n【合同资料】\n{{knowledge}}'
        },
        timeoutMs: 45000,
        maxAttempts: 2
      },
      {
        key: 'approval',
        name: '法务复核',
        kind: 'human',
        input: {
          title: '法务复核：确认风险清单',
          detail: '请核对风险等级与修改建议是否符合公司红线。'
        }
      },
      {
        key: 'compose',
        name: '生成审阅报告',
        kind: 'tool',
        tool: 'report.compose',
        input: { title: '合同审阅报告' },
        timeoutMs: 10000,
        maxAttempts: 1
      }
    ]
  },
  {
    key: 'invoice-reimbursement',
    name: '票据报销',
    description: '视觉抽取票据字段 → 合规校验 → 财务审批 → 归档进知识库',
    icon: 'receipt',
    inputLabel: '报销说明',
    inputPlaceholder: '例如：11 月云资源费用报销',
    defaultInput: { topic: '11 月云资源服务费报销' },
    steps: [
      {
        key: 'extract',
        name: '识别票据字段',
        kind: 'tool',
        tool: 'vision.extract',
        input: { mode: 'invoice' },
        timeoutMs: 55000,
        maxAttempts: 2
      },
      {
        key: 'check',
        name: '合规校验',
        kind: 'tool',
        tool: 'llm.generate',
        input: {
          system:
            '你是财务合规审核员。根据票据字段检查：发票要素是否完整、金额与税额是否勾稽、费用类别是否符合报销制度。输出通过/不通过与原因。',
          prompt: '报销说明：{{input.topic}}\n\n【票据字段】\n{{fields}}'
        },
        timeoutMs: 45000,
        maxAttempts: 2
      },
      {
        key: 'approval',
        name: '财务审批',
        kind: 'human',
        input: { title: '财务审批：确认报销', detail: '请确认合规校验结论，并决定是否放款。' }
      },
      {
        key: 'archive',
        name: '归档到知识库',
        kind: 'tool',
        tool: 'kb.ingest',
        input: { name: '票据归档-{{input.topic}}' },
        timeoutMs: 60000,
        maxAttempts: 1
      }
    ]
  },
  {
    key: 'weekly-report',
    name: '知识库周报',
    description: '检索本周资料 → 生成结构化摘要 → 输出周报',
    icon: 'report',
    inputLabel: '周报主题',
    inputPlaceholder: '例如：本周产品与交付进展',
    defaultInput: { topic: '本周产品与交付进展' },
    steps: [
      {
        key: 'retrieve',
        name: '检索相关资料',
        kind: 'tool',
        tool: 'kb.search',
        input: { query: '{{input.topic}}', topK: 8 },
        timeoutMs: 25000,
        maxAttempts: 2
      },
      {
        key: 'summary',
        name: '生成周报摘要',
        kind: 'tool',
        tool: 'llm.generate',
        input: {
          system:
            '你是项目经理。把资料整理成周报，包含：本周进展、关键数据、风险与阻塞、下周计划。每条结论标注引用编号。',
          prompt: '周报主题：{{input.topic}}\n\n【本周资料】\n{{knowledge}}'
        },
        timeoutMs: 45000,
        maxAttempts: 2
      },
      {
        key: 'compose',
        name: '输出周报',
        kind: 'tool',
        tool: 'report.compose',
        input: { title: '知识库周报' },
        timeoutMs: 10000,
        maxAttempts: 1
      }
    ]
  }
]

export function findTemplate(key: string): FlowTemplate | undefined {
  return TEMPLATES.find((template) => template.key === key)
}
