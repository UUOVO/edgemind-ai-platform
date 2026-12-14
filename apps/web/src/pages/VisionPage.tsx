import {
  ArrowUpRight,
  CheckCircle2,
  FileJson,
  ImagePlus,
  Loader2,
  Receipt,
  RefreshCw,
  ScanEye,
  Sparkles,
  Trash2,
  Upload,
  Wand2
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Badge, Button, EmptyState, KeyValue, Panel, Progress, Stat } from '../components/ui'
import { visionApi } from '../lib/api'
import type { VisionAsset } from '../lib/types'
import { fmtBytes, fmtTime } from '../lib/utils'

type VisionMode = VisionAsset['mode']

const MODES: { key: VisionMode; label: string; desc: string }[] = [
  { key: 'invoice', label: '票据识别', desc: '输出结构化 JSON 字段' },
  { key: 'general', label: '截图理解', desc: '概述 + 关键信息' },
  { key: 'table', label: '表格还原', desc: '转成 Markdown 表格' }
]

const MODE_LABEL: Record<VisionMode, string> = {
  invoice: '票据',
  general: '截图',
  table: '表格'
}

const STATUS_META: Record<string, { label: string; tone: string }> = {
  queued: { label: '排队中', tone: 'slate' },
  recognizing: { label: '识别中', tone: 'cyan' },
  done: { label: '已识别', tone: 'green' },
  failed: { label: '失败', tone: 'rose' }
}

function msg(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason)
}

