import type { ReactNode } from 'react'
import { IconifyIcon } from './IconifyIcon'
import type { Aspect, Counts, Sentiment } from '../services/adminReporting'
export const sentiments: Sentiment[] = ['positive', 'neutral', 'negative']
export const fmt = (n: number) => n.toLocaleString('en-US')
export const titleCase = (s: string) => s.replaceAll('_', ' ').replace(/\b\w/g, c => c.toUpperCase())
export const total = (c: Counts) => sentiments.reduce((n, s) => n + c[s], 0)
export const pct = (n: number, d: number) => d ? n * 100 / d : 0
export const overall = (aspects: Aspect[]): Counts => aspects.reduce((c, a) => ({ positive: c.positive + a.positive, neutral: c.neutral + a.neutral, negative: c.negative + a.negative }), { positive: 0, neutral: 0, negative: 0 })
export function Stats({ items }: { items: { value: number; label: string; icon?: string }[] }) { return <div className="ar-stats">{items.map(i => <div className="ar-stat" key={i.label}>{i.icon && <IconifyIcon icon={`lucide:${i.icon}`} size={33}/>}<div><strong>{fmt(i.value)}</strong><span>{i.label}</span></div></div>)}</div> }
export function Panel({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) { return <section className="ar-panel"><h2>{title}</h2>{subtitle && <p className="ar-subtitle">{subtitle}</p>}{children}</section> }
export function Frequency({ aspects, all = false }: { aspects: Aspect[]; all?: boolean }) {
  const rows = (all ? aspects : aspects.filter(a => a.count > 0).slice(0, 5)); const max = Math.max(1, ...rows.map(a => a.count))
  return rows.length ? <div className="ar-frequencies">{rows.map(a => <div className="ar-frequency" key={a.code}><span className="ar-code">{a.code}</span><strong>{a.name}</strong><span className="ar-track" aria-hidden="true"><i style={{ width: `${pct(a.count, max)}%` }}/></span><span>{fmt(a.count)}</span></div>)}</div> : <p className="ar-empty">No aspect assignments for this selection.</p>
}
export function Legend() { return <div className="ar-legend">{sentiments.map(s => <span key={s}><i className={`ar-dot ar-${s}`}/>{titleCase(s)}</span>)}</div> }
export function Donut({ counts }: { counts: Counts }) {
  const n = total(counts); const p = pct(counts.positive, n); const q = p + pct(counts.neutral, n)
  return <><div className="ar-donut-row"><div className="ar-donut" role="img" aria-label={n ? sentiments.map(s => `${s}: ${pct(counts[s], n).toFixed(1)}%`).join(', ') : 'No valid sentiment predictions'} style={{ background: n ? `conic-gradient(var(--ar-positive) 0 ${p}%, var(--ar-neutral) ${p}% ${q}%, var(--ar-negative) ${q}% 100%)` : '#e2e8e3' }}><div>{!n && 'No data'}</div></div><div className="ar-donut-labels">{sentiments.map(s => <div key={s}><i className={`ar-dot ar-${s}`}/><b>{titleCase(s)}</b><strong>{n ? `${pct(counts[s], n).toFixed(0)}%` : '—'}</strong></div>)}</div></div><p className="ar-sample">{fmt(n)} valid aspect-level predictions</p></>
}
export function Stack({ counts }: { counts: Counts }) { const n = total(counts); return n ? <div className="ar-stack" aria-label={sentiments.map(s => `${s}: ${counts[s]} (${pct(counts[s], n).toFixed(1)}%)`).join(', ')} role="img">{sentiments.map(s => counts[s] > 0 && <span key={s} className={`ar-${s}`} style={{ width: `${pct(counts[s], n)}%` }} title={`${titleCase(s)}: ${counts[s]} (${pct(counts[s], n).toFixed(1)}%)`}>{pct(counts[s], n) >= 15 ? `${pct(counts[s], n).toFixed(0)}%` : ''}</span>)}</div> : <span className="ar-no-pred">No valid predictions</span> }
export function AspectSentiments({ aspects, all = false }: { aspects: Aspect[]; all?: boolean }) { const rows = (all ? aspects : aspects.filter(a => a.count > 0).slice(0, 5)); return <>{rows.length ? <div className="ar-stacks">{rows.map(a => <div className="ar-stack-row" key={a.code}><span className="ar-code" title={a.name}>{a.code}</span><Stack counts={a}/><small title="Valid predictions">n={fmt(total(a))}</small></div>)}</div> : <p className="ar-empty">No valid predictions to display.</p>}<Legend/></> }
export function Status({ status }: { status: string }) { return <span className={`ar-status ar-status-${status}`}>{status === 'pending_review' ? 'Pending' : titleCase(status)}</span> }
