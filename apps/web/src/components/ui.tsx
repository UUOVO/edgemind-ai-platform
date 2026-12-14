import { Loader2, X } from 'lucide-react'
import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from 'react'
import { cn } from '../lib/utils'

type Variant = 'primary' | 'ghost' | 'danger'

export function Button({
  variant = 'ghost',
  size,
  loading,
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant
  size?: 'sm' | 'md'
  loading?: boolean
}) {
  return (
    <button
      {...props}
      disabled={props.disabled || loading}
      className={cn(
        'btn',
        variant === 'primary' && 'btn-primary',
        variant === 'ghost' && 'btn-ghost',
        variant === 'danger' && 'btn-danger',
        size === 'sm' && 'btn-sm',
        className
      )}
    >
      {loading ? <Loader2 size={14} className="animate-spin" /> : null}
      {children}
    </button>
  )
}

export function Panel({
  children,
  className,
  hover,
  ...rest
}: { children: ReactNode; className?: string; hover?: boolean } & HTMLAttributes<HTMLDivElement>) {
  return (
    <div {...rest} className={cn('panel', hover && 'panel-hover', className)}>
      {children}
    </div>
  )
}

const TONES: Record<string, string> = {
  slate: 'border-white/10 bg-white/[0.05] text-slate-300',
  cyan: 'border-cyan-400/25 bg-cyan-400/10 text-cyan-200',
  green: 'border-emerald-400/25 bg-emerald-400/10 text-emerald-200',
  amber: 'border-amber-400/25 bg-amber-400/10 text-amber-200',
  rose: 'border-rose-400/25 bg-rose-400/10 text-rose-200',
  violet: 'border-violet-400/25 bg-violet-400/10 text-violet-200'
}

export function Badge({
  tone = 'slate',
  children,
  className
}: {
  tone?: keyof typeof TONES | string
  children: ReactNode
  className?: string
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium',
        TONES[tone] ?? TONES.slate,
        className
      )}
    >
      {children}
    </span>
  )
}

export function Stat({
  label,
  value,
  hint,
  icon,
  tone = 'cyan'
}: {
  label: string
  value: ReactNode
  hint?: ReactNode
  icon?: ReactNode
  tone?: 'cyan' | 'violet' | 'green'
}) {
  const glow =
    tone === 'violet'
      ? 'from-violet-400/20'
      : tone === 'green'
        ? 'from-emerald-400/20'
        : 'from-accent-500/20'
  return (
    <Panel className="relative overflow-hidden p-4">
      <div className={cn('absolute -right-6 -top-8 h-20 w-20 rounded-full bg-gradient-to-b to-transparent blur-2xl', glow)} />
      <div className="flex items-center justify-between">
        <span className="label">{label}</span>
        {icon ? <span className="text-slate-500">{icon}</span> : null}
      </div>
      <div className="mt-2 font-mono text-2xl font-semibold text-white">{value}</div>
      {hint ? <div className="mt-1 text-xs text-slate-500">{hint}</div> : null}
    </Panel>
  )
}

export function Progress({ value, tone = 'cyan' }: { value: number; tone?: 'cyan' | 'amber' | 'rose' }) {
  const bar =
    tone === 'amber' ? 'bg-amber-400' : tone === 'rose' ? 'bg-rose-400' : 'bg-gradient-to-r from-accent-500 to-cyan-300'
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07]">
      <div
        className={cn('h-full rounded-full transition-all duration-300', bar)}
        style={{ width: `${Math.max(2, Math.min(100, value))}%` }}
      />
    </div>
  )
}

export function Tabs<T extends string>({
  items,
  value,
  onChange
}: {
  items: { key: T; label: string; icon?: ReactNode }[]
  value: T
  onChange: (value: T) => void
}) {
  return (
    <div className="inline-flex items-center gap-1 rounded-xl border border-white/[0.07] bg-white/[0.02] p-1">
      {items.map((item) => (
        <button
          key={item.key}
          onClick={() => onChange(item.key)}
          className={cn('tab flex items-center gap-1.5', value === item.key && 'tab-active')}
        >
          {item.icon}
          {item.label}
        </button>
      ))}
    </div>
  )
}

export function EmptyState({
  icon,
  title,
  desc,
  action
}: {
  icon?: ReactNode
  title: string
  desc?: string
  action?: ReactNode
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-white/10 bg-white/[0.015] px-6 py-12 text-center">
      {icon ? <div className="text-slate-500">{icon}</div> : null}
      <div className="text-sm font-medium text-slate-200">{title}</div>
      {desc ? <div className="max-w-md text-xs leading-relaxed text-slate-500">{desc}</div> : null}
      {action}
    </div>
  )
}

export function Field({
  label,
  hint,
  children,
  className
}: {
  label: string
  hint?: string
  children: ReactNode
  className?: string
}) {
  return (
    <label className={cn('block space-y-1.5', className)}>
      <span className="label block">{label}</span>
      {children}
      {hint ? <span className="block text-[11px] leading-relaxed text-slate-500">{hint}</span> : null}
    </label>
  )
}

export function Spinner({ label }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-xs text-slate-400">
      <Loader2 size={14} className="animate-spin" />
      {label}
    </span>
  )
}

export function Modal({
  open,
  title,
  children,
  onClose
}: {
  open: boolean
  title: string
  children: ReactNode
  onClose: () => void
}) {
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg animate-fade-up rounded-2xl border border-white/10 bg-ink-850 p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">{title}</h3>
          <button onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white">
            <X size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}

export function KeyValue({ items }: { items: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="grid gap-2 text-xs sm:grid-cols-2">
      {items.map((item) => (
        <div key={item.label} className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2">
          <dt className="text-[11px] text-slate-500">{item.label}</dt>
          <dd className="mt-0.5 break-all font-mono text-slate-200">{item.value}</dd>
        </div>
      ))}
    </dl>
  )
}
