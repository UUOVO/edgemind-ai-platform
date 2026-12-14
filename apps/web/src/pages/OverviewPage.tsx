import {
  ArrowUpRight,
  BrainCircuit,
  Database,
  FileStack,
  GitBranch,
  Layers,
  RefreshCw,
  ScanEye,
  ShieldCheck,
  Sparkles,
  Zap
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Badge, Button, EmptyState, Panel, Spinner, Stat } from '../components/ui'
import { systemApi } from '../lib/api'
import type { HealthInfo, OverviewData } from '../lib/types'
import { fmtDuration, fmtTime, pct } from '../lib/utils'

const MODULES = [
  {
    to: '/kb',
    icon: Database,
    title: '企业级知识库',
    desc: '上传 → 解析 → 切分 → 向量化 → 混合检索 → 重排 → 带引用回答 → 评测回归',
    points: ['服务端 PDF/DOCX 解析与分块', 'pgvector 向量 + 关键词 RRF 融合', 'Hit@K / MRR / 引用命中率'],
    tone: 'from-cyan-400/15'
  },
  {
    to: '/flow',
    icon: GitBranch,
    title: '工作流 Agent',
    desc: '显式状态机落库 + 工具注册表 + 超时重试 + 人工卡点 + SSE 实时快照',
    points: ['每一步独立事务与版本号', '人工审批与失败步骤重跑', '死信记录与完整运行日志'],
    tone: 'from-violet-400/15'
  },
  {
    to: '/vision',
    icon: ScanEye,
    title: '多模态识别',
    desc: '图片上传 → 异步识别队列 → 结构化抽取 → 回写知识库或发起报销流程',
    points: ['票据 / 截图 / 表格三种模式', '识别进度实时轮询', '一键回写知识库与审批流'],
    tone: 'from-emerald-400/15'
  }
]

