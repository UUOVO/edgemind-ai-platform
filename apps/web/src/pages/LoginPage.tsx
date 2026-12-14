import { Boxes, Loader2, LockKeyhole, Mail, ShieldCheck, UserPlus } from 'lucide-react'
import { useState } from 'react'
import { Button, Field, Panel } from '../components/ui'
import { useAuth } from '../lib/auth'

export default function LoginPage() {
  const { login, register } = useAuth()
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [email, setEmail] = useState('admin@edgemind.local')
  const [password, setPassword] = useState('Admin@12345')
  const [displayName, setDisplayName] = useState('')
  const [orgName, setOrgName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (mode === 'login') {
        await login(email.trim(), password)
      } else {
        await register({
          email: email.trim(),
          password,
          displayName: displayName.trim() || undefined,
          orgName: orgName.trim() || undefined
        })
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="grid w-full max-w-4xl gap-6 lg:grid-cols-[1.05fr_1fr]">
        <div className="hidden flex-col justify-between rounded-2xl border border-white/[0.06] bg-gradient-to-br from-white/[0.05] to-transparent p-7 lg:flex">
          <div>
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-accent-400 to-violet-500 text-ink-950">
                <Boxes size={18} />
              </div>
              <div>
                <div className="text-sm font-semibold text-white">EdgeMind</div>
                <div className="text-[10px] tracking-[0.18em] text-slate-500">ENTERPRISE AI PLATFORM</div>
              </div>
            </div>
            <h1 className="mt-8 text-2xl font-semibold leading-snug text-white">
              多租户知识库 · 可编排 Agent · 多模态识别
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-slate-400">
              服务端 PostgreSQL + pgvector 持久化，异步任务队列驱动文档入库与视觉识别，
              全链路审计与 RBAC 权限隔离。
            </p>
          </div>
          <div className="space-y-2.5 text-xs text-slate-400">
            {[
              ['混合检索', '向量 + 关键词 RRF 融合，可选 MMR 与 LLM 重排'],
              ['工作流', '状态机落库、超时重试、人工卡点、死信重跑'],
              ['治理', 'JWT + 多租户隔离 + 操作审计 + 评测回归']
            ].map(([title, desc]) => (
              <div key={title} className="flex gap-2.5 rounded-xl border border-white/[0.06] bg-white/[0.02] p-3">
                <ShieldCheck size={14} className="mt-0.5 shrink-0 text-emerald-300/80" />
                <div>
                  <div className="text-slate-200">{title}</div>
                  <div className="mt-0.5 text-[11px] text-slate-500">{desc}</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <Panel className="p-6">
          <div className="flex items-center gap-1 rounded-xl border border-white/[0.07] bg-white/[0.02] p-1">
            <button
              onClick={() => setMode('login')}
              className={`tab flex-1 ${mode === 'login' ? 'tab-active' : ''}`}
            >
              登录
            </button>
            <button
              onClick={() => setMode('register')}
              className={`tab flex-1 ${mode === 'register' ? 'tab-active' : ''}`}
            >
              注册企业
            </button>
          </div>

          <div className="mt-5 space-y-3">
            <Field label="邮箱">
              <div className="relative">
                <Mail size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                <input
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  className="input pl-9"
                  placeholder="you@company.com"
                  autoComplete="username"
                />
              </div>
            </Field>
            <Field label="密码">
              <div className="relative">
                <LockKeyhole size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                <input
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') void submit()
                  }}
                  className="input pl-9"
                  placeholder="至少 8 位"
                  autoComplete="current-password"
                />
              </div>
            </Field>
            {mode === 'register' ? (
              <>
                <Field label="姓名">
                  <input
                    value={displayName}
                    onChange={(event) => setDisplayName(event.target.value)}
                    className="input"
                    placeholder="张三"
                  />
                </Field>
                <Field label="企业名称">
                  <input
                    value={orgName}
                    onChange={(event) => setOrgName(event.target.value)}
                    className="input"
                    placeholder="例如：星野科技"
                  />
                </Field>
              </>
            ) : null}

            {error ? (
              <div className="rounded-xl border border-rose-400/25 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                {error}
              </div>
            ) : null}

            <Button variant="primary" className="w-full justify-center" onClick={() => void submit()} loading={busy}>
              {busy ? null : mode === 'login' ? <LockKeyhole size={14} /> : <UserPlus size={14} />}
              {mode === 'login' ? '登录控制台' : '创建企业并进入'}
            </Button>

            <div className="flex items-start gap-2 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2.5 text-[11px] leading-relaxed text-slate-500">
              {busy ? <Loader2 size={12} className="mt-0.5 animate-spin" /> : null}
              <span>
                初始化管理员：admin@edgemind.local / Admin@12345（首次启动自动创建，可在设置页修改密码后继续使用）。
              </span>
            </div>
          </div>
        </Panel>
      </div>
    </div>
  )
}
