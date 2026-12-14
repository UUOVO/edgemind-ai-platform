import {
  AlertTriangle,
  CheckCircle2,
  CircleDot,
  Clock3,
  GitBranch,
  History,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  X,
  XCircle
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Badge, Button, EmptyState, Panel, Progress } from '../components/ui'
import { flowApi } from '../lib/api'
import type { FlowRun, FlowStep, FlowTemplate } from '../lib/types'
import { cn, fmtDuration, fmtTime } from '../lib/utils'

const TERMINAL = new Set(['succeeded', 'failed', 'cancelled'])

const RUN_META: Record<string, { label: string; tone: string; icon: typeof CircleDot }> = {
  queued: { label: '排队中', tone: 'slate', icon: Clock3 },
  running: { label: '运行中', tone: 'cyan', icon: Loader2 },
  waiting_human: { label: '等待人工', tone: 'amber', icon: ShieldCheck },
  succeeded: { label: '已完成', tone: 'green', icon: CheckCircle2 },
  failed: { label: '失败', tone: 'rose', icon: XCircle },
  cancelled: { label: '已取消', tone: 'slate', icon: X }
}

const STEP_META: Record<string, { label: string; tone: string }> = {
  pending: { label: '待执行', tone: 'slate' },
  running: { label: '执行中', tone: 'cyan' },
  waiting_human: { label: '待审批', tone: 'amber' },
  succeeded: { label: '成功', tone: 'green' },
  failed: { label: '失败', tone: 'rose' },
  skipped: { label: '已跳过', tone: 'slate' }
}

function msg(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason)
}

function isAbort(reason: unknown): boolean {
  return typeof reason === 'object' && reason !== null && (reason as { name?: string }).name === 'AbortError'
}

