import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { ApiError, authApi, session } from './api'
import type { AuthUser, OrgItem } from './types'

const USER_KEY = 'edgemind.user'
const ORGS_KEY = 'edgemind.orgs'

interface AuthContextValue {
  user: AuthUser | null
  orgs: OrgItem[]
  loading: boolean
  error: string
  login: (email: string, password: string) => Promise<void>
  register: (payload: { email: string; password: string; displayName?: string; orgName?: string }) => Promise<void>
  logout: () => Promise<void>
  switchOrg: (orgId: string) => Promise<void>
  can: (roles: string[]) => boolean
}

const AuthContext = createContext<AuthContextValue | null>(null)

const RANK: Record<string, number> = { viewer: 1, editor: 2, admin: 3, owner: 4 }

function readStored<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(() =>
    session.access ? readStored<AuthUser | null>(USER_KEY, null) : null
  )
  const [orgs, setOrgs] = useState<OrgItem[]>(() => readStored<OrgItem[]>(ORGS_KEY, []))
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const persist = useCallback((nextUser: AuthUser | null, nextOrgs: OrgItem[]) => {
    setUser(nextUser)
    setOrgs(nextOrgs)
    if (nextUser) localStorage.setItem(USER_KEY, JSON.stringify(nextUser))
    else localStorage.removeItem(USER_KEY)
    localStorage.setItem(ORGS_KEY, JSON.stringify(nextOrgs))
  }, [])

  useEffect(() => {
    void (async () => {
      if (!session.access) {
        setLoading(false)
        return
      }
      try {
        const profile = await authApi.me()
        const stored = readStored<AuthUser | null>(USER_KEY, null)
        const active = profile.orgs.find((item) => item.id === stored?.orgId) ?? profile.orgs[0]
        const nextUser: AuthUser | null = active
          ? {
              id: profile.user.id,
              email: profile.user.email,
              displayName: profile.user.displayName,
              orgId: active.id,
              orgName: active.name,
              role: active.role as AuthUser['role']
            }
          : null
        persist(nextUser, profile.orgs)
      } catch (reason) {
        if (reason instanceof ApiError && reason.status === 401) {
          session.clear()
          persist(null, [])
        } else {
          setError(reason instanceof Error ? reason.message : String(reason))
        }
      } finally {
        setLoading(false)
      }
    })()
  }, [persist])

  const applyResult = useCallback(
    (result: { accessToken: string; refreshToken: string; user: AuthUser; orgs: OrgItem[] }) => {
      session.save(result)
      persist(result.user, result.orgs)
      setError('')
    },
    [persist]
  )

  const login = useCallback(
    async (email: string, password: string) => {
      const result = await authApi.login(email, password)
      applyResult(result)
    },
    [applyResult]
  )

  const register = useCallback(
    async (payload: { email: string; password: string; displayName?: string; orgName?: string }) => {
      const result = await authApi.register(payload)
      applyResult(result)
    },
    [applyResult]
  )

  const logout = useCallback(async () => {
    try {
      await authApi.logout(session.refresh ?? undefined)
    } catch {
      /* 忽略登出接口错误 */
    }
    session.clear()
    persist(null, [])
  }, [persist])

  const switchOrg = useCallback(
    async (orgId: string) => {
      const result = await authApi.switchOrg(orgId)
      applyResult(result)
    },
    [applyResult]
  )

  const can = useCallback(
    (roles: string[]) => {
      const rank = RANK[user?.role ?? ''] ?? 0
      return roles.some((role) => rank >= (RANK[role] ?? 0))
    },
    [user]
  )

  const value = useMemo<AuthContextValue>(
    () => ({ user, orgs, loading, error, login, register, logout, switchOrg, can }),
    [user, orgs, loading, error, login, register, logout, switchOrg, can]
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth 必须在 AuthProvider 内使用')
  return context
}
