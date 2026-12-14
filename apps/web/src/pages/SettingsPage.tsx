import {
  Activity,
  Building2,
  Cloud,
  Database,
  HardDrive,
  KeyRound,
  LogOut,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Users,
  Zap
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Badge, Button, KeyValue, Panel } from '../components/ui'
import { systemApi } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { AuditItem, HealthInfo, MemberItem, SystemConfig } from '../lib/types'
import { fmtTime } from '../lib/utils'

const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined) || window.location.origin

const RBAC_ROWS: { role: string; scope: string; tone: string }[] = [
  { role: 'owner', scope: '租户所有者：全部权限，含成员管理与租户级配置', tone: 'violet' },
  { role: 'admin', scope: '管理员：成员管理、指标与审计查看、全部业务操作', tone: 'cyan' },
  { role: 'editor', scope: '编辑者：知识库写入、评测运行、工作流发起与审批、多模态上传', tone: 'green' },
  { role: 'viewer', scope: '只读：浏览文档、检索问答、查看运行与识别结果', tone: 'slate' }
]

function msg(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason)
}

export default function SettingsPage() {
  const { user, orgs, can, logout } = useAuth()
  const isAdmin = can(['admin'])

  const [config, setConfig] = useState<SystemConfig | null>(null)
  const [health, setHealth] = useState<HealthInfo | null>(null)
  const [metrics, setMetrics] = useState<Record<string, number> | null>(null)
  const [members, setMembers] = useState<MemberItem[]>([])
  const [audit, setAudit] = useState<AuditItem[]>([])
  const [loading, setLoading] = useState(true)
  const [adminError, setAdminError] = useState('')
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [nextConfig, nextHealth] = await Promise.all([systemApi.config(), systemApi.health()])
      setConfig(nextConfig)
      setHealth(nextHealth)
    } catch (reason) {
      setError(`加载系统配置失败：${msg(reason)}`)
    } finally {
      setLoading(false)
    }
  }, [])

  const loadAdmin = useCallback(async () => {
    setAdminError('')
    try {
      const [nextMetrics, nextMembers, nextAudit] = await Promise.all([
        systemApi.metrics(),
        systemApi.members(),
        systemApi.audit(20)
      ])
      setMetrics(nextMetrics)
      setMembers(nextMembers)
      setAudit(nextAudit)
    } catch (reason) {
      setAdminError(`加载管理员数据失败：${msg(reason)}`)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (isAdmin) void loadAdmin()
  }, [isAdmin, loadAdmin])

  const featureEntries: [string, unknown][] = Object.entries(config?.features ?? {})
  const metricEntries = Object.entries(metrics ?? {}).reduce<[string, number][]>((acc, [key, value]) => {
    if (typeof value === 'number') acc.push([key, value])
    return acc
  }, [])
  const queueEntries = Object.entries(health?.queue ?? {}).reduce<[string, number][]>(
    (acc, [key, value]) => {
      if (typeof value === 'number') acc.push([key, value])
      return acc
    },
    []
  )

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Settings2 size={18} className="text-accent-400" />
            <h1 className="text-xl font-semibold text-white">设置与运行时</h1>
          </div>
          <p className="mt-1.5 max-w-2xl text-sm text-slate-400">
            查看当前账号与租户、模型网关、数据库与队列状态。密钥只存在服务端环境变量，浏览器永远拿不到。
          </p>
        </div>
        <Button
          onClick={() => {
            void load()
            if (isAdmin) void loadAdmin()
          }}
          loading={loading}
        >
          <RefreshCw size={14} /> 重新加载
        </Button>
      </header>

      {error ? (
        <div className="rounded-xl border border-rose-400/25 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
          {error}
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel className="p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-medium text-white">
              <Building2 size={15} className="text-accent-400" /> 当前账号与租户
            </div>
            <Badge tone={user?.role === 'owner' || user?.role === 'admin' ? 'green' : 'slate'}>
              {user?.role ?? '-'}
            </Badge>
          </div>
          <div className="mt-3">
            <KeyValue
              items={[
                { label: '姓名', value: user?.displayName ?? '-' },
                { label: '邮箱', value: user?.email ?? '-' },
                { label: '当前租户', value: user?.orgName ?? '-' },
                { label: '租户 ID', value: user?.orgId ?? '-' },
                { label: '用户 ID', value: user?.id ?? '-' },
                { label: '可切换租户', value: String(orgs.length) }
              ]}
            />
          </div>
          <div className="mt-3 space-y-1.5">
            {orgs.map((org) => (
              <div
                key={org.id}
                className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-2 text-[11px]"
              >
                <span className="truncate text-slate-300">{org.name}</span>
                <span className="ml-2 shrink-0 font-mono text-[10px] text-slate-500">{org.role}</span>
              </div>
            ))}
          </div>
          <Button size="sm" variant="danger" className="mt-3" onClick={() => void logout()}>
            <LogOut size={12} /> 退出登录
          </Button>
        </Panel>

        <Panel className="p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-medium text-white">
              <Zap size={15} className="text-accent-400" /> 模型网关
            </div>
            <Badge tone={config?.hasKey ? 'green' : 'amber'}>
              {config?.hasKey ? '密钥已配置' : '未配置密钥'}
            </Badge>
          </div>
          <div className="mt-3">
            <KeyValue
              items={[
                { label: '提供方', value: config?.provider ?? '-' },
                { label: '对话模型', value: config?.models.chat ?? '-' },
                { label: '视觉模型', value: config?.models.vision ?? '-' },
                { label: '向量模型', value: config?.models.embed ?? '-' },
                { label: '向量维度', value: config?.embedDim ? String(config.embedDim) : '-' },
                { label: '对象存储', value: config?.storage ?? '-' }
              ]}
            />
          </div>
          {featureEntries.length ? (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {featureEntries.map(([key, value]) => (
                <Badge key={key} tone={value ? 'green' : 'slate'}>
                  {key} {value ? '开启' : '关闭'}
                </Badge>
              ))}
            </div>
          ) : null}
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel className="p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-medium text-white">
              <ShieldCheck size={15} className="text-emerald-400" /> 运行时健康
            </div>
            <Badge tone={health?.ok ? 'green' : 'rose'}>{health?.ok ? '正常' : '异常'}</Badge>
          </div>
          <div className="mt-3">
            <KeyValue
              items={[
                { label: '数据库', value: health?.database ?? '-' },
                { label: '模型提供方', value: health?.provider ?? '-' },
                { label: '对话 / 视觉', value: `${health?.models.chat ?? '-'} / ${health?.models.vision ?? '-'}` },
                { label: '向量模型', value: health?.models.embed ?? '-' },
                { label: '对象存储', value: health?.storage ?? '-' },
                { label: '版本', value: health?.version ?? '-' },
                { label: '检测时间', value: health?.ts ? fmtTime(health.ts) : '-' }
              ]}
            />
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {queueEntries.length === 0 ? (
              <span className="text-[11px] text-slate-500">暂无队列统计</span>
            ) : (
              queueEntries.map(([key, value]) => (
                <Badge key={key} tone={key === 'failed' && value > 0 ? 'rose' : 'slate'}>
                  {key} {value}
                </Badge>
              ))
            )}
          </div>
        </Panel>

        <Panel className="p-5">
          <div className="flex items-center gap-2 text-sm font-medium text-white">
            <KeyRound size={15} className="text-accent-400" /> 接入方式
          </div>
          <div className="mt-3">
            <KeyValue
              items={[
                { label: 'API Base', value: API_BASE },
                { label: 'Swagger 文档', value: `${API_BASE}/api/docs` },
                { label: '鉴权方式', value: 'Bearer JWT（/api/auth/login 获取）' },
                { label: '流式接口', value: 'POST /api/kb/ask · GET /api/flow/runs/:id/events' }
              ]}
            />
          </div>
          <pre className="mt-3 overflow-x-auto rounded-xl border border-white/[0.06] bg-ink-900/60 p-3 font-mono text-[10px] leading-relaxed text-slate-400">
{`curl -X POST ${API_BASE}/api/auth/login \\
  -H 'Content-Type: application/json' \\
  -d '{"email":"admin@edgemind.local","password":"Admin@12345"}'

curl ${API_BASE}/api/system/overview \\
  -H "Authorization: Bearer <accessToken>"`}
          </pre>
        </Panel>
      </div>

      <Panel className="p-5">
        <div className="flex items-center gap-2 text-sm font-medium text-white">
          <ShieldCheck size={15} className="text-accent-400" /> RBAC 权限矩阵
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[560px] text-left text-[11px]">
            <thead className="text-[10px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="pb-2 font-medium">角色</th>
                <th className="pb-2 font-medium">权限范围</th>
              </tr>
            </thead>
            <tbody>
              {RBAC_ROWS.map((row) => (
                <tr key={row.role} className="border-t border-white/[0.05]">
                  <td className="py-2 pr-4">
                    <Badge tone={row.tone}>{row.role}</Badge>
                  </td>
                  <td className="py-2 text-slate-400">{row.scope}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      {isAdmin ? (
        <>
          {adminError ? (
            <div className="rounded-xl border border-rose-400/25 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
              {adminError}
            </div>
          ) : null}

          <Panel className="p-5">
            <div className="flex items-center gap-2 text-sm font-medium text-white">
              <Activity size={15} className="text-accent-400" /> 租户指标
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {metricEntries.length === 0 ? (
                <div className="text-[11px] text-slate-500">暂无指标数据</div>
              ) : (
                metricEntries.map(([key, value]) => (
                  <MiniStat key={key} label={key} value={String(value)} />
                ))
              )}
            </div>
          </Panel>

          <div className="grid gap-4 lg:grid-cols-2">
            <Panel className="p-5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-medium text-white">
                  <Users size={15} className="text-accent-400" /> 成员（{members.length}）
                </div>
              </div>
              <div className="mt-3 max-h-72 space-y-1.5 overflow-auto pr-1">
                {members.length === 0 ? (
                  <div className="text-[11px] text-slate-500">暂无成员数据</div>
                ) : (
                  members.map((member) => (
                    <div
                      key={member.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-2"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[11px] text-slate-200">{member.display_name || member.email}</div>
                        <div className="truncate text-[10px] text-slate-500">
                          {member.email} · 最近登录 {member.last_login_at ? fmtTime(member.last_login_at) : '从未登录'}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Badge tone="slate">{member.role}</Badge>
                        <Badge tone={member.status === 'active' ? 'green' : 'amber'}>{member.status}</Badge>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </Panel>

            <Panel className="p-5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-medium text-white">
                  <Cloud size={15} className="text-accent-400" /> 审计日志（{audit.length}）
                </div>
              </div>
              <div className="mt-3 max-h-72 space-y-1.5 overflow-auto pr-1">
                {audit.length === 0 ? (
                  <div className="text-[11px] text-slate-500">暂无审计记录</div>
                ) : (
                  audit.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-2 text-[11px]"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-slate-300">
                          <span className="font-mono text-accent-300">{item.action}</span>
                          <span className="ml-1.5 text-slate-500">{item.resource_type}</span>
                        </div>
                        <div className="truncate text-[10px] text-slate-500">
                          {item.actor_email ?? '系统'} · {item.path ?? item.method ?? '-'}
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <Badge tone={(item.status_code ?? 0) >= 400 ? 'rose' : 'slate'}>
                          {item.status_code ?? '-'}
                        </Badge>
                        <div className="mt-0.5 font-mono text-[10px] text-slate-500">{fmtTime(item.created_at)}</div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </Panel>
          </div>
        </>
      ) : (
        <Panel className="p-5">
          <div className="flex items-center gap-2 text-sm font-medium text-white">
            <HardDrive size={15} className="text-slate-400" /> 管理员视图
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
            当前角色为 {user?.role ?? '-'}，指标、成员管理与审计日志仅对 admin / owner 开放。
            如需排查环境问题，可联系租户管理员。
          </p>
        </Panel>
      )}

      <div className="flex flex-wrap items-center gap-3 text-[10px] text-slate-600">
        <span className="flex items-center gap-1">
          <Database size={10} /> {health?.database ?? '未知数据库'} · {health?.version ?? '未知版本'}
        </span>
        <span className="flex items-center gap-1">
          <Cloud size={10} /> {health?.storage ?? '未知存储'}
        </span>
      </div>
    </div>
  )
}

function MiniStat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-2">
      <div className="text-[10px] text-slate-500">{label}</div>
      <div className="mt-0.5 font-mono text-sm text-white">{value}</div>
    </div>
  )
}
