import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { IconifyIcon } from '../components/IconifyIcon'
import { Donut, Frequency, Stats, Status, fmt, overall } from '../components/AdminReportWidgets'
import { AdminLoading } from '../components/AdminReportDialog'
import { getOverview } from '../services/adminReporting'
import type { Overview } from '../services/adminReporting'

export function AdminDashboardPage() {
  const [data, setData] = useState<Overview | null>(null)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const c = new AbortController()
    getOverview(c.signal).then(d => { if (!c.signal.aborted) setData(d) }).catch(e => { if (!c.signal.aborted) setError(e.message) })
    return () => c.abort()
  }, [retry])
  function retryOverview() { setData(null); setError(''); setRetry(v => v + 1) }
  if (!data && !error) return <AdminLoading message="Loading dashboard…"/>
  return <section className="ar-report-page ar-overview-page">
    <div className="ar-heading"><div><h1>Understanding the analysis</h1><p>Monitor feedback, detected policy dimensions, and review activity.</p></div></div>
    {error ? <div className="ar-error" role="alert">{error} <button onClick={retryOverview}>Retry</button></div> : data && <>
      <Stats items={[{ value: data.summary.eligible_submissions, label: 'Total Submissions', icon: 'message-square-text' }, { value: data.summary.analyzed_submissions, label: 'Analyzed Feedback', icon: 'circle-check' }, { value: data.summary.aspect_assignments, label: 'Aspect Assignments', icon: 'layers' }, { value: data.review.pending, label: 'Pending Reviews', icon: 'info' }]}/>
      <div className="ar-notice"><IconifyIcon icon="lucide:badge-alert" size={34}/><div><b>Records Requiring Attention</b><p>{fmt(data.review.pending)} pending · {fmt(data.review.flagged)} flagged · {fmt(data.review.hidden)} hidden</p></div><Link className="ar-button" to="/admin/feedback?status=pending_review"><IconifyIcon icon="lucide:arrow-right" size={18}/> Open Review Queue</Link></div>
      <div className="ar-grid ar-report-charts"><section className="ar-panel"><div className="ar-chart-heading"><div><h2>Sentiment Distribution</h2><p className="ar-subtitle">Based on valid current-revision predictions</p></div><ChartReportLink label="Explore sentiment distribution in Policy Insights"/></div><Donut counts={overall(data.aspects)}/></section><section className="ar-panel"><div className="ar-chart-heading"><div><h2>Frequently Discussed Aspects</h2><p className="ar-subtitle">Ranked by eligible category assignments</p></div><ChartReportLink label="Explore aspect frequencies in Policy Insights"/></div><Frequency aspects={data.aspects}/></section></div>
      <section className="ar-panel ar-recent"><div className="ar-panel-heading"><h2>Recent Submissions</h2><Link to="/admin/feedback">View All <IconifyIcon icon="lucide:arrow-right" size={19}/></Link></div>{data.recent.length ? <div className="ar-recent-list">{data.recent.slice(0, 3).map(r => <div key={r.reference_code}><b title={r.reference_code}>{r.reference_code}</b><span title={r.topic}>{r.topic}</span><Status status={r.status}/></div>)}</div> : <p className="ar-empty">No feedback records.</p>}</section>
    </>}
  </section>
}

function ChartReportLink({ label }: { label: string }) {
  return <Link className="ar-chart-link" to="/admin/insights" aria-label={label} title={label}>
    <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M7 17 17 7M7 7h10v10"/></svg>
  </Link>
}
