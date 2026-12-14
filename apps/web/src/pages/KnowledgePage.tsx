import {
  CheckCircle2,
  ChevronRight,
  Database,
  FileText,
  FlaskConical,
  Loader2,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
  XCircle
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Badge, Button, EmptyState, Panel, Progress, Tabs } from '../components/ui'
import { evalApi, kbApi } from '../lib/api'
import type { Citation, EvalCase, EvalDataset, EvalRun, KbDocument, SearchHit } from '../lib/types'
import { fmtBytes, fmtDuration, fmtTime, pct } from '../lib/utils'

type TabKey = 'docs' | 'ask' | 'eval'

const STATUS_META: Record<string, { label: string; tone: string }> = {
  queued: { label: '排队中', tone: 'slate' },
  parsing: { label: '解析中', tone: 'cyan' },
  chunking: { label: '切分中', tone: 'cyan' },
  embedding: { label: '向量化', tone: 'violet' },
  ready: { label: '可检索', tone: 'green' },
  failed: { label: '失败', tone: 'rose' }
}

function msg(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason)
}

function isAbort(reason: unknown): boolean {
  return typeof reason === 'object' && reason !== null && (reason as { name?: string }).name === 'AbortError'
}

export default function KnowledgePage() {
  const [tab, setTab] = useState<TabKey>('docs')
  const [docs, setDocs] = useState<KbDocument[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState<{ name: string; percent: number } | null>(null)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [dragOver, setDragOver] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const refresh = useCallback(async () => {
    try {
      const list = await kbApi.list()
      setDocs(list)
    } catch (reason) {
      setError(`加载文档列表失败：${msg(reason)}`)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const pending = docs.some((doc) => doc.status !== 'ready' && doc.status !== 'failed')
  useEffect(() => {
    if (!pending) return
    const timer = window.setInterval(() => {
      void refresh()
    }, 1500)
    return () => window.clearInterval(timer)
  }, [pending, refresh])

  const handleFiles = async (files: File[]) => {
    if (!files.length || busy) return
    setBusy(true)
    setError('')
    setNotice('')
    let created = 0
    for (const file of files) {
      setUploading({ name: file.name, percent: 0 })
      try {
        const doc = await kbApi.upload(file, (percent) => setUploading({ name: file.name, percent }))
        setDocs((previous) => [doc, ...previous.filter((item) => item.id !== doc.id)])
        created += 1
      } catch (reason) {
        setError(`${file.name} 上传失败：${msg(reason)}`)
      }
    }
    setUploading(null)
    setBusy(false)
    if (created) setNotice(`已提交 ${created} 个文档，服务端正在解析与向量化，列表会自动刷新`)
    await refresh()
  }

  const loadSamples = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const result = await kbApi.loadSamples()
      setNotice(`已载入 ${result.created} 篇示例文档，可直接切到「检索问答」提问`)
      setDocs(result.documents)
      await refresh()
    } catch (reason) {
      setError(`载入示例失败：${msg(reason)}`)
    } finally {
      setBusy(false)
    }
  }

  const removeDoc = async (doc: KbDocument) => {
    try {
      await kbApi.remove(doc.id)
      setDocs((previous) => previous.filter((item) => item.id !== doc.id))
      setNotice(`已删除「${doc.name}」及其知识块`)
    } catch (reason) {
      setError(`删除失败：${msg(reason)}`)
    }
  }

  const reindexDoc = async (doc: KbDocument) => {
    try {
      const next = await kbApi.reindex(doc.id)
      setDocs((previous) => previous.map((item) => (item.id === next.id ? next : item)))
      setNotice(`已重建「${doc.name}」的索引`)
    } catch (reason) {
      setError(`重建索引失败：${msg(reason)}`)
    }
  }

  const readyDocs = docs.filter((doc) => doc.status === 'ready')

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Database size={18} className="text-accent-400" />
            <h1 className="text-xl font-semibold text-white">企业级知识库</h1>
          </div>
          <p className="mt-1.5 max-w-2xl text-sm text-slate-400">
            文档在服务端完成解析、切分与向量化，检索使用 pgvector 余弦 + 关键词 RRF 融合，答案带可追溯引用。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="cyan">{readyDocs.length} 篇可检索</Badge>
          <Badge tone="violet">{docs.reduce((sum, doc) => sum + doc.chunk_count, 0)} 个知识块</Badge>
        </div>
      </header>

      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { key: 'docs', label: '文档库', icon: <FileText size={13} /> },
          { key: 'ask', label: '检索问答', icon: <Search size={13} /> },
          { key: 'eval', label: '评测', icon: <FlaskConical size={13} /> }
        ]}
      />

      {notice ? (
        <div className="flex items-start gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-xs text-slate-300">
          <Sparkles size={13} className="mt-0.5 shrink-0 text-accent-400" />
          <span className="flex-1">{notice}</span>
          <button onClick={() => setNotice('')} className="text-slate-500 hover:text-white">
            <X size={13} />
          </button>
        </div>
      ) : null}

      {error ? (
        <div className="flex items-start gap-2 rounded-xl border border-rose-400/25 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
          <span className="flex-1">{error}</span>
          <button onClick={() => setError('')} className="text-rose-300/70 hover:text-rose-100">
            <X size={13} />
          </button>
        </div>
      ) : null}

      {tab === 'docs' ? (
        <div className="space-y-4">
          <Panel
            className={`relative overflow-hidden p-6 transition ${
              dragOver ? 'border-accent-500/50 bg-accent-500/[0.06]' : ''
            }`}
            onDragOver={(event) => {
              event.preventDefault()
              setDragOver(true)
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(event) => {
              event.preventDefault()
              setDragOver(false)
              void handleFiles(Array.from(event.dataTransfer.files))
            }}
          >
            <div className="flex flex-col items-center gap-3 text-center">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.04] text-accent-400">
                {busy ? <Loader2 size={18} className="animate-spin" /> : <Upload size={18} />}
              </div>
              <div className="text-sm font-medium text-white">拖拽文件到此处，或选择本地文档</div>
              <p className="max-w-lg text-xs leading-relaxed text-slate-500">
                支持 PDF / DOCX / TXT / MD 等格式。上传后由服务端队列依次解析、切分、批量向量化，
                进度与阶段会实时反映在下方列表中。
              </p>
              <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                <Button variant="primary" onClick={() => fileRef.current?.click()} loading={busy}>
                  <Upload size={14} /> 选择文件
                </Button>
                <Button onClick={() => void loadSamples()} disabled={busy}>
                  <Sparkles size={14} /> 载入示例文档
                </Button>
              </div>
              <input
                ref={fileRef}
                type="file"
                multiple
                accept=".pdf,.docx,.txt,.md,.markdown,.csv,.json"
                className="hidden"
                onChange={(event) => {
                  void handleFiles(Array.from(event.target.files ?? []))
                  event.target.value = ''
                }}
              />
            </div>
            {uploading ? (
              <div className="mx-auto mt-4 w-full max-w-md">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span className="truncate">{uploading.name}</span>
                  <span className="ml-2 shrink-0 font-mono text-slate-500">{uploading.percent}%</span>
                </div>
                <div className="mt-1.5">
                  <Progress value={uploading.percent} />
                </div>
              </div>
            ) : null}
          </Panel>

          {loading ? (
            <Panel className="flex min-h-[120px] items-center justify-center text-xs text-slate-500">
              正在加载文档…
            </Panel>
          ) : docs.length === 0 ? (
            <EmptyState
              icon={<FileText size={22} />}
              title="知识库还是空的"
              desc="上传一份合同或制度文档，或点击「载入示例文档」快速体验完整的检索问答链路。"
            />
          ) : (
            <Panel className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[860px] text-left text-xs">
                  <thead className="border-b border-white/[0.06] text-[11px] uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-4 py-3 font-medium">文档</th>
                      <th className="px-4 py-3 font-medium">状态</th>
                      <th className="px-4 py-3 font-medium">块 / 页</th>
                      <th className="px-4 py-3 font-medium">大小</th>
                      <th className="px-4 py-3 font-medium">向量</th>
                      <th className="px-4 py-3 font-medium">时间</th>
                      <th className="px-4 py-3" />
                    </tr>
                  </thead>
                  <tbody>
                    {docs.map((doc) => {
                      const meta = STATUS_META[doc.status] ?? STATUS_META.queued
                      const active = doc.status !== 'ready' && doc.status !== 'failed'
                      return (
                        <tr key={doc.id} className="border-b border-white/[0.04] last:border-0">
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2">
                              <FileText size={14} className="shrink-0 text-slate-500" />
                              <div className="min-w-0">
                                <div className="truncate text-slate-200">{doc.name}</div>
                                <div className="text-[10px] text-slate-500">
                                  {doc.source === 'vision' ? '多模态回写' : doc.source === 'text' ? '文本入库' : doc.mime}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2">
                              <Badge tone={meta.tone}>{meta.label}</Badge>
                              {active ? (
                                <span className="font-mono text-[10px] text-slate-500">{doc.progress}%</span>
                              ) : null}
                            </div>
                            {active ? (
                              <div className="mt-1.5 w-32">
                                <Progress value={doc.progress} />
                                <div className="mt-1 text-[10px] text-slate-500">{doc.stage || '处理中'}</div>
                              </div>
                            ) : null}
                            {doc.error ? (
                              <div className="mt-1 max-w-[220px] text-[10px] leading-snug text-rose-300/80">
                                {doc.error}
                              </div>
                            ) : null}
                          </td>
                          <td className="px-4 py-3 font-mono text-slate-300">
                            {doc.chunk_count} / {doc.pages}
                          </td>
                          <td className="px-4 py-3 font-mono text-slate-400">{fmtBytes(doc.size)}</td>
                          <td className="px-4 py-3 font-mono text-[11px] text-slate-400">
                            {doc.embed_dim ? `${doc.embed_dim} 维` : '-'}
                          </td>
                          <td className="px-4 py-3 font-mono text-[11px] text-slate-500">
                            {fmtTime(doc.created_at)}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center justify-end gap-1">
                              <button
                                onClick={() => void reindexDoc(doc)}
                                className="rounded-lg p-1.5 text-slate-500 transition hover:bg-white/10 hover:text-accent-300"
                                title="重建索引"
                              >
                                <RefreshCw size={13} />
                              </button>
                              <button
                                onClick={() => void removeDoc(doc)}
                                className="rounded-lg p-1.5 text-slate-500 transition hover:bg-rose-500/10 hover:text-rose-300"
                                title="删除文档及其知识块"
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}
        </div>
      ) : null}

      {tab === 'ask' ? <AskPanel hasDocs={readyDocs.length > 0} /> : null}
      {tab === 'eval' ? <EvalPanel hasDocs={readyDocs.length > 0} /> : null}
    </div>
  )
}

/* ------------------------------ 检索问答 ------------------------------ */

function AskPanel({ hasDocs }: { hasDocs: boolean }) {
  const [question, setQuestion] = useState('')
  const [topK, setTopK] = useState(5)
  const [useRerank, setUseRerank] = useState(true)
  const [useMmr, setUseMmr] = useState(true)
  const [hits, setHits] = useState<SearchHit[]>([])
  const [citations, setCitations] = useState<Citation[]>([])
  const [answer, setAnswer] = useState('')
  const [done, setDone] = useState<{ latencyMs: number; provider: string } | null>(null)
  const [stage, setStage] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [openCitation, setOpenCitation] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => () => abortRef.current?.abort(), [])

  const ask = async () => {
    const query = question.trim()
    if (!query || busy) return
    setBusy(true)
    setError('')
    setAnswer('')
    setCitations([])
    setHits([])
    setDone(null)
    const controller = new AbortController()
    abortRef.current = controller
    try {
      setStage('检索知识库（混合召回）')
      const result = await kbApi.search({ query, topK, rerank: false, mmr: useMmr })
      setHits(result.hits)
      setStage('生成带引用的回答')
      await kbApi.askStream(
        { question: query, topK, rerank: useRerank, mmr: useMmr },
        {
          onCitations: (items) => setCitations(items),
          onDelta: (_delta, full) => setAnswer(full),
          onDone: (info) => setDone(info)
        },
        controller.signal
      )
    } catch (reason) {
      if (isAbort(reason)) setError('已停止本次回答')
      else setError(`问答失败：${msg(reason)}`)
    } finally {
      setBusy(false)
      setStage('')
      abortRef.current = null
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[1.35fr_1fr]">
      <div className="space-y-4">
        <Panel className="p-4">
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) void ask()
              }}
              placeholder="例如：云服务合同的付款周期是多久？逾期违约金怎么算？"
              className="input"
              disabled={busy}
            />
            <div className="flex gap-2">
              <Button variant="primary" onClick={() => void ask()} loading={busy} disabled={!hasDocs}>
                <Search size={14} /> 提问
              </Button>
              {busy ? (
                <Button onClick={() => abortRef.current?.abort()}>
                  <X size={14} /> 停止
                </Button>
              ) : null}
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-4 text-[11px] text-slate-400">
            <label className="flex items-center gap-1.5">
              召回数
              <select
                value={topK}
                onChange={(event) => setTopK(Number(event.target.value))}
                className="rounded-lg border border-white/10 bg-ink-900 px-2 py-1 text-[11px] text-slate-200"
              >
                {[3, 5, 8, 12].map((value) => (
                  <option key={value} value={value}>
                    Top {value}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={useRerank}
                onChange={(event) => setUseRerank(event.target.checked)}
                className="accent-cyan-400"
              />
              LLM 重排
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={useMmr}
                onChange={(event) => setUseMmr(event.target.checked)}
                className="accent-cyan-400"
              />
              MMR 去冗余
            </label>
            {stage ? (
              <span className="flex items-center gap-1.5 text-accent-300">
                <Loader2 size={12} className="animate-spin" /> {stage}
              </span>
            ) : null}
            {done ? (
              <span className="font-mono text-[10px] text-slate-500">
                {fmtDuration(done.latencyMs)} · {done.provider}
              </span>
            ) : null}
          </div>

          {!hasDocs ? (
            <div className="mt-3 rounded-lg border border-amber-400/20 bg-amber-400/10 px-3 py-2 text-[11px] text-amber-200">
              知识库暂无可用文档，请先到「文档库」上传或载入示例。
            </div>
          ) : null}
        </Panel>

        <Panel className="min-h-[280px] p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-medium text-white">
              <Sparkles size={14} className="text-accent-400" /> 回答
            </div>
            {answer ? <span className="text-[10px] text-slate-500">{answer.length} 字</span> : null}
          </div>
          <div className="mt-3 whitespace-pre-wrap text-sm leading-7 text-slate-200">
            {answer || (
              <span className="text-slate-500">
                {busy ? '正在生成…' : '提问后会在这里流式输出答案，并在关键结论后标注 [1] 这样的引用编号。'}
              </span>
            )}
          </div>
        </Panel>
      </div>

      <div className="space-y-4">
        <Panel className="p-4">
          <div className="flex items-center gap-2 text-sm font-medium text-white">
            <FileText size={14} className="text-accent-400" /> 引用来源
          </div>
          <div className="mt-3 space-y-2">
            {citations.length === 0 ? (
              <div className="text-xs text-slate-500">尚未生成引用。回答开始后，这里会列出带页码的原文片段。</div>
            ) : (
              citations.map((citation) => (
                <button
                  key={`${citation.chunkId}-${citation.index}`}
                  onClick={() =>
                    setOpenCitation((current) => (current === citation.chunkId ? null : citation.chunkId))
                  }
                  className="w-full rounded-xl border border-white/[0.07] bg-white/[0.02] p-3 text-left transition hover:border-accent-500/30 hover:bg-white/[0.04]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-2 text-xs text-slate-200">
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-accent-500/15 font-mono text-[10px] text-accent-300">
                        {citation.index}
                      </span>
                      <span className="truncate">{citation.docName}</span>
                    </span>
                    <span className="shrink-0 font-mono text-[10px] text-slate-500">
                      第 {citation.page} 页 · {citation.score.toFixed(3)}
                    </span>
                  </div>
                  <div
                    className={`mt-1.5 text-[11px] leading-relaxed text-slate-400 ${
                      openCitation === citation.chunkId ? '' : 'line-clamp-2'
                    }`}
                  >
                    {citation.text}
                  </div>
                  <ChevronRight
                    size={12}
                    className={`mt-1 text-slate-600 transition ${
                      openCitation === citation.chunkId ? 'rotate-90' : ''
                    }`}
                  />
                </button>
              ))
            )}
          </div>
        </Panel>

        <Panel className="p-4">
          <div className="text-sm font-medium text-white">检索证据（混合分）</div>
          <div className="mt-3 space-y-2">
            {hits.length === 0 ? (
              <div className="text-xs text-slate-500">向量余弦与关键词分数加权融合后排序，可用于观察召回质量。</div>
            ) : (
              hits.map((hit, index) => (
                <div key={hit.chunkId} className="rounded-lg border border-white/[0.05] bg-white/[0.02] p-2.5">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="truncate text-slate-300">
                      {index + 1}. {hit.docName} · p{hit.page}
                    </span>
                    <span className="shrink-0 font-mono text-slate-500">{hit.score.toFixed(3)}</span>
                  </div>
                  <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/[0.06]">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-accent-500/80 to-violet-400/80"
                      style={{ width: `${Math.min(100, Math.max(4, hit.score * 100))}%` }}
                    />
                  </div>
                  <div className="mt-1 flex gap-3 font-mono text-[10px] text-slate-500">
                    <span>cos {hit.cosine.toFixed(3)}</span>
                    <span>kw {hit.keyword.toFixed(3)}</span>
                  </div>
                </div>
              ))
            )}
          </div>
        </Panel>
      </div>
    </div>
  )
}

/* -------------------------------- 评测 -------------------------------- */

function EvalPanel({ hasDocs }: { hasDocs: boolean }) {
  const [datasets, setDatasets] = useState<EvalDataset[]>([])
  const [datasetId, setDatasetId] = useState('')
  const [draft, setDraft] = useState<EvalCase[]>([])
  const [topK, setTopK] = useState(5)
  const [withRerank, setWithRerank] = useState(true)
  const [withAnswer, setWithAnswer] = useState(true)
  const [withJudge, setWithJudge] = useState(false)
  const [running, setRunning] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveName, setSaveName] = useState('')
  const [result, setResult] = useState<EvalRun | null>(null)
  const [history, setHistory] = useState<EvalRun[]>([])
  const [loadingId, setLoadingId] = useState('')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  const activeDataset = datasets.find((item) => item.id === datasetId) ?? null

  const refreshHistory = useCallback(async () => {
    try {
      setHistory(await evalApi.runs())
    } catch (reason) {
      setError(`加载评测历史失败：${msg(reason)}`)
    }
  }, [])

  const loadDatasets = useCallback(async () => {
    try {
      let list = await evalApi.datasets()
      if (!list.length) {
        await evalApi.ensureDefault()
        list = await evalApi.datasets()
      }
      setDatasets(list)
      setDatasetId((current) => current || list[0]?.id || '')
    } catch (reason) {
      setError(`加载评测集失败：${msg(reason)}`)
    }
  }, [])

  useEffect(() => {
    void loadDatasets()
    void refreshHistory()
  }, [loadDatasets, refreshHistory])

  useEffect(() => {
    setDraft(
      (activeDataset?.cases ?? []).map((item, index) => ({
        ...item,
        id: item.id ?? `case-${index + 1}`
      }))
    )
  }, [activeDataset])

  const run = async () => {
    if (running) return
    setRunning(true)
    setError('')
    setNotice('')
    try {
      const record = await evalApi.run({
        datasetId: datasetId || undefined,
        topK,
        rerank: withRerank,
        withAnswer,
        withJudge
      })
      setResult(record)
      await refreshHistory()
      setNotice(`评测完成：${record.cases.length} 条用例，平均时延 ${fmtDuration(record.metrics.avgLatencyMs)}`)
    } catch (reason) {
      setError(`评测失败：${msg(reason)}`)
    } finally {
      setRunning(false)
    }
  }

  const loadRun = async (id: string) => {
    setLoadingId(id)
    setError('')
    try {
      setResult(await evalApi.get(id))
    } catch (reason) {
      setError(`加载评测记录失败：${msg(reason)}`)
    } finally {
      setLoadingId('')
    }
  }

  const saveDataset = async () => {
    const name = saveName.trim()
    const cases = draft
      .filter((item) => item.question.trim())
      .map((item, index) => ({ ...item, id: item.id ?? `case-${index + 1}` }))
    if (!name) {
      setError('请先填写新评测集名称')
      return
    }
    if (!cases.length) {
      setError('至少需要一条填写了问题的用例')
      return
    }
    setSaving(true)
    setError('')
    try {
      const created = await evalApi.createDataset({ name, cases })
      setDatasets((previous) => [created, ...previous])
      setDatasetId(created.id)
      setSaveName('')
      setNotice(`已新建评测集「${created.name}」，包含 ${cases.length} 条用例`)
    } catch (reason) {
      setError(`创建评测集失败：${msg(reason)}`)
    } finally {
      setSaving(false)
    }
  }

  const updateCase = (id: string | undefined, patch: Partial<EvalCase>) => {
    setDraft((previous) => previous.map((item) => (item.id === id ? { ...item, ...patch } : item)))
  }

  return (
    <div className="space-y-4">
      {notice ? (
        <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-xs text-slate-300">
          {notice}
        </div>
      ) : null}
      {error ? (
        <div className="rounded-xl border border-rose-400/25 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
          {error}
        </div>
      ) : null}

      <Panel className="p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-sm font-medium text-white">
              <FlaskConical size={14} className="text-accent-400" /> 黄金评测集
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              指标：Hit 率、MRR、关键词覆盖率、引用命中率、回答覆盖率；可选 LLM 裁判 1–5 分。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
            <label className="flex items-center gap-1.5">
              评测集
              <select
                value={datasetId}
                onChange={(event) => setDatasetId(event.target.value)}
                className="max-w-[180px] rounded-lg border border-white/10 bg-ink-900 px-2 py-1 text-[11px] text-slate-200"
              >
                {datasets.length === 0 ? <option value="">暂无评测集</option> : null}
                {datasets.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-1.5">
              TopK
              <select
                value={topK}
                onChange={(event) => setTopK(Number(event.target.value))}
                className="rounded-lg border border-white/10 bg-ink-900 px-2 py-1 text-[11px]"
              >
                {[3, 5, 8].map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={withRerank} onChange={(e) => setWithRerank(e.target.checked)} />
              重排
            </label>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={withAnswer} onChange={(e) => setWithAnswer(e.target.checked)} />
              生成答案
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={withJudge}
                onChange={(e) => setWithJudge(e.target.checked)}
                disabled={!withAnswer}
              />
              LLM 裁判
            </label>
            <Button variant="primary" onClick={() => void run()} loading={running} disabled={!datasetId}>
              <Play size={13} /> 开始评测
            </Button>
          </div>
        </div>
        {!hasDocs ? (
          <div className="mt-3 rounded-lg border border-amber-400/20 bg-amber-400/10 px-3 py-2 text-[11px] text-amber-200">
            知识库暂无可检索文档，评测结果可能全部为未命中。
          </div>
        ) : null}
      </Panel>

      <div className="grid gap-4 lg:grid-cols-[1.15fr_1fr]">
        <Panel className="p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm font-medium text-white">用例（{draft.length}）</div>
            <div className="flex items-center gap-2">
              <input
                value={saveName}
                onChange={(event) => setSaveName(event.target.value)}
                placeholder="新评测集名称"
                className="input w-40 py-1.5 text-xs"
              />
              <Button size="sm" onClick={() => void saveDataset()} loading={saving}>
                另存为新评测集
              </Button>
            </div>
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            此处修改只作用于「另存为新评测集」；直接运行评测使用的是所选评测集已保存的用例。
          </p>
          <div className="mt-3 max-h-[460px] space-y-3 overflow-auto pr-1">
            {draft.length === 0 ? (
              <div className="text-xs text-slate-500">该评测集没有用例，请先另存一个带用例的评测集。</div>
            ) : (
              draft.map((item, index) => (
                <div key={item.id ?? index} className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3">
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span>用例 {index + 1}</span>
                    <span className="font-mono text-[10px]">{item.id ?? '-'}</span>
                  </div>
                  <input
                    value={item.question}
                    onChange={(event) => updateCase(item.id, { question: event.target.value })}
                    placeholder="问题"
                    className="input mt-2"
                  />
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    <input
                      value={(item.expectedDocNames ?? []).join(', ')}
                      onChange={(event) =>
                        updateCase(item.id, {
                          expectedDocNames: event.target.value
                            .split(',')
                            .map((value) => value.trim())
                            .filter(Boolean)
                        })
                      }
                      placeholder="期望文档（逗号分隔）"
                      className="input"
                    />
                    <input
                      value={(item.expectedKeywords ?? []).join(', ')}
                      onChange={(event) =>
                        updateCase(item.id, {
                          expectedKeywords: event.target.value
                            .split(',')
                            .map((value) => value.trim())
                            .filter(Boolean)
                        })
                      }
                      placeholder="期望关键词（逗号分隔）"
                      className="input"
                    />
                  </div>
                </div>
              ))
            )}
          </div>
        </Panel>

        <div className="space-y-4">
          <Panel className="p-4">
            <div className="flex items-center justify-between">
              <div className="text-sm font-medium text-white">评测结果</div>
              {result ? (
                <span className="font-mono text-[10px] text-slate-500">{fmtTime(result.created_at)}</span>
              ) : null}
            </div>
            {!result ? (
              <div className="mt-3 text-xs text-slate-500">运行评测后展示指标与逐条明细。</div>
            ) : (
              <>
                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
                  <Metric label="Hit 率" value={pct(result.metrics.hitRate)} />
                  <Metric label="MRR" value={result.metrics.mrr.toFixed(3)} />
                  <Metric label="关键词覆盖" value={pct(result.metrics.keywordCoverage)} />
                  <Metric label="引用命中" value={pct(result.metrics.citationRate)} />
                  <Metric label="回答覆盖" value={pct(result.metrics.answerCoverage)} />
                  <Metric
                    label="LLM 裁判"
                    value={result.metrics.judgeAvg === null ? '-' : `${result.metrics.judgeAvg.toFixed(2)}/5`}
                  />
                  <Metric label="平均时延" value={fmtDuration(result.metrics.avgLatencyMs)} />
                  <Metric label="TopK" value={String(result.metrics.topK)} />
                  <Metric label="用例数" value={String(result.metrics.total)} />
                </div>
                <div className="mt-3 max-h-72 space-y-2 overflow-auto pr-1">
                  {result.cases.map((item, index) => (
                    <div
                      key={`${item.caseId}-${index}`}
                      className="rounded-lg border border-white/[0.05] bg-white/[0.02] p-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-[11px] leading-relaxed text-slate-300">{item.question}</div>
                        {item.hit ? (
                          <CheckCircle2 size={13} className="shrink-0 text-emerald-400" />
                        ) : (
                          <XCircle size={13} className="shrink-0 text-rose-400" />
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap gap-3 font-mono text-[10px] text-slate-500">
                        <span>MRR {item.mrr.toFixed(2)}</span>
                        <span>覆盖 {pct(item.keywordCoverage)}</span>
                        <span>引用 {pct(item.citationRate)}</span>
                        <span>回答 {pct(item.answerCoverage)}</span>
                        <span>{fmtDuration(item.latencyMs)}</span>
                        {item.judgeScore !== null ? <span>裁判 {item.judgeScore}/5</span> : null}
                      </div>
                      {item.detail.hits?.length ? (
                        <div className="mt-1 truncate font-mono text-[10px] text-slate-600">
                          命中候选：{item.detail.hits.slice(0, 3).map((hit) => hit.docName).join(' / ')}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              </>
            )}
          </Panel>

          <Panel className="p-4">
            <div className="flex items-center justify-between">
              <div className="text-sm font-medium text-white">历史记录</div>
              <button
                onClick={() => void refreshHistory()}
                className="flex items-center gap-1 text-[10px] text-slate-400 hover:text-accent-300"
              >
                <RefreshCw size={11} /> 刷新
              </button>
            </div>
            <div className="mt-2 space-y-1.5">
              {history.length === 0 ? (
                <div className="text-xs text-slate-500">暂无评测记录</div>
              ) : (
                history.slice(0, 10).map((item) => (
                  <button
                    key={item.id}
                    onClick={() => void loadRun(item.id)}
                    className="flex w-full items-center justify-between gap-2 rounded-lg border border-white/[0.05] bg-white/[0.02] px-2.5 py-2 text-left text-[11px] text-slate-300 hover:border-accent-500/30"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{item.name}</span>
                      <span className="block font-mono text-[10px] text-slate-500">
                        {fmtTime(item.created_at)}
                      </span>
                    </span>
                    <span className="shrink-0 font-mono text-slate-500">
                      {loadingId === item.id ? (
                        <Loader2 size={11} className="animate-spin" />
                      ) : (
                        `Hit ${pct(item.metrics.hitRate)}`
                      )}
                    </span>
                  </button>
                ))
              )}
            </div>
          </Panel>
        </div>
      </div>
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