export default function OverviewPage() {
  const [overview, setOverview] = useState<OverviewData | null>(null)
  const [health, setHealth] = useState<HealthInfo | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [data, info] = await Promise.all([systemApi.overview(), systemApi.health()])
      setOverview(data)
      setHealth(info)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const flow = overview?.flow
  const queue = overview?.queue ?? {}
  const evalInfo = overview?.eval ?? null
  const metrics = evalInfo?.metrics ?? null
  const audit = overview?.audit ?? []

  return (
    <div className="space-y-8">
      <section className="relative overflow-hidden rounded-3xl border border-white/[0.07] bg-white/[0.02] px-6 py-8 sm:px-10 sm:py-12">
        <div className="grid-bg absolute inset-0 opacity-60" />
        <div className="relative">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="cyan">
              <Sparkles size={11} /> NestJS + PostgreSQL/pgvector
            </Badge>
            <Badge tone="violet">多租户 · JWT · 全链路审计</Badge>
            <Badge tone="green">
              {health?.ok ? '服务在线' : loading ? '检测中' : '状态未知'}
            </Badge>
          </div>
          <h1 className="mt-5 max-w-3xl text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">
            <span className="text-gradient">把 RAG、Agent、多模态</span>
            <br />
            收进同一套服务端平台
          </h1>
          <p className="mt-4 max-w-2xl text-sm leading-relaxed text-slate-400">
            文档解析、向量入库与视觉识别全部由服务端异步队列驱动，前端只负责交互与流式渲染。
            所有数据按租户隔离持久化在 PostgreSQL，密钥只存在服务端环境变量。
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link to="/kb" className="btn btn-primary">
              进入知识库 <ArrowUpRight size={14} />
            </Link>
            <Link to="/flow" className="btn btn-ghost">
              运行工作流
            </Link>
            <Link to="/vision" className="btn btn-ghost">
              识别票据
            </Link>
            <Button onClick={() => void load()} loading={loading}>
              <RefreshCw size={14} /> 刷新数据
            </Button>
          </div>
        </div>
      </section>

      {error ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-400/25 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
          <span>加载总览失败：{error}</span>
          <Button size="sm" onClick={() => void load()}>
            重试
          </Button>
        </div>
      ) : null}

      {loading && !overview ? (
        <Panel className="flex min-h-[140px] items-center justify-center">
          <Spinner label="正在读取运行时概览…" />
        </Panel>
      ) : null}

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="文档数"
          value={overview?.kb.documents ?? 0}
          hint={`可检索 ${overview?.kb.ready ?? 0} 篇 · 失败 ${overview?.kb.failed ?? 0} 篇`}
          icon={<FileStack size={15} />}
        />
        <Stat
          label="知识块数"
          value={overview?.kb.chunks ?? 0}
          hint={`向量 ${overview?.kb.embeddings ?? 0} 条`}
          icon={<Layers size={15} />}
          tone="violet"
        />
        <Stat
          label="待人工审批"
          value={flow?.waiting_human ?? 0}
          hint={`排队 ${flow?.queued ?? 0} · 运行中 ${flow?.running ?? 0}`}
          icon={<ShieldCheck size={15} />}
          tone="green"
        />
        <Stat
          label="多模态资产"
          value={overview?.vision.assets ?? 0}
          hint={`已识别 ${overview?.vision.done ?? 0} 张`}
          icon={<ScanEye size={15} />}
        />
      </section>

      <section className="grid gap-4 lg:grid-cols-[1.1fr_1fr]">
        <Panel className="p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Zap size={15} className="text-accent-400" /> 模型与存储
            </div>
            <Badge tone={overview?.model.hasKey ? 'green' : 'amber'}>
              {overview?.model.hasKey ? '密钥已配置' : '未配置密钥'}
            </Badge>
          </div>
          <div className="mt-4 space-y-2 text-xs">
            <Row label="模型提供方" value={overview?.model.provider ?? '-'} />
            <Row label="对话模型" value={overview?.model.models.chat ?? '-'} />
            <Row label="视觉模型" value={overview?.model.models.vision ?? '-'} />
            <Row label="向量模型" value={overview?.model.models.embed ?? '-'} />
            <Row label="向量维度" value={overview?.model.embedDim ? `${overview.model.embedDim} 维` : '-'} />
            <Row label="数据库" value={overview?.database ?? health?.database ?? '-'} />
            <Row label="对象存储" value={overview?.storage ?? health?.storage ?? '-'} />
            <Row
              label="任务队列"
              value={`排队 ${queue.queued ?? 0} / 运行 ${queue.running ?? 0} / 失败 ${queue.failed ?? 0}`}
            />
            <Row label="服务版本" value={health?.version ?? '-'} />
          </div>
        </Panel>

        <Panel className="p-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <BrainCircuit size={15} className="text-accent-400" /> 最近一次评测
          </div>
          {metrics ? (
            <>
              <div className="mt-1 text-[11px] text-slate-500">
                {evalInfo
                  ? `${fmtTime(evalInfo.created_at)} · Top ${metrics.topK} · ${metrics.total} 条用例`
                  : ''}
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
                <Metric label="Hit 率" value={pct(metrics.hitRate)} />
                <Metric label="MRR" value={metrics.mrr.toFixed(3)} />
                <Metric label="关键词覆盖" value={pct(metrics.keywordCoverage)} />
                <Metric label="引用命中" value={pct(metrics.citationRate)} />
                <Metric label="回答覆盖" value={pct(metrics.answerCoverage)} />
                <Metric label="平均时延" value={fmtDuration(metrics.avgLatencyMs)} />
              </div>
              <Link
                to="/kb"
                className="mt-3 inline-flex items-center gap-1 text-[11px] text-accent-300 hover:text-accent-200"
              >
                前往评测页查看明细 <ArrowUpRight size={11} />
              </Link>
            </>
          ) : (
            <div className="mt-3">
              <EmptyState
                icon={<BrainCircuit size={20} />}
                title="还没有评测记录"
                desc="在「知识库 → 评测」中运行一次黄金评测集，这里会展示 Hit / MRR / 引用命中率等指标。"
              />
            </div>
          )}
        </Panel>
      </section>

      <section className="grid gap-4 lg:grid-cols-[1.1fr_1fr]">
        <Panel className="p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <ShieldCheck size={15} className="text-accent-400" /> 最近审计流水
            </div>
            <span className="text-[10px] text-slate-500">{audit.length} 条</span>
          </div>
          {audit.length === 0 ? (
            <div className="mt-3 text-xs text-slate-500">暂无审计记录</div>
          ) : (
            <div className="mt-3 space-y-1.5">
              {audit.slice(0, 8).map((item, index) => (
                <div
                  key={`${item.created_at}-${index}`}
                  className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.05] bg-white/[0.02] px-2.5 py-2 text-[11px]"
                >
                  <div className="min-w-0">
                    <div className="truncate text-slate-300">
                      <span className="font-mono text-accent-300">{item.action}</span>
                      <span className="ml-1.5 text-slate-500">{item.resource_type}</span>
                    </div>
                    <div className="truncate text-[10px] text-slate-500">{item.actor_email ?? '系统'}</div>
                  </div>
                  <div className="shrink-0 text-right">
                    <Badge tone={(item.status_code ?? 0) >= 400 ? 'rose' : 'slate'}>
                      {item.status_code ?? '-'}
                    </Badge>
                    <div className="mt-0.5 font-mono text-[10px] text-slate-500">{fmtTime(item.created_at)}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <div className="space-y-4">
          {MODULES.map((module) => (
            <Link key={module.to} to={module.to} className="group block">
              <Panel hover className="relative overflow-hidden p-4">
                <div
                  className={`absolute -right-10 -top-10 h-28 w-28 rounded-full bg-gradient-to-b ${module.tone} to-transparent blur-2xl`}
                />
                <div className="flex items-center gap-2.5">
                  <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-accent-400">
                    <module.icon size={15} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-white">{module.title}</div>
                    <div className="truncate text-[11px] text-slate-500">{module.points.join(' · ')}</div>
                  </div>
                  <ArrowUpRight size={15} className="ml-auto text-slate-600 transition group-hover:text-accent-400" />
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-slate-400">{module.desc}</p>
              </Panel>
            </Link>
          ))}
        </div>
      </section>
    </div>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-white/[0.04] pb-2 last:border-0 last:pb-0">
      <span className="text-slate-500">{label}</span>
      <span className="truncate font-mono text-[11px] text-slate-200">{value}</span>
    </div>
  )
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-2">
      <div className="text-[10px] text-slate-500">{label}</div>
      <div className="mt-0.5 font-mono text-sm text-white">{value}</div>
    </div>
  )
}