export default function VisionPage() {
  const [mode, setMode] = useState<VisionMode>('invoice')
  const [assets, setAssets] = useState<VisionAsset[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [uploading, setUploading] = useState(false)
  const [busyId, setBusyId] = useState('')
  const [dragOver, setDragOver] = useState(false)
  const [notice, setNotice] = useState('')
  const [flowRunId, setFlowRunId] = useState('')
  const [error, setError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  const refresh = useCallback(async () => {
    try {
      const list = await visionApi.list()
      setAssets(list)
      setSelectedId((current) => current ?? list[0]?.id ?? null)
    } catch (reason) {
      setError(`加载识别记录失败：${msg(reason)}`)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const pending = assets.some((asset) => asset.status === 'queued' || asset.status === 'recognizing')
  useEffect(() => {
    if (!pending) return
    const timer = window.setInterval(() => {
      void refresh()
    }, 1500)
    return () => window.clearInterval(timer)
  }, [pending, refresh])

  const selected = assets.find((asset) => asset.id === selectedId) ?? null

  const handleFiles = async (files: File[]) => {
    const images = files.filter((file) => file.type.startsWith('image/'))
    if (!images.length) {
      setError('请选择图片文件（PNG / JPG / WEBP）')
      return
    }
    setUploading(true)
    setError('')
    setNotice('')
    let created = 0
    for (const file of images) {
      try {
        const asset = await visionApi.upload(file, mode)
        setAssets((previous) => [asset, ...previous.filter((item) => item.id !== asset.id)])
        setSelectedId(asset.id)
        created += 1
      } catch (reason) {
        setError(`${file.name} 上传失败：${msg(reason)}`)
      }
    }
    setUploading(false)
    if (created) setNotice(`已提交 ${created} 张图片，服务端正在异步识别`)
    await refresh()
  }

  const retry = async (asset: VisionAsset) => {
    setBusyId(asset.id)
    setError('')
    try {
      const next = await visionApi.retry(asset.id)
      setAssets((previous) => previous.map((item) => (item.id === next.id ? next : item)))
      setNotice(`已重新提交「${asset.name}」识别`)
    } catch (reason) {
      setError(`重试失败：${msg(reason)}`)
    } finally {
      setBusyId('')
    }
  }

  const remove = async (asset: VisionAsset) => {
    setBusyId(asset.id)
    setError('')
    try {
      await visionApi.remove(asset.id)
      setAssets((previous) => previous.filter((item) => item.id !== asset.id))
      setSelectedId(null)
      setNotice(`已删除「${asset.name}」`)
    } catch (reason) {
      setError(`删除失败：${msg(reason)}`)
    } finally {
      setBusyId('')
    }
  }

  const writeback = async (asset: VisionAsset, target: 'kb' | 'flow') => {
    setBusyId(asset.id)
    setError('')
    setNotice('')
    setFlowRunId('')
    try {
      const result = await visionApi.writeback(asset.id, target)
      if (target === 'kb') {
        const document = result.document as { id?: unknown } | undefined
        const docId = typeof document?.id === 'string' ? document.id : ''
        setNotice(`已回写知识库${docId ? `（文档 ${docId}）` : ''}，可在「知识库 → 检索问答」中检索`)
      } else {
        const runId = typeof result.id === 'string' ? result.id : ''
        setFlowRunId(runId)
        setNotice(`已发起报销流程${runId ? `（${runId}）` : ''}，可前往工作流页面查看进度`)
      }
      await refresh()
    } catch (reason) {
      setError(`回写失败：${msg(reason)}`)
    } finally {
      setBusyId('')
    }
  }

  const doneCount = assets.filter((asset) => asset.status === 'done').length
  const averageSize = assets.length
    ? assets.reduce((sum, asset) => sum + asset.size, 0) / assets.length
    : 0

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <ScanEye size={18} className="text-accent-400" />
            <h1 className="text-xl font-semibold text-white">多模态识别</h1>
          </div>
          <p className="mt-1.5 max-w-2xl text-sm text-slate-400">
            图片上传后进入服务端异步识别队列，识别结果可回写知识库，或直接发起票据报销工作流。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone="cyan">{assets.length} 个资产</Badge>
          <Badge tone="violet">异步队列</Badge>
          <Badge tone="green">{doneCount} 张已识别</Badge>
        </div>
      </header>

      {notice ? (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-xs text-slate-300">
          <span className="flex-1">{notice}</span>
          {flowRunId ? (
            <Link to="/flow" className="flex shrink-0 items-center gap-1 text-accent-300 hover:text-accent-200">
              前往工作流 <ArrowUpRight size={11} />
            </Link>
          ) : null}
          <button onClick={() => setNotice('')} className="text-slate-500 hover:text-white">
            ✕
          </button>
        </div>
      ) : null}
      {error ? (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-400/25 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
          <span className="flex-1">{error}</span>
          <button onClick={() => setError('')} className="text-rose-300/70 hover:text-rose-100">
            ✕
          </button>
        </div>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-[360px_1fr]">
        <div className="space-y-4">
          <Panel className="p-4">
            <div className="text-sm font-medium text-white">识别模式</div>
            <div className="mt-2 grid gap-2">
              {MODES.map((item) => (
                <button
                  key={item.key}
                  onClick={() => setMode(item.key)}
                  className={`rounded-xl border p-2.5 text-left transition ${
                    mode === item.key
                      ? 'border-accent-500/40 bg-accent-500/[0.08]'
                      : 'border-white/[0.07] bg-white/[0.02] hover:border-white/15'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-100">{item.label}</span>
                    <span className="font-mono text-[10px] text-slate-500">{item.key}</span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">{item.desc}</div>
                </button>
              ))}
            </div>
          </Panel>

          <Panel
            className={`relative overflow-hidden p-5 transition ${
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
            <div className="flex flex-col items-center gap-2 text-center">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-accent-400">
                {uploading ? <Loader2 size={17} className="animate-spin" /> : <ImagePlus size={17} />}
              </div>
              <div className="text-sm font-medium text-white">拖拽票据或截图</div>
              <p className="text-[11px] leading-relaxed text-slate-500">
                支持 PNG / JPG / WEBP，单张最大 40MB。上传后由服务端队列识别，进度会自动刷新。
              </p>
              <Button variant="primary" onClick={() => fileRef.current?.click()} loading={uploading}>
                <Upload size={14} /> 选择图片
              </Button>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(event) => {
                  void handleFiles(Array.from(event.target.files ?? []))
                  event.target.value = ''
                }}
              />
            </div>
          </Panel>

          <div className="grid grid-cols-2 gap-3">
            <Stat label="识别完成" value={doneCount} hint="服务端资产库" icon={<CheckCircle2 size={14} />} />
            <Stat
              label="平均体积"
              value={assets.length ? fmtBytes(averageSize) : '-'}
              hint="原始图片"
              tone="violet"
              icon={<FileJson size={14} />}
            />
          </div>
        </div>

        <div className="space-y-4">
          {selected ? (
            <Panel className="p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="truncate text-base font-semibold text-white">{selected.name}</h2>
                    <Badge tone={(STATUS_META[selected.status] ?? STATUS_META.queued).tone}>
                      {(STATUS_META[selected.status] ?? STATUS_META.queued).label}
                    </Badge>
                    <Badge tone="violet">{MODE_LABEL[selected.mode]}</Badge>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-3 font-mono text-[10px] text-slate-500">
                    <span>{fmtBytes(selected.size)}</span>
                    <span>{selected.mime}</span>
                    <span>{fmtTime(selected.created_at)}</span>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    onClick={() => void retry(selected)}
                    loading={busyId === selected.id}
                    disabled={busyId === selected.id}
                  >
                    <RefreshCw size={12} /> 重新识别
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => void remove(selected)}
                    disabled={busyId === selected.id}
                  >
                    <Trash2 size={12} /> 删除
                  </Button>
                </div>
              </div>

              {selected.status !== 'done' && selected.status !== 'failed' ? (
                <div className="mt-3">
                  <Progress value={selected.progress} />
                  <div className="mt-1 text-[10px] text-slate-500">
                    {STATUS_META[selected.status]?.label ?? selected.status} · {selected.progress}%
                  </div>
                </div>
              ) : null}

              {selected.error ? (
                <div className="mt-3 rounded-xl border border-rose-400/25 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">
                  {selected.error}
                </div>
              ) : null}

              <div className="mt-4 grid gap-4 lg:grid-cols-[220px_1fr]">
                <div className="space-y-3">
                  <div className="flex h-36 items-center justify-center rounded-xl border border-white/10 bg-white/[0.02] text-slate-500">
                    <Receipt size={20} />
                  </div>
                  <div className="text-[10px] leading-relaxed text-slate-500">
                    原图通过鉴权接口代理读取，不在页面内直接预览。
                  </div>
                  <div className="flex flex-col gap-2">
                    <Button
                      variant="primary"
                      onClick={() => void writeback(selected, 'kb')}
                      disabled={selected.status !== 'done' || busyId === selected.id}
                    >
                      <Sparkles size={13} /> 回写知识库
                    </Button>
                    <Button
                      onClick={() => void writeback(selected, 'flow')}
                      disabled={selected.status !== 'done' || busyId === selected.id}
                    >
                      <ArrowUpRight size={13} /> 发起报销流程
                    </Button>
                  </div>
                  {selected.document_id ? (
                    <div className="truncate font-mono text-[10px] text-slate-500">
                      已回写文档：{selected.document_id}
                    </div>
                  ) : null}
                </div>

                <div className="space-y-3">
                  {selected.json ? (
                    <div className="overflow-hidden rounded-xl border border-white/[0.07]">
                      <table className="w-full text-left text-[11px]">
                        <tbody>
                          {Object.entries(selected.json).map(([key, value]) => (
                            <tr key={key} className="border-b border-white/[0.04] last:border-0">
                              <td className="w-32 bg-white/[0.02] px-3 py-1.5 font-mono text-[10px] text-slate-500">
                                {key}
                              </td>
                              <td className="px-3 py-1.5 text-slate-200">
                                {typeof value === 'object' ? JSON.stringify(value) : String(value)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}

                  <div>
                    <div className="mb-1 flex items-center gap-2 text-[11px] text-slate-500">
                      <Wand2 size={12} /> 识别文本
                    </div>
                    <pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded-xl border border-white/[0.06] bg-ink-900/60 p-3 text-[11px] leading-relaxed text-slate-300">
                      {selected.text || selected.error || '识别结果将在这里展示'}
                    </pre>
                  </div>

                  <div>
                    <div className="mb-1 flex items-center gap-2 text-[11px] text-slate-500">
                      <FileJson size={12} /> 结构化 JSON
                    </div>
                    <pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded-xl border border-white/[0.06] bg-ink-900/60 p-3 font-mono text-[10px] leading-relaxed text-slate-400">
                      {selected.json ? JSON.stringify(selected.json, null, 2) : '-'}
                    </pre>
                  </div>

                  <KeyValue
                    items={[
                      { label: '资产 ID', value: selected.id },
                      { label: '模式', value: selected.mode },
                      { label: '状态', value: selected.status },
                      { label: '更新时间', value: fmtTime(selected.updated_at) }
                    ]}
                  />
                </div>
              </div>
            </Panel>
          ) : (
            <Panel className="flex min-h-[320px] items-center justify-center">
              <EmptyState
                icon={<ScanEye size={24} />}
                title={loading ? '正在加载识别记录…' : '还没有识别记录'}
                desc="上传一张发票或截图，系统会异步识别结构化字段，并支持一键回写知识库或发起报销流程。"
              />
            </Panel>
          )}

          <Panel className="p-4">
            <div className="flex items-center justify-between">
              <div className="text-sm font-medium text-white">历史资产（{assets.length}）</div>
              <button
                onClick={() => void refresh()}
                className="flex items-center gap-1 text-[10px] text-slate-400 hover:text-accent-300"
              >
                <RefreshCw size={11} /> 刷新
              </button>
            </div>
            {assets.length === 0 ? (
              <div className="mt-3 text-xs text-slate-500">暂无历史记录</div>
            ) : (
              <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {assets.map((asset) => (
                  <button
                    key={asset.id}
                    onClick={() => setSelectedId(asset.id)}
                    className={`rounded-xl border p-2.5 text-left transition ${
                      asset.id === selectedId
                        ? 'border-accent-500/50 bg-accent-500/[0.06]'
                        : 'border-white/[0.06] bg-white/[0.02] hover:border-white/15'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[11px] text-slate-200">{asset.name}</span>
                      <Badge tone={(STATUS_META[asset.status] ?? STATUS_META.queued).tone}>
                        {(STATUS_META[asset.status] ?? STATUS_META.queued).label}
                      </Badge>
                    </div>
                    <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-slate-500">
                      <span>{fmtBytes(asset.size)}</span>
                      <span>{MODE_LABEL[asset.mode]}</span>
                    </div>
                    {asset.status === 'queued' || asset.status === 'recognizing' ? (
                      <div className="mt-1.5">
                        <Progress value={asset.progress} tone="amber" />
                      </div>
                    ) : null}
                  </button>
                ))}
              </div>
            )}
          </Panel>
        </div>
      </div>
    </div>
  )
}
