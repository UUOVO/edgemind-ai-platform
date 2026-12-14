import {
  Boxes,
  Building2,
  Cpu,
  Database,
  LayoutDashboard,
  LogOut,
  ScanEye,
  Settings as SettingsIcon,
  Workflow
} from 'lucide-react'
import { NavLink, Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider, useAuth } from './lib/auth'
import { cn } from './lib/utils'
import FlowPage from './pages/FlowPage'
import KnowledgePage from './pages/KnowledgePage'
import LoginPage from './pages/LoginPage'
import OverviewPage from './pages/OverviewPage'
import SettingsPage from './pages/SettingsPage'
import VisionPage from './pages/VisionPage'

const NAV = [
  { to: '/', label: '总览', icon: LayoutDashboard, end: true },
  { to: '/kb', label: '知识库', icon: Database },
  { to: '/flow', label: '工作流', icon: Workflow },
  { to: '/vision', label: '多模态', icon: ScanEye },
  { to: '/settings', label: '设置', icon: SettingsIcon }
]

function Shell() {
  const { user, orgs, loading, logout, switchOrg } = useAuth()

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-slate-400">
        正在加载会话…
      </div>
    )
  }
  if (!user) return <LoginPage />

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-[1500px]">
      <aside className="sticky top-0 hidden h-screen w-[236px] shrink-0 flex-col border-r border-white/[0.06] px-4 py-6 lg:flex">
        <div className="flex items-center gap-2.5 px-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-accent-400 to-violet-500 text-ink-950 shadow-glow">
            <Boxes size={18} />
          </div>
          <div>
            <div className="text-sm font-semibold tracking-wide text-white">EdgeMind</div>
            <div className="text-[10px] tracking-[0.18em] text-slate-500">ENTERPRISE AI</div>
          </div>
        </div>

        <div className="mt-6 rounded-xl border border-white/[0.06] bg-white/[0.02] p-2.5">
          <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-slate-500">
            <Building2 size={11} /> 当前租户
          </div>
          <select
            value={user.orgId}
            onChange={(event) => void switchOrg(event.target.value)}
            className="mt-1 w-full rounded-lg border border-white/10 bg-ink-900 px-2 py-1.5 text-xs text-slate-200"
          >
            {orgs.map((org) => (
              <option key={org.id} value={org.id}>
                {org.name}
              </option>
            ))}
          </select>
          <div className="mt-1.5 text-[10px] text-slate-500">角色：{user.role}</div>
        </div>

        <nav className="mt-5 space-y-1">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                cn(
                  'flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm transition',
                  isActive
                    ? 'bg-white/[0.08] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                    : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
                )
              }
            >
              <item.icon size={16} />
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="mt-auto space-y-2 rounded-xl border border-white/[0.06] bg-white/[0.02] p-3">
          <div className="truncate text-xs text-slate-200">{user.displayName}</div>
          <div className="truncate text-[10px] text-slate-500">{user.email}</div>
          <button
            onClick={() => void logout()}
            className="mt-1 flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/[0.07] px-2 py-1.5 text-[11px] text-slate-400 transition hover:border-rose-400/30 hover:text-rose-200"
          >
            <LogOut size={11} /> 退出登录
          </button>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-white/[0.06] bg-ink-950/80 px-4 py-3 backdrop-blur lg:hidden">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-accent-400 to-violet-500 text-ink-950">
            <Boxes size={14} />
          </div>
          <span className="text-sm font-semibold text-white">EdgeMind</span>
          <nav className="ml-auto flex gap-1 overflow-x-auto">
            {NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  cn(
                    'rounded-lg px-2.5 py-1.5 text-xs whitespace-nowrap',
                    isActive ? 'bg-white/10 text-white' : 'text-slate-400'
                  )
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
        </header>

        <main className="px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <Routes>
            <Route path="/" element={<OverviewPage />} />
            <Route path="/kb" element={<KnowledgePage />} />
            <Route path="/flow" element={<FlowPage />} />
            <Route path="/vision" element={<VisionPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>

        <footer className="flex flex-wrap items-center gap-3 px-4 pb-6 text-[10px] text-slate-600 sm:px-6 lg:px-8">
          <span className="flex items-center gap-1">
            <Cpu size={10} /> EdgeMind v2 · NestJS + PostgreSQL/pgvector
          </span>
          <span>租户：{user.orgName}</span>
        </footer>
      </div>
    </div>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <Shell />
    </AuthProvider>
  )
}