export default function FlowPage() {
  const [templates, setTemplates] = useState<FlowTemplate[]>([])
  const [runs, setRuns] = useState<FlowRun[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [run, setRun] = useState<FlowRun | null>(null)
  const [templateKey, setTemplateKey] = useState('')
  const [topic, setTopic] = useState('')
  const [loadingRuns, setLoadingRuns] = useState(true)
  const [launching, setLaunching] = useState(false)
  const [following, setFollowing] = useState(false)
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  const loadRuns = useCallback(async () => {
    try {
      const list = await flowApi.runs()
      setRuns(list)
      setSelectedId((current) => current ?? list[0]?.id ?? null)
    } catch (reason) {
      setError(`加载运行记录失败：${msg(reason)}`)
    } finally {
      setLoadingRuns(false)
    }
  }, [])

  useEffect(() => {
    void (async () => {
      try {
        setTemplates(await flowApi.templates())
      } catch (reason) {
        setError(`加载流程模板失败：${msg(reason)}`)
      }
    })()
    void loadRuns()
  }, [loadRuns])

  useEffect(() => {
    if (!selectedId) {
      setRun(null)
      return
    }
    const controller = new AbortController()
    let active = true
    setRun(null)
    setFollowing(true)
    void (async () => {
      try {
        const detail = await flowApi.get(selectedId)
        if (!active) return
        setRun(detail)
        if (TERMINAL.has(detail.status)) {
          setFollowing(false)
          return
        }
        await flowApi.subscribe(
          selectedId,
          {
            onSnapshot: (snapshot) => {
              if (active) setRun(snapshot)
            },
            onEnd: () => {
              if (!active) return
              setFollowing(false)
              void loadRuns()
            }
          },
          controller.signal
        )
        if (active) setFollowing(false)
      } catch (reason) {
        if (!active || isAbort(reason)) return
        setError(`加载运行详情失败：${msg(reason)}`)
      } finally {
        if (active) setFollowing(false)
      }
    })()
    return () => {
      active = false
      controller.abort()
    }
  }, [selectedId, loadRuns])

  const launch = async () => {
    if (!templateKey || launching) return
    setLaunching(true)
    setError('')
    setNotice('')
    try {
      const created = await flowApi.launch(templateKey, { topic: topic.trim() })
      setRuns((previous) => [created, ...previous])
      setSelectedId(created.id)
      setRun(created)
      setTopic('')
      setNotice(`已发起「${created.title}」，正在排队执行`)
    } catch (reason) {
      setError(`发起流程失败：${msg(reason)}`)
    } finally {
      setLaunching(false)
    }
  }

  const decide = async (step: FlowStep, decision: 'approve' | 'reject') => {
    if (!run) return
    setError('')
    try {
      const next = await flowApi.approve(run.id, step.step_key, decision, notes[step.step_key] ?? '')
      setRun(next)
      setNotes((previous) => ({ ...previous, [step.step_key]: '' }))
      setNotice(`已${decision === 'approve' ? '通过' : '驳回'}「${step.name}」`)
      await loadRuns()
    } catch (reason) {
      setError(`审批失败：${msg(reason)}`)
    }
  }

  const retryStep = async (step: FlowStep) => {
    if (!run) return
    setError('')
    try {
      const next = await flowApi.retryStep(run.id, step.step_key)
      setRun(next)
      setNotice(`已重新执行「${step.name}」`)
      await loadRuns()
    } catch (reason) {
      setError(`重跑失败：${msg(reason)}`)
    }
  }

  const cancelRun = async () => {
    if (!run) return
    setError('')
    try {
      const next = await flowApi.cancel(run.id)
      setRun(next)
      setNotice('已取消该运行')
      await loadRuns()
    } catch (reason) {
      setError(`取消失败：${msg(reason)}`)
    }
  }

  const steps = useMemo(() => [...(run?.steps ?? [])].sort((a, b) => a.seq - b.seq), [run])
  const report = run && typeof run.context.report === 'string' ? run.context.report : ''

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <GitBranch size={18} className="text-accent-400" />
            <h1 className="text-xl font-semibold text-white">工作流 Agent</h1>
          </div>
          <p className="mt-1.5 max-w-2xl text-sm text-slate-400">
            流程状态机落在服务端数据库，每一步独立推进并记录耗时与重试次数；人工卡点与失败重跑都可在页面上完成。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone="violet">版本号推进</Badge>
          <Badge tone="amber">超时重试</Badge>
          <Badge tone="green">人工卡点</Badge>
        </div>
      </header>

      {notice ? (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-xs text-slate-300">
          <span className="flex-1">{notice}</span>
          <button onClick={() => setNotice('')} className="text-slate-500 hover:text-white">
            <X size={13} />
          </button>
        </div>
      ) : null}
      {error ? (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-400/25 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
          <span className="flex-1">{error}</span>
          <button onClick={() => setError('')} className="text-rose-300/70 hover:text-rose-100">
            <X size={13} />
          </button>
        </div>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-[330px_1fr]">
        <div className="space-y-4">
          <Panel className="p-4">
            <div className="flex items-center justify-between">
              <div className="text-sm font-medium text-white">流程模板</div>
              <span className="text-[10px] text-slate-500">{templates.length} 个</span>
            </div>
            <div className="mt-3 space-y-2">
              {templates.length === 0 ? (
                <div className="text-xs text-slate-500">暂无可用模板</div>
              ) : (
                templates.map((template) => (
                  <button
                    key={template.id ?? template.key}
                    onClick={() => setTemplateKey(template.key)}
                    className={cn(
                      'group w-full rounded-xl border p-3 text-left transition',
                      templateKey === template.key
                        ? 'border-accent-500/40 bg-accent-500/[0.08]'
                        : 'border-white/[0.07] bg-white/[0.02] hover:border-accent-500/30 hover:bg-white/[0.04]'
                    )}
                  >
                    <div className="flex items-center gap-2">
                      <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-accent-400">
                        <Sparkles size={14} />
                      </span>
                      <span className="text-xs font-medium text-slate-100">{template.name}</span>
                      <Badge tone="slate" className="ml-auto">
                        {template.steps.length} 步
                      </Badge>
                    </div>
                    <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500">{template.description}</p>
                    <div className="mt-1 font-mono text-[10px] text-slate-600">{template.key}</div>
                  </button>
                ))
              )}
            </div>

            {templateKey ? (
              <div className="mt-3 space-y-2 rounded-xl border border-white/[0.06] bg-white/[0.02] p-3">
                <div className="text-[11px] text-slate-500">主题（写入流程上下文，供后续步骤引用）</div>
                <div className="flex gap-2">
                  <input
                    value={topic}
                    onChange={(event) => setTopic(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') void launch()
                    }}
                    placeholder="例如：2026 年云服务采购合同"
                    className="input py-1.5 text-xs"
                  />
                  <Button variant="primary" size="sm" onClick={() => void launch()} loading={launching}>
                    <Play size={12} /> 发起
                  </Button>
                </div>
              </div>
            ) : (
              <div className="mt-3 text-[11px] text-slate-500">选择上方模板后填写主题即可发起运行。</div>
            )}
          </Panel>

          <Panel className="p-4">
            <div className="flex items-center justify-between">
              <div className="text-sm font-medium text-white">运行记录</div>
              <button
                onClick={() => void loadRuns()}
                className="flex items-center gap-1 text-[10px] text-slate-400 hover:text-accent-300"
              >
                <RefreshCw size={11} /> 刷新
              </button>
            </div>
            <div className="mt-3 space-y-1.5">
              {loadingRuns ? (
                <div className="text-xs text-slate-500">加载中…</div>
              ) : runs.length === 0 ? (
                <div className="text-xs text-slate-500">还没有运行记录，选择上方模板开始。</div>
              ) : (
                runs.map((item) => {
                  const meta = RUN_META[item.status] ?? RUN_META.queued
                  return (
                    <button
                      key={item.id}
                      onClick={() => setSelectedId(item.id)}
                      className={cn(
                        'w-full rounded-xl border px-3 py-2 text-left transition',
                        item.id === selectedId
                          ? 'border-accent-500/40 bg-accent-500/[0.08]'
                          : 'border-white/[0.06] bg-white/[0.02] hover:border-white/15'
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[11px] text-slate-200">{item.title}</span>
                        <Badge tone={meta.tone}>{meta.label}</Badge>
                      </div>
                      <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-slate-500">
                        <span>{fmtTime(item.created_at)}</span>
                        <span>rev {item.rev}</span>
                      </div>
                    </button>
                  )
                })
              )}
            </div>
          </Panel>
        </div>

        {run ? (
          <div className="space-y-4">
            <Panel className="p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="truncate text-base font-semibold text-white">{run.title}</h2>
                    <Badge tone={(RUN_META[run.status] ?? RUN_META.queued).tone}>
                      {(RUN_META[run.status] ?? RUN_META.queued).label}
                    </Badge>
                    {following ? (
                      <span className="flex items-center gap-1 text-[10px] text-accent-300">
                        <Loader2 size={11} className="animate-spin" /> 实时订阅中
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-3 font-mono text-[10px] text-slate-500">
                    <span>{run.id}</span>
                    <span>{run.definition_key}</span>
                    <span>rev {run.rev}</span>
                    <span>创建 {fmtTime(run.created_at)}</span>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => void loadRuns()}>
                    <RotateCcw size={12} /> 刷新列表
                  </Button>
                  {!TERMINAL.has(run.status) ? (
                    <Button size="sm" variant="danger" onClick={() => void cancelRun()}>
                      <X size={12} /> 取消运行
                    </Button>
                  ) : null}
                </div>
              </div>

              <div className="mt-4">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>
                    步骤 {run.steps.filter((step) => step.status === 'succeeded').length}/{run.steps.length}
                  </span>
                  <span>
                    {run.steps.find((step) => step.status === 'running' || step.status === 'waiting_human')?.name ??
                      '等待推进'}
                  </span>
                </div>
                <div className="mt-1.5">
                  <Progress
                    value={
                      (run.steps.filter((step) => step.status === 'succeeded').length /
                        Math.max(run.steps.length, 1)) *
                      100
                    }
                  />
                </div>
              </div>
            </Panel>

            <div className="grid gap-4 xl:grid-cols-[1.25fr_1fr]">
              <Panel className="p-4">
                <div className="flex items-center justify-between">
                  <div className="text-sm font-medium text-white">步骤时间线</div>
                  <span className="text-[10px] text-slate-500">失败步骤可重跑</span>
                </div>
                <div className="mt-3 space-y-2">
                  {steps.length === 0 ? (
                    <div className="text-xs text-slate-500">运行尚未生成步骤</div>
                  ) : (
                    steps.map((step, index) => (
                      <StepCard
                        key={step.id}
                        step={step}
                        index={index}
                        note={notes[step.step_key] ?? ''}
                        onNote={(value) => setNotes((previous) => ({ ...previous, [step.step_key]: value }))}
                        onApprove={(decision) => void decide(step, decision)}
                        onRetry={() => void retryStep(step)}
                      />
                    ))
                  )}
                </div>
              </Panel>

              <div className="space-y-4">
                <Panel className="p-4">
                  <div className="flex items-center gap-2 text-sm font-medium text-white">
                    <History size={14} className="text-accent-400" /> 流程产出
                  </div>
                  {report ? (
                    <pre className="mt-3 max-h-[340px] overflow-auto whitespace-pre-wrap rounded-xl border border-white/[0.06] bg-ink-900/60 p-3 text-[11px] leading-relaxed text-slate-300">
                      {report}
                    </pre>
                  ) : (
                    <div className="mt-3 text-[11px] leading-relaxed text-slate-500">
                      流程完成后会在这里展示 Markdown 报告。
                    </div>
                  )}
                  <div className="mt-3 max-h-48 overflow-auto rounded-xl border border-white/[0.06] bg-ink-900/50 p-2.5">
                    <div className="text-[10px] text-slate-500">运行上下文</div>
                    <pre className="mt-1 whitespace-pre-wrap break-all font-mono text-[10px] text-slate-400">
                      {JSON.stringify(run.context, null, 2)}
                    </pre>
                  </div>
                </Panel>

                <Panel className="p-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-sm font-medium text-white">
                      <CircleDot size={14} className="text-accent-400" /> 运行日志
                    </div>
                    <span className="text-[10px] text-slate-500">{run.logs.length} 条</span>
                  </div>
                  {run.logs.length === 0 ? (
                    <div className="mt-2 text-[11px] text-slate-500">暂无日志</div>
                  ) : (
                    <div className="mt-2 max-h-64 space-y-1 overflow-auto rounded-xl border border-white/[0.06] bg-ink-900/50 p-2.5 font-mono text-[10px]">
                      {run.logs.map((log, index) => (
                        <div
                          key={`${log.ts}-${index}`}
                          className={cn(
                            'flex gap-2',
                            log.level === 'error'
                              ? 'text-rose-300'
                              : log.level === 'warn'
                                ? 'text-amber-300'
                                : 'text-slate-400'
                          )}
                        >
                          <span className="shrink-0 text-slate-600">{fmtTime(log.ts)}</span>
                          <span>{log.message}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </Panel>

                <Panel className="p-4">
                  <div className="flex items-center gap-2 text-sm font-medium text-white">
                    <AlertTriangle size={14} className="text-amber-400" /> 死信记录
                  </div>
                  {run.deadLetter.length === 0 ? (
                    <div className="mt-2 text-[11px] text-slate-500">暂无死信记录</div>
                  ) : (
                    <div className="mt-2 space-y-2">
                      {run.deadLetter.map((item, index) => (
                        <div
                          key={`${item.stepKey}-${item.at}-${index}`}
                          className="rounded-lg border border-rose-400/20 bg-rose-500/10 p-2 text-[10px] text-rose-200"
                        >
                          <div className="font-mono">
                            {item.stepKey} · {fmtTime(item.at)}
                          </div>
                          <div className="mt-0.5 leading-relaxed">{item.error}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </Panel>
              </div>
            </div>
          </div>
        ) : (
          <Panel className="flex min-h-[420px] items-center justify-center">
            <EmptyState
              icon={<GitBranch size={24} />}
              title={selectedId ? '正在加载运行详情…' : '选择一个流程开始'}
              desc="左侧模板内置检索、生成、人工审批与报告组装等标准步骤，每一步都有超时、重试与日志。"
            />
          </Panel>
        )}
      </div>
    </div>
  )
}

function StepCard({
  step,
  index,
  note,
  onNote,
  onApprove,
  onRetry
}: {
  step: FlowStep
  index: number
  note: string
  onNote: (value: string) => void
  onApprove: (decision: 'approve' | 'reject') => void
  onRetry: () => void
}) {
  const meta = STEP_META[step.status] ?? STEP_META.pending
  return (
    <div
      className={cn(
        'rounded-xl border p-3 transition',
        step.status === 'running'
          ? 'border-accent-500/40 bg-accent-500/[0.06]'
          : step.status === 'waiting_human'
            ? 'border-amber-400/35 bg-amber-400/[0.06]'
            : step.status === 'failed'
              ? 'border-rose-400/30 bg-rose-500/[0.05]'
              : 'border-white/[0.06] bg-white/[0.015]'
      )}
    >
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-white/10 bg-white/[0.04] font-mono text-[10px] text-slate-400">
          {step.seq || index + 1}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-100">{step.name}</span>
            <Badge tone={meta.tone}>{meta.label}</Badge>
            {step.kind === 'human' ? <Badge tone="violet">人工卡点</Badge> : null}
            <span className="ml-auto font-mono text-[10px] text-slate-500">
              {step.attempts}/{step.max_attempts} 次
              {step.duration_ms !== null ? ` · ${fmtDuration(step.duration_ms)}` : ''}
            </span>
          </div>

          <div className="mt-1 flex flex-wrap gap-2 text-[10px] text-slate-500">
            {step.tool ? <span className="font-mono">{step.tool}</span> : null}
            {step.timeout_ms ? <span>超时 {Math.round(step.timeout_ms / 1000)}s</span> : null}
            <span className="font-mono">{step.step_key}</span>
            {step.error ? <span className="text-rose-300">{step.error}</span> : null}
            {step.approval?.decision ? (
              <span className={step.approval.decision === 'approve' ? 'text-emerald-300' : 'text-rose-300'}>
                人工{step.approval.decision === 'approve' ? '通过' : '驳回'}
                {step.approval.note ? `：${step.approval.note}` : ''}
              </span>
            ) : null}
          </div>

          {step.status === 'waiting_human' ? (
            <div className="mt-2 rounded-lg border border-white/[0.06] bg-ink-900/50 p-2.5">
              <div className="text-[11px] leading-relaxed text-slate-300">
                {String((step.input?.detail as string | undefined) ?? '请确认该步骤是否继续')}
              </div>
              <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                <input
                  value={note}
                  onChange={(event) => onNote(event.target.value)}
                  placeholder="审批意见（可选）"
                  className="input py-1.5 text-xs"
                />
                <div className="flex gap-2">
                  <Button size="sm" variant="primary" onClick={() => onApprove('approve')}>
                    <CheckCircle2 size={12} /> 通过
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => onApprove('reject')}>
                    <XCircle size={12} /> 驳回
                  </Button>
                </div>
              </div>
            </div>
          ) : null}

          {step.status === 'failed' ? (
            <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-rose-400/20 bg-rose-500/10 px-2.5 py-2">
              <span className="text-[11px] text-rose-200">{step.error ?? '执行失败'}</span>
              <Button size="sm" onClick={onRetry}>
                <RefreshCw size={11} /> 重跑
              </Button>
            </div>
          ) : null}

          {step.status === 'succeeded' && step.output !== null && step.output !== undefined ? (
            <div className="mt-2 max-h-24 overflow-auto whitespace-pre-wrap rounded-lg border border-white/[0.05] bg-ink-900/40 px-2.5 py-2 text-[10px] leading-relaxed text-slate-400">
              {typeof step.output === 'string' ? step.output : JSON.stringify(step.output, null, 2)}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
