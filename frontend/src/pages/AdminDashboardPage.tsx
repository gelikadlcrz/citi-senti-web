import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { IconifyIcon } from '../components/IconifyIcon'
import { AspectSentiments, Donut, Frequency, Panel, Stats, Status, fmt, overall } from '../components/AdminReportWidgets'
import { getOverview, sourceNames } from '../services/adminReporting'
import type { Overview } from '../services/adminReporting'
export function AdminDashboardPage() {
  const [data, setData] = useState<Overview | null>(null); const [error, setError] = useState(''); const [retry, setRetry] = useState(0)
  useEffect(() => { const c = new AbortController(); getOverview(c.signal).then(d => { if (!c.signal.aborted) setData(d) }).catch(e => { if (!c.signal.aborted) setError(e.message) }); return () => c.abort() }, [retry])
  return <><div className="ar-heading"><div><h1>Understanding the analysis</h1><p>Monitor feedback, detected policy dimensions, and review activity.</p></div><button className="ar-button" onClick={() => {setData(null);setError('');setRetry(v=>v+1)}}>Refresh data</button></div>
    {error ? <div className="ar-error" role="alert">{error} <button onClick={() => { setError(''); setRetry(v => v + 1) }}>Retry</button></div> : !data ? <p role="status">Loading dashboard…</p> : <>
      <Stats items={[{ value: data.summary.eligible_submissions, label: 'Total Submissions', icon: 'message-square-text' }, { value: data.summary.analyzed_submissions, label: 'Analyzed Feedback', icon: 'circle-check' }, { value: data.summary.aspect_assignments, label: 'Aspect Assignments', icon: 'layers' }, { value: data.review.pending, label: 'Pending Reviews', icon: 'info' }]}/>
      <div className="ar-notice"><IconifyIcon icon="lucide:badge-alert" size={34}/><div><b>Records Requiring Attention</b><p>{fmt(data.review.pending)} pending · {fmt(data.review.flagged)} flagged · {fmt(data.review.hidden)} hidden</p></div><Link className="ar-button" to={"/admin/feedback?status=pending_review"}><IconifyIcon icon="lucide:arrow-right" size={18}/> Open Review Queue</Link></div>
      <div className="ar-grid"><Panel title="Sentiment Distribution" subtitle="Valid current-revision predictions from pending or approved records"><Donut counts={overall(data.aspects)}/></Panel><Panel title="Frequently Discussed Aspects" subtitle="Ranked by eligible category assignments"><Frequency aspects={data.aspects}/></Panel></div>
      <section className="ar-panel ar-recent"><div className="ar-panel-heading"><h2>Recent Submissions</h2><Link to={"/admin/feedback"}>View All <IconifyIcon icon="lucide:arrow-right" size={19}/></Link></div>{data.recent.length ? <div className="ar-recent-list">{data.recent.map(r => <div key={r.reference_code}><b>{r.reference_code}</b><span>{r.topic}</span><Status status={r.status}/></div>)}</div> : <p className="ar-empty">No feedback records.</p>}</section>
      <details className="ar-panel ar-detail"><summary>Additional breakdowns</summary><div className="ar-grid"><Panel title="Policy Topics" subtitle="All feedback records"><div className="ar-topic-list">{data.topics.map(t => <div key={t.name}><span>{t.name}</span><b>{fmt(t.count)}</b></div>)}</div></Panel><Panel title="Sentiment by Aspect"><AspectSentiments aspects={data.aspects} all/></Panel></div></details>
      <p className="ar-sample">Data sources (operational counts): {data.sources.map(s=>`${sourceNames[s.source]}: ${fmt(s.count)}`).join(' · ') || 'No records'}. Operational counts include all review statuses; charts use current completed predictions from pending or approved records only. Imported records use their storage dates, not original posting dates. Temporary analyses are excluded. These statistics do not represent all Baguio City residents.</p>
    </>}
  </>
}
